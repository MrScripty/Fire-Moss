//! Finds Pumas Library on this computer, and passes requests to it.
//!
//! Knows nothing of who asks: whoever uses this decides who may.

mod registry;

use std::{
    pin::Pin,
    sync::{Mutex, PoisonError},
    task::{Context, Poll},
    time::Duration,
};

use bytes::Bytes;
use http_body_util::{BodyExt, Full, Limited};
use hyper::{
    Method, Request, Response, StatusCode,
    body::{Body, Frame, Incoming, SizeHint},
    header::{CONTENT_TYPE, HOST, HeaderName, HeaderValue},
};
use hyper_util::rt::TokioIo;
use n0_future::task::AbortOnDropHandle;
use serde_json::Value;
use tokio::{net::TcpStream, time::timeout};
use url::Url;

pub use registry::Registry;

const CONNECT: Duration = Duration::from_secs(5);
const MAX_DESCRIPTION: usize = 64 * 1024;
const INSTANCE: HeaderName = HeaderName::from_static("pumas-instance-generation");
const SERVICE: HeaderName = HeaderName::from_static("pumas-service-generation");

/// The few things that Pumas is asked for. Nothing else is reachable.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Route {
    Models,
    Chat,
    ModelOperations,
    Speech,
}

impl Route {
    const ALL: [Self; 4] = [
        Self::Models,
        Self::Chat,
        Self::ModelOperations,
        Self::Speech,
    ];

    pub fn path(self) -> &'static str {
        match self {
            Self::Models => "/v1/models",
            Self::Chat => "/v1/chat/completions",
            Self::ModelOperations => "/v1/model-operations",
            Self::Speech => "/v1/audio/speech",
        }
    }

    pub fn method(self) -> Method {
        match self {
            Self::Models => Method::GET,
            _ => Method::POST,
        }
    }

    /// Only for an exact match, without a query or another spelling.
    pub fn find(method: &Method, target: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .find(|route| route.path() == target && route.method() == *method)
    }
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum PumasError {
    #[error("Pumas Library is not running. Start it, then try again.")]
    NotRunning,
    #[error("Pumas Library stopped answering.")]
    Unreachable,
}

/// An http address on this computer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Endpoint {
    host: String,
    port: u16,
}

pub const LOOPBACK_HOSTS: [&str; 3] = ["127.0.0.1", "localhost", "::1"];

impl Endpoint {
    pub fn parse(text: &str) -> Option<Self> {
        let url = Url::parse(text).ok()?;
        let host = url.host_str()?.trim_matches(['[', ']']).to_owned();
        let plain = url.scheme() == "http" && url.username().is_empty() && url.password().is_none();
        (plain && LOOPBACK_HOSTS.contains(&host.as_str())).then_some(())?;
        Some(Self {
            host,
            port: url.port().filter(|port| *port != 0)?,
        })
    }
}

impl std::fmt::Display for Endpoint {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self.host.contains(':') {
            true => write!(f, "[{}]:{}", self.host, self.port),
            false => write!(f, "{}:{}", self.host, self.port),
        }
    }
}

/// One run of Pumas. Requests name it, so that they cannot reach another
/// program that took over its port.
#[derive(Debug, Clone)]
struct Run {
    endpoint: Endpoint,
    instance: HeaderValue,
    service: HeaderValue,
}

pub struct Pumas {
    /// Where to look instead of in the registry.
    fixed: Option<Endpoint>,
    registry: Option<Registry>,
    last: Mutex<Option<Endpoint>>,
}

impl Pumas {
    pub fn at(endpoint: Endpoint) -> Self {
        Self {
            fixed: Some(endpoint),
            registry: None,
            last: Mutex::default(),
        }
    }

    /// Looks where Pumas records which libraries are open.
    pub fn registered(registry: Option<Registry>) -> Self {
        Self {
            fixed: None,
            registry,
            last: Mutex::default(),
        }
    }

    fn last(&self) -> std::sync::MutexGuard<'_, Option<Endpoint>> {
        self.last.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Where Pumas is running, if it is.
    pub async fn locate(&self) -> Result<Endpoint, PumasError> {
        Ok(self.find().await?.endpoint)
    }

    /// Looks again each time, because Pumas may have been restarted.
    async fn find(&self) -> Result<Run, PumasError> {
        let last = self.last().clone();
        for endpoint in self.fixed.iter().cloned().chain(last) {
            if let Some(run) = describe(&endpoint).await {
                return Ok(run);
            }
        }
        if let Some(registry) = self.registry.clone() {
            let listed = tokio::task::spawn_blocking(move || registry.endpoints()).await;
            for endpoint in listed.unwrap_or_default() {
                if let Some(run) = describe(&endpoint).await {
                    *self.last() = Some(endpoint);
                    return Ok(run);
                }
            }
        }
        Err(PumasError::NotRunning)
    }

    /// Passes a request on. Dropping the answer, or this before there is one,
    /// hangs up, which makes Pumas stop working on it.
    pub async fn send(
        &self,
        route: Route,
        body: Option<Bytes>,
    ) -> Result<Response<Answer>, PumasError> {
        let run = self.find().await?;
        let mut request = Request::builder()
            .method(route.method())
            .uri(route.path())
            .header(INSTANCE, run.instance)
            .header(SERVICE, run.service);
        if body.is_some() {
            request = request.header(CONTENT_TYPE, "application/json");
        }
        let request = request.body(Full::new(body.unwrap_or_default()));
        let request = request.map_err(|_| PumasError::Unreachable)?;
        ask(&run.endpoint, request)
            .await
            .ok_or(PumasError::Unreachable)
    }
}

/// An answer of Pumas while it arrives.
pub struct Answer {
    body: Incoming,
    /// Closes the connection when the answer is dropped.
    _connection: AbortOnDropHandle<()>,
}

impl Body for Answer {
    type Data = Bytes;
    type Error = hyper::Error;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, hyper::Error>>> {
        Pin::new(&mut self.body).poll_frame(cx)
    }

    fn is_end_stream(&self) -> bool {
        self.body.is_end_stream()
    }

    fn size_hint(&self) -> SizeHint {
        self.body.size_hint()
    }
}

/// Generating can take minutes without a sign of life, so only connecting has a time limit.
async fn ask(endpoint: &Endpoint, mut request: Request<Full<Bytes>>) -> Option<Response<Answer>> {
    let host = HeaderValue::from_str(&endpoint.to_string()).ok()?;
    request.headers_mut().insert(HOST, host);
    let address = (endpoint.host.as_str(), endpoint.port);
    let stream = timeout(CONNECT, TcpStream::connect(address)).await.ok()?;
    let io = TokioIo::new(stream.ok()?);
    let (mut sender, connection) = hyper::client::conn::http1::handshake(io).await.ok()?;
    let connection = AbortOnDropHandle::new(n0_future::task::spawn(async move {
        // How it ended shows in the answer.
        let _ = connection.await;
    }));
    let response = sender.send_request(request).await.ok()?;
    Some(response.map(|body| Answer {
        body,
        _connection: connection,
    }))
}

/// Asks a server whether it is Pumas, and which run of it.
async fn describe(endpoint: &Endpoint) -> Option<Run> {
    let request = Request::get("/.well-known/pumas")
        .body(Full::default())
        .ok()?;
    let read = async {
        let response = ask(endpoint, request).await?;
        if response.status() != StatusCode::OK {
            return None;
        }
        let body = Limited::new(response.into_body(), MAX_DESCRIPTION);
        Some(body.collect().await.ok()?.to_bytes())
    };
    let body = timeout(CONNECT, read).await.ok()??;
    let found: Value = serde_json::from_slice(&body).ok()?;
    let itself = Endpoint::parse(found.get("endpoint")?.as_str()?)?;
    if itself.port != endpoint.port {
        return None;
    }
    Some(Run {
        endpoint: endpoint.clone(),
        instance: generation(found.get("instance")?.get("generation")?)?,
        service: generation(found.get("service_generation")?)?,
    })
}

/// Visible characters that cannot end the header or start a second value.
fn generation(value: &Value) -> Option<HeaderValue> {
    let text = value.as_str()?;
    let safe = |b: u8| b.is_ascii_graphic() && b != b',';
    let fits = (1..=256).contains(&text.len()) && text.bytes().all(safe);
    fits.then(|| HeaderValue::from_str(text).ok()).flatten()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn accepts_only_addresses_on_this_computer() {
        for (text, shown) in [
            ("http://127.0.0.1:8080", "127.0.0.1:8080"),
            ("http://localhost:9/v1", "localhost:9"),
            ("http://[::1]:1234", "[::1]:1234"),
        ] {
            assert_eq!(Endpoint::parse(text).expect(text).to_string(), shown);
        }
        for text in [
            "https://127.0.0.1:8080",
            "http://127.0.0.1",
            "http://127.0.0.1:0",
            "http://example.org:80",
            "http://127.0.0.1.example.org:8080",
            "http://127.0.0.1@example.org:8080",
            "http://example.org@127.0.0.1:8080",
            "127.0.0.1:8080",
            "",
        ] {
            assert_eq!(Endpoint::parse(text), None, "{text}");
        }
    }

    #[test]
    fn accepts_only_harmless_generations() {
        assert!(generation(&json!("instance-1:~!")).is_some());
        let long = "a".repeat(257);
        for value in [
            json!(""),
            json!("a b"),
            json!("a,b"),
            json!("a\r\nEvil: 1"),
            json!("ä"),
            json!(1),
            json!(long),
        ] {
            assert!(generation(&value).is_none(), "{value}");
        }
    }

    #[test]
    fn offers_only_a_few_routes() {
        assert_eq!(Route::find(&Method::GET, "/v1/models"), Some(Route::Models));
        for (method, target) in [
            (Method::GET, "/rpc"),
            (Method::GET, "/v1/models?x=1"),
            (Method::GET, "/v1/models/"),
            (Method::GET, "/v1/../rpc"),
            (Method::GET, "/v1/%6dodels"),
            (Method::POST, "/v1/models"),
            (Method::HEAD, "/v1/models"),
            (Method::GET, "/v1/chat/completions"),
        ] {
            assert_eq!(Route::find(&method, target), None, "{method} {target}");
        }
    }
}
