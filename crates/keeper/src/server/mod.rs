//! The address on this computer that browsers talk to.
//!
//! Three kinds of callers share it, and each has its own rules:
//! - `bridge`: the Fire Moss website, for Pumas Library
//! - `handover`: the Fire Moss website, to have a board kept
//! - `control`: the keeper's own page, and the command line
//!
//! Every other website, and every name that was pointed at this computer, is
//! turned away before anything else happens. See `docs/decisions/0005`.

mod bridge;
mod control;
mod guard;
mod handover;

use std::{
    collections::HashSet, convert::Infallible, io, net::Ipv4Addr, sync::Arc, time::Duration,
};

use bytes::Bytes;
use http_body_util::{BodyExt, Full, combinators::BoxBody};
use hyper::{
    Method, Request, Response, StatusCode,
    body::Incoming,
    header::{self, HeaderValue},
    service::service_fn,
};
use hyper_util::rt::{TokioIo, TokioTimer};
use serde_json::{Value, json};
use tokio::{net::TcpListener, sync::Semaphore, task::JoinSet, time::sleep};
use tracing::{debug, warn};

use crate::{autostart::Autostart, keeper::Keeper, pumas::Pumas};
pub use guard::origin;

pub const DEFAULT_PORT: u16 = 8317;
/// The published website.
pub const PUBLISHED_ORIGIN: &str = "https://mrscripty.github.io";
const MAX_CONNECTIONS: usize = 64;
const HEAD_TIMEOUT: Duration = Duration::from_secs(30);

type BoxError = Box<dyn std::error::Error + Send + Sync>;
type Reply = Response<BoxBody<Bytes, BoxError>>;

pub struct Context {
    pub keeper: Arc<Keeper>,
    pub pumas: Pumas,
    /// Websites that may use this, spelled exactly as browsers do.
    pub origins: HashSet<String>,
    pub autostart: Option<Autostart>,
    codes: control::Codes,
    /// How many requests Pumas gets at once.
    slots: Arc<Semaphore>,
}

impl Context {
    pub fn new(
        keeper: Arc<Keeper>,
        pumas: Pumas,
        origins: impl IntoIterator<Item = String>,
        autostart: Option<Autostart>,
    ) -> Self {
        Self {
            keeper,
            pumas,
            origins: origins.into_iter().collect(),
            autostart,
            codes: control::Codes::default(),
            slots: Arc::new(Semaphore::new(bridge::MAX_AT_ONCE)),
        }
    }

    /// A word that lets a browser in once. It goes into the address of the
    /// control page, where the lasting key must not be seen.
    pub fn new_code(&self) -> String {
        self.codes.create()
    }
}

/// Listens on this computer only.
pub async fn listen(port: u16) -> io::Result<TcpListener> {
    TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await
}

/// Answers until it is dropped.
pub async fn serve(listener: TcpListener, context: Arc<Context>) {
    let slots = Arc::new(Semaphore::new(MAX_CONNECTIONS));
    let mut connections = JoinSet::new();
    loop {
        while connections.try_join_next().is_some() {}
        let slot = slots.clone().acquire_owned().await;
        let slot = slot.expect("the semaphore is never closed");
        let stream = match listener.accept().await {
            Ok((stream, _)) => stream,
            Err(err) => {
                // Usually too many open files, which passes.
                warn!("could not accept a connection: {err}");
                sleep(Duration::from_secs(1)).await;
                continue;
            }
        };
        let context = context.clone();
        connections.spawn(async move {
            let service = service_fn(|request| {
                let context = context.clone();
                async move { Ok::<_, Infallible>(answer(&context, request).await) }
            });
            let served = hyper::server::conn::http1::Builder::new()
                .timer(TokioTimer::new())
                .header_read_timeout(HEAD_TIMEOUT)
                // Each answer ends with the connection, so a page that hangs up is noticed.
                .keep_alive(false)
                .serve_connection(TokioIo::new(stream), service);
            if let Err(err) = served.await {
                debug!("a connection ended early: {err}");
            }
            drop(slot);
        });
    }
}

async fn answer(context: &Context, request: Request<Incoming>) -> Reply {
    if !guard::host_is_this_computer(request.headers()) {
        return refuse(
            StatusCode::FORBIDDEN,
            "host_not_allowed",
            "Use the address http://127.0.0.1.",
        );
    }
    let target = request
        .uri()
        .path_and_query()
        .map_or(String::new(), |target| target.as_str().to_owned());
    if target.starts_with("/api/") {
        return control::api(context, request, &target).await;
    }
    if request.method() == Method::GET
        && let Some(page) = control::page(&target)
    {
        return page;
    }
    let Some(origin) = guard::allowed_origin(request.headers(), &context.origins) else {
        return refuse(
            StatusCode::FORBIDDEN,
            "origin_not_allowed",
            "Only the Fire Moss website may use this.",
        );
    };
    let mut reply = if request.method() == Method::OPTIONS {
        guard::preflight(request.headers())
    } else if target == "/keeper" || target.starts_with("/keeper/") {
        handover::answer(context, request, &target, &origin).await
    } else {
        bridge::answer(context, request, &target).await
    };
    guard::let_read(&mut reply, &origin);
    reply
}

fn full(body: impl Into<Bytes>) -> BoxBody<Bytes, BoxError> {
    Full::new(body.into())
        .map_err(|never| match never {})
        .boxed()
}

fn json_reply(status: StatusCode, body: &Value) -> Reply {
    let mut reply = Response::new(full(body.to_string()));
    *reply.status_mut() = status;
    let headers = reply.headers_mut();
    let json = HeaderValue::from_static("application/json");
    headers.insert(header::CONTENT_TYPE, json);
    guard::protect(headers);
    reply
}

fn refuse(status: StatusCode, code: &str, message: &str) -> Reply {
    json_reply(
        status,
        &json!({ "error": { "code": code, "message": message } }),
    )
}
