//! What one request to the agent door may hold.
//!
//! A single call may carry a whole plan, so the door reads as much as the web
//! routes that take one. A request may also be a list of calls: their number has
//! a limit, so that a larger request brings no more work than that. A request
//! past either limit is refused whole, before any of it runs.

use super::rate_limit::REQUESTS_PER_MINUTE;
use super::routes::rpc_error_with_data;
use crate::plan_body::PLAN_BODY_LIMIT_BYTES;
use actix_web::error::PayloadError;
use actix_web::{web, Error, HttpResponse};
use serde_json::{json, Value};

/// By default the rate limit refuses every call of a list past this many. Here a
/// message that is no valid call counts too, which it does not there.
const MAX_CALLS: usize = REQUESTS_PER_MINUTE;

/// Makes the door read a body up to its limit.
pub fn body_limit() -> web::PayloadConfig {
    web::PayloadConfig::new(PLAN_BODY_LIMIT_BYTES)
}

/// The answer to a request whose body could not be read.
///
/// `client/nginx.conf` stops a request at the same size and gives the same
/// answer to one that is too large: a test holds the two together.
pub fn unread_body(error: Error) -> HttpResponse {
    if !matches!(error.as_error(), Some(PayloadError::Overflow)) {
        return HttpResponse::from_error(error);
    }
    HttpResponse::PayloadTooLarge().json(refusal(
        "Request Too Large",
        "request_too_large",
        format!(
            "A request holds {} MB at most.",
            PLAN_BODY_LIMIT_BYTES >> 20
        ),
    ))
}

/// The refusal of a list of calls that is too long.
pub fn too_many_calls(calls: &[Value]) -> Option<HttpResponse> {
    (calls.len() > MAX_CALLS).then(|| {
        HttpResponse::BadRequest().json(refusal(
            "Too Many Calls",
            "too_many_calls",
            format!("A request holds {MAX_CALLS} calls at most."),
        ))
    })
}

fn refusal(message: &str, code: &str, detail: String) -> Value {
    rpc_error_with_data(
        None,
        -32600,
        message,
        json!({ "code": code, "detail": detail }),
    )
}
