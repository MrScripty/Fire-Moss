//! Talks to a keeper that is running on this computer, for the command line.

use std::{fs, io, path::Path, time::Duration};

use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::{
    Method, Request,
    header::{AUTHORIZATION, CONTENT_LENGTH, CONTENT_TYPE, HOST},
};
use hyper_util::rt::TokioIo;
use serde_json::{Value, json};
use tokio::{net::TcpStream, time::timeout};

use crate::{folder, settings::Settings};

const FILE: &str = "running.json";
/// Stopping a board waits until all is saved.
const PATIENCE: Duration = Duration::from_secs(60);

/// Leaves a note where the running keeper can be reached.
pub fn announce(folder: &Path, port: u16) -> io::Result<()> {
    let note = json!({ "port": port }).to_string();
    folder::replace(&folder.join(FILE), note.as_bytes())
}

pub struct Local {
    port: u16,
    key: String,
}

impl Local {
    /// Reads the note. Only whoever may read the folder gets the key.
    pub fn find(folder: &Path) -> io::Result<Self> {
        let note: Value = serde_json::from_slice(&fs::read(folder.join(FILE))?)?;
        let port = note.get("port").and_then(Value::as_u64);
        let port = port.and_then(|port| u16::try_from(port).ok());
        Ok(Self {
            port: port.ok_or(io::ErrorKind::InvalidData)?,
            key: Settings::load(folder)?.key,
        })
    }

    /// The address of the control page, which lets one browser in.
    pub async fn page(&self) -> Result<String, String> {
        let answer = self.post("/api/code", &json!({})).await?;
        let code = answer.get("code").and_then(Value::as_str);
        let code = code.ok_or("The keeper gave an answer that could not be read.")?;
        Ok(page(self.port, code))
    }

    pub async fn state(&self) -> Result<Value, String> {
        self.ask(Method::GET, "/api/state", Bytes::new()).await
    }

    pub async fn post(&self, path: &str, body: &Value) -> Result<Value, String> {
        self.ask(Method::POST, path, body.to_string().into()).await
    }

    async fn ask(&self, method: Method, path: &str, body: Bytes) -> Result<Value, String> {
        let request = Request::builder()
            .method(method)
            .uri(path)
            .header(HOST, format!("127.0.0.1:{}", self.port))
            .header(AUTHORIZATION, format!("Bearer {}", self.key))
            .header(CONTENT_TYPE, "application/json")
            .header(CONTENT_LENGTH, body.len())
            .body(Full::new(body))
            .map_err(|err| err.to_string())?;
        let exchange = async {
            let stream = TcpStream::connect(("127.0.0.1", self.port)).await?;
            let io = TokioIo::new(stream);
            let (mut sender, connection) = hyper::client::conn::http1::handshake(io)
                .await
                .map_err(io::Error::other)?;
            let _connection = n0_future::task::AbortOnDropHandle::new(tokio::spawn(async move {
                // How it ended shows in the answer.
                let _ = connection.await;
            }));
            let answer = sender.send_request(request).await;
            let answer = answer.map_err(io::Error::other)?;
            let good = answer.status().is_success();
            let body = answer.into_body().collect().await;
            let body = body.map_err(io::Error::other)?.to_bytes();
            Ok::<_, io::Error>((good, serde_json::from_slice::<Value>(&body)?))
        };
        let (good, answer) = timeout(PATIENCE, exchange)
            .await
            .map_err(|_| "The running keeper does not answer.".to_owned())?
            .map_err(|err| format!("The running keeper could not be reached: {err}"))?;
        if good {
            return Ok(answer);
        }
        let message = answer.pointer("/error/message").and_then(Value::as_str);
        Err(message.unwrap_or("The keeper could not do that.").into())
    }
}

/// The code follows `#`, which browsers do not send anywhere.
pub fn page(port: u16, code: &str) -> String {
    format!("http://127.0.0.1:{port}/#code={code}")
}
