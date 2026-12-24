//! Talks to the keeper as browsers do, and as websites with bad intentions do.
//! The part about Pumas follows `web/tests/pumas_bridge_test.py`.

mod common;

use std::{
    collections::BTreeMap,
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use common::{Member, until};
use fire_moss_keeper::{
    autostart::Autostart,
    keeper::Keeper,
    link,
    pumas::{Endpoint, Pumas},
    server::{Context, PUBLISHED_ORIGIN, listen, serve},
};
use serde_json::{Value, json};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    sync::Notify,
    task::JoinHandle,
};

const SITE: &str = PUBLISHED_ORIGIN;

type Headers = BTreeMap<String, String>;

/// Reads a request or an answer up to its body.
async fn head(stream: &mut (impl AsyncBufReadExt + Unpin)) -> (String, Headers) {
    let mut first = String::new();
    stream.read_line(&mut first).await.expect("a first line");
    let mut headers = Headers::new();
    loop {
        let mut line = String::new();
        stream.read_line(&mut line).await.expect("a header");
        let Some((name, value)) = line.trim_end().split_once(": ") else {
            return (first.trim_end().to_owned(), headers);
        };
        headers.insert(name.to_lowercase(), value.to_owned());
    }
}

struct FakePumas {
    port: u16,
    seen: Mutex<Vec<Headers>>,
    gate: Notify,
    hung_up: AtomicBool,
}

impl FakePumas {
    async fn start() -> Arc<Self> {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("a port");
        let pumas = Arc::new(Self {
            port: listener.local_addr().expect("an address").port(),
            seen: Mutex::default(),
            gate: Notify::new(),
            hung_up: AtomicBool::new(false),
        });
        let serving = pumas.clone();
        tokio::spawn(async move {
            while let Ok((stream, _)) = listener.accept().await {
                tokio::spawn(serving.clone().answer(stream));
            }
        });
        pumas
    }

    async fn answer(self: Arc<Self>, stream: TcpStream) {
        let mut stream = BufReader::new(stream);
        let (first, headers) = head(&mut stream).await;
        let length = headers
            .get("content-length")
            .map_or(0, |length| length.parse::<usize>().expect("a length"));
        let mut body = vec![0; length];
        stream.read_exact(&mut body).await.expect("a body");
        let path = first.split(' ').nth(1).expect("a path").to_owned();
        if path == "/.well-known/pumas" {
            let endpoint = format!("http://127.0.0.1:{}", self.port);
            let found = json!({
                "endpoint": endpoint,
                "service_generation": "service-1",
                "instance": { "generation": "instance-1" },
            });
            reply(&mut stream, "200 OK", &found.to_string()).await;
            return;
        }
        self.seen.lock().expect("seen").push(headers);
        match path.as_str() {
            "/v1/models" => reply(&mut stream, "200 OK", r#"{"data":[]}"#).await,
            "/v1/model-operations" => {
                let refusal = r#"{"error":{"code":"x","message":"no"}}"#;
                reply(&mut stream, "400 Bad Request", refusal).await;
            }
            _ => {
                let head = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\
                            Set-Cookie: secret=1\r\nConnection: close\r\n\r\n";
                let mut start = head.as_bytes().to_vec();
                start.extend([b"data: ", body.as_slice(), b"\n\n"].concat());
                stream.write_all(&start).await.expect("writes");
                let mut nothing = [0; 1];
                tokio::select! {
                    () = self.gate.notified() => {
                        stream.write_all(b"data: [DONE]\n\n").await.expect("writes");
                    }
                    // Ends when the other side does.
                    _ = stream.read(&mut nothing) => self.hung_up.store(true, Ordering::SeqCst),
                }
            }
        }
    }
}

async fn reply(stream: &mut BufReader<TcpStream>, status: &str, body: &str) {
    let length = body.len();
    let text = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {length}\r\n\r\n{body}"
    );
    stream.write_all(text.as_bytes()).await.expect("writes");
}

struct Running {
    port: u16,
    keeper: Arc<Keeper>,
    context: Arc<Context>,
    task: JoinHandle<()>,
}

struct Reply {
    status: u16,
    headers: Headers,
    body: String,
}

impl Reply {
    fn json(&self) -> Value {
        serde_json::from_str(&self.body).unwrap_or_else(|_| panic!("not JSON: {}", self.body))
    }

    fn code(&self) -> String {
        self.json()["error"]["code"]
            .as_str()
            .unwrap_or_default()
            .to_owned()
    }
}

impl Running {
    async fn start(folder: &Path, pumas_port: u16) -> Self {
        let keeper = Keeper::open(folder).await.expect("opens");
        let endpoint = Endpoint::parse(&format!("http://127.0.0.1:{pumas_port}"));
        let autostart = Autostart::at(folder.join("autostart"), vec!["keeper".into()]);
        let context = Arc::new(Context::new(
            keeper.clone(),
            Pumas::at(endpoint.expect("an endpoint")),
            [SITE.to_owned()],
            cfg!(unix).then_some(autostart),
        ));
        let listener = listen(0).await.expect("a port");
        let port = listener.local_addr().expect("an address").port();
        let task = tokio::spawn(serve(listener, context.clone()));
        Self {
            port,
            keeper,
            context,
            task,
        }
    }

    async fn open(
        &self,
        method: &str,
        path: &str,
        headers: &[(&str, &str)],
        body: Option<&str>,
    ) -> BufReader<TcpStream> {
        let mut request = format!("{method} {path} HTTP/1.1\r\n");
        let has = |wanted: &str| headers.iter().any(|(name, _)| *name == wanted);
        if !has("Host") {
            request += &format!("Host: 127.0.0.1:{}\r\n", self.port);
        }
        for (name, value) in headers {
            request += &format!("{name}: {value}\r\n");
        }
        if let Some(body) = body
            && !has("Content-Length")
        {
            request += &format!("Content-Length: {}\r\n", body.len());
        }
        request += "\r\n";
        request += body.unwrap_or_default();
        let stream = TcpStream::connect(("127.0.0.1", self.port)).await;
        let mut stream = BufReader::new(stream.expect("connects"));
        stream.write_all(request.as_bytes()).await.expect("sends");
        stream
    }

    async fn ask(
        &self,
        method: &str,
        path: &str,
        headers: &[(&str, &str)],
        body: Option<&str>,
    ) -> Reply {
        let mut stream = self.open(method, path, headers, body).await;
        let (first, headers) = head(&mut stream).await;
        let mut body = Vec::new();
        stream.read_to_end(&mut body).await.expect("a body");
        Reply {
            status: first
                .split(' ')
                .nth(1)
                .expect(&first)
                .parse()
                .expect("a number"),
            headers,
            body: String::from_utf8_lossy(&body).into_owned(),
        }
    }

    /// As the website does.
    async fn site(&self, method: &str, path: &str, body: Option<&Value>) -> Reply {
        let json = ("Content-Type", "application/json");
        let body = body.map(Value::to_string);
        let headers = &[("Origin", SITE), json][..if body.is_some() { 2 } else { 1 }];
        self.ask(method, path, headers, body.as_deref()).await
    }

    /// As the keeper's own page does.
    async fn page(&self, method: &str, path: &str, body: Option<&Value>) -> Reply {
        let key = format!("Bearer {}", self.keeper.settings().key);
        let origin = format!("http://127.0.0.1:{}", self.port);
        let headers = [
            ("Authorization", key.as_str()),
            ("Origin", &origin),
            ("Sec-Fetch-Site", "same-origin"),
            ("Content-Type", "application/json"),
        ];
        let body = body.map(Value::to_string);
        self.ask(method, path, &headers, body.as_deref()).await
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        self.task.abort();
    }
}

async fn both() -> (tempfile::TempDir, Arc<FakePumas>, Running) {
    let folder = tempfile::tempdir().expect("folder");
    let pumas = FakePumas::start().await;
    let running = Running::start(folder.path(), pumas.port).await;
    (folder, pumas, running)
}

// Pumas

#[tokio::test(flavor = "multi_thread")]
async fn passes_the_site_on_without_its_origin() {
    let (_folder, pumas, keeper) = both().await;
    let reply = keeper.site("GET", "/v1/models", None).await;
    assert_eq!((reply.status, reply.body.as_str()), (200, r#"{"data":[]}"#));
    assert_eq!(reply.headers["access-control-allow-origin"], SITE);
    assert_eq!(reply.headers["vary"], "Origin");
    assert_eq!(reply.headers["cache-control"], "no-store");
    let seen = pumas.seen.lock().expect("seen").clone();
    assert_eq!(seen.len(), 1);
    assert!(!seen[0].contains_key("origin"));
    assert_eq!(seen[0]["pumas-instance-generation"], "instance-1");
    assert_eq!(seen[0]["pumas-service-generation"], "service-1");
}

#[tokio::test(flavor = "multi_thread")]
async fn refuses_every_other_website_everywhere() {
    let (_folder, pumas, keeper) = both().await;
    let lookalike = format!("{SITE}.example.org");
    let other = format!("example.org:{}", keeper.port);
    let longer = format!("127.0.0.1.example.org:{}", keeper.port);
    for path in ["/v1/models", "/keeper", "/keeper/requests/x"] {
        for origin in ["https://example.org", "null", &lookalike] {
            let reply = keeper.ask("GET", path, &[("Origin", origin)], None).await;
            assert_eq!(
                (reply.status, reply.code().as_str()),
                (403, "origin_not_allowed")
            );
            assert!(!reply.headers.contains_key("access-control-allow-origin"));
        }
        let none = keeper.ask("GET", path, &[], None).await;
        assert_eq!(none.status, 403);
    }
    // A name that was pointed at this computer, for all of the server.
    for path in ["/v1/models", "/keeper", "/api/state", "/", "/keeper.js"] {
        for host in [&other, &longer] {
            let headers = [("Host", host.as_str()), ("Origin", SITE)];
            let reply = keeper.ask("GET", path, &headers, None).await;
            assert_eq!(
                (reply.status, reply.code().as_str()),
                (403, "host_not_allowed")
            );
        }
    }
    assert!(pumas.seen.lock().expect("seen").is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn offers_only_a_few_routes() {
    let (_folder, pumas, keeper) = both().await;
    for (method, path) in [
        ("GET", "/rpc"),
        ("GET", "/v1/models?x=1"),
        ("GET", "/v1/../rpc"),
        ("POST", "/v1/models"),
        ("GET", "/v1/chat/completions"),
        ("DELETE", "/v1/models"),
        ("GET", "/keeper/boards"),
        ("GET", "/keeperx"),
    ] {
        let body = (method == "POST").then(|| json!({}));
        let reply = keeper.site(method, path, body.as_ref()).await;
        assert_eq!(
            (reply.status, reply.code().as_str()),
            (404, "not_offered"),
            "{path}"
        );
    }
    assert!(pumas.seen.lock().expect("seen").is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn limits_what_can_be_sent() {
    let (_folder, pumas, keeper) = both().await;
    let url = "/v1/chat/completions";
    let (site, json) = (("Origin", SITE), ("Content-Type", "application/json"));
    let text = [site, ("Content-Type", "text/plain")];
    assert_eq!(keeper.ask("POST", url, &text, Some("{}")).await.status, 400);
    let missing = keeper.ask("POST", url, &[site, json], None).await;
    assert_eq!(missing.status, 400);
    for length in ["1073741824", "99999999999999999999999999"] {
        let large = [site, json, ("Content-Length", length)];
        // The server may refuse the number itself, before this gets to see it.
        let status = keeper.ask("POST", url, &large, None).await.status;
        assert!(matches!(status, 400 | 413), "{status}");
    }
    let large = [site, json, ("Content-Length", "1073741824")];
    assert_eq!(keeper.ask("POST", url, &large, None).await.status, 413);
    assert!(pumas.seen.lock().expect("seen").is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn answers_the_browsers_questions() {
    let (_folder, _pumas, keeper) = both().await;
    let asked = [
        ("Origin", SITE),
        ("Access-Control-Request-Method", "POST"),
        ("Access-Control-Request-Private-Network", "true"),
    ];
    for path in ["/v1/chat/completions", "/keeper/boards"] {
        let reply = keeper.ask("OPTIONS", path, &asked, None).await;
        assert_eq!(reply.status, 204);
        assert_eq!(
            reply.headers["access-control-allow-private-network"],
            "true"
        );
        assert_eq!(
            reply.headers["access-control-allow-headers"],
            "Content-Type"
        );
        assert_eq!(reply.headers["access-control-allow-origin"], SITE);
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn passes_failures_on() {
    let (_folder, _pumas, keeper) = both().await;
    let reply = keeper
        .site("POST", "/v1/model-operations", Some(&json!({})))
        .await;
    assert_eq!(reply.status, 400);
    assert_eq!(reply.json()["error"]["message"], "no");
}

#[tokio::test(flavor = "multi_thread")]
async fn streams_text_before_it_is_finished() {
    let (_folder, pumas, keeper) = both().await;
    let headers = [("Origin", SITE), ("Content-Type", "application/json")];
    let url = "/v1/chat/completions";
    let mut stream = keeper.open("POST", url, &headers, Some(r#"{"a":1}"#)).await;
    let (first, headers) = head(&mut stream).await;
    assert_eq!(first, "HTTP/1.1 200 OK");
    assert_eq!(headers["content-type"], "text/event-stream");
    assert!(!headers.contains_key("set-cookie"));
    let mut start = Vec::new();
    while !start.ends_with(b"{\"a\":1}\n") {
        start.push(stream.read_u8().await.expect("the start of the text"));
    }
    pumas.gate.notify_one();
    let mut rest = Vec::new();
    stream.read_to_end(&mut rest).await.expect("the rest");
    assert!(String::from_utf8_lossy(&rest).contains("[DONE]"));
}

#[tokio::test(flavor = "multi_thread")]
async fn hangs_up_on_pumas_when_the_page_does() {
    let (_folder, pumas, keeper) = both().await;
    let headers = [("Origin", SITE), ("Content-Type", "application/json")];
    let url = "/v1/chat/completions";
    let mut stream = keeper.open("POST", url, &headers, Some("{}")).await;
    head(&mut stream).await;
    assert!(!pumas.hung_up.load(Ordering::SeqCst));
    drop(stream);
    until("Pumas notices", async || {
        pumas.hung_up.load(Ordering::SeqCst).then_some(())
    })
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn serves_only_so_many_at_once() {
    let (_folder, pumas, keeper) = both().await;
    let headers = [("Origin", SITE), ("Content-Type", "application/json")];
    let mut streams = Vec::new();
    for _ in 0..8 {
        let url = "/v1/chat/completions";
        let mut stream = keeper.open("POST", url, &headers, Some("{}")).await;
        head(&mut stream).await;
        streams.push(stream);
    }
    let reply = keeper.site("GET", "/v1/models", None).await;
    assert_eq!((reply.status, reply.code().as_str()), (503, "busy"));
    assert_eq!(keeper.site("GET", "/keeper", None).await.status, 200);
    streams.clear();
    until("there is room again", async || {
        (keeper.site("GET", "/v1/models", None).await.status == 200).then_some(())
    })
    .await;
    assert_eq!(pumas.seen.lock().expect("seen").len(), 9);
}

#[tokio::test(flavor = "multi_thread")]
async fn says_when_pumas_is_not_running_or_turned_off() {
    let folder = tempfile::tempdir().expect("folder");
    let keeper = Running::start(folder.path(), 1).await;
    let reply = keeper.site("GET", "/v1/models", None).await;
    assert_eq!(
        (reply.status, reply.code().as_str()),
        (503, "pumas_not_running")
    );
    assert!(reply.body.contains("not running"));
    let off = json!({ "pumas": false });
    assert_eq!(
        keeper
            .page("POST", "/api/settings", Some(&off))
            .await
            .status,
        200
    );
    let reply = keeper.site("GET", "/v1/models", None).await;
    assert_eq!(
        (reply.status, reply.code().as_str()),
        (503, "pumas_turned_off")
    );
}

// The control page

#[tokio::test(flavor = "multi_thread")]
async fn only_its_own_page_with_the_key_controls_the_keeper() {
    let (_folder, _pumas, keeper) = both().await;
    let page = keeper.ask("GET", "/", &[], None).await;
    assert_eq!(page.status, 200);
    assert!(page.headers["content-security-policy"].contains("frame-ancestors 'none'"));
    assert!(!page.headers.contains_key("access-control-allow-origin"));
    assert_eq!(keeper.page("GET", "/api/state", None).await.status, 200);

    let key = format!("Bearer {}", keeper.keeper.settings().key);
    let key = ("Authorization", key.as_str());
    let json = ("Content-Type", "application/json");
    let add = ("POST", "/api/boards", Some(r#"{"link":"x"}"#));
    for (method, path, body) in [("GET", "/api/state", None), add] {
        // The key alone does not let another website in.
        for foreign in [
            ("Origin", SITE),
            ("Origin", "http://127.0.0.1:1"),
            ("Origin", "null"),
            ("Sec-Fetch-Site", "cross-site"),
        ] {
            let reply = keeper.ask(method, path, &[key, json, foreign], body).await;
            assert_eq!(
                (reply.status, reply.code().as_str()),
                (403, "origin_not_allowed")
            );
            assert!(!reply.headers.contains_key("access-control-allow-origin"));
        }
        for wrong in ["", "Bearer ", "Bearer x", "Basic x"] {
            let headers = [("Authorization", wrong), json];
            assert_eq!(keeper.ask(method, path, &headers, body).await.status, 401);
        }
        assert_eq!(keeper.ask(method, path, &[json], body).await.status, 401);
    }
    // Forms can send this from anywhere, without asking first.
    let form = [key, ("Content-Type", "text/plain")];
    let reply = keeper.ask("POST", "/api/boards", &form, add.2).await;
    assert_eq!(reply.status, 400);
    assert!(keeper.keeper.list().await.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_code_lets_one_browser_in_once() {
    let (_folder, _pumas, keeper) = both().await;
    let code = json!({ "code": keeper.context.new_code() });
    let first = keeper.page("POST", "/api/session", Some(&code)).await;
    assert_eq!(first.json()["key"], keeper.keeper.settings().key.as_str());
    let again = keeper.page("POST", "/api/session", Some(&code)).await;
    assert_eq!((again.status, again.code().as_str()), (401, "code_used"));
    let code = json!({ "code": keeper.context.new_code() });
    let foreign = [("Origin", SITE), ("Content-Type", "application/json")];
    let reply = keeper
        .ask("POST", "/api/session", &foreign, Some(&code.to_string()))
        .await;
    assert_eq!(reply.status, 403);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_page_can_do_what_it_shows() {
    let (folder, pumas, keeper) = both().await;
    let ana = Member::start_board().await;
    ana.set_title("On the page");
    let id = keeper.keeper.add(&ana.link(), "").await.expect("adds").id;
    let board = until("the board is there", async || {
        let state = keeper.page("GET", "/api/state", None).await;
        let board = state.json()["boards"][0].clone();
        (board["title"] == "On the page").then_some((state, board))
    })
    .await;
    let (state, board) = board;
    assert_eq!(board["id"], id.as_str());
    let at = format!("127.0.0.1:{}", pumas.port);
    assert_eq!(state.json()["pumas"], json!({ "allowed": true, "at": at }));
    // Links open boards, so they are only told one by one.
    assert!(!state.body.contains("#board=") && !state.body.contains("peers"));

    let nothing = json!({});
    let path = format!("/api/boards/{id}");
    let link = keeper
        .page("POST", &format!("{path}/link"), Some(&nothing))
        .await;
    let link = link.json()["link"].as_str().expect("a link").to_owned();
    assert!(
        link.starts_with(&format!("{SITE}/Fire-Moss/#board=")),
        "{link}"
    );

    let settings = json!({ "name": "  Attic  ", "storage_limit": 2_000_000_000_u64 });
    assert_eq!(
        keeper
            .page("POST", "/api/settings", Some(&settings))
            .await
            .status,
        200
    );
    let too_small = json!({ "storage_limit": 5 });
    let reply = keeper.page("POST", "/api/settings", Some(&too_small)).await;
    assert_eq!(
        (reply.status, reply.code().as_str()),
        (400, "invalid_value")
    );
    if cfg!(unix) {
        for on in [true, false] {
            let order = json!({ "autostart": on });
            assert_eq!(
                keeper
                    .page("POST", "/api/settings", Some(&order))
                    .await
                    .status,
                200
            );
            assert_eq!(folder.path().join("autostart").exists(), on);
        }
    }
    let state = keeper.page("GET", "/api/state", None).await.json();
    assert_eq!(state["name"], "Attic");
    assert_eq!(state["storage"]["limit"], 2_000_000_000_u64);

    let delete = keeper
        .page("POST", &format!("{path}/delete"), Some(&nothing))
        .await;
    assert_eq!((delete.status, delete.code().as_str()), (409, "still_kept"));
    let stop = json!({ "delete": true });
    let stopped = keeper
        .page("POST", &format!("{path}/stop"), Some(&stop))
        .await;
    assert_eq!(stopped.status, 200);
    let state = keeper.page("GET", "/api/state", None).await.json();
    assert_eq!(state["boards"], json!([]));
    let gone = keeper
        .page("POST", &format!("{path}/link"), Some(&nothing))
        .await;
    assert_eq!(gone.status, 404);
    for bad in ["not a link", ""] {
        let order = json!({ "link": bad });
        let reply = keeper.page("POST", "/api/boards", Some(&order)).await;
        assert_eq!((reply.status, reply.code().as_str()), (400, "invalid_link"));
    }
    ana.leave().await;
}

// Handing over boards

#[tokio::test(flavor = "multi_thread")]
async fn a_website_can_only_add_boards_after_the_person_agreed() {
    let (_folder, _pumas, keeper) = both().await;
    let hello = keeper.site("GET", "/keeper", None).await.json();
    assert_eq!(hello["app"], "fire-moss-keeper");

    let link = |member: &Member| {
        let link = member.link();
        link::compose(&link.page, &link.invite)
    };
    let (one, two) = (Member::start_board().await, Member::start_board().await);
    let order = json!({ "link": link(&one), "title": "One", "relay": null, "token": null });
    let asked = keeper.site("POST", "/keeper/boards", Some(&order)).await;
    assert_eq!(
        (asked.status, &asked.json()["state"]),
        (202, &json!("asked"))
    );
    let request = asked.json()["request"]
        .as_str()
        .expect("a ticket")
        .to_owned();
    let hear = format!("/keeper/requests/{request}");
    assert_eq!(
        keeper.site("GET", &hear, None).await.json(),
        json!({ "state": "asked" })
    );
    assert!(
        keeper.keeper.list().await.is_empty(),
        "nothing happens before that"
    );

    let state = keeper.page("GET", "/api/state", None).await;
    assert!(
        !state.body.contains(&request),
        "the ticket is the website's"
    );
    let ask = &state.json()["asks"][0];
    assert_eq!(
        (&ask["origin"], &ask["title"]),
        (&json!(SITE), &json!("One"))
    );
    let answer = format!("/api/asks/{}", ask["id"].as_str().expect("an id"));
    // The website cannot agree in place of the person.
    let agree = json!({ "agree": true });
    assert_eq!(keeper.site("POST", &answer, Some(&agree)).await.status, 403);
    assert_eq!(keeper.page("POST", &answer, Some(&agree)).await.status, 200);
    let heard = keeper.site("GET", &hear, None).await.json();
    assert_eq!(heard["state"], "kept");
    let token = heard["token"].as_str().expect("a token").to_owned();
    assert_eq!(
        keeper.site("GET", &hear, None).await.json()["token"],
        Value::Null
    );
    assert_eq!(keeper.keeper.list().await.len(), 1);

    let order = json!({ "link": link(&two), "token": token });
    let kept = keeper.site("POST", "/keeper/boards", Some(&order)).await;
    assert_eq!((kept.status, &kept.json()["state"]), (200, &json!("kept")));
    let wrong = json!({ "link": link(&two), "token": "guess" });
    let asked = keeper.site("POST", "/keeper/boards", Some(&wrong)).await;
    assert_eq!(asked.status, 202);
    let forget = json!({ "origin": SITE });
    assert_eq!(
        keeper
            .page("POST", "/api/sites/forget", Some(&forget))
            .await
            .status,
        200
    );
    assert_eq!(
        keeper
            .site("POST", "/keeper/boards", Some(&order))
            .await
            .status,
        202
    );
    keeper.keeper.close().await;
    one.leave().await;
    two.leave().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn refusals_and_floods_of_questions_change_nothing() {
    let (_folder, _pumas, keeper) = both().await;
    let page = "https://mrscripty.github.io/Fire-Moss/"
        .parse()
        .expect("an address");
    let link = |page: &link::Link| link::compose(&page.page, &page.invite);
    let make = || {
        let secret = fire_moss_net::RoomSecret::generate();
        let invite = fire_moss_net::Invite::new(secret, []);
        link::compose(&page, &invite)
    };
    let foreign = link::Link::parse(&make().replace(SITE, "https://example.org"));
    for bad in [link(&foreign.expect("reads")), "nonsense".into()] {
        let order = json!({ "link": bad });
        let reply = keeper.site("POST", "/keeper/boards", Some(&order)).await;
        assert_eq!((reply.status, reply.code().as_str()), (400, "invalid_link"));
    }
    let same = json!({ "link": make() });
    let mut requests = Vec::new();
    for _ in 0..3 {
        let reply = keeper.site("POST", "/keeper/boards", Some(&same)).await;
        assert_eq!(reply.status, 202);
        requests.push(
            reply.json()["request"]
                .as_str()
                .expect("a ticket")
                .to_owned(),
        );
    }
    assert_eq!(
        keeper.keeper.asks().len(),
        1,
        "asking again is one question"
    );
    for _ in 0..4 {
        let order = json!({ "link": make() });
        assert_eq!(
            keeper
                .site("POST", "/keeper/boards", Some(&order))
                .await
                .status,
            202
        );
    }
    let order = json!({ "link": make() });
    let reply = keeper.site("POST", "/keeper/boards", Some(&order)).await;
    assert_eq!(
        (reply.status, reply.code().as_str()),
        (429, "too_many_requests")
    );

    let ask = keeper.keeper.asks().remove(0).id;
    let no = json!({ "agree": false });
    let path = format!("/api/asks/{ask}");
    assert_eq!(keeper.page("POST", &path, Some(&no)).await.status, 200);
    let heard = keeper
        .site("GET", &format!("/keeper/requests/{}", requests[2]), None)
        .await;
    assert_eq!(heard.json(), json!({ "state": "refused" }));
    let unknown = keeper.site("GET", "/keeper/requests/x", None).await;
    assert_eq!(
        (unknown.status, unknown.code().as_str()),
        (404, "unknown_request")
    );
    assert!(keeper.keeper.list().await.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn slow_visitors_do_not_keep_others_out() {
    let (_folder, _pumas, keeper) = both().await;
    let mut idle = Vec::new();
    for _ in 0..40 {
        idle.push(
            TcpStream::connect(("127.0.0.1", keeper.port))
                .await
                .expect("connects"),
        );
    }
    let reply = keeper.site("GET", "/keeper", None);
    let reply = tokio::time::timeout(Duration::from_secs(5), reply).await;
    assert_eq!(reply.expect("answers").status, 200);
}
