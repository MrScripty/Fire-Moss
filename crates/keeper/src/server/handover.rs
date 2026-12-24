//! Lets the Fire Moss website hand over a board to keep.
//!
//! The origin alone does not decide. A website may ask, and the person agrees
//! on the keeper's own page, where the website cannot press the button. After
//! that the website has a token of its own, and need not ask again.

use hyper::{Method, Request, StatusCode, body::Incoming};
use serde::Deserialize;
use serde_json::json;

use super::{Context, Reply, guard, json_reply, refuse};
use crate::{
    keeper::{Answer, KeeperError},
    link::{Link, Route},
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Order {
    link: String,
    #[serde(default)]
    title: String,
    /// The relay that this browser was told to use for all boards.
    #[serde(default)]
    relay: Option<String>,
    #[serde(default)]
    token: Option<String>,
}

pub async fn answer(
    context: &Context,
    request: Request<Incoming>,
    target: &str,
    origin: &str,
) -> Reply {
    let method = request.method().clone();
    if method == Method::GET && target == "/keeper" {
        let name = context.keeper.settings().name;
        let version = env!("CARGO_PKG_VERSION");
        return json_reply(
            StatusCode::OK,
            &json!({ "app": "fire-moss-keeper", "version": version, "name": name }),
        );
    }
    if method == Method::POST && target == "/keeper/boards" {
        return match guard::order(request).await {
            Ok(order) => hand_over(context, order, origin).await,
            Err(refusal) => *refusal,
        };
    }
    if method == Method::GET
        && let Some(ticket) = target.strip_prefix("/keeper/requests/")
    {
        return hear(context, ticket);
    }
    refuse(
        StatusCode::NOT_FOUND,
        "not_offered",
        "The keeper does not offer that.",
    )
}

async fn hand_over(context: &Context, order: Order, origin: &str) -> Reply {
    let mut link = match Link::parse(&order.link) {
        Ok(link) => link,
        Err(err) => return failed(&err.into()),
    };
    // Otherwise the question would show another website than the board opens on.
    if link.page.origin().ascii_serialization() != origin {
        return refuse(
            StatusCode::BAD_REQUEST,
            "invalid_link",
            "The link belongs to another website.",
        );
    }
    if let Some(relay) = order.relay.filter(|_| !link.route.isolated) {
        let Ok(relay) = relay.parse() else {
            return refuse(
                StatusCode::BAD_REQUEST,
                "invalid_relay",
                "The relay address could not be read.",
            );
        };
        link.route = Route {
            relay: Some(relay),
            isolated: false,
        };
    }
    let keeper = &context.keeper;
    let token = order.token.unwrap_or_default();
    if keeper.settings().trusts(origin, &token) {
        return match keeper.add(&link, &order.title).await {
            Ok(_) => json_reply(StatusCode::OK, &json!({ "state": "kept" })),
            Err(err) => failed(&err),
        };
    }
    match keeper.ask(origin, link, &order.title) {
        Ok(ticket) => json_reply(
            StatusCode::ACCEPTED,
            &json!({ "state": "asked", "request": ticket }),
        ),
        Err(err) => failed(&err),
    }
}

fn hear(context: &Context, ticket: &str) -> Reply {
    let answer = match context.keeper.hear(ticket) {
        Some(Answer::Waiting) => json!({ "state": "asked" }),
        Some(Answer::Refused) => json!({ "state": "refused" }),
        Some(Answer::Agreed { token }) => json!({ "state": "kept", "token": token }),
        None => {
            return refuse(
                StatusCode::NOT_FOUND,
                "unknown_request",
                "The keeper was started again meanwhile. Ask once more.",
            );
        }
    };
    json_reply(StatusCode::OK, &answer)
}

pub fn failed(err: &KeeperError) -> Reply {
    let (status, code) = match err {
        KeeperError::Link(_) => (StatusCode::BAD_REQUEST, "invalid_link"),
        KeeperError::Unknown => (StatusCode::NOT_FOUND, "unknown"),
        KeeperError::TooMany => (StatusCode::CONFLICT, "too_many"),
        KeeperError::StillKept => (StatusCode::CONFLICT, "still_kept"),
        KeeperError::TooManyAsks => (StatusCode::TOO_MANY_REQUESTS, "too_many_requests"),
        KeeperError::LimitTooSmall | KeeperError::NoName => {
            (StatusCode::BAD_REQUEST, "invalid_value")
        }
        KeeperError::Io(_) => (StatusCode::INTERNAL_SERVER_ERROR, "not_saved"),
    };
    refuse(status, code, &err.to_string())
}
