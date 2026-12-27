use crate::auth::password;
use crate::auth::rate_limit::{admit_login_attempt, clear_ip_failures, request_ip};
use crate::auth::{generate_session_token, hash_session_token};
use crate::db::Database;
use crate::oauth::OAuthConfig;
use crate::services::authz::{all_scopes_supported, normalize_scopes, ALLOWED_MCP_SCOPES};
use actix_web::http::header::CONTENT_SECURITY_POLICY;
use actix_web::{get, post, web, HttpRequest, HttpResponse};
use base64::Engine;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use url::Url;

#[derive(Debug, Deserialize)]
pub struct OAuthRegisterRequest {
    pub client_name: String,
    pub redirect_uris: Vec<String>,
    #[serde(default)]
    pub scope: Option<String>,
}

#[derive(Debug, Serialize)]
struct OAuthRegisterResponse {
    client_id: String,
    client_name: String,
    redirect_uris: Vec<String>,
    grant_types: Vec<String>,
    response_types: Vec<String>,
    token_endpoint_auth_method: String,
    scope: String,
}

#[derive(Debug, Deserialize, Clone)]
pub struct OAuthAuthorizeQuery {
    response_type: String,
    client_id: String,
    redirect_uri: String,
    #[serde(default)]
    scope: Option<String>,
    #[serde(default)]
    state: Option<String>,
    #[serde(default)]
    code_challenge: Option<String>,
    #[serde(default)]
    code_challenge_method: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct OAuthAuthorizeForm {
    response_type: String,
    client_id: String,
    redirect_uri: String,
    #[serde(default)]
    scope: Option<String>,
    #[serde(default)]
    state: Option<String>,
    #[serde(default)]
    code_challenge: Option<String>,
    #[serde(default)]
    code_challenge_method: Option<String>,
    username: String,
    password: String,
    approve: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct OAuthTokenForm {
    grant_type: String,
    #[serde(default)]
    code: Option<String>,
    #[serde(default)]
    redirect_uri: Option<String>,
    #[serde(default)]
    client_id: Option<String>,
    #[serde(default)]
    code_verifier: Option<String>,
    #[serde(default)]
    refresh_token: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct OAuthRevokeForm {
    token: String,
    client_id: String,
    #[serde(default)]
    token_type_hint: Option<String>,
}

struct RevokePrincipal {
    user_id: i64,
    client_id: String,
}

fn is_loopback_host(host: &str) -> bool {
    if host.eq_ignore_ascii_case("localhost") {
        return true;
    }
    host.parse::<std::net::IpAddr>()
        .map(|ip| ip.is_loopback())
        .unwrap_or(false)
}

fn validate_redirect_uri(uri: &str) -> bool {
    let Ok(parsed) = Url::parse(uri) else {
        return false;
    };
    if parsed.fragment().is_some() || !parsed.username().is_empty() || parsed.password().is_some() {
        return false;
    }
    match parsed.scheme() {
        "https" => parsed.host_str().is_some(),
        "http" => parsed.host_str().is_some_and(is_loopback_host),
        "javascript" | "data" | "file" => false,
        scheme => {
            !scheme.is_empty()
                && scheme
                    .chars()
                    .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '+' | '-' | '.'))
        }
    }
}

fn validate_client_redirect_and_scopes(
    client: &crate::db::oauth::OAuthClient,
    redirect_uri: &str,
    requested_scopes: &[String],
) -> Result<(), Box<HttpResponse>> {
    if client.disabled_at.is_some() {
        return Err(Box::new(HttpResponse::BadRequest().json(
            serde_json::json!({
                "error": "invalid_client"
            }),
        )));
    }
    if !client.redirect_uris.iter().any(|uri| uri == redirect_uri) {
        return Err(Box::new(HttpResponse::BadRequest().json(
            serde_json::json!({
                "error": "invalid_request",
                "error_description": "redirect_uri is not registered"
            }),
        )));
    }
    if requested_scopes
        .iter()
        .any(|scope| !client.scopes.iter().any(|allowed| allowed == scope))
    {
        return Err(Box::new(HttpResponse::BadRequest().json(
            serde_json::json!({
                "error": "invalid_scope"
            }),
        )));
    }
    Ok(())
}

fn build_authorize_html(query: &OAuthAuthorizeQuery, client_name: &str) -> String {
    let redirect_host = Url::parse(&query.redirect_uri)
        .ok()
        .map(|url| match url.host_str() {
            Some(host) => host.to_string(),
            None => format!("{} callback", url.scheme()),
        })
        .unwrap_or_else(|| query.redirect_uri.clone());
    format!(
        r#"<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>SwoleMate OAuth Authorization</title>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    body {{ font-family: sans-serif; background: #f5f2e9; color: #1c1b18; margin: 0; padding: 2rem; }}
    main {{ max-width: 32rem; margin: 0 auto; background: white; border-radius: 16px; padding: 2rem; box-shadow: 0 12px 40px rgba(0,0,0,0.08); }}
    label {{ display: block; margin-top: 1rem; font-weight: 600; }}
    input {{ width: 100%; padding: 0.75rem; margin-top: 0.35rem; border: 1px solid #d0c7b8; border-radius: 10px; box-sizing: border-box; }}
    button {{ margin-top: 1.25rem; width: 100%; padding: 0.85rem; border: 0; border-radius: 999px; background: #0a6847; color: white; font-weight: 700; }}
    .scopes {{ background: #f7f7f3; padding: 0.85rem 1rem; border-radius: 12px; margin-top: 1rem; }}
  </style>
</head>
<body>
  <main>
    <h1>Authorize {client_name}</h1>
    <p>This client is requesting access to your SwoleMate MCP server.</p>
    <div class="scopes"><strong>Requested scopes:</strong> {scopes}</div>
    <div class="scopes"><strong>Redirect host:</strong> {redirect_host}</div>
    <form method="post" action="/oauth/authorize">
      <input type="hidden" name="response_type" value="{response_type}">
      <input type="hidden" name="client_id" value="{client_id}">
      <input type="hidden" name="redirect_uri" value="{redirect_uri}">
      <input type="hidden" name="scope" value="{scope}">
      <input type="hidden" name="state" value="{state}">
      <input type="hidden" name="code_challenge" value="{code_challenge}">
      <input type="hidden" name="code_challenge_method" value="{code_challenge_method}">
      <input type="hidden" name="approve" value="yes">
      <label>Username <input name="username" autocomplete="username" required></label>
      <label>Password <input name="password" type="password" autocomplete="current-password" required></label>
      <button type="submit">Approve and Continue</button>
    </form>
  </main>
</body>
</html>"#,
        client_name = escape_html(client_name),
        scopes = escape_html(query.scope.as_deref().unwrap_or("default scopes")),
        redirect_host = escape_html(&redirect_host),
        response_type = escape_html(&query.response_type),
        client_id = escape_html(&query.client_id),
        redirect_uri = escape_html(&query.redirect_uri),
        scope = escape_html(query.scope.as_deref().unwrap_or("")),
        state = escape_html(query.state.as_deref().unwrap_or("")),
        code_challenge = escape_html(query.code_challenge.as_deref().unwrap_or("")),
        code_challenge_method = escape_html(query.code_challenge_method.as_deref().unwrap_or("")),
    )
}

fn escape_html(raw: &str) -> String {
    raw.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn code_challenge_for(verifier: &str) -> String {
    let digest = Sha256::digest(verifier.as_bytes());
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(digest)
}

/// Deterministic rotation-family key for the tokens issued from an authorization
/// code. Keying on the code id lets a replay of that code revoke the whole
/// lineage (B-LOW-2). This is an internal grouping value, never sent to clients.
fn auth_code_family_id(code_id: i64) -> String {
    format!("code:{code_id}")
}

fn token_json(status: actix_web::http::StatusCode, body: serde_json::Value) -> HttpResponse {
    HttpResponse::build(status)
        .insert_header((actix_web::http::header::CACHE_CONTROL, "no-store"))
        .insert_header((actix_web::http::header::PRAGMA, "no-cache"))
        .json(body)
}

async fn revoke_principal_from_bearer(
    db: &Database,
    bearer_token: &str,
) -> Result<Option<RevokePrincipal>, ()> {
    let token_hash = hash_session_token(bearer_token);

    let access = db
        .get_oauth_access_token_by_hash(&token_hash)
        .await
        .map_err(|_| ())?;
    if let Some(access) = access {
        if access.revoked_at.is_none()
            && access.expires_at > Utc::now()
            && !access.user.must_change_password
        {
            return Ok(Some(RevokePrincipal {
                user_id: access.user.id,
                client_id: access.client_id,
            }));
        }
        return Ok(None);
    }

    let refresh = db
        .get_oauth_refresh_token(&token_hash)
        .await
        .map_err(|_| ())?;
    if let Some(refresh) = refresh {
        if refresh.revoked_at.is_none()
            && refresh.expires_at > Utc::now()
            && refresh.user_disabled_at.is_none()
            && !refresh.user_must_change_password
            && refresh.client_disabled_at.is_none()
        {
            return Ok(Some(RevokePrincipal {
                user_id: refresh.user_id,
                client_id: refresh.client_id,
            }));
        }
    }

    Ok(None)
}

#[post("/oauth/register")]
pub async fn register_client(
    db: web::Data<Database>,
    cfg: web::Data<OAuthConfig>,
    body: web::Json<OAuthRegisterRequest>,
) -> HttpResponse {
    if !cfg.allow_dynamic_client_registration {
        return HttpResponse::NotFound().finish();
    }

    if body.client_name.trim().is_empty() || body.redirect_uris.is_empty() {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "error": "invalid_client_metadata"
        }));
    }
    if body
        .redirect_uris
        .iter()
        .any(|uri| !validate_redirect_uri(uri))
    {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "error": "invalid_redirect_uri"
        }));
    }

    let scopes = body
        .scope
        .as_deref()
        .map(normalize_scopes)
        .filter(|scopes| !scopes.is_empty())
        .unwrap_or_else(|| cfg.default_scopes.clone());
    if !all_scopes_supported(&scopes) {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "error": "invalid_scope"
        }));
    }

    let redirect_uris_json = match serde_json::to_string(&body.redirect_uris) {
        Ok(value) => value,
        Err(_) => {
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "server_error"
            }))
        }
    };
    let scopes_json = match serde_json::to_string(&scopes) {
        Ok(value) => value,
        Err(_) => {
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "server_error"
            }))
        }
    };

    let client_id = format!("swole_{}", generate_session_token());
    match db
        .create_oauth_client(
            &client_id,
            None,
            body.client_name.trim(),
            &redirect_uris_json,
            &scopes_json,
        )
        .await
    {
        Ok(()) => HttpResponse::Created().json(OAuthRegisterResponse {
            client_id,
            client_name: body.client_name.trim().to_string(),
            redirect_uris: body.redirect_uris.clone(),
            grant_types: vec![
                "authorization_code".to_string(),
                "refresh_token".to_string(),
            ],
            response_types: vec!["code".to_string()],
            token_endpoint_auth_method: "none".to_string(),
            scope: scopes.join(" "),
        }),
        Err(_) => HttpResponse::InternalServerError().json(serde_json::json!({
            "error": "server_error"
        })),
    }
}

/// The content security policy of the sign-in page, which asks for a password:
/// no script, no frame, and nothing loaded from elsewhere. It leaves out
/// `form-action`, which Chrome also applies to where the form's answer leads,
/// and that is the agent's own address.
const AUTHORIZE_PAGE_POLICY: &str = "default-src 'none'; style-src 'unsafe-inline'; \
     img-src 'self'; base-uri 'none'; frame-ancestors 'none'";

#[get("/oauth/authorize")]
pub async fn authorize_get(
    db: web::Data<Database>,
    query: web::Query<OAuthAuthorizeQuery>,
    cfg: web::Data<OAuthConfig>,
) -> HttpResponse {
    let query = query.into_inner();
    if query.response_type != "code" {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "error": "unsupported_response_type"
        }));
    }

    let client = match db.get_oauth_client(&query.client_id).await {
        Ok(Some(client)) => client,
        Ok(None) => {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "error": "invalid_client"
            }))
        }
        Err(_) => {
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "server_error"
            }))
        }
    };

    let scopes = query
        .scope
        .as_deref()
        .map(normalize_scopes)
        .filter(|scopes| !scopes.is_empty())
        .unwrap_or_else(|| cfg.default_scopes.clone());

    if let Err(resp) = validate_client_redirect_and_scopes(&client, &query.redirect_uri, &scopes) {
        return *resp;
    }

    HttpResponse::Ok()
        .content_type("text/html; charset=utf-8")
        .insert_header((CONTENT_SECURITY_POLICY, AUTHORIZE_PAGE_POLICY))
        .body(build_authorize_html(&query, &client.client_name))
}

#[post("/oauth/authorize")]
pub async fn authorize_post(
    db: web::Data<Database>,
    req: HttpRequest,
    form: web::Form<OAuthAuthorizeForm>,
    cfg: web::Data<OAuthConfig>,
) -> HttpResponse {
    let form = form.into_inner();
    let now = Utc::now();
    let client_ip = request_ip(&req);
    if form.approve.as_deref() != Some("yes") {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "error": "access_denied"
        }));
    }
    if form.response_type != "code" {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "error": "unsupported_response_type"
        }));
    }

    let client = match db.get_oauth_client(&form.client_id).await {
        Ok(Some(client)) => client,
        Ok(None) => {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "error": "invalid_client"
            }))
        }
        Err(_) => {
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "server_error"
            }))
        }
    };

    let scopes = form
        .scope
        .as_deref()
        .map(normalize_scopes)
        .filter(|scopes| !scopes.is_empty())
        .unwrap_or_else(|| cfg.default_scopes.clone());

    if let Err(resp) = validate_client_redirect_and_scopes(&client, &form.redirect_uri, &scopes) {
        return *resp;
    }

    if form.code_challenge_method.as_deref() != Some("S256") || form.code_challenge.is_none() {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "error": "invalid_request",
            "error_description": "PKCE with S256 is required"
        }));
    }

    if let Some(ip) = client_ip.as_deref() {
        // Atomically check-and-record so concurrent attempts can't overshoot the
        // limit through a check-then-record gap (B-LOW-10).
        if !admit_login_attempt(ip, now) {
            return HttpResponse::TooManyRequests().json(serde_json::json!({
                "error": "too_many_requests",
                "error_description": "Too many login attempts from this IP. Try again later."
            }));
        }
    }

    let user = match db.get_user_by_username(&form.username).await {
        Ok(Some(user)) => user,
        Ok(None) => {
            // The IP attempt was already recorded atomically by admit_login_attempt.
            password::verify_dummy_password(&form.password);
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            return HttpResponse::Unauthorized().json(serde_json::json!({
                "error": "access_denied"
            }));
        }
        Err(_) => {
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "server_error"
            }))
        }
    };

    if let Some(locked_until) = user.locked_until {
        if locked_until > now {
            return HttpResponse::TooManyRequests().json(serde_json::json!({
                "error": "too_many_requests",
                "error_description": "Too many login attempts. Try again later."
            }));
        }
    }

    let password_ok =
        password::verify_password(&user.password_hash, &form.password).unwrap_or(false);
    // A disabled or must-change-password account is treated exactly like a wrong
    // password here: the argon2 verification has already run, and we take the same
    // failure path (record, delay, identical response) so an attacker can't
    // distinguish these states — or a valid username — by timing or reply (B-LOW-3).
    if !password_ok || user.disabled_at.is_some() || user.must_change_password {
        if !password_ok {
            let _ = db.record_failed_login(user.id).await;
        }
        // The IP attempt was already recorded atomically by admit_login_attempt.
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        return HttpResponse::Unauthorized().json(serde_json::json!({
            "error": "access_denied"
        }));
    }
    let _ = db.reset_login_failures(user.id).await;
    if let Some(ip) = client_ip.as_deref() {
        clear_ip_failures(ip);
    }

    let code = generate_session_token();
    let code_hash = hash_session_token(&code);
    let scopes_json = match serde_json::to_string(&scopes) {
        Ok(value) => value,
        Err(_) => {
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "server_error"
            }))
        }
    };

    if db
        .create_oauth_authorization_code(
            &code_hash,
            &form.client_id,
            user.id,
            &form.redirect_uri,
            &scopes_json,
            form.code_challenge.as_deref(),
            form.code_challenge_method.as_deref(),
            Utc::now() + chrono::Duration::minutes(10),
        )
        .await
        .is_err()
    {
        return HttpResponse::InternalServerError().json(serde_json::json!({
            "error": "server_error"
        }));
    }

    let _ = db
        .store_oauth_consent(user.id, &form.client_id, &scopes_json)
        .await;

    // A registered redirect_uri may legitimately carry its own query string (RFC
    // 6749 §3.1.2; fragments are rejected at registration). Append the code with
    // the correct separator instead of a blind "?", which would otherwise produce
    // a malformed "...?foo=bar?code=..." URL (B-LOW-8).
    let separator = if form.redirect_uri.contains('?') {
        '&'
    } else {
        '?'
    };
    let mut location = format!(
        "{}{}code={}",
        form.redirect_uri,
        separator,
        urlencoding::encode(&code)
    );
    if let Some(state) = form.state.as_deref() {
        if !state.is_empty() {
            location.push_str("&state=");
            location.push_str(&urlencoding::encode(state));
        }
    }

    HttpResponse::Found()
        .insert_header((actix_web::http::header::LOCATION, location))
        .finish()
}

#[post("/oauth/token")]
pub async fn token(
    db: web::Data<Database>,
    cfg: web::Data<OAuthConfig>,
    form: web::Form<OAuthTokenForm>,
) -> HttpResponse {
    let form = form.into_inner();
    match form.grant_type.as_str() {
        "authorization_code" => exchange_authorization_code(db, cfg, form).await,
        "refresh_token" => exchange_refresh_token(db, cfg, form).await,
        _ => token_json(
            actix_web::http::StatusCode::BAD_REQUEST,
            serde_json::json!({
                "error": "unsupported_grant_type"
            }),
        ),
    }
}

async fn exchange_authorization_code(
    db: web::Data<Database>,
    cfg: web::Data<OAuthConfig>,
    form: OAuthTokenForm,
) -> HttpResponse {
    let Some(code) = form.code.as_deref() else {
        return token_json(
            actix_web::http::StatusCode::BAD_REQUEST,
            serde_json::json!({ "error": "invalid_request" }),
        );
    };
    let Some(client_id) = form.client_id.as_deref() else {
        return token_json(
            actix_web::http::StatusCode::BAD_REQUEST,
            serde_json::json!({ "error": "invalid_client" }),
        );
    };
    let Some(redirect_uri) = form.redirect_uri.as_deref() else {
        return token_json(
            actix_web::http::StatusCode::BAD_REQUEST,
            serde_json::json!({ "error": "invalid_request" }),
        );
    };
    let Some(code_verifier) = form.code_verifier.as_deref() else {
        return token_json(
            actix_web::http::StatusCode::BAD_REQUEST,
            serde_json::json!({ "error": "invalid_request" }),
        );
    };

    let client = match db.get_oauth_client(client_id).await {
        Ok(Some(client)) => client,
        _ => {
            return token_json(
                actix_web::http::StatusCode::BAD_REQUEST,
                serde_json::json!({ "error": "invalid_client" }),
            )
        }
    };
    if client.disabled_at.is_some() {
        return token_json(
            actix_web::http::StatusCode::BAD_REQUEST,
            serde_json::json!({ "error": "invalid_client" }),
        );
    }

    let code_hash = hash_session_token(code);
    let Some(stored) = (match db.get_oauth_authorization_code(&code_hash).await {
        Ok(value) => value,
        Err(_) => {
            return token_json(
                actix_web::http::StatusCode::INTERNAL_SERVER_ERROR,
                serde_json::json!({ "error": "server_error" }),
            )
        }
    }) else {
        return token_json(
            actix_web::http::StatusCode::BAD_REQUEST,
            serde_json::json!({ "error": "invalid_grant" }),
        );
    };

    // A replayed authorization code (already exchanged) is a strong signal the
    // code leaked. Per RFC 6749 §4.1.2 / §10.5, revoke every token previously
    // issued from this code (its rotation family, keyed by the code id) before
    // rejecting the request (B-LOW-2).
    if stored.used_at.is_some() {
        let _ = db
            .revoke_oauth_token_family(&auth_code_family_id(stored.id))
            .await;
        return token_json(
            actix_web::http::StatusCode::BAD_REQUEST,
            serde_json::json!({ "error": "invalid_grant" }),
        );
    }

    if stored.client_id != client.client_id
        || stored.redirect_uri != redirect_uri
        || stored.expires_at <= Utc::now()
    {
        return token_json(
            actix_web::http::StatusCode::BAD_REQUEST,
            serde_json::json!({ "error": "invalid_grant" }),
        );
    }

    let Some(challenge) = stored.pkce_code_challenge.as_deref() else {
        return token_json(
            actix_web::http::StatusCode::BAD_REQUEST,
            serde_json::json!({ "error": "invalid_grant" }),
        );
    };
    if stored.pkce_method.as_deref() != Some("S256")
        || code_challenge_for(code_verifier) != challenge
    {
        return token_json(
            actix_web::http::StatusCode::BAD_REQUEST,
            serde_json::json!({ "error": "invalid_grant" }),
        );
    }

    match db.mark_oauth_authorization_code_used(stored.id).await {
        Ok(true) => {}
        Ok(false) => {
            return token_json(
                actix_web::http::StatusCode::BAD_REQUEST,
                serde_json::json!({ "error": "invalid_grant" }),
            );
        }
        Err(_) => {
            return token_json(
                actix_web::http::StatusCode::INTERNAL_SERVER_ERROR,
                serde_json::json!({ "error": "server_error" }),
            );
        }
    }

    let access_token = generate_session_token();
    let refresh_token = generate_session_token();
    let access_token_hash = hash_session_token(&access_token);
    let refresh_token_hash = hash_session_token(&refresh_token);
    let scopes_json = match serde_json::to_string(&stored.scopes) {
        Ok(value) => value,
        Err(_) => {
            return token_json(
                actix_web::http::StatusCode::INTERNAL_SERVER_ERROR,
                serde_json::json!({ "error": "server_error" }),
            )
        }
    };

    // The rotation family for this grant is keyed by the authorization code id so
    // that a later replay of the same code can revoke the whole lineage (B-LOW-2).
    // It is carried forward on each refresh so a replayed (already-rotated)
    // refresh token can also revoke the whole lineage (B-MED-2). The family id is
    // an internal grouping key, never exposed to clients.
    let family_id = auth_code_family_id(stored.id);
    if db
        .create_oauth_access_token(
            &access_token_hash,
            &stored.client_id,
            stored.user_id,
            &scopes_json,
            Utc::now() + cfg.access_token_ttl,
            &family_id,
        )
        .await
        .is_err()
    {
        return token_json(
            actix_web::http::StatusCode::INTERNAL_SERVER_ERROR,
            serde_json::json!({ "error": "server_error" }),
        );
    }
    if db
        .create_oauth_refresh_token(
            &refresh_token_hash,
            &stored.client_id,
            stored.user_id,
            &scopes_json,
            Utc::now() + cfg.refresh_token_ttl,
            &family_id,
        )
        .await
        .is_err()
    {
        return token_json(
            actix_web::http::StatusCode::INTERNAL_SERVER_ERROR,
            serde_json::json!({ "error": "server_error" }),
        );
    }

    token_json(
        actix_web::http::StatusCode::OK,
        serde_json::json!({
            "access_token": access_token,
            "token_type": "Bearer",
            "expires_in": cfg.access_token_ttl.num_seconds(),
            "scope": stored.scopes.join(" "),
            "refresh_token": refresh_token
        }),
    )
}

async fn exchange_refresh_token(
    db: web::Data<Database>,
    cfg: web::Data<OAuthConfig>,
    form: OAuthTokenForm,
) -> HttpResponse {
    let Some(refresh_token) = form.refresh_token.as_deref() else {
        return token_json(
            actix_web::http::StatusCode::BAD_REQUEST,
            serde_json::json!({ "error": "invalid_request" }),
        );
    };
    let Some(client_id) = form.client_id.as_deref() else {
        return token_json(
            actix_web::http::StatusCode::BAD_REQUEST,
            serde_json::json!({ "error": "invalid_client" }),
        );
    };

    let token_hash = hash_session_token(refresh_token);
    let Some(stored) = (match db.get_oauth_refresh_token(&token_hash).await {
        Ok(value) => value,
        Err(_) => {
            return token_json(
                actix_web::http::StatusCode::INTERNAL_SERVER_ERROR,
                serde_json::json!({ "error": "server_error" }),
            )
        }
    }) else {
        return token_json(
            actix_web::http::StatusCode::BAD_REQUEST,
            serde_json::json!({ "error": "invalid_grant" }),
        );
    };

    if stored.client_id != client_id
        || stored.expires_at <= Utc::now()
        || stored.user_disabled_at.is_some()
        || stored.user_must_change_password
        || stored.client_disabled_at.is_some()
    {
        return token_json(
            actix_web::http::StatusCode::BAD_REQUEST,
            serde_json::json!({ "error": "invalid_grant" }),
        );
    }

    // Reuse detection (RFC 6819 5.2.2.3): a still-valid refresh token that has
    // already been rotated (revoked) is being presented again — the classic stolen-
    // token replay. Revoke every access+refresh token in this family so a thief's
    // descendant tokens die alongside the legit client's, then reject (B-MED-2).
    if stored.revoked_at.is_some() {
        if let Some(family_id) = stored.family_id.as_deref() {
            let _ = db.revoke_oauth_token_family(family_id).await;
        }
        return token_json(
            actix_web::http::StatusCode::BAD_REQUEST,
            serde_json::json!({ "error": "invalid_grant" }),
        );
    }

    // Carry the family forward so the whole lineage stays revocable.
    let family_id = stored
        .family_id
        .clone()
        .unwrap_or_else(generate_session_token);

    let access_token = generate_session_token();
    let next_refresh_token = generate_session_token();
    let access_token_hash = hash_session_token(&access_token);
    let next_refresh_token_hash = hash_session_token(&next_refresh_token);
    let scopes_json = match serde_json::to_string(&stored.scopes) {
        Ok(value) => value,
        Err(_) => {
            return token_json(
                actix_web::http::StatusCode::INTERNAL_SERVER_ERROR,
                serde_json::json!({ "error": "server_error" }),
            )
        }
    };
    match db
        .rotate_oauth_refresh_token(
            stored.id,
            &access_token_hash,
            &next_refresh_token_hash,
            client_id,
            stored.user_id,
            &scopes_json,
            Utc::now() + cfg.access_token_ttl,
            Utc::now() + cfg.refresh_token_ttl,
            &family_id,
        )
        .await
    {
        Ok(true) => {}
        Ok(false) => {
            return token_json(
                actix_web::http::StatusCode::BAD_REQUEST,
                serde_json::json!({ "error": "invalid_grant" }),
            );
        }
        Err(_) => {
            return token_json(
                actix_web::http::StatusCode::INTERNAL_SERVER_ERROR,
                serde_json::json!({ "error": "server_error" }),
            );
        }
    }

    token_json(
        actix_web::http::StatusCode::OK,
        serde_json::json!({
            "access_token": access_token,
            "token_type": "Bearer",
            "expires_in": cfg.access_token_ttl.num_seconds(),
            "scope": stored.scopes.join(" "),
            "refresh_token": next_refresh_token
        }),
    )
}

#[post("/oauth/revoke")]
pub async fn revoke_token(
    db: web::Data<Database>,
    req: HttpRequest,
    form: web::Form<OAuthRevokeForm>,
) -> HttpResponse {
    let form = form.into_inner();
    let Some(auth_header) = req
        .headers()
        .get(actix_web::http::header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
    else {
        return HttpResponse::Unauthorized().json(serde_json::json!({
            "error": "unauthorized"
        }));
    };
    let Some(access_token) = auth_header.strip_prefix("Bearer ").map(str::trim) else {
        return HttpResponse::Unauthorized().json(serde_json::json!({
            "error": "unauthorized"
        }));
    };
    let Some(caller) = (match revoke_principal_from_bearer(db.get_ref(), access_token).await {
        Ok(value) => value,
        Err(_) => {
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "server_error"
            }))
        }
    }) else {
        return HttpResponse::Unauthorized().json(serde_json::json!({
            "error": "unauthorized"
        }));
    };
    if form.client_id != caller.client_id {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "error": "forbidden"
        }));
    }

    let token_hash = hash_session_token(&form.token);
    let hint = form.token_type_hint.as_deref().unwrap_or_default();

    let result = match hint {
        "refresh_token" => {
            db.revoke_oauth_refresh_token_by_hash_for_principal(
                &token_hash,
                &form.client_id,
                caller.user_id,
            )
            .await
        }
        "access_token" => {
            db.revoke_oauth_access_token_by_hash_for_principal(
                &token_hash,
                &form.client_id,
                caller.user_id,
            )
            .await
        }
        _ => {
            let access = db
                .revoke_oauth_access_token_by_hash_for_principal(
                    &token_hash,
                    &form.client_id,
                    caller.user_id,
                )
                .await;
            let refresh = db
                .revoke_oauth_refresh_token_by_hash_for_principal(
                    &token_hash,
                    &form.client_id,
                    caller.user_id,
                )
                .await;
            match (access, refresh) {
                (Ok(true), _) | (_, Ok(true)) | (Ok(false), Ok(false)) => Ok(true),
                (Err(err), _) => Err(err),
                (_, Err(err)) => Err(err),
            }
        }
    };

    match result {
        Ok(_) => HttpResponse::Ok().finish(),
        Err(_) => HttpResponse::InternalServerError().json(serde_json::json!({
            "error": "server_error"
        })),
    }
}

#[get("/.well-known/oauth-authorization-server")]
pub async fn authorization_server_metadata(cfg: web::Data<OAuthConfig>) -> HttpResponse {
    let mut metadata = serde_json::json!({
        "issuer": cfg.issuer,
        "authorization_endpoint": cfg.authorization_endpoint,
        "token_endpoint": cfg.token_endpoint,
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "code_challenge_methods_supported": ["S256"],
        "token_endpoint_auth_methods_supported": ["none"]
    });
    if cfg.allow_dynamic_client_registration {
        metadata["registration_endpoint"] = serde_json::json!(cfg.registration_endpoint);
    }
    HttpResponse::Ok().json(metadata)
}

#[get("/.well-known/oauth-protected-resource")]
pub async fn protected_resource_metadata(cfg: web::Data<OAuthConfig>) -> HttpResponse {
    HttpResponse::Ok().json(serde_json::json!({
        "resource": cfg.resource,
        "authorization_servers": [cfg.issuer],
        "scopes_supported": ALLOWED_MCP_SCOPES
    }))
}

pub fn config(cfg: &mut web::ServiceConfig) {
    cfg.service(register_client)
        .service(authorize_get)
        .service(authorize_post)
        .service(token)
        .service(revoke_token)
        .service(authorization_server_metadata)
        .service(protected_resource_metadata);
}
