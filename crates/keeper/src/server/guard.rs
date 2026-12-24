//! Decides who is asking, from headers that browsers do not let pages change.

use std::{collections::HashSet, time::Duration};

use bytes::Bytes;
use http_body_util::{BodyExt, Limited};
use hyper::{
    HeaderMap, Request, Response, StatusCode,
    body::Incoming,
    header::{self, HeaderName, HeaderValue},
};
use serde::de::DeserializeOwned;
use tokio::time::timeout;
use url::Url;

use super::{Reply, full, refuse};
use crate::pumas::LOOPBACK_HOSTS;

const BODY_TIMEOUT: Duration = Duration::from_secs(30);
/// Enough for a link and a title.
const MAX_ORDER: usize = 64 * 1024;

/// Reads the origin of a website as a person wrote it, exactly as browsers send it.
pub fn origin(text: &str) -> Result<String, String> {
    let url = Url::parse(text).map_err(|_| "use a form like https://example.org".to_owned())?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("use a form like https://example.org".into());
    }
    if url.origin().ascii_serialization() != text {
        return Err("leave out everything after the site's name".into());
    }
    Ok(text.to_owned())
}

/// The value of a header, unless it is missing or there are several.
pub fn single<'a>(headers: &'a HeaderMap, name: &HeaderName) -> Option<&'a str> {
    let mut values = headers.get_all(name).iter();
    let value = values.next()?.to_str().ok()?;
    values.next().is_none().then_some(value)
}

/// Stops a website whose name was pointed at this computer.
pub fn host_is_this_computer(headers: &HeaderMap) -> bool {
    let Some(value) = single(headers, &header::HOST) else {
        return false;
    };
    let (host, port) = if let Some(rest) = value.strip_prefix('[') {
        let Some((host, rest)) = rest.split_once(']') else {
            return false;
        };
        (host, rest)
    } else {
        value.split_at(value.find(':').unwrap_or(value.len()))
    };
    let port_is_fine = port.is_empty()
        || port.strip_prefix(':').is_some_and(|digits| {
            (1..=5).contains(&digits.len()) && digits.bytes().all(|b| b.is_ascii_digit())
        });
    // An IPv6 address only counts in brackets, and nothing else does in them.
    let brackets_are_fine = value.starts_with('[') == host.contains(':');
    port_is_fine
        && brackets_are_fine
        && LOOPBACK_HOSTS.contains(&host.to_ascii_lowercase().as_str())
}

/// The website that is asking, if it is one of ours.
pub fn allowed_origin(headers: &HeaderMap, allowed: &HashSet<String>) -> Option<String> {
    let origin = single(headers, &header::ORIGIN)?;
    allowed.get(origin).cloned()
}

/// Whether a request comes from a page of this keeper, or from no page at all.
/// Any website can send requests here; what it cannot do is look like this.
pub fn from_our_own_page(headers: &HeaderMap) -> bool {
    let site = HeaderName::from_static("sec-fetch-site");
    if headers.contains_key(&site) && single(headers, &site) != Some("same-origin") {
        return false;
    }
    if !headers.contains_key(header::ORIGIN) {
        return true;
    }
    let ours = single(headers, &header::HOST).map(|host| format!("http://{host}"));
    ours.is_some() && single(headers, &header::ORIGIN) == ours.as_deref()
}

/// Answers a browser that asks what a website may do here.
pub fn preflight(headers: &HeaderMap) -> Reply {
    let mut reply = Response::new(full(Bytes::new()));
    *reply.status_mut() = StatusCode::NO_CONTENT;
    let answer = reply.headers_mut();
    answer.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, POST"),
    );
    answer.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("Content-Type"),
    );
    answer.insert(
        header::ACCESS_CONTROL_MAX_AGE,
        HeaderValue::from_static("600"),
    );
    let ask = HeaderName::from_static("access-control-request-private-network");
    if single(headers, &ask) == Some("true") {
        let allow = HeaderName::from_static("access-control-allow-private-network");
        answer.insert(allow, HeaderValue::from_static("true"));
    }
    reply
}

/// Lets the website read the answer.
pub fn let_read(reply: &mut Reply, origin: &str) {
    let Ok(origin) = HeaderValue::from_str(origin) else {
        return;
    };
    let headers = reply.headers_mut();
    headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
    headers.insert(header::VARY, HeaderValue::from_static("Origin"));
}

/// Nothing here should be stored or taken for something else.
pub fn protect(headers: &mut HeaderMap) {
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
}

/// Reads a JSON body whose length was told. The content is not looked at.
pub async fn json_body(request: Request<Incoming>, limit: usize) -> Result<Bytes, Box<Reply>> {
    let headers = request.headers();
    let kind = single(headers, &header::CONTENT_TYPE).unwrap_or_default();
    let kind = kind.split(';').next().unwrap_or_default().trim();
    let length = single(headers, &header::CONTENT_LENGTH).unwrap_or_default();
    let digits = !length.is_empty() && length.bytes().all(|b| b.is_ascii_digit());
    if !kind.eq_ignore_ascii_case("application/json") || !digits {
        return Err(Box::new(refuse(
            StatusCode::BAD_REQUEST,
            "invalid_request",
            "Send JSON with its length.",
        )));
    }
    // A number too long to read is also too large.
    if length.parse().is_ok_and(|length: usize| length <= limit) {
        let body = timeout(
            BODY_TIMEOUT,
            Limited::new(request.into_body(), limit).collect(),
        )
        .await;
        if let Ok(Ok(body)) = body {
            return Ok(body.to_bytes());
        }
        return Err(Box::new(refuse(
            StatusCode::BAD_REQUEST,
            "invalid_request",
            "The request ended early.",
        )));
    }
    Err(Box::new(refuse(
        StatusCode::PAYLOAD_TOO_LARGE,
        "request_too_large",
        "The request is too large.",
    )))
}

/// Reads what the keeper itself is asked to do.
pub async fn order<T: DeserializeOwned>(request: Request<Incoming>) -> Result<T, Box<Reply>> {
    let body = json_body(request, MAX_ORDER).await?;
    serde_json::from_slice(&body).map_err(|_| {
        Box::new(refuse(
            StatusCode::BAD_REQUEST,
            "invalid_request",
            "The request could not be read.",
        ))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(pairs: &[(&'static str, &str)]) -> HeaderMap {
        let mut headers = HeaderMap::new();
        for (name, value) in pairs {
            let value = HeaderValue::from_str(value).expect("a valid header");
            headers.append(HeaderName::from_static(name), value);
        }
        headers
    }

    #[test]
    fn recognises_this_computer() {
        for host in [
            "127.0.0.1",
            "127.0.0.1:8317",
            "localhost:1",
            "LOCALHOST",
            "[::1]:8317",
            "[::1]",
        ] {
            assert!(host_is_this_computer(&headers(&[("host", host)])), "{host}");
        }
        for host in [
            "",
            ":8317",
            "example.org",
            "example.org:8317",
            "127.0.0.1.example.org:8317",
            "127.0.0.1:",
            "127.0.0.1:123456",
            "127.0.0.1:80a",
            "127.0.0.1:80:80",
            "::1",
            "[::1",
            "[::1]x",
            "[127.0.0.1]",
            "[localhost]:80",
            "localhost.",
            "127.0.0.2",
            "0.0.0.0",
        ] {
            assert!(
                !host_is_this_computer(&headers(&[("host", host)])),
                "{host}"
            );
        }
        assert!(!host_is_this_computer(&HeaderMap::new()));
        let twice = headers(&[("host", "localhost"), ("host", "localhost")]);
        assert!(!host_is_this_computer(&twice));
    }

    #[test]
    fn only_accepts_whole_origins() {
        for good in ["http://localhost:4173", "https://example.org"] {
            assert_eq!(origin(good).as_deref(), Ok(good));
        }
        for bad in [
            "*",
            "null",
            "https://example.org/",
            "example.org",
            "https://a@b.org",
            "https://EXAMPLE.org",
            "https://example.org:443",
            "file:///tmp",
            "https://",
        ] {
            assert!(origin(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn tells_websites_from_its_own_page() {
        let host = ("host", "127.0.0.1:8317");
        for ours in [
            vec![host],
            vec![host, ("origin", "http://127.0.0.1:8317")],
            vec![
                host,
                ("origin", "http://127.0.0.1:8317"),
                ("sec-fetch-site", "same-origin"),
            ],
        ] {
            assert!(from_our_own_page(&headers(&ours)), "{ours:?}");
        }
        for other in [
            vec![host, ("origin", "https://mrscripty.github.io")],
            vec![host, ("origin", "null")],
            vec![host, ("origin", "http://127.0.0.1:9999")],
            vec![host, ("origin", "http://localhost:8317")],
            vec![host, ("origin", "https://127.0.0.1:8317")],
            vec![host, ("sec-fetch-site", "cross-site")],
            vec![host, ("sec-fetch-site", "same-site")],
            vec![host, ("sec-fetch-site", "none")],
            vec![
                host,
                ("origin", "http://127.0.0.1:8317"),
                ("origin", "http://127.0.0.1:8317"),
            ],
        ] {
            assert!(!from_our_own_page(&headers(&other)), "{other:?}");
        }
    }
}
