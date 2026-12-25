//! How large a request that carries a whole plan may be.
//!
//! The limits on a plan's texts count characters, of up to 4 bytes each. A plan
//! at every limit is a request of 1.8 MB as the app writes it, past the limit
//! every other JSON request has (`JSON_BODY_LIMIT_BYTES`), so the web routes that
//! take a plan read it through `PlanJson`. The agent door has the same limit
//! (`mcp/request_limits.rs`), and `client/nginx.conf` lets as much through.

use actix_web::dev::{JsonBody, Payload};
use actix_web::{Error, FromRequest, HttpRequest};
use futures_util::future::LocalBoxFuture;
use serde::de::DeserializeOwned;

pub const PLAN_BODY_LIMIT_BYTES: usize = 2 * 1024 * 1024;

/// `web::Json` for a request that carries a plan.
pub struct PlanJson<T>(pub T);

impl<T: DeserializeOwned + 'static> FromRequest for PlanJson<T> {
    type Error = Error;
    type Future = LocalBoxFuture<'static, Result<Self, Error>>;

    fn from_request(req: &HttpRequest, payload: &mut Payload) -> Self::Future {
        // `true` asks for a JSON content type, as `web::Json` does.
        let body = JsonBody::<T>::new(req, payload, None, true).limit(PLAN_BODY_LIMIT_BYTES);
        Box::pin(async move { Ok(Self(body.await?)) })
    }
}
