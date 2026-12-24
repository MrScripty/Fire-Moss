//! Lets the Fire Moss website use Pumas Library.
//!
//! Pumas turns websites away on purpose. This keeps the protection that gives:
//! only our website, only the routes that list models and generate content,
//! and only the run of Pumas that was found.

use std::{
    pin::Pin,
    task::{Context as TaskContext, Poll},
};

use bytes::Bytes;
use http_body_util::BodyExt;
use hyper::{
    Method, Request, Response, StatusCode,
    body::{Body, Frame, Incoming, SizeHint},
    header::{CONTENT_TYPE, HeaderValue},
};
use tokio::sync::OwnedSemaphorePermit;

use super::{BoxError, Context, Reply, guard, refuse};
use crate::pumas::{Answer, PumasError, Route};

pub const MAX_AT_ONCE: usize = 8;
const MAX_REQUEST: usize = 4 * 1024 * 1024;

pub async fn answer(context: &Context, request: Request<Incoming>, target: &str) -> Reply {
    let Some(route) = Route::find(request.method(), target) else {
        return refuse(
            StatusCode::NOT_FOUND,
            "not_offered",
            "This helper does not offer that.",
        );
    };
    if !context.keeper.settings().pumas {
        return refuse(
            StatusCode::SERVICE_UNAVAILABLE,
            "pumas_turned_off",
            "Using Pumas is turned off on the page of Fire Moss Keeper.",
        );
    }
    let body = if route.method() == Method::POST {
        match guard::json_body(request, MAX_REQUEST).await {
            Ok(body) => Some(body),
            Err(refusal) => return *refusal,
        }
    } else {
        None
    };
    let Ok(slot) = context.slots.clone().try_acquire_owned() else {
        return refuse(
            StatusCode::SERVICE_UNAVAILABLE,
            "busy",
            "Too many requests at once. Try again shortly.",
        );
    };
    let answer = match context.pumas.send(route, body).await {
        Ok(answer) => answer,
        Err(err @ PumasError::NotRunning) => {
            return refuse(
                StatusCode::SERVICE_UNAVAILABLE,
                "pumas_not_running",
                &err.to_string(),
            );
        }
        Err(err @ PumasError::Unreachable) => {
            return refuse(
                StatusCode::BAD_GATEWAY,
                "pumas_unreachable",
                &err.to_string(),
            );
        }
    };
    let (head, body) = answer.into_parts();
    let body = Occupying { body, _slot: slot };
    let mut reply = Response::new(body.map_err(BoxError::from).boxed());
    *reply.status_mut() = head.status;
    // Nothing else that Pumas says is meant for websites.
    let kind = head.headers.get(CONTENT_TYPE).cloned();
    let unknown = HeaderValue::from_static("application/octet-stream");
    let headers = reply.headers_mut();
    headers.insert(CONTENT_TYPE, kind.unwrap_or(unknown));
    guard::protect(headers);
    reply
}

/// An answer that counts as one of [`MAX_AT_ONCE`] until all of it is passed on.
struct Occupying {
    body: Answer,
    _slot: OwnedSemaphorePermit,
}

impl Body for Occupying {
    type Data = Bytes;
    type Error = hyper::Error;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        cx: &mut TaskContext<'_>,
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
