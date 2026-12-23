//! Build and test tooling.
//!
//! `cargo run -p fire-moss-xtask -- wasm`
//!     Compiles `fire-moss-net` to WebAssembly and writes the JavaScript
//!     bindings to `web/src/generated/net`.
//! `cargo run -p fire-moss-xtask -- hooks`
//!     Makes git run the checks in `.githooks` for this clone.
//! `cargo run -p fire-moss-xtask --features relay -- relay [port]`
//!     Runs a local iroh relay for the end-to-end tests.

use std::{
    env,
    error::Error,
    path::{Path, PathBuf},
    process::{Command, ExitCode},
};

type Result<T = ()> = std::result::Result<T, Box<dyn Error>>;

const TARGET: &str = "wasm32-unknown-unknown";

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let result = match args.as_slice() {
        ["wasm"] => wasm(),
        ["hooks"] => hooks(),
        #[cfg(feature = "relay")]
        ["relay"] => relay(3340),
        #[cfg(feature = "relay")]
        ["relay", port] => port.parse().map_err(Into::into).and_then(relay),
        _ => Err("usage: xtask wasm | hooks | relay [port] (relay needs --features relay)".into()),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("error: {err}");
            ExitCode::FAILURE
        }
    }
}

fn workspace_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .expect("the crate lives in crates/xtask")
        .to_path_buf()
}

fn hooks() -> Result {
    let status = Command::new("git")
        .current_dir(workspace_root())
        .args(["config", "--local", "core.hooksPath", ".githooks"])
        .status()?;
    if !status.success() {
        return Err("git could not set core.hooksPath".into());
    }
    println!("git now runs the checks in .githooks");
    Ok(())
}

fn wasm() -> Result {
    let root = workspace_root();
    let target_dir = root.join("target");
    require_wasm_c_compiler()?;

    let status = Command::new(env::var_os("CARGO").unwrap_or_else(|| "cargo".into()))
        .current_dir(&root)
        .args(["build", "--release", "--locked", "-p", "fire-moss-net"])
        .args(["--target", TARGET, "--target-dir"])
        .arg(&target_dir)
        // Selects the browser's crypto.getRandomValues as entropy source.
        .env("RUSTFLAGS", "--cfg getrandom_backend=\"wasm_js\"")
        .status()?;
    if !status.success() {
        return Err("compiling to WebAssembly failed".into());
    }

    let out = root.join("web/src/generated/net");
    wasm_bindgen_cli_support::Bindgen::new()
        .input_path(target_dir.join(TARGET).join("release/fire_moss_net.wasm"))
        .web(true)?
        .typescript(true)
        // Lets the app load the module without knowing its file name.
        .omit_default_module_path(false)
        .generate(&out)?;
    println!("wrote {}", out.display());
    Ok(())
}

/// `ring`, which provides iroh's cryptography, contains C code.
fn require_wasm_c_compiler() -> Result {
    let configured = ["CC_wasm32_unknown_unknown", "CC_wasm32-unknown-unknown"]
        .iter()
        .any(|name| env::var_os(name).is_some());
    let clang = Command::new("clang").arg("--version").output().is_ok();
    if configured || clang {
        Ok(())
    } else {
        Err(
            "a C compiler that targets WebAssembly is required: install clang, \
             or point CC_wasm32_unknown_unknown at one"
                .into(),
        )
    }
}

#[cfg(feature = "relay")]
fn relay(port: u16) -> Result {
    use iroh_relay::server::{RelayConfig, Server, ServerConfig};

    tokio::runtime::Runtime::new()?.block_on(async {
        let mut config = ServerConfig::default();
        config.relay = Some(RelayConfig::new((std::net::Ipv4Addr::LOCALHOST, port)));
        let server = Server::spawn(config).await?;
        println!("relay listening on http://localhost:{port}");
        tokio::signal::ctrl_c().await?;
        server.shutdown().await?;
        Ok(())
    })
}
