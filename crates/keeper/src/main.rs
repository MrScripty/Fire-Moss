//! Fire Moss Keeper: the program that people run.

use std::{
    path::{Path, PathBuf},
    process::{Command, ExitCode, Stdio},
    sync::Arc,
    time::Duration,
};

use clap::{Args, Parser, Subcommand};
use fire_moss_keeper::{
    autostart::Autostart,
    board::LOOK_ONLY,
    folder,
    keeper::{Keeper, OpenError},
    link::Link,
    local::{self, Local},
    offline,
    pumas::{Endpoint, Pumas, Registry},
    server::{self, Context, DEFAULT_PORT, PUBLISHED_ORIGIN},
};
use fire_moss_net::Role;
use serde_json::{Value, json};
use tokio::time::timeout;

/// Saving everything takes less, unless a disk or network hangs.
const CLOSING: Duration = Duration::from_secs(20);

/// Keeps Fire Moss boards online while nobody has them open, and connects the
/// website to Pumas Library on this computer.
///
/// Without a command it starts, and opens its page in your browser.
#[derive(Parser)]
#[command(name = "fire-moss-keeper", version)]
struct Cli {
    /// Where the boards are kept, instead of the usual place
    #[arg(long, global = true, value_name = "FOLDER")]
    data_folder: Option<PathBuf>,
    #[command(subcommand)]
    command: Option<Verb>,
}

#[derive(Subcommand)]
enum Verb {
    /// Start keeping boards online
    Run(Run),
    /// Open the page of the keeper that is running
    Open {
        /// Only print the address, which works once and for ten minutes
        #[arg(long)]
        print: bool,
    },
    /// Keep a board online
    Add {
        /// The link from Invite on the board, or - to read it from the input,
        /// which keeps it out of the list of commands you typed
        link: String,
    },
    /// Show the boards
    List,
    /// Stop keeping a board online
    Remove {
        /// The first letters of its id, from `list`
        board: String,
        /// Delete the copy of the board and its files as well
        #[arg(long)]
        delete_copy: bool,
    },
}

#[derive(Args, Default)]
struct Run {
    /// Do not open the page in a browser
    #[arg(long)]
    headless: bool,
    /// The port on this computer to listen on
    #[arg(long, value_name = "PORT")]
    port: Option<u16>,
    /// Another website that may use the keeper, for your own copy of Fire Moss
    #[arg(long, value_name = "SITE", value_parser = server::origin)]
    allow_origin: Vec<String>,
    /// Where Pumas Library is, instead of looking for it
    #[arg(long, value_name = "URL", value_parser = endpoint)]
    pumas: Option<String>,
    /// What others on the boards see this computer as. Remembered
    #[arg(long)]
    name: Option<String>,
    /// How much room all boards may take, like 20GB. Remembered
    #[arg(long, value_name = "SIZE", value_parser = size)]
    storage_limit: Option<u64>,
}

fn endpoint(text: &str) -> Result<String, String> {
    match Endpoint::parse(text) {
        Some(_) => Ok(text.to_owned()),
        None => Err("use an address on this computer, like http://127.0.0.1:8080".into()),
    }
}

fn size(text: &str) -> Result<u64, String> {
    let digits = text.trim_end_matches(|c: char| c.is_ascii_alphabetic());
    let unit: u64 = match text[digits.len()..].to_ascii_uppercase().as_str() {
        "MB" => 1_000_000,
        "GB" => 1_000_000_000,
        "TB" => 1_000_000_000_000,
        _ => return Err("use a size like 500MB or 20GB".into()),
    };
    let number: u64 = digits.trim().parse().map_err(|_| "use a whole number")?;
    number.checked_mul(unit).ok_or("that is too much".into())
}

fn main() -> ExitCode {
    let cli = Cli::parse();
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_env("FIRE_MOSS_LOG")
                .unwrap_or_else(|_| "error,fire_moss_keeper=warn".into()),
        )
        .with_writer(std::io::stderr)
        .init();
    let runtime = match tokio::runtime::Runtime::new() {
        Ok(runtime) => runtime,
        Err(err) => {
            eprintln!("Could not start: {err}");
            return ExitCode::FAILURE;
        }
    };
    let done = runtime.block_on(start(cli));
    // Everything was saved by now, and what is left may be waiting for a network.
    runtime.shutdown_background();
    match done {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    }
}

async fn start(cli: Cli) -> Result<(), String> {
    let folder = cli.data_folder.clone().or_else(folder::default_path);
    let folder = folder.ok_or("Say where to keep the boards with --data-folder.")?;
    let folder = std::path::absolute(&folder).map_err(|err| err.to_string())?;
    let print = |added: bool| {
        println!(
            "{}",
            if added {
                "The keeper keeps this board online from now on."
            } else {
                "The keeper keeps this board online already."
            }
        );
    };
    match cli.command.unwrap_or(Verb::Run(Run::default())) {
        Verb::Run(options) => run(&folder, options, cli.data_folder.is_some()).await,
        Verb::Open { print } => {
            let local = running(&folder)?.ok_or("The keeper is not running.")?;
            let page = local.page().await?;
            if print || !open_browser(&page) {
                println!("{page}");
            }
            Ok(())
        }
        Verb::Add { link } => {
            let link = if link == "-" {
                std::io::read_to_string(std::io::stdin()).map_err(|err| err.to_string())?
            } else {
                link
            };
            let parsed = Link::parse(&link).map_err(|err| err.to_string())?;
            if parsed.invite.key.role() == Role::Viewer {
                println!("{LOOK_ONLY}");
            }
            if let Some(local) = running(&folder)? {
                let order = json!({ "link": link });
                let answer = local.post("/api/boards", &order).await?;
                print(answer.get("new") == Some(&Value::Bool(true)));
            } else {
                let added = offline::add(&folder, &parsed).map_err(|err| err.to_string())?;
                print(added.new);
                println!("It is not running now. Start it with: fire-moss-keeper run");
            }
            Ok(())
        }
        Verb::List => list(&folder).await,
        Verb::Remove { board, delete_copy } => {
            let local = running(&folder)?;
            let id = find(&boards(&folder, local.as_ref()).await?, &board)?;
            if let Some(local) = local {
                let order = json!({ "delete": delete_copy });
                local
                    .post(&format!("/api/boards/{id}/stop"), &order)
                    .await?;
            } else {
                offline::remove(&folder, &id, delete_copy).map_err(|err| err.to_string())?;
            }
            println!(
                "{}",
                if delete_copy {
                    "The board is not kept online any more, and its copy is deleted."
                } else {
                    "The board is not kept online any more. Its copy is still here."
                }
            );
            Ok(())
        }
    }
}

/// The keeper that uses this folder right now.
fn running(folder: &Path) -> Result<Option<Local>, String> {
    if !Keeper::is_running(folder).map_err(|err| err.to_string())? {
        return Ok(None);
    }
    let local = Local::find(folder);
    local
        .map(Some)
        .map_err(|err| format!("The keeper is just starting. Try again in a moment. ({err})"))
}

struct Row {
    id: String,
    title: String,
    state: String,
    bytes: u64,
    problems: Vec<String>,
}

async fn boards(folder: &Path, local: Option<&Local>) -> Result<Vec<Row>, String> {
    let Some(local) = local else {
        let found = offline::list(folder).map_err(|err| err.to_string())?;
        let row = |board: offline::Found| Row {
            id: board.id,
            title: board.record.title,
            state: if board.record.kept {
                "not running".into()
            } else {
                "stopped".into()
            },
            bytes: board.bytes,
            problems: Vec::new(),
        };
        return Ok(found.into_iter().map(row).collect());
    };
    let state = local.state().await?;
    let boards = state.get("boards").and_then(Value::as_array);
    let row = |board: &Value| {
        let text = |name| {
            let text = board.get(name).and_then(Value::as_str);
            text.unwrap_or_default().to_owned()
        };
        let problems = board.get("problems").and_then(Value::as_array);
        Row {
            id: text("id"),
            title: text("title"),
            state: text("state"),
            bytes: board.get("bytes").and_then(Value::as_u64).unwrap_or(0),
            problems: problems
                .into_iter()
                .flatten()
                .filter_map(|problem| problem.as_str().map(str::to_owned))
                .collect(),
        }
    };
    Ok(boards.into_iter().flatten().map(row).collect())
}

async fn list(folder: &Path) -> Result<(), String> {
    let rows = boards(folder, running(folder)?.as_ref()).await?;
    if rows.is_empty() {
        println!("No boards yet. Add one with: fire-moss-keeper add <link>");
    }
    for row in rows {
        let title = match printable(&row.title) {
            title if title.is_empty() => "Untitled board".into(),
            title => title,
        };
        let id: String = row.id.chars().take(8).collect();
        let megabytes = row.bytes as f64 / 1e6;
        println!("{id}  {:<11}  {megabytes:>9.1} MB  {title}", row.state);
        for problem in row.problems {
            println!("          {}", printable(&problem));
        }
    }
    Ok(())
}

/// Titles come from other people, and could otherwise control the terminal.
fn printable(text: &str) -> String {
    text.chars().filter(|c| !c.is_control()).collect()
}

fn find(rows: &[Row], start: &str) -> Result<String, String> {
    let mut found = rows
        .iter()
        .filter(|row| !start.is_empty() && row.id.starts_with(start));
    match (found.next(), found.next()) {
        (Some(row), None) => Ok(row.id.clone()),
        (Some(_), Some(_)) => Err("Several boards start like that. Type more of the id.".into()),
        (None, _) => Err("There is no such board. See: fire-moss-keeper list".into()),
    }
}

async fn run(folder: &Path, options: Run, own_folder: bool) -> Result<(), String> {
    let keeper = match Keeper::open(folder).await {
        Ok(keeper) => keeper,
        Err(OpenError::InUse(_)) if !options.headless => {
            // Started once more, most likely to see the page.
            let local = running(folder)?.ok_or("The keeper is just stopping. Try again.")?;
            let page = local.page().await?;
            println!("The keeper is running already. Its page is {page}");
            open_browser(&page);
            return Ok(());
        }
        Err(err) => return Err(err.to_string()),
    };
    if let Some(name) = &options.name {
        keeper.rename(name).map_err(|err| err.to_string())?;
    }
    if let Some(limit) = options.storage_limit {
        keeper.set_limit(limit).map_err(|err| err.to_string())?;
    }
    let port = options.port.unwrap_or(DEFAULT_PORT);
    let listener = match server::listen(port).await {
        Ok(listener) => listener,
        Err(err) => {
            keeper.close().await;
            return Err(format!(
                "Could not listen on port {port}: {err}\n\
                 If the older Pumas helper is running, stop it: the keeper replaces it."
            ));
        }
    };
    let port = listener.local_addr().map_err(|err| err.to_string())?.port();
    local::announce(folder, port).map_err(|err| err.to_string())?;

    let pumas = match options.pumas.as_deref().and_then(Endpoint::parse) {
        Some(endpoint) => Pumas::at(endpoint),
        None => Pumas::registered(Registry::default_location()),
    };
    let mut origins = vec![PUBLISHED_ORIGIN.to_owned()];
    origins.extend(options.allow_origin.iter().cloned());
    let command = autostart_command(folder, &options, own_folder);
    let autostart = command.and_then(Autostart::new);
    let websites = origins.join(", ");
    let context = Arc::new(Context::new(keeper.clone(), pumas, origins, autostart));

    println!("Ready at http://127.0.0.1:{port} for {websites}");
    let count = keeper.list().await.len();
    println!("Keeping {count} boards in {}", folder.display());
    if options.headless {
        println!("Its page opens with: fire-moss-keeper open");
    } else {
        let page = local::page(port, &context.new_code());
        println!("Its page is {page}");
        open_browser(&page);
        println!("Leave this running. Ctrl+C stops it.");
    }

    tokio::select! {
        () = server::serve(listener, context) => {}
        () = asked_to_stop() => {}
    }
    println!("Saving and leaving the boards");
    timeout(CLOSING, keeper.close())
        .await
        .map_err(|_| "Some boards could not be left in time. What was saved is complete.".into())
}

/// How to start in the same way at login.
fn autostart_command(folder: &Path, options: &Run, own_folder: bool) -> Option<Vec<String>> {
    let program = std::env::current_exe().ok()?.to_str()?.to_owned();
    let mut command = vec![program, "run".into(), "--headless".into()];
    if own_folder {
        command.extend(["--data-folder".into(), folder.to_str()?.to_owned()]);
    }
    if let Some(port) = options.port {
        command.extend(["--port".into(), port.to_string()]);
    }
    for origin in &options.allow_origin {
        command.extend(["--allow-origin".into(), origin.clone()]);
    }
    if let Some(pumas) = &options.pumas {
        command.extend(["--pumas".into(), pumas.clone()]);
    }
    Some(command)
}

#[cfg(unix)]
async fn asked_to_stop() {
    use tokio::signal::unix::{SignalKind, signal};
    let Ok(mut terminate) = signal(SignalKind::terminate()) else {
        let _ = tokio::signal::ctrl_c().await;
        return;
    };
    tokio::select! {
        _ = tokio::signal::ctrl_c() => {}
        _ = terminate.recv() => {}
    }
}

#[cfg(not(unix))]
async fn asked_to_stop() {
    // Without the signal, closing the window still ends the program.
    if tokio::signal::ctrl_c().await.is_err() {
        std::future::pending::<()>().await;
    }
}

/// Whether a browser was started. The address is printed in any case.
fn open_browser(page: &str) -> bool {
    let mut command = if cfg!(windows) {
        let mut command = Command::new("rundll32");
        command.arg("url.dll,FileProtocolHandler");
        command
    } else if cfg!(target_os = "macos") {
        Command::new("open")
    } else {
        Command::new("xdg-open")
    };
    let started = command
        .arg(page)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    match started {
        Ok(mut child) => {
            // Waits, so that it does not stay behind as a zombie.
            std::thread::spawn(move || child.wait());
            true
        }
        Err(_) => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_sizes() {
        assert_eq!(size("20GB"), Ok(20_000_000_000));
        assert_eq!(size("500 mb"), Ok(500_000_000));
        for text in ["", "20", "GB", "-1GB", "1.5GB", "99999999999999TB", "20GiB"] {
            assert!(size(text).is_err(), "{text}");
        }
    }

    #[test]
    fn the_command_line_is_consistent() {
        <Cli as clap::CommandFactory>::command().debug_assert();
        let cli = Cli::try_parse_from(["keeper", "add", "x", "--data-folder", "/tmp/y"]);
        assert!(cli.is_ok_and(|cli| cli.data_folder.is_some()));
        assert!(Cli::try_parse_from(["keeper", "run", "--allow-origin", "https://a/"]).is_err());
    }
}
