//! The keeper's own page, and what it can do.
//!
//! The links kept here open boards, so not everyone on this computer may see
//! them. A browser needs the key. It gets it once, for a code that only the
//! program itself gives out, and keeps it where neither other websites nor
//! other programs' pages can read it. The key travels in a header that no
//! other website can send, which also rules out forged requests.

use std::{
    collections::HashMap,
    sync::{Mutex, PoisonError},
    time::{Duration, Instant},
};

use hyper::{
    HeaderMap, Method, Request, Response, StatusCode,
    body::Incoming,
    header::{self, HeaderName, HeaderValue},
};
use serde::Deserialize;
use serde_json::{Value, json};

use super::{Context, Reply, full, guard, handover::failed, json_reply, refuse};
use crate::{
    board::State,
    keeper::{KeeperError, Listed},
    link::Link,
    settings::{same_secret, secret},
};

const CODE_LIFETIME: Duration = Duration::from_secs(10 * 60);
const MAX_CODES: usize = 32;

/// Nothing from elsewhere, no inline code, and no place in anyone's frame.
const POLICY: &str = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; \
     img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; \
     frame-ancestors 'none'";

/// Words that each let one browser in, for a short time.
#[derive(Default)]
pub struct Codes(Mutex<HashMap<String, Instant>>);

impl Codes {
    pub fn create(&self) -> String {
        let mut codes = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let now = Instant::now();
        codes.retain(|_, created| now - *created < CODE_LIFETIME);
        if codes.len() >= MAX_CODES {
            codes.clear();
        }
        let code = secret();
        codes.insert(code.clone(), now);
        code
    }

    fn redeem(&self, code: &str) -> bool {
        let mut codes = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let created = codes.remove(code);
        created.is_some_and(|created| created.elapsed() < CODE_LIFETIME)
    }
}

/// A file of the page.
pub fn page(target: &str) -> Option<Reply> {
    const HTML: &str = "text/html; charset=utf-8";
    const CSS: &str = "text/css; charset=utf-8";
    const JS: &str = "text/javascript; charset=utf-8";
    let (kind, content): (_, &'static [u8]) = match target {
        "/" => (HTML, include_bytes!("../../ui/index.html")),
        "/keeper.css" => (CSS, include_bytes!("../../ui/keeper.css")),
        "/keeper.js" => (JS, include_bytes!("../../ui/keeper.js")),
        // The website's own, so that both look alike.
        "/app.css" => (CSS, include_bytes!("../../../../web/src/app.css")),
        "/instrument-sans.woff2" => (
            "font/woff2",
            include_bytes!("../../ui/instrument-sans.woff2"),
        ),
        "/icon.svg" => (
            "image/svg+xml",
            include_bytes!("../../../../web/public/icon.svg"),
        ),
        _ => return None,
    };
    let mut reply = Response::new(full(content));
    let headers = reply.headers_mut();
    guard::protect(headers);
    for (name, value) in [
        (header::CONTENT_TYPE, kind),
        (header::CONTENT_SECURITY_POLICY, POLICY),
        (header::X_FRAME_OPTIONS, "DENY"),
        (header::REFERRER_POLICY, "no-referrer"),
        (
            HeaderName::from_static("cross-origin-resource-policy"),
            "same-origin",
        ),
        (
            HeaderName::from_static("cross-origin-opener-policy"),
            "same-origin",
        ),
    ] {
        headers.insert(name, HeaderValue::from_static(value));
    }
    Some(reply)
}

pub async fn api(context: &Context, request: Request<Incoming>, target: &str) -> Reply {
    if !guard::from_our_own_page(request.headers()) {
        return refuse(
            StatusCode::FORBIDDEN,
            "origin_not_allowed",
            "Only the keeper's own page may use this.",
        );
    }
    if request.method() == Method::POST && target == "/api/session" {
        return session(context, request).await;
    }
    if !has_key(request.headers(), &context.keeper.settings().key) {
        return refuse(
            StatusCode::UNAUTHORIZED,
            "key_needed",
            "Open this page from Fire Moss Keeper.",
        );
    }
    if request.method() == Method::GET && target == "/api/state" {
        return json_reply(StatusCode::OK, &state(context).await);
    }
    if request.method() == Method::POST {
        return match change(context, request, target).await {
            Ok(done) => json_reply(StatusCode::OK, &done),
            Err(refusal) => *refusal,
        };
    }
    unknown()
}

fn unknown() -> Reply {
    refuse(StatusCode::NOT_FOUND, "unknown", "There is no such thing.")
}

fn has_key(headers: &HeaderMap, key: &str) -> bool {
    let shown = guard::single(headers, &header::AUTHORIZATION);
    let shown = shown.and_then(|value| value.strip_prefix("Bearer "));
    shown.is_some_and(|shown| same_secret(shown, key))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Session {
    code: String,
}

async fn session(context: &Context, request: Request<Incoming>) -> Reply {
    match guard::order::<Session>(request).await {
        Ok(Session { code }) if context.codes.redeem(&code) => {
            let key = context.keeper.settings().key;
            json_reply(StatusCode::OK, &json!({ "key": key }))
        }
        Ok(_) => refuse(
            StatusCode::UNAUTHORIZED,
            "code_used",
            "That address was used already, or is too old.",
        ),
        Err(refusal) => *refusal,
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Add {
    link: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Stop {
    delete: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Decide {
    agree: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Forget {
    origin: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Change {
    name: Option<String>,
    storage_limit: Option<u64>,
    autostart: Option<bool>,
    pumas: Option<bool>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Nothing {}

async fn change(
    context: &Context,
    request: Request<Incoming>,
    target: &str,
) -> Result<Value, Box<Reply>> {
    let keeper = &context.keeper;
    let failed = |err: KeeperError| Box::new(failed(&err));
    let path: Vec<&str> = target.split('/').skip(2).collect();
    match path[..] {
        ["code"] => {
            guard::order::<Nothing>(request).await?;
            return Ok(json!({ "code": context.new_code() }));
        }
        ["boards"] => {
            let order: Add = guard::order(request).await?;
            let link = Link::parse(&order.link).map_err(|err| failed(err.into()))?;
            let added = keeper.add(&link, "").await.map_err(failed)?;
            return Ok(json!({ "id": added.id, "new": added.new }));
        }
        ["boards", id, "stop"] => {
            let order: Stop = guard::order(request).await?;
            keeper.stop(id).await.map_err(failed)?;
            if order.delete {
                keeper.delete(id).await.map_err(failed)?;
            }
        }
        ["boards", id, "keep"] => {
            guard::order::<Nothing>(request).await?;
            keeper.resume(id).await.map_err(failed)?;
        }
        ["boards", id, "delete"] => {
            guard::order::<Nothing>(request).await?;
            keeper.delete(id).await.map_err(failed)?;
        }
        ["boards", id, "tidy"] => {
            guard::order::<Nothing>(request).await?;
            keeper.tidy(id).await.map_err(failed)?;
        }
        ["boards", id, "link"] => {
            guard::order::<Nothing>(request).await?;
            return Ok(json!({ "link": keeper.link(id).await.map_err(failed)? }));
        }
        ["asks", id] => {
            let order: Decide = guard::order(request).await?;
            keeper.answer(id, order.agree).await.map_err(failed)?;
        }
        ["sites", "forget"] => {
            let order: Forget = guard::order(request).await?;
            keeper.forget_site(&order.origin).map_err(failed)?;
        }
        ["settings"] => {
            let order: Change = guard::order(request).await?;
            if let Some(name) = order.name {
                keeper.rename(&name).map_err(failed)?;
            }
            if let Some(limit) = order.storage_limit {
                keeper.set_limit(limit).map_err(failed)?;
            }
            if let Some(allow) = order.pumas {
                keeper.allow_pumas(allow).map_err(failed)?;
            }
            if let Some(on) = order.autostart {
                set_autostart(context, on)?;
            }
        }
        _ => return Err(Box::new(unknown())),
    }
    Ok(json!({}))
}

fn set_autostart(context: &Context, on: bool) -> Result<(), Box<Reply>> {
    let done = match &context.autostart {
        Some(autostart) if on => autostart.turn_on(),
        Some(autostart) => autostart.turn_off(),
        None => Err(std::io::Error::other("this system has no place for it")),
    };
    done.map_err(|err| failed(&KeeperError::Io(err)).into())
}

/// Everything the page shows. Has no links in it, which are fetched one by one.
async fn state(context: &Context) -> Value {
    let keeper = &context.keeper;
    let settings = keeper.settings();
    let boards: Vec<Value> = keeper.list().await.iter().map(board).collect();
    let asks = keeper.asks();
    let asks: Vec<Value> = asks
        .iter()
        .map(|ask| json!({ "id": ask.id, "origin": ask.origin, "title": ask.title }))
        .collect();
    let sites = settings.sites.iter();
    let sites: Vec<Value> = sites
        .map(|site| json!({ "origin": site.origin, "since": site.since }))
        .collect();
    let unreadable = keeper.unreadable().iter();
    let unreadable: Vec<String> = unreadable.map(|path| path.display().to_string()).collect();
    let pumas = if settings.pumas {
        context.pumas.locate().await.ok().map(|at| at.to_string())
    } else {
        None
    };
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "name": settings.name,
        "boards": boards,
        "asks": asks,
        "sites": sites,
        "unreadable": unreadable,
        "storage": { "used": keeper.used(), "limit": settings.storage_limit },
        "pumas": { "allowed": settings.pumas, "at": pumas },
        "autostart": context.autostart.as_ref().map(|autostart| autostart.is_on()),
    })
}

fn board(listed: &Listed) -> Value {
    let status = &listed.status;
    let files = &status.files;
    json!({
        "id": listed.id,
        "title": status.title,
        "state": match status.state {
            State::Online => "online",
            State::Connecting => "connecting",
            State::Outdated => "outdated",
            State::Stopped => "stopped",
        },
        "added_at": listed.added_at,
        "changed_at": status.changed_at,
        "people": status.people,
        "keepers": status.keepers,
        "bytes": status.document_bytes + files.bytes,
        "files": files.count,
        "missing": files.left.missing,
        "nowhere": files.left.nowhere,
        "unused": { "files": files.unused, "bytes": files.unused_bytes },
        "problems": status.problems,
    })
}
