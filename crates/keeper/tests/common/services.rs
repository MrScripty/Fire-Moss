//! The public services that members use to find each other, on this computer.

use std::{
    collections::HashMap,
    convert::Infallible,
    net::Ipv4Addr,
    sync::{Arc, Mutex},
};

use fire_moss_keeper::link::Route;
use http_body_util::{BodyExt, Full};
use hyper::{Method, Request, Response, StatusCode, body::Incoming, service::service_fn};
use hyper_util::rt::TokioIo;
use iroh::RelayUrl;
use iroh_relay::server::{RelayConfig, Server, ServerConfig};
use tokio::{net::TcpListener, task::JoinHandle};
use url::Url;

/// Signed records by the address they were left at.
type Records = Arc<Mutex<HashMap<String, Vec<u8>>>>;

pub struct Services {
    pub relay: RelayUrl,
    /// Keeps signed records like `dns.iroh.link`, without looking into them.
    pub lookup: Url,
    _relay: Server,
    serving: JoinHandle<()>,
}

impl Services {
    pub async fn start() -> Self {
        let mut config = ServerConfig::default();
        config.relay = Some(RelayConfig::new((Ipv4Addr::LOCALHOST, 0)));
        let server = Server::spawn(config).await.expect("a relay starts");
        let relay = server.http_addr().expect("the relay has an address");

        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await;
        let listener = listener.expect("a free port");
        let lookup = listener.local_addr().expect("an address");
        let records = Records::default();
        let serving = tokio::spawn(async move {
            while let Ok((stream, _)) = listener.accept().await {
                let records = records.clone();
                let service = service_fn(move |request| answer(records.clone(), request));
                let connection = hyper::server::conn::http1::Builder::new()
                    .serve_connection(TokioIo::new(stream), service);
                tokio::spawn(connection);
            }
        });
        Self {
            relay: format!("http://{relay}/").parse().expect("an address"),
            lookup: format!("http://{lookup}/pkarr").parse().expect("one"),
            _relay: server,
            serving,
        }
    }

    pub fn route(&self) -> Route {
        Route {
            relay: Some(self.relay.clone()),
            isolated: false,
        }
    }
}

impl Drop for Services {
    fn drop(&mut self) {
        self.serving.abort();
    }
}

async fn answer(
    records: Records,
    request: Request<Incoming>,
) -> Result<Response<Full<bytes::Bytes>>, Infallible> {
    let at = request.uri().path().to_owned();
    let found = if request.method() == Method::PUT {
        let record = request.into_body().collect().await;
        let record = record.expect("a whole record").to_bytes().to_vec();
        records.lock().expect("records").insert(at, record);
        Some(Vec::new())
    } else {
        records.lock().expect("records").get(&at).cloned()
    };
    let mut answer = Response::new(Full::default());
    match found {
        Some(record) => *answer.body_mut() = Full::from(record),
        None => *answer.status_mut() = StatusCode::NOT_FOUND,
    }
    Ok(answer)
}
