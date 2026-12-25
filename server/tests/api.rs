use actix_web::{test, web, App, HttpResponse};
use base64::Engine;
use once_cell::sync::Lazy;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sqlx::sqlite::SqlitePoolOptions;
use sqlx::Row;
use std::io::Write;
use std::sync::Mutex;
use tempfile::TempDir;

use swolemate_server::{auth, db::Database, mcp, oauth, routes, schema};

static TEST_ENV_LOCK: Lazy<Mutex<()>> = Lazy::new(|| Mutex::new(()));

const ADMIN_USERNAME: &str = "admin";
const ADMIN_PASSWORD: &str = "test-admin-password";
const ADMIN_PASSWORD_CHANGED: &str = "test-admin-password-changed";

struct EnvVarGuard {
    key: &'static str,
    prev: Option<String>,
}

impl EnvVarGuard {
    fn set(key: &'static str, value: &str) -> Self {
        let prev = std::env::var(key).ok();
        std::env::set_var(key, value);
        Self { key, prev }
    }
}

impl Drop for EnvVarGuard {
    fn drop(&mut self) {
        if let Some(prev) = self.prev.take() {
            std::env::set_var(self.key, prev);
        } else {
            std::env::remove_var(self.key);
        }
    }
}

struct TestEnv {
    prev_dir: std::path::PathBuf,
    _temp_dir: TempDir,
    prev_database_url: Option<String>,
    prev_app_env: Option<String>,
    prev_bootstrap_admin_username: Option<String>,
    prev_bootstrap_admin_password: Option<String>,
    // Neutralise the process-global MCP pre-auth IP throttle by default so the many
    // MCP tests (which all share the same test peer IP) don't pollute each other's
    // buckets. Tests that exercise the throttle set a low value with their own guard
    // and a distinct X-Real-IP.
    _mcp_auth_limit: EnvVarGuard,
    // Tests drive per-IP rate limiting through the X-Real-IP header, which is only
    // trusted when the app is told it sits behind a proxy (B-LOW-4). Mirror the
    // Docker deployment (which sets this) so the header is honoured under test.
    _trust_proxy_headers: EnvVarGuard,
    // Last, because fields are dropped in this order: the next test may start only
    // once every setting above is back.
    _lock: std::sync::MutexGuard<'static, ()>,
}

impl TestEnv {
    fn new() -> Self {
        let lock = match TEST_ENV_LOCK.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        let prev_dir = std::env::current_dir().expect("current_dir");
        let temp_dir = tempfile::tempdir().expect("tempdir");

        std::fs::create_dir_all(temp_dir.path().join("database")).expect("database dir");
        std::fs::create_dir_all(temp_dir.path().join("backups")).expect("backups dir");
        std::fs::File::create(temp_dir.path().join("database").join("swolemate.db"))
            .expect("create db file");

        std::env::set_current_dir(temp_dir.path()).expect("set_current_dir");

        let prev_database_url = std::env::var("DATABASE_URL").ok();
        std::env::set_var("DATABASE_URL", "sqlite:database/swolemate.db");

        let prev_app_env = std::env::var("APP_ENV").ok();
        std::env::set_var("APP_ENV", "development");

        let prev_bootstrap_admin_username = std::env::var("BOOTSTRAP_ADMIN_USERNAME").ok();
        let prev_bootstrap_admin_password = std::env::var("BOOTSTRAP_ADMIN_PASSWORD").ok();
        std::env::set_var("BOOTSTRAP_ADMIN_USERNAME", ADMIN_USERNAME);
        std::env::set_var("BOOTSTRAP_ADMIN_PASSWORD", ADMIN_PASSWORD);

        let mcp_auth_limit = EnvVarGuard::set("MCP_AUTH_RATE_LIMIT_PER_MINUTE", "1000000");
        let trust_proxy_headers = EnvVarGuard::set("TRUST_PROXY_HEADERS", "true");

        // Integration tests share one process and reuse small autoincrement user /
        // token ids across fresh databases, so the process-global rate-limit buckets
        // would otherwise bleed between cases. Start each test from a clean slate.
        swolemate_server::mcp::rate_limit::reset_rate_limit_state();

        Self {
            prev_dir,
            _temp_dir: temp_dir,
            prev_database_url,
            prev_app_env,
            prev_bootstrap_admin_username,
            prev_bootstrap_admin_password,
            _mcp_auth_limit: mcp_auth_limit,
            _trust_proxy_headers: trust_proxy_headers,
            _lock: lock,
        }
    }
}

impl Drop for TestEnv {
    fn drop(&mut self) {
        let _ = std::env::set_current_dir(&self.prev_dir);
        if let Some(prev) = self.prev_database_url.take() {
            std::env::set_var("DATABASE_URL", prev);
        } else {
            std::env::remove_var("DATABASE_URL");
        }

        if let Some(prev) = self.prev_app_env.take() {
            std::env::set_var("APP_ENV", prev);
        } else {
            std::env::remove_var("APP_ENV");
        }

        if let Some(prev) = self.prev_bootstrap_admin_username.take() {
            std::env::set_var("BOOTSTRAP_ADMIN_USERNAME", prev);
        } else {
            std::env::remove_var("BOOTSTRAP_ADMIN_USERNAME");
        }

        if let Some(prev) = self.prev_bootstrap_admin_password.take() {
            std::env::set_var("BOOTSTRAP_ADMIN_PASSWORD", prev);
        } else {
            std::env::remove_var("BOOTSTRAP_ADMIN_PASSWORD");
        }
    }
}

async fn setup_test_app_raw() -> (
    Database,
    impl actix_web::dev::Service<
        actix_http::Request,
        Response = actix_web::dev::ServiceResponse,
        Error = actix_web::Error,
    >,
) {
    let database = setup_test_database().await;
    let session_cfg = auth::SessionConfig::for_env("development");
    let oauth_cfg = oauth::OAuthConfig::from_env();
    let app = test::init_service(
        App::new()
            .wrap(swolemate_server::middleware::SessionAuth::new(
                database.clone(),
                session_cfg.clone(),
            ))
            .app_data(web::Data::new(database.clone()))
            .app_data(web::Data::new(session_cfg))
            .app_data(web::Data::new(oauth_cfg.clone()))
            .configure(routes::config)
            .configure(oauth::routes::config)
            .service(
                web::scope("")
                    .wrap(swolemate_server::middleware::McpBearerAuth::new(
                        database.clone(),
                        oauth_cfg.protected_resource_endpoint.clone(),
                    ))
                    .configure(mcp::routes::config),
            ),
    )
    .await;

    (database, app)
}

async fn setup_test_database() -> Database {
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite:database/swolemate.db")
        .await
        .expect("connect sqlite");

    schema::setup_schema(&pool).await.expect("setup_schema");

    for pragma in [
        "PRAGMA foreign_keys = ON",
        "PRAGMA journal_mode = WAL",
        "PRAGMA synchronous = NORMAL",
        "PRAGMA busy_timeout = 5000",
    ] {
        sqlx::query(pragma).execute(&pool).await.expect("pragma");
    }

    Database::new(pool)
}

async fn setup_test_app_raw_with_cfg(
    session_cfg: auth::SessionConfig,
) -> (
    Database,
    impl actix_web::dev::Service<
        actix_http::Request,
        Response = actix_web::dev::ServiceResponse,
        Error = actix_web::Error,
    >,
) {
    let database = setup_test_database().await;
    let oauth_cfg = oauth::OAuthConfig::from_env();
    let app = test::init_service(
        App::new()
            .wrap(swolemate_server::middleware::SessionAuth::new(
                database.clone(),
                session_cfg.clone(),
            ))
            .app_data(web::Data::new(database.clone()))
            .app_data(web::Data::new(session_cfg))
            .app_data(web::Data::new(oauth_cfg.clone()))
            .configure(routes::config)
            .configure(oauth::routes::config)
            .service(
                web::scope("")
                    .wrap(swolemate_server::middleware::McpBearerAuth::new(
                        database.clone(),
                        oauth_cfg.protected_resource_endpoint.clone(),
                    ))
                    .configure(mcp::routes::config),
            ),
    )
    .await;

    (database, app)
}

async fn setup_test_app_raw_with_cfg_and_concurrency(
    session_cfg: auth::SessionConfig,
) -> (
    Database,
    impl actix_web::dev::Service<
        actix_http::Request,
        Response = actix_web::dev::ServiceResponse,
        Error = actix_web::Error,
    >,
) {
    let database = setup_test_database().await;
    let app = test::init_service(
        App::new()
            .wrap(swolemate_server::middleware::SessionAuth::new(
                database.clone(),
                session_cfg.clone(),
            ))
            .wrap(swolemate_server::middleware::ApiConcurrency::from_env())
            .app_data(web::Data::new(database.clone()))
            .app_data(web::Data::new(session_cfg))
            .configure(routes::config)
            .service(test_slow_route)
            .service(test_logs_slow)
            .service(test_backups_slow)
            .service(test_restore_slow),
    )
    .await;

    (database, app)
}

async fn setup_test_app() -> (
    Database,
    actix_web::cookie::Cookie<'static>,
    impl actix_web::dev::Service<
        actix_http::Request,
        Response = actix_web::dev::ServiceResponse,
        Error = actix_web::Error,
    >,
) {
    let (database, app) = setup_test_app_raw().await;
    let admin_cookie = login_cookie(&app, ADMIN_USERNAME, ADMIN_PASSWORD).await;
    let admin_cookie =
        change_password_cookie(&app, &admin_cookie, ADMIN_PASSWORD, ADMIN_PASSWORD_CHANGED).await;
    (database, admin_cookie, app)
}

#[actix_web::get("/api/test/slow")]
async fn test_slow_route(_user: swolemate_server::middleware::CurrentUser) -> HttpResponse {
    tokio::time::sleep(std::time::Duration::from_millis(350)).await;
    HttpResponse::Ok().json(json!({ "status": "ok" }))
}

#[actix_web::post("/api/logs-slow")]
async fn test_logs_slow(_user: swolemate_server::middleware::CurrentUser) -> HttpResponse {
    tokio::time::sleep(std::time::Duration::from_millis(350)).await;
    HttpResponse::Ok().json(json!({ "status": "ok" }))
}

#[actix_web::post("/api/backups-slow")]
async fn test_backups_slow(_user: swolemate_server::middleware::CurrentUser) -> HttpResponse {
    tokio::time::sleep(std::time::Duration::from_millis(350)).await;
    HttpResponse::Ok().json(json!({ "status": "ok" }))
}

#[actix_web::post("/api/backups-slow/restore")]
async fn test_restore_slow(_user: swolemate_server::middleware::CurrentUser) -> HttpResponse {
    tokio::time::sleep(std::time::Duration::from_millis(350)).await;
    HttpResponse::Ok().json(json!({ "status": "ok" }))
}

async fn json_body(resp: actix_web::dev::ServiceResponse) -> Value {
    let bytes = test::read_body(resp).await;
    serde_json::from_slice(&bytes).expect("valid json response")
}

fn with_cookie(
    req: test::TestRequest,
    cookie: &actix_web::cookie::Cookie<'static>,
) -> test::TestRequest {
    req.cookie(cookie.clone())
}

fn with_same_origin(req: test::TestRequest) -> test::TestRequest {
    req.insert_header((actix_web::http::header::HOST, "app.local"))
        .insert_header((actix_web::http::header::ORIGIN, "http://app.local"))
}

async fn login_cookie(
    app: &impl actix_web::dev::Service<
        actix_http::Request,
        Response = actix_web::dev::ServiceResponse,
        Error = actix_web::Error,
    >,
    username: &str,
    password: &str,
) -> actix_web::cookie::Cookie<'static> {
    // Send same-origin headers so this helper also works when the app under test
    // enforces CSRF on login (B-LOW-1); a real browser login always carries Origin.
    let req = with_same_origin(test::TestRequest::post())
        .uri("/api/auth/login")
        .set_json(json!({ "username": username, "password": password }))
        .to_request();
    let resp = test::call_service(app, req).await;
    assert!(resp.status().is_success());

    let set_cookie = resp
        .headers()
        .get(actix_web::http::header::SET_COOKIE)
        .expect("set-cookie header")
        .to_str()
        .expect("set-cookie str")
        .to_string();

    let cookie_pair = set_cookie
        .split(';')
        .next()
        .expect("cookie pair")
        .to_string();
    actix_web::cookie::Cookie::parse(cookie_pair)
        .expect("parse cookie")
        .into_owned()
}

async fn change_password_cookie(
    app: &impl actix_web::dev::Service<
        actix_http::Request,
        Response = actix_web::dev::ServiceResponse,
        Error = actix_web::Error,
    >,
    cookie: &actix_web::cookie::Cookie<'static>,
    current_password: &str,
    new_password: &str,
) -> actix_web::cookie::Cookie<'static> {
    let req = with_cookie(test::TestRequest::post(), cookie)
        .uri("/api/auth/change-password")
        .set_json(json!({
            "current_password": current_password,
            "new_password": new_password
        }))
        .to_request();
    let resp = test::call_service(app, req).await;
    assert!(resp.status().is_success());

    let set_cookie = resp
        .headers()
        .get(actix_web::http::header::SET_COOKIE)
        .expect("set-cookie header")
        .to_str()
        .expect("set-cookie str")
        .to_string();

    let cookie_pair = set_cookie
        .split(';')
        .next()
        .expect("cookie pair")
        .to_string();
    actix_web::cookie::Cookie::parse(cookie_pair)
        .expect("parse cookie")
        .into_owned()
}

async fn login_cookie_active(
    app: &impl actix_web::dev::Service<
        actix_http::Request,
        Response = actix_web::dev::ServiceResponse,
        Error = actix_web::Error,
    >,
    username: &str,
    password: &str,
) -> actix_web::cookie::Cookie<'static> {
    let cookie = login_cookie(app, username, password).await;
    let new_password = format!("{password}-changed");
    change_password_cookie(app, &cookie, password, &new_password).await
}

async fn create_user_as_admin(
    app: &impl actix_web::dev::Service<
        actix_http::Request,
        Response = actix_web::dev::ServiceResponse,
        Error = actix_web::Error,
    >,
    admin_cookie: &actix_web::cookie::Cookie<'static>,
    username: &str,
    password: &str,
) -> i64 {
    let req = with_cookie(test::TestRequest::post(), admin_cookie)
        .uri("/api/admin/users")
        .set_json(json!({ "username": username, "password": password, "role": "user" }))
        .to_request();
    let resp = test::call_service(app, req).await;
    assert_eq!(resp.status(), 201);
    json_body(resp).await["id"].as_i64().expect("user id")
}

async fn create_workout_with_times(
    app: &impl actix_web::dev::Service<
        actix_http::Request,
        Response = actix_web::dev::ServiceResponse,
        Error = actix_web::Error,
    >,
    cookie: &actix_web::cookie::Cookie<'static>,
    start_time: chrono::DateTime<chrono::Utc>,
    end_time: chrono::DateTime<chrono::Utc>,
) -> i64 {
    let workout_id = create_running_workout(app, cookie, start_time).await;

    // The times are stated, as an edit of the times does. "End session" would
    // end a session with nothing logged in it at its start (session_activity).
    let req = with_cookie(test::TestRequest::put(), cookie)
        .uri(&format!("/api/workouts/{workout_id}/times"))
        .set_json(json!({ "start_time": start_time, "end_time": end_time }))
        .to_request();
    let resp = test::call_service(app, req).await;
    assert!(resp.status().is_success());

    workout_id
}

/// Starts a session and leaves it running.
async fn create_running_workout(
    app: &impl actix_web::dev::Service<
        actix_http::Request,
        Response = actix_web::dev::ServiceResponse,
        Error = actix_web::Error,
    >,
    cookie: &actix_web::cookie::Cookie<'static>,
    start_time: chrono::DateTime<chrono::Utc>,
) -> i64 {
    let req = with_cookie(test::TestRequest::post(), cookie)
        .uri("/api/workouts")
        .set_json(json!({
            "date": start_time,
            "start_time": start_time,
            "timezone_offset_minutes": 0
        }))
        .to_request();
    let resp = test::call_service(app, req).await;
    assert_eq!(resp.status(), 201);
    json_body(resp).await["id"].as_i64().expect("workout id")
}

/// A password for an account of one test, put together here and kept nowhere.
fn a_test_password() -> String {
    ["only", "for", "this", "test"].join("-")
}

/// Puts a session's last activity at a moment of the test's choosing, as if the
/// last thing logged in it had been logged then.
async fn set_last_activity(db: &Database, workout_id: i64, at: chrono::DateTime<chrono::Utc>) {
    let done = sqlx::query("UPDATE workouts SET last_activity_time = ? WHERE id = ?")
        .bind(at)
        .bind(workout_id)
        .execute(&db.pool().await)
        .await
        .expect("set the last activity");
    assert_eq!(done.rows_affected(), 1);
}

/// Adds an exercise and leaves it open, which moves the session's last activity
/// to the moment of the call.
async fn add_exercise_to_workout(
    app: &impl actix_web::dev::Service<
        actix_http::Request,
        Response = actix_web::dev::ServiceResponse,
        Error = actix_web::Error,
    >,
    cookie: &actix_web::cookie::Cookie<'static>,
    workout_id: i64,
    exercise_type: &str,
    start_time: chrono::DateTime<chrono::Utc>,
) -> i64 {
    let req = with_cookie(test::TestRequest::post(), cookie)
        .uri(&format!("/api/workouts/{workout_id}/exercises"))
        .set_json(json!({
            "exercise_type": exercise_type,
            "start_time": start_time
        }))
        .to_request();
    let resp = test::call_service(app, req).await;
    assert_eq!(resp.status(), 201);
    json_body(resp).await["id"].as_i64().expect("exercise id")
}

async fn create_exercise_for_workout(
    app: &impl actix_web::dev::Service<
        actix_http::Request,
        Response = actix_web::dev::ServiceResponse,
        Error = actix_web::Error,
    >,
    cookie: &actix_web::cookie::Cookie<'static>,
    workout_id: i64,
    exercise_type: &str,
    start_time: chrono::DateTime<chrono::Utc>,
    end_time: chrono::DateTime<chrono::Utc>,
) -> i64 {
    let req = with_cookie(test::TestRequest::post(), cookie)
        .uri(&format!("/api/workouts/{workout_id}/exercises"))
        .set_json(json!({
            "exercise_type": exercise_type,
            "start_time": start_time
        }))
        .to_request();
    let exercise_id = json_body(test::call_service(app, req).await).await["id"]
        .as_i64()
        .expect("exercise id");

    let req = with_cookie(test::TestRequest::put(), cookie)
        .uri(&format!("/api/exercises/{exercise_id}/end"))
        .set_json(json!({ "end_time": end_time }))
        .to_request();
    let resp = test::call_service(app, req).await;
    assert!(resp.status().is_success());

    exercise_id
}

async fn create_set_for_exercise(
    app: &impl actix_web::dev::Service<
        actix_http::Request,
        Response = actix_web::dev::ServiceResponse,
        Error = actix_web::Error,
    >,
    cookie: &actix_web::cookie::Cookie<'static>,
    exercise_id: i64,
    reps: i64,
    weight: f64,
    duration_seconds: Option<i64>,
) {
    let mut payload = json!({ "reps": reps, "weight": weight });
    if let Some(duration) = duration_seconds {
        payload["duration_seconds"] = json!(duration);
    }

    let req = with_cookie(test::TestRequest::post(), cookie)
        .uri(&format!("/api/exercises/{exercise_id}/sets"))
        .set_json(payload)
        .to_request();
    let resp = test::call_service(app, req).await;
    assert_eq!(resp.status(), 201);
}

#[actix_web::test]
async fn create_set_returns_created_set_payload() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "set-payload-user", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "set-payload-user", "passwordpassword").await;
    let now = chrono::Utc::now();

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/workouts")
        .set_json(json!({ "date": now, "start_time": now }))
        .to_request();
    let workout_id = json_body(test::call_service(&app, req).await).await["id"]
        .as_i64()
        .expect("workout id");

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/exercises"))
        .set_json(json!({ "exercise_type": "Bench Press", "start_time": now }))
        .to_request();
    let exercise_id = json_body(test::call_service(&app, req).await).await["id"]
        .as_i64()
        .expect("exercise id");

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/exercises/{exercise_id}/sets"))
        .set_json(json!({
            "reps": 8,
            "weight": 42.5,
            "weight_left": 20.0,
            "weight_right": 22.5,
            "duration_seconds": 60,
            "notes": "controlled",
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 201);
    let set = json_body(resp).await;

    assert!(set["id"].as_i64().unwrap() > 0);
    assert_eq!(set["exercise_id"], exercise_id);
    assert_eq!(set["reps"], 8);
    assert_eq!(set["weight"], 42.5);
    assert_eq!(set["weight_left"], 20.0);
    assert_eq!(set["weight_right"], 22.5);
    assert_eq!(set["duration_seconds"], 60);
    assert_eq!(set["notes"], "controlled");
}

fn pkce_challenge(verifier: &str) -> String {
    let digest = Sha256::digest(verifier.as_bytes());
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(digest)
}

async fn register_oauth_client(
    app: &impl actix_web::dev::Service<
        actix_http::Request,
        Response = actix_web::dev::ServiceResponse,
        Error = actix_web::Error,
    >,
    scope: &str,
) -> Value {
    register_oauth_client_with_redirects(app, scope, json!(["https://client.example/callback"]))
        .await
}

async fn register_oauth_client_with_redirects(
    app: &impl actix_web::dev::Service<
        actix_http::Request,
        Response = actix_web::dev::ServiceResponse,
        Error = actix_web::Error,
    >,
    scope: &str,
    redirect_uris: Value,
) -> Value {
    let req = test::TestRequest::post()
        .uri("/oauth/register")
        .set_json(json!({
            "client_name": "Test MCP Client",
            "redirect_uris": redirect_uris,
            "scope": scope
        }))
        .to_request();
    let resp = test::call_service(app, req).await;
    assert_eq!(resp.status(), 201);
    json_body(resp).await
}

async fn authorize_oauth_code(
    app: &impl actix_web::dev::Service<
        actix_http::Request,
        Response = actix_web::dev::ServiceResponse,
        Error = actix_web::Error,
    >,
    client_id: &str,
    username: &str,
    password: &str,
    scope: &str,
    verifier: &str,
) -> String {
    let redirect_uri = "https://client.example/callback";
    let challenge = pkce_challenge(verifier);

    let req = test::TestRequest::get()
        .uri(&format!(
            "/oauth/authorize?response_type=code&client_id={}&redirect_uri={}&scope={}&state=test-state&code_challenge={}&code_challenge_method=S256",
            urlencoding::encode(client_id),
            urlencoding::encode(redirect_uri),
            urlencoding::encode(scope),
            urlencoding::encode(&challenge),
        ))
        .to_request();
    let resp = test::call_service(app, req).await;
    assert_eq!(resp.status(), 200);

    let req = test::TestRequest::post()
        .uri("/oauth/authorize")
        .set_form([
            ("response_type", "code"),
            ("client_id", client_id),
            ("redirect_uri", redirect_uri),
            ("scope", scope),
            ("state", "test-state"),
            ("code_challenge", challenge.as_str()),
            ("code_challenge_method", "S256"),
            ("username", username),
            ("password", password),
            ("approve", "yes"),
        ])
        .to_request();
    let resp = test::call_service(app, req).await;
    assert_eq!(resp.status(), 302);
    let location = resp
        .headers()
        .get(actix_web::http::header::LOCATION)
        .expect("location header")
        .to_str()
        .expect("location str");
    location
        .split('?')
        .nth(1)
        .expect("query string")
        .split('&')
        .find_map(|pair| pair.split_once('='))
        .filter(|(key, _)| *key == "code")
        .map(|(_, value)| {
            urlencoding::decode(value)
                .expect("decode code")
                .into_owned()
        })
        .expect("authorization code")
}

async fn exchange_token(
    app: &impl actix_web::dev::Service<
        actix_http::Request,
        Response = actix_web::dev::ServiceResponse,
        Error = actix_web::Error,
    >,
    client_id: &str,
    code: &str,
    verifier: &str,
) -> Value {
    let req = test::TestRequest::post()
        .uri("/oauth/token")
        .insert_header((
            actix_web::http::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        ))
        .set_form([
            ("grant_type", "authorization_code"),
            ("client_id", client_id),
            ("code", code),
            ("redirect_uri", "https://client.example/callback"),
            ("code_verifier", verifier),
        ])
        .to_request();
    let resp = test::call_service(app, req).await;
    assert_eq!(resp.status(), 200);
    json_body(resp).await
}

async fn mcp_call(
    app: &impl actix_web::dev::Service<
        actix_http::Request,
        Response = actix_web::dev::ServiceResponse,
        Error = actix_web::Error,
    >,
    access_token: &str,
    id: i64,
    name: &str,
    arguments: Value,
) -> Value {
    let req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {access_token}"),
        ))
        .set_json(json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": "tools/call",
            "params": {
                "name": name,
                "arguments": arguments
            }
        }))
        .to_request();
    let resp = test::call_service(app, req).await;
    assert_eq!(resp.status(), 200);
    json_body(resp).await
}

async fn latest_mcp_audit_entries(
    db: &Database,
    limit: i64,
) -> Vec<(String, bool, Option<String>)> {
    let pool = db.pool().await;
    let rows = sqlx::query(
        r#"
        SELECT tool_name, success, error_code
        FROM mcp_audit_log
        ORDER BY id DESC
        LIMIT ?
        "#,
    )
    .bind(limit)
    .fetch_all(&pool)
    .await
    .expect("fetch mcp audit log");

    rows.into_iter()
        .map(|row| {
            (
                row.get::<String, _>("tool_name"),
                row.get::<i64, _>("success") != 0,
                row.get::<Option<String>, _>("error_code"),
            )
        })
        .collect()
}

async fn latest_mcp_audit_payload(db: &Database) -> Value {
    let pool = db.pool().await;
    let row = sqlx::query(
        r#"
        SELECT input_summary_json
        FROM mcp_audit_log
        ORDER BY id DESC
        LIMIT 1
        "#,
    )
    .fetch_one(&pool)
    .await
    .expect("fetch mcp audit payload");
    let payload = row
        .get::<Option<String>, _>("input_summary_json")
        .unwrap_or_default();
    serde_json::from_str(&payload).expect("parse mcp audit payload")
}

async fn create_mcp_personal_token(
    app: &impl actix_web::dev::Service<
        actix_http::Request,
        Response = actix_web::dev::ServiceResponse,
        Error = actix_web::Error,
    >,
    cookie: &actix_web::cookie::Cookie<'static>,
    name: &str,
    scopes: &[&str],
    expires_in_days: Option<i64>,
) -> Value {
    let req = with_cookie(test::TestRequest::post(), cookie)
        .uri("/api/mcp/tokens")
        .set_json(json!({
            "name": name,
            "scopes": scopes,
            "expires_in_days": expires_in_days
        }));
    let resp = test::call_service(app, req.to_request()).await;
    assert_eq!(resp.status(), 201);
    json_body(resp).await
}

#[actix_web::test]
async fn workout_stats_empty_workouts_returns_empty_arrays() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    let username = "user-zero";
    let password = "user-zero-password";
    create_user_as_admin(&app, &admin_cookie, username, password).await;
    let user_cookie = login_cookie_active(&app, username, password).await;

    let req = with_cookie(test::TestRequest::get(), &user_cookie)
        .uri("/api/progress/workout-stats")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());

    let body = json_body(resp).await;
    assert!(
        body["popular_hours"].as_array().is_some(),
        "popular_hours should be an array, got: {body}"
    );
    assert!(
        body["duration_distribution"].as_array().is_some(),
        "duration_distribution should be an array, got: {body}"
    );

    assert_eq!(body["popular_hours"].as_array().unwrap().len(), 0);
    assert_eq!(body["duration_distribution"].as_array().unwrap().len(), 0);
}

#[actix_web::test]
async fn workout_stats_exclude_in_progress_zero_duration_workouts() {
    // B-MED-11: an in-progress / abandoned workout has end_time == start_time (zero
    // duration) and must not be counted in the duration stats, which would deflate
    // the average and inflate the 0-30min bucket.
    let _env = TestEnv::new();
    let (db, admin_cookie, app) = setup_test_app().await;

    let username = "stats-user";
    let password = "stats-user-password";
    create_user_as_admin(&app, &admin_cookie, username, password).await;
    let cookie = login_cookie_active(&app, username, password).await;

    // One completed 40-minute workout.
    let start: chrono::DateTime<chrono::Utc> = "2026-03-02T10:00:00Z".parse().unwrap();
    let end = start + chrono::Duration::minutes(40);
    create_workout_with_times(&app, &cookie, start, end).await;

    // One session the app closes by itself. The last thing logged in it came 50
    // minutes after its start, on the same day, so that the test does not depend
    // on the hour it runs at.
    let stale_start = start + chrono::Duration::days(1);
    let stale_id = create_running_workout(&app, &cookie, stale_start).await;
    add_exercise_to_workout(&app, &cookie, stale_id, "Squat", stale_start).await;
    set_last_activity(&db, stale_id, stale_start + chrono::Duration::minutes(50)).await;
    assert_eq!(
        db.auto_close_stale_workouts(30).await.expect("auto close"),
        1
    );

    // One in-progress workout (created, never ended -> end_time == start_time).
    create_running_workout(&app, &cookie, start).await;

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/progress/workout-stats")
        .to_request();
    let body = json_body(test::call_service(&app, req).await).await;

    // The completed and the auto-closed session count, and the average is their
    // real length: 40 and 50 minutes. The in-progress one does not drag it down.
    assert_eq!(body["total_workouts"].as_i64().unwrap(), 2);
    assert_eq!(body["average_duration_minutes"].as_f64().unwrap(), 45.0);
}

#[actix_web::test]
async fn the_agent_door_reports_the_session_figures_of_the_api() {
    let _env = TestEnv::new();
    let (db, admin_cookie, app) = setup_test_app().await;

    let password = a_test_password();
    create_user_as_admin(&app, &admin_cookie, "figures", &password).await;
    let cookie = login_cookie_active(&app, "figures", &password).await;

    // Ended by hand after 40 minutes; closed by the app 50 minutes in; closed by
    // the app with nothing logged; and one still running.
    let start: chrono::DateTime<chrono::Utc> = "2026-03-02T10:00:00Z".parse().unwrap();
    create_workout_with_times(&app, &cookie, start, start + chrono::Duration::minutes(40)).await;
    let stale_start = start + chrono::Duration::days(1);
    let stale_id = create_running_workout(&app, &cookie, stale_start).await;
    add_exercise_to_workout(&app, &cookie, stale_id, "Squat", stale_start).await;
    set_last_activity(&db, stale_id, stale_start + chrono::Duration::minutes(50)).await;
    create_running_workout(&app, &cookie, start + chrono::Duration::days(2)).await;
    assert_eq!(
        db.auto_close_stale_workouts(30).await.expect("auto close"),
        2
    );
    create_running_workout(&app, &cookie, chrono::Utc::now()).await;

    let created = create_mcp_personal_token(
        &app,
        &cookie,
        "Figures",
        &["workouts.read", "progress.read"],
        Some(30),
    )
    .await;
    let token = created["token"].as_str().unwrap().to_string();

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/progress/workout-stats")
        .to_request();
    let api_stats = json_body(test::call_service(&app, req).await).await;
    let door_stats = mcp_call(&app, &token, 1, "get_workout_stats", json!({})).await;
    let door_stats = &door_stats["result"]["structuredContent"];

    assert_eq!(api_stats["total_workouts"], 2);
    assert_eq!(api_stats["average_duration_minutes"], 45);
    assert_eq!(door_stats["total_workouts"], api_stats["total_workouts"]);
    assert_eq!(
        door_stats["average_duration_minutes"],
        api_stats["average_duration_minutes"]
    );

    // Session by session, the door says what the API says.
    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/workouts")
        .to_request();
    let api_list = json_body(test::call_service(&app, req).await).await;
    let door_list = mcp_call(&app, &token, 2, "list_workouts", json!({})).await;
    let facts = |list: &Value| -> Vec<(i64, bool, bool, Option<i64>)> {
        let mut rows: Vec<_> = list
            .as_array()
            .expect("a list of sessions")
            .iter()
            .map(|w| {
                (
                    w["id"].as_i64().unwrap(),
                    w["running"].as_bool().unwrap(),
                    w["counts"].as_bool().unwrap(),
                    w["duration_minutes"].as_i64(),
                )
            })
            .collect();
        rows.sort();
        rows
    };
    let api_facts = facts(&api_list);
    assert_eq!(facts(&door_list["result"]["structuredContent"]), api_facts);
    let lengths: Vec<Option<i64>> = api_facts.iter().map(|row| row.3).collect();
    assert_eq!(lengths, vec![Some(40), Some(50), None, None]);
    assert_eq!(api_facts.iter().filter(|row| row.1).count(), 1);

    // The count and the average of Progress are those of the listed sessions
    // that count, which is how History works its own out.
    let counted: Vec<i64> = api_facts
        .iter()
        .filter(|row| row.2)
        .filter_map(|row| row.3)
        .collect();
    assert_eq!(api_stats["total_workouts"], counted.len());
    let mean = counted.iter().sum::<i64>() as f64 / counted.len() as f64;
    assert_eq!(api_stats["average_duration_minutes"], mean.round() as i64);
}

#[actix_web::test]
async fn health_check_works() {
    let _env = TestEnv::new();
    let (_db, _admin_cookie, app) = setup_test_app().await;

    let req = test::TestRequest::get().uri("/api/health").to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());

    let body = json_body(resp).await;
    assert_eq!(body["status"], "healthy");
    assert!(body.get("timestamp").is_some());
}

#[actix_web::test]
async fn unauthenticated_requests_are_rejected() {
    let _env = TestEnv::new();
    let (_db, _admin_cookie, app) = setup_test_app().await;

    let req = test::TestRequest::get().uri("/api/workouts").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 401);
}

#[actix_web::test]
async fn login_me_logout_flow_works() {
    let _env = TestEnv::new();
    let (_db, app) = setup_test_app_raw().await;

    let cookie = login_cookie(&app, ADMIN_USERNAME, ADMIN_PASSWORD).await;

    // Fresh login should be forced into a password change.
    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/workouts")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 403);

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/auth/me")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());
    let me = json_body(resp).await;
    assert_eq!(me["username"], ADMIN_USERNAME);
    assert_eq!(me["role"], "admin");
    assert_eq!(me["must_change_password"], true);

    let cookie =
        change_password_cookie(&app, &cookie, ADMIN_PASSWORD, ADMIN_PASSWORD_CHANGED).await;
    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/workouts")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/auth/logout")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/workouts")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 401);
}

#[actix_web::test]
async fn admin_only_endpoints_are_forbidden_for_normal_users() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    let _user_id = create_user_as_admin(&app, &admin_cookie, "user1", "passwordpassword").await;
    let user_cookie = login_cookie_active(&app, "user1", "passwordpassword").await;

    let req = with_cookie(test::TestRequest::get(), &user_cookie)
        .uri("/api/admin/users")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 403);

    let req = with_cookie(test::TestRequest::get(), &user_cookie)
        .uri("/api/backups")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 403);
}

#[actix_web::test]
async fn admin_can_reset_user_password_and_revoke_sessions() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    let user_id = create_user_as_admin(&app, &admin_cookie, "resetme", "passwordpassword").await;
    let user_cookie = login_cookie_active(&app, "resetme", "passwordpassword").await;

    let req = with_cookie(test::TestRequest::post(), &admin_cookie)
        .uri(&format!("/api/admin/users/{user_id}/reset-password"))
        .set_json(json!({ "new_password": "newpasswordpassword" }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());

    // Old session is revoked.
    let req = with_cookie(test::TestRequest::get(), &user_cookie)
        .uri("/api/workouts")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 401);

    // Old password no longer works.
    let req = test::TestRequest::post()
        .uri("/api/auth/login")
        .set_json(json!({ "username": "resetme", "password": "passwordpassword" }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 401);

    // New password works.
    let new_cookie = login_cookie(&app, "resetme", "newpasswordpassword").await;
    let req = with_cookie(test::TestRequest::get(), &new_cookie)
        .uri("/api/workouts")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 403);

    let changed_cookie = change_password_cookie(
        &app,
        &new_cookie,
        "newpasswordpassword",
        "newpasswordpassword2",
    )
    .await;
    let req = with_cookie(test::TestRequest::get(), &changed_cookie)
        .uri("/api/workouts")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());
}

#[actix_web::test]
async fn admin_can_delete_user_and_all_user_data() {
    let _env = TestEnv::new();
    let (db, admin_cookie, app) = setup_test_app().await;

    let user_id = create_user_as_admin(&app, &admin_cookie, "deleteme", "passwordpassword").await;
    let user_cookie = login_cookie_active(&app, "deleteme", "passwordpassword").await;

    let now = chrono::Utc::now();
    let req = with_cookie(test::TestRequest::post(), &user_cookie)
        .uri("/api/workouts")
        .set_json(json!({ "date": now, "start_time": now, "notes": "to be deleted" }))
        .to_request();
    let workout_id = json_body(test::call_service(&app, req).await).await["id"]
        .as_i64()
        .unwrap();

    let req = with_cookie(test::TestRequest::delete(), &admin_cookie)
        .uri(&format!("/api/admin/users/{user_id}"))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 204);

    // User can no longer authenticate.
    let req = test::TestRequest::post()
        .uri("/api/auth/login")
        .set_json(json!({ "username": "deleteme", "password": "passwordpassword" }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 401);

    // Domain data is deleted.
    let pool = db.pool().await;
    let workout_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workouts WHERE id = ?")
        .bind(workout_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(workout_count, 0);
}

#[actix_web::test]
async fn cannot_delete_last_admin() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    let req = with_cookie(test::TestRequest::get(), &admin_cookie)
        .uri("/api/auth/me")
        .to_request();
    let me = json_body(test::call_service(&app, req).await).await;
    let admin_id = me["id"].as_i64().unwrap();

    let req = with_cookie(test::TestRequest::delete(), &admin_cookie)
        .uri(&format!("/api/admin/users/{admin_id}"))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 409);
}

#[actix_web::test]
async fn user_foreign_keys_cascade_on_delete() {
    let _env = TestEnv::new();
    let (db, _admin_cookie, _app) = setup_test_app().await;

    let pool = db.pool().await;
    for table in [
        "sessions",
        "workouts",
        "exercises",
        "sets",
        "exercise_settings",
        "workout_templates",
        "workout_template_exercises",
        "workout_template_exercise_settings",
    ] {
        let rows = sqlx::query(&format!("PRAGMA foreign_key_list('{table}')"))
            .fetch_all(&pool)
            .await
            .unwrap();

        let mut found = false;
        for row in rows {
            let target: String = row.try_get("table").unwrap();
            let from: String = row.try_get("from").unwrap();
            let on_delete: String = row.try_get("on_delete").unwrap();
            if target == "users" && from == "user_id" {
                found = true;
                assert_eq!(
                    on_delete, "CASCADE",
                    "{table}.user_id -> users.id should be ON DELETE CASCADE"
                );
            }
        }
        assert!(found, "{table} should have a user_id foreign key");
    }
}

#[actix_web::test]
async fn can_create_template_from_workout_and_start_from_it() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    let _user_id =
        create_user_as_admin(&app, &admin_cookie, "template-user", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "template-user", "passwordpassword").await;

    // In the past, so that no time below lies in the future.
    let now = chrono::Utc::now() - chrono::Duration::minutes(30);
    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/workouts")
        .set_json(json!({ "date": now, "start_time": now, "notes": "source workout" }))
        .to_request();
    let workout_id = json_body(test::call_service(&app, req).await).await["id"]
        .as_i64()
        .unwrap();

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/exercises"))
        .set_json(json!({
            "exercise_type": "Bench Press",
            "start_time": now,
            "notes": "Touch lower chest",
            "per_side_weight": true,
            "split_weight": true,
            "settings": [{ "key": "Bench", "value": "Flat" }]
        }))
        .to_request();
    let exercise_id = json_body(test::call_service(&app, req).await).await["id"]
        .as_i64()
        .unwrap();

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/exercises/{exercise_id}/sets"))
        .set_json(json!({ "reps": 8, "weight": 0, "weight_left": 20, "weight_right": 22.5 }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 201);

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/template"))
        .set_json(json!({ "name": "Push A" }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 201);
    let template = json_body(resp).await;

    let template_id = template["template"]["id"].as_i64().unwrap();
    assert_eq!(template["template"]["name"], "Push A");
    assert_eq!(template["exercises"].as_array().unwrap().len(), 1);
    assert_eq!(template["exercises"][0]["exercise_type"], "Bench Press");
    assert_eq!(template["exercises"][0]["notes"], "Touch lower chest");
    assert_eq!(template["exercises"][0]["per_side_weight"], true);
    assert_eq!(template["exercises"][0]["split_weight"], true);
    assert_eq!(template["exercises"][0]["settings"][0]["key"], "Bench");
    assert_eq!(template["exercises"][0]["settings"][0]["value"], "Flat");

    let later = now + chrono::Duration::minutes(5);
    let req = with_cookie(test::TestRequest::put(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/end"))
        .set_json(json!({ "end_time": later }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let template_start = later + chrono::Duration::minutes(5);
    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/templates/{template_id}/start"))
        .set_json(json!({
            "date": template_start,
            "start_time": template_start,
            "timezone_offset_minutes": -60
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 201);
    let started_workout_id = json_body(resp).await["id"].as_i64().unwrap();

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri(&format!("/api/workouts/{started_workout_id}"))
        .to_request();
    let started = json_body(test::call_service(&app, req).await).await;

    // The session holds the plan, and no exercise before the person gets to it.
    assert_eq!(started["exercises"].as_array().unwrap().len(), 0);
    assert_eq!(started["plan"]["id"], template_id);
    assert_eq!(started["plan"]["name"], "Push A");
    let planned = &started["plan"]["exercises"];
    assert_eq!(planned.as_array().unwrap().len(), 1);
    assert_eq!(planned[0]["exercise_type"], "Bench Press");
    assert_eq!(planned[0]["notes"], "Touch lower chest");
    assert_eq!(planned[0]["per_side_weight"], true);
    assert_eq!(planned[0]["split_weight"], true);
    assert_eq!(planned[0]["settings"][0]["key"], "Bench");
}

#[actix_web::test]
async fn starting_a_second_template_session_while_one_is_active_conflicts() {
    // B-LOW-13: the single-active-session invariant is enforced atomically at the
    // INSERT, so a second start (before the first is ended) is rejected with 409.
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "one-session", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "one-session", "passwordpassword").await;
    let now = chrono::Utc::now();

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/templates")
        .set_json(json!({
            "name": "Full Body",
            "exercises": [
                { "exercise_type": "Deadlift", "per_side_weight": false, "split_weight": false }
            ]
        }))
        .to_request();
    let template = json_body(test::call_service(&app, req).await).await;
    let template_id = template["template"]["id"].as_i64().unwrap();

    let start_body = json!({
        "date": now,
        "start_time": now,
        "timezone_offset_minutes": 0
    });

    // First start succeeds and leaves an active session.
    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/templates/{template_id}/start"))
        .set_json(&start_body)
        .to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 201);

    // Second start (session still active) is rejected.
    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/templates/{template_id}/start"))
        .set_json(&start_body)
        .to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 409);
}

#[actix_web::test]
async fn can_duplicate_template_with_same_exercise_metadata() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    let _user_id =
        create_user_as_admin(&app, &admin_cookie, "template-copy", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "template-copy", "passwordpassword").await;

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/templates")
        .set_json(json!({
            "name": "Leg Day",
            "exercises": [
                {
                    "exercise_type": "Hack Squat",
                    "notes": "Feet slightly forward",
                    "per_side_weight": false,
                    "split_weight": false,
                    "settings": [
                        { "key": "Stance", "value": "Medium" }
                    ]
                }
            ]
        }))
        .to_request();
    let original = json_body(test::call_service(&app, req).await).await;
    let original_id = original["template"]["id"].as_i64().unwrap();
    assert_eq!(original["exercises"][0]["notes"], "Feet slightly forward");

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/templates/{original_id}/duplicate"))
        .set_json(json!({ "name": "Leg Day Copy" }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 201);
    let duplicate = json_body(resp).await;

    let duplicate_id = duplicate["template"]["id"].as_i64().unwrap();
    assert_ne!(duplicate_id, original_id);
    assert_eq!(duplicate["template"]["name"], "Leg Day Copy");
    assert_eq!(duplicate["exercises"].as_array().unwrap().len(), 1);
    assert_eq!(duplicate["exercises"][0]["exercise_type"], "Hack Squat");
    assert_eq!(duplicate["exercises"][0]["notes"], "Feet slightly forward");
    assert_eq!(duplicate["exercises"][0]["settings"][0]["key"], "Stance");
    assert_eq!(duplicate["exercises"][0]["settings"][0]["value"], "Medium");

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/templates")
        .to_request();
    let listed = json_body(test::call_service(&app, req).await).await;
    let templates = listed.as_array().unwrap();
    assert_eq!(templates.len(), 2);
    assert!(templates
        .iter()
        .any(|template| { template["id"] == duplicate_id && template["exercise_count"] == 1 }));
}

#[actix_web::test]
async fn start_template_rolls_back_when_template_data_is_invalid() {
    let _env = TestEnv::new();
    let (db, admin_cookie, app) = setup_test_app().await;

    let user_id =
        create_user_as_admin(&app, &admin_cookie, "template-bad", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "template-bad", "passwordpassword").await;

    let now = chrono::Utc::now();
    let pool = db.pool().await;
    let template_id: i64 = sqlx::query_scalar(
        r#"
        INSERT INTO workout_templates (user_id, name, created_at, updated_at)
        VALUES (?, ?, ?, ?)
        RETURNING id
        "#,
    )
    .bind(user_id)
    .bind("Broken Template")
    .bind(now)
    .bind(now)
    .fetch_one(&pool)
    .await
    .unwrap();

    sqlx::query(
        r#"
        INSERT INTO workout_template_exercises (
            user_id, template_id, position, exercise_type, notes, per_side_weight, split_weight
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(user_id)
    .bind(template_id)
    .bind(0_i64)
    .bind("")
    .bind("corrupt row")
    .bind(false)
    .bind(false)
    .execute(&pool)
    .await
    .unwrap();

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/templates/{template_id}/start"))
        .set_json(json!({
            "date": now,
            "start_time": now,
            "timezone_offset_minutes": -60
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);

    let workout_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workouts WHERE user_id = ?")
        .bind(user_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(workout_count, 0);
}

#[actix_web::test]
async fn workout_and_exercise_flow_works_for_normal_user() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    let _user_id = create_user_as_admin(&app, &admin_cookie, "user2", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "user2", "passwordpassword").await;

    let now = chrono::Utc::now();

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/workouts")
        .set_json(json!({
            "date": now,
            "start_time": now,
            "notes": "test workout",
            "timezone_offset_minutes": -60
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 201);
    let workout_id = json_body(resp).await["id"].as_i64().expect("workout id");

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/exercises"))
        .set_json(json!({
            "exercise_type": "Bench Press",
            "start_time": now,
            "notes": "warmup",
            "split_weight": true,
            "settings": [
                {"key": "bench_angle", "value": "15"},
                {"key": "seat_height", "value": "3"}
            ]
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 201);
    let exercise_id = json_body(resp).await["id"].as_i64().expect("exercise id");

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/exercises/{exercise_id}/sets"))
        .set_json(json!({
            "reps": 10,
            "weight": 50.0,
            "weight_left": 25.0,
            "weight_right": 27.5,
            "notes": "felt good",
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 201);

    let req = with_cookie(test::TestRequest::put(), &cookie)
        .uri(&format!("/api/exercises/{exercise_id}/end"))
        .set_json(json!({
            "end_time": now + chrono::Duration::minutes(10),
            "notes": "done",
            "split_weight": true,
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}"))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());
    let body = json_body(resp).await;

    assert_eq!(body["workout"]["id"], workout_id);
    assert_eq!(body["exercises"].as_array().unwrap().len(), 1);
    let exercise = &body["exercises"][0]["exercise"];
    assert_eq!(exercise["exercise_type"], "Bench Press");
    assert_eq!(exercise["split_weight"], true);
    assert_eq!(exercise["settings"].as_array().unwrap().len(), 2);
}

#[actix_web::test]
async fn hidden_tracking_setting_does_not_consume_visible_settings_limit() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(
        &app,
        &admin_cookie,
        "settings-limit-user",
        "passwordpassword",
    )
    .await;
    let cookie = login_cookie_active(&app, "settings-limit-user", "passwordpassword").await;
    let now = chrono::Utc::now();

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/workouts")
        .set_json(json!({ "date": now, "start_time": now, "notes": "settings limit" }))
        .to_request();
    let workout_id = json_body(test::call_service(&app, req).await).await["id"]
        .as_i64()
        .expect("workout id");

    let mut settings: Vec<_> = (0..24)
        .map(|i| json!({ "key": format!("setting_{i}"), "value": "1" }))
        .collect();
    settings.push(json!({ "key": "_tracking_fields", "value": "reps,time,weight" }));

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/exercises"))
        .set_json(json!({
            "exercise_type": "Plank",
            "start_time": now,
            "settings": settings
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 201);

    let mut too_many_settings: Vec<_> = (0..25)
        .map(|i| json!({ "key": format!("visible_{i}"), "value": "1" }))
        .collect();
    too_many_settings.push(json!({ "key": "_tracking_fields", "value": "reps,time,weight" }));

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/exercises"))
        .set_json(json!({
            "exercise_type": "Side plank",
            "start_time": now,
            "settings": too_many_settings
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);
}

#[actix_web::test]
async fn data_is_scoped_per_user() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    let _ = create_user_as_admin(&app, &admin_cookie, "alice", "passwordpassword").await;
    let _ = create_user_as_admin(&app, &admin_cookie, "bob", "passwordpassword").await;

    let alice = login_cookie_active(&app, "alice", "passwordpassword").await;
    let bob = login_cookie_active(&app, "bob", "passwordpassword").await;

    let now = chrono::Utc::now();
    let req = with_cookie(test::TestRequest::post(), &alice)
        .uri("/api/workouts")
        .set_json(json!({ "date": now, "start_time": now, "notes": "alice workout" }))
        .to_request();
    let workout_id = json_body(test::call_service(&app, req).await).await["id"]
        .as_i64()
        .unwrap();

    let req = with_cookie(test::TestRequest::get(), &bob)
        .uri(&format!("/api/workouts/{workout_id}"))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 404);

    let req = with_cookie(test::TestRequest::get(), &bob)
        .uri("/api/workouts")
        .to_request();
    let workouts = json_body(test::call_service(&app, req).await).await;
    assert!(workouts.as_array().unwrap().is_empty());
}

#[actix_web::test]
async fn update_workout_times_can_update_notes_and_feedback() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    let _user_id = create_user_as_admin(&app, &admin_cookie, "u4", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "u4", "passwordpassword").await;

    // In the past, so that no time typed below lies in the future.
    let now = chrono::Utc::now() - chrono::Duration::minutes(20);
    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/workouts")
        .set_json(json!({ "date": now, "start_time": now, "notes": "initial" }))
        .to_request();
    let workout_id = json_body(test::call_service(&app, req).await).await["id"]
        .as_i64()
        .expect("workout id");

    let later = now + chrono::Duration::minutes(10);
    let req = with_cookie(test::TestRequest::put(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/times"))
        .set_json(json!({
            "start_time": now,
            "end_time": later,
            "notes": "updated notes",
            "feedback": "😐"
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}"))
        .to_request();
    let body = json_body(test::call_service(&app, req).await).await;
    assert_eq!(body["workout"]["notes"], "updated notes");
    assert_eq!(body["workout"]["feedback"], "😐");
}

#[actix_web::test]
async fn update_workout_times_preserves_notes_and_feedback_when_omitted() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    let _user_id = create_user_as_admin(&app, &admin_cookie, "u5", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "u5", "passwordpassword").await;

    // In the past, so that no time typed below lies in the future.
    let now = chrono::Utc::now() - chrono::Duration::minutes(20);
    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/workouts")
        .set_json(json!({ "date": now, "start_time": now, "notes": "initial notes" }))
        .to_request();
    let workout_id = json_body(test::call_service(&app, req).await).await["id"]
        .as_i64()
        .expect("workout id");

    let end_time = now + chrono::Duration::minutes(1);
    let req = with_cookie(test::TestRequest::put(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/end"))
        .set_json(json!({ "end_time": end_time, "notes": "keep me", "feedback": "😊" }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());

    let later = now + chrono::Duration::minutes(10);
    let req = with_cookie(test::TestRequest::put(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/times"))
        .set_json(json!({
            "start_time": now,
            "end_time": later
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}"))
        .to_request();
    let body = json_body(test::call_service(&app, req).await).await;
    assert_eq!(body["workout"]["notes"], "keep me");
    assert_eq!(body["workout"]["feedback"], "😊");
}

#[actix_web::test]
async fn workouts_are_auto_closed_after_inactivity_and_marked() {
    let _env = TestEnv::new();
    let (db, admin_cookie, app) = setup_test_app().await;

    let _user_id = create_user_as_admin(&app, &admin_cookie, "u6", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "u6", "passwordpassword").await;

    // Started two hours ago. The last thing logged in it came 75 minutes in,
    // which is 45 minutes ago.
    let start = chrono::Utc::now() - chrono::Duration::hours(2);
    let last_logged = start + chrono::Duration::minutes(75);
    let workout_id = create_running_workout(&app, &cookie, start).await;
    add_exercise_to_workout(&app, &cookie, workout_id, "Row", last_logged).await;
    set_last_activity(&db, workout_id, last_logged).await;

    // Active within the limit: left alone.
    assert_eq!(
        db.auto_close_stale_workouts(60).await.expect("auto close"),
        0
    );
    // Past the limit: closed.
    assert_eq!(
        db.auto_close_stale_workouts(30).await.expect("auto close"),
        1
    );

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}"))
        .to_request();
    let body = json_body(test::call_service(&app, req).await).await;

    let workout = &body["workout"];
    assert!(workout["auto_closed_at"].is_string());

    // It ends at the last thing logged, not when the limit ran out.
    let start_time = chrono::DateTime::parse_from_rfc3339(workout["start_time"].as_str().unwrap())
        .unwrap()
        .with_timezone(&chrono::Utc);
    let end_time = chrono::DateTime::parse_from_rfc3339(workout["end_time"].as_str().unwrap())
        .unwrap()
        .with_timezone(&chrono::Utc);
    assert_eq!(
        end_time, last_logged,
        "the end is the last activity, with no limit added and not the moment of closing"
    );
    assert_eq!(workout["running"], false);
    assert_eq!(workout["counts"], true);
    assert_eq!(workout["duration_minutes"], 75);

    let new_end = start_time + chrono::Duration::minutes(45);
    let req = with_cookie(test::TestRequest::put(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/times"))
        .set_json(json!({
            "start_time": start_time,
            "end_time": new_end
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}"))
        .to_request();
    let body = json_body(test::call_service(&app, req).await).await;
    assert!(body["workout"]["auto_closed_at"].is_null());
    assert_eq!(body["workout"]["duration_minutes"], 45);
}

#[actix_web::test]
async fn a_session_auto_closed_with_nothing_logged_is_not_running_and_does_not_count() {
    let _env = TestEnv::new();
    let (db, admin_cookie, app) = setup_test_app().await;

    let password = a_test_password();
    create_user_as_admin(&app, &admin_cookie, "u7", &password).await;
    let cookie = login_cookie_active(&app, "u7", &password).await;

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/templates")
        .set_json(json!({
            "name": "Full Body",
            "exercises": [
                { "exercise_type": "Deadlift", "per_side_weight": false, "split_weight": false }
            ]
        }))
        .to_request();
    let template = json_body(test::call_service(&app, req).await).await;
    let template_id = template["template"]["id"].as_i64().unwrap();

    // Started two hours ago and never touched.
    let start = chrono::Utc::now() - chrono::Duration::hours(2);
    let stale_id = create_running_workout(&app, &cookie, start).await;

    // While it runs, a second session cannot start.
    let now = chrono::Utc::now();
    let start_body = json!({ "date": now, "start_time": now, "timezone_offset_minutes": 0 });
    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/templates/{template_id}/start"))
        .set_json(&start_body)
        .to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 409);

    assert_eq!(
        db.auto_close_stale_workouts(30).await.expect("auto close"),
        1
    );
    // Closing is done once: the closed session is not picked up again.
    assert_eq!(
        db.auto_close_stale_workouts(30).await.expect("auto close"),
        0
    );

    // It ends when it started, is marked, and neither runs nor counts.
    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/workouts")
        .to_request();
    let list = json_body(test::call_service(&app, req).await).await;
    let listed = list
        .as_array()
        .unwrap()
        .iter()
        .find(|w| w["id"].as_i64() == Some(stale_id))
        .expect("the stale session is listed");
    assert_eq!(listed["end_time"], listed["start_time"]);
    assert!(listed["auto_closed_at"].is_string());
    assert_eq!(listed["running"], false);
    assert_eq!(listed["counts"], false);
    assert!(listed["duration_minutes"].is_null());

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/progress/workout-stats")
        .to_request();
    let stats = json_body(test::call_service(&app, req).await).await;
    assert_eq!(stats["total_workouts"], 0);

    // Saving its times back as they are, as an agent adding a note does, types no
    // end: the session keeps its mark and does not start running again.
    let req = with_cookie(test::TestRequest::put(), &cookie)
        .uri(&format!("/api/workouts/{stale_id}/times"))
        .set_json(json!({
            "start_time": listed["start_time"],
            "end_time": listed["end_time"],
            "notes": "Left early"
        }))
        .to_request();
    assert!(test::call_service(&app, req).await.status().is_success());
    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri(&format!("/api/workouts/{stale_id}"))
        .to_request();
    let saved = json_body(test::call_service(&app, req).await).await;
    assert_eq!(saved["workout"]["notes"], "Left early");
    assert!(saved["workout"]["auto_closed_at"].is_string());
    assert_eq!(saved["workout"]["running"], false);

    // A new session starts, and it is the running one.
    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/templates/{template_id}/start"))
        .set_json(&start_body)
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 201);
    let new_id = json_body(resp).await["id"]
        .as_i64()
        .expect("new session id");

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/workouts")
        .to_request();
    let list = json_body(test::call_service(&app, req).await).await;
    let running: Vec<i64> = list
        .as_array()
        .unwrap()
        .iter()
        .filter(|w| w["running"] == true)
        .filter_map(|w| w["id"].as_i64())
        .collect();
    assert_eq!(running, vec![new_id]);
}

#[actix_web::test]
async fn logs_endpoints_work_and_enforce_limits() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    let _user_id = create_user_as_admin(&app, &admin_cookie, "user3", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "user3", "passwordpassword").await;

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/logs")
        .set_json(json!([
            {"level": "info", "msg": "hello"},
            {"level": "warn", "message": "world", "target": "ui"}
        ]))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());

    let too_many = (0..1001).map(|i| json!({ "idx": i })).collect::<Vec<_>>();
    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/logs")
        .set_json(too_many)
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 413);

    // B-MED-6: a debug entry whose serialized metadata exceeds 2048 bytes with a
    // multibyte character straddling byte 2048 must not panic the worker.
    let big = "é".repeat(1100); // ~2200 bytes, boundary lands mid-character
    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/logs")
        .set_json(json!([
            { "level": "debug", "message": "m", "metadata": { "x": big } }
        ]))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(
        resp.status().is_success(),
        "oversized multibyte metadata must be truncated safely, not panic"
    );
}

#[actix_web::test]
async fn backups_endpoints_create_list_restore_delete_admin_only() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;
    let now = chrono::Utc::now();

    let req = with_cookie(test::TestRequest::post(), &admin_cookie)
        .uri("/api/workouts")
        .set_json(json!({ "date": now, "start_time": now, "notes": "before" }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 201);

    let req = with_cookie(test::TestRequest::post(), &admin_cookie)
        .uri("/api/backups")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 201);
    let backup = json_body(resp).await;
    let filename = backup["filename"].as_str().expect("filename").to_string();

    let req = with_cookie(test::TestRequest::get(), &admin_cookie)
        .uri("/api/backups")
        .to_request();
    let backups = json_body(test::call_service(&app, req).await).await;
    assert!(backups
        .as_array()
        .unwrap()
        .iter()
        .any(|b| b["filename"] == filename));

    let req = with_cookie(test::TestRequest::post(), &admin_cookie)
        .uri("/api/workouts")
        .set_json(json!({ "date": now, "start_time": now, "notes": "after" }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 201);

    let req = with_cookie(test::TestRequest::get(), &admin_cookie)
        .uri("/api/workouts")
        .to_request();
    let workouts = json_body(test::call_service(&app, req).await).await;
    assert_eq!(workouts.as_array().unwrap().len(), 2);

    let req = with_cookie(test::TestRequest::post(), &admin_cookie)
        .uri(&format!("/api/backups/{filename}/restore"))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());

    let req = with_cookie(test::TestRequest::get(), &admin_cookie)
        .uri("/api/workouts")
        .to_request();
    let workouts = json_body(test::call_service(&app, req).await).await;
    assert_eq!(workouts.as_array().unwrap().len(), 1);

    let req = with_cookie(test::TestRequest::delete(), &admin_cookie)
        .uri(&format!("/api/backups/{filename}"))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());
}

#[actix_web::test]
async fn restoring_a_backup_of_an_older_version_brings_it_up_to_date() {
    // A backup made before schema version 16 has no `workout_facts` view and holds
    // auto-closed sessions in the old text format. Restoring it must leave the app
    // working at once, not only after a restart.
    let _env = TestEnv::new();
    let (db, admin_cookie, app) = setup_test_app().await;

    // Take the database back to version 15, with one session the old auto-close closed.
    let pool = db.pool().await;
    let admin_id: i64 = sqlx::query_scalar("SELECT id FROM users WHERE username = ?")
        .bind(ADMIN_USERNAME)
        .fetch_one(&pool)
        .await
        .expect("admin id");
    sqlx::query(
        r#"
        INSERT INTO workouts (user_id, date, start_time, end_time, last_activity_time, auto_closed_at)
        VALUES (?, '2026-05-04T17:00:00.000+00:00', '2026-05-04T17:00:00.000+00:00',
                '2026-05-04 18:10:00', '2026-05-04T17:40:00.000+00:00',
                '2026-05-04T18:10:30.000+00:00')
        "#,
    )
    .bind(admin_id)
    .execute(&pool)
    .await
    .expect("insert old auto-closed session");
    sqlx::query("DELETE FROM schema_version WHERE version >= 16")
        .execute(&pool)
        .await
        .expect("remove the version 16 marker");
    sqlx::query("DROP VIEW workout_facts")
        .execute(&pool)
        .await
        .expect("drop the view");

    let req = with_cookie(test::TestRequest::post(), &admin_cookie)
        .uri("/api/backups")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 201);
    let filename = json_body(resp).await["filename"]
        .as_str()
        .expect("filename")
        .to_string();

    let req = with_cookie(test::TestRequest::post(), &admin_cookie)
        .uri(&format!("/api/backups/{filename}/restore"))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());

    let req = with_cookie(test::TestRequest::get(), &admin_cookie)
        .uri("/api/workouts")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    let workouts = json_body(resp).await;
    let workouts = workouts.as_array().unwrap();
    assert_eq!(workouts.len(), 1);
    assert_eq!(workouts[0]["end_time"], "2026-05-04T17:40:00Z");
    assert!(workouts[0]["auto_closed_at"].is_string());
    assert_eq!(workouts[0]["running"], false);
    assert_eq!(workouts[0]["counts"], true);
    assert_eq!(workouts[0]["duration_minutes"], 40);
}

#[actix_web::test]
async fn restoring_a_corrupt_backup_is_rejected_and_keeps_the_app_alive() {
    // B-MED-8: a corrupt / unreadable archive must be rejected before the live pool
    // is torn down, so a failed restore can't take the whole app down.
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    // Write a bogus archive with a valid backup name into the backups dir.
    let filename = "swolemate_corrupt.tar.gz";
    std::fs::write(
        std::path::Path::new("backups").join(filename),
        b"this is not a gzip archive",
    )
    .expect("write corrupt backup");

    let req = with_cookie(test::TestRequest::post(), &admin_cookie)
        .uri(&format!("/api/backups/{filename}/restore"))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(
        resp.status(),
        400,
        "a corrupt archive must be rejected, not tear down the pool"
    );

    // The app must still serve requests (the pool was never closed).
    let now = chrono::Utc::now();
    let req = with_cookie(test::TestRequest::post(), &admin_cookie)
        .uri("/api/workouts")
        .set_json(json!({ "date": now, "start_time": now }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(
        resp.status(),
        201,
        "the database pool must remain usable after a rejected restore"
    );
}

#[actix_web::test]
async fn schema_backfill_amsterdam_timezone_offsets_dst_aware() {
    let _env = TestEnv::new();

    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite:database/swolemate.db")
        .await
        .expect("connect sqlite");
    schema::setup_schema(&pool).await.expect("setup_schema");

    // Determine default user id (created by schema v5 bootstrap).
    let default_user_id: i64 = sqlx::query_scalar("SELECT id FROM users ORDER BY id ASC LIMIT 1")
        .fetch_one(&pool)
        .await
        .expect("default user id");

    let summer: chrono::DateTime<chrono::Utc> = "2025-07-01T08:00:00Z".parse().unwrap();
    let winter: chrono::DateTime<chrono::Utc> = "2025-01-15T08:00:00Z".parse().unwrap();

    for started_at in [summer, winter] {
        sqlx::query(
            r#"
            INSERT INTO workouts (user_id, date, start_time, end_time, notes, feedback, timezone_offset_minutes)
            VALUES (?, ?, ?, ?, NULL, NULL, NULL)
            "#,
        )
        .bind(default_user_id)
        .bind(started_at)
        .bind(started_at)
        .bind(started_at + chrono::Duration::minutes(1))
        .execute(&pool)
        .await
        .expect("insert workout");
    }

    sqlx::query("DELETE FROM schema_version WHERE version = 4")
        .execute(&pool)
        .await
        .expect("delete schema v4 marker");

    schema::setup_schema(&pool)
        .await
        .expect("setup_schema applies v4 backfill");

    let rows = sqlx::query(
        r#"
        SELECT start_time, timezone_offset_minutes
        FROM workouts
        WHERE start_time IN (?, ?)
        "#,
    )
    .bind(summer)
    .bind(winter)
    .fetch_all(&pool)
    .await
    .expect("select backfilled offsets");

    assert_eq!(rows.len(), 2);
    for row in rows {
        let start_time: chrono::DateTime<chrono::Utc> = row.try_get("start_time").unwrap();
        let offset: i64 = row.try_get("timezone_offset_minutes").unwrap();
        if start_time == summer {
            assert_eq!(offset, -120);
        } else if start_time == winter {
            assert_eq!(offset, -60);
        } else {
            panic!("unexpected start_time: {start_time}");
        }
    }
}

#[actix_web::test]
async fn schema_creates_oauth_and_mcp_foundation_tables() {
    let _env = TestEnv::new();

    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite:database/swolemate.db")
        .await
        .expect("connect sqlite");
    schema::setup_schema(&pool).await.expect("setup_schema");

    let version_exists: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM schema_version WHERE version = 9")
            .fetch_one(&pool)
            .await
            .expect("schema version 9 marker");
    assert_eq!(version_exists, 1);

    for table_name in [
        "oauth_clients",
        "oauth_authorization_codes",
        "oauth_access_tokens",
        "oauth_refresh_tokens",
        "oauth_consents",
        "mcp_audit_log",
    ] {
        let exists: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name = ?",
        )
        .bind(table_name)
        .fetch_one(&pool)
        .await
        .expect("table existence");
        assert_eq!(exists, 1, "missing table {table_name}");
    }

    let version_exists: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM schema_version WHERE version = 10")
            .fetch_one(&pool)
            .await
            .expect("schema version 10 marker");
    assert_eq!(version_exists, 1);

    let version_exists: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM schema_version WHERE version = 11")
            .fetch_one(&pool)
            .await
            .expect("schema version 11 marker");
    assert_eq!(version_exists, 1);

    for table_name in [
        "oauth_authorization_codes",
        "oauth_access_tokens",
        "oauth_refresh_tokens",
        "oauth_consents",
    ] {
        let fks = sqlx::query(&format!("PRAGMA foreign_key_list('{table_name}')"))
            .fetch_all(&pool)
            .await
            .expect("foreign key list");

        let has_client_fk = fks.iter().any(|row| {
            let foreign_table: String = row.try_get("table").expect("fk table");
            let from_column: String = row.try_get("from").expect("fk from");
            foreign_table == "oauth_clients" && from_column == "client_id"
        });

        assert!(
            has_client_fk,
            "missing oauth_clients(client_id) foreign key on {table_name}"
        );
    }

    let fks = sqlx::query("PRAGMA foreign_key_list('mcp_tokens')")
        .fetch_all(&pool)
        .await
        .expect("mcp_tokens foreign key list");
    let has_user_fk = fks.iter().any(|row| {
        let foreign_table: String = row.try_get("table").expect("fk table");
        let from_column: String = row.try_get("from").expect("fk from");
        foreign_table == "users" && from_column == "user_id"
    });
    assert!(has_user_fk, "missing users(id) foreign key on mcp_tokens");
}

#[actix_web::test]
async fn validation_rejects_invalid_set_payloads() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    let _user_id = create_user_as_admin(&app, &admin_cookie, "user4", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "user4", "passwordpassword").await;

    let now = chrono::Utc::now();
    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/workouts")
        .set_json(json!({
            "date": now,
            "start_time": now,
            "notes": null,
        }))
        .to_request();
    let workout_id = json_body(test::call_service(&app, req).await).await["id"]
        .as_i64()
        .unwrap();

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/exercises"))
        .set_json(json!({
            "exercise_type": "Bench Press",
            "start_time": now,
            "notes": null,
        }))
        .to_request();
    let exercise_id = json_body(test::call_service(&app, req).await).await["id"]
        .as_i64()
        .unwrap();

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/exercises/{exercise_id}/sets"))
        .set_json(json!({
            "reps": 10,
            "weight": -1.0,
            "notes": null
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/exercises/{exercise_id}/sets"))
        .set_json(json!({
            "reps": 10,
            "weight": 20.0,
            "weight_left": 10.0,
            "notes": null
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);
}

#[actix_web::test]
async fn invalid_backup_filenames_are_rejected_before_io() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    let req = with_cookie(test::TestRequest::post(), &admin_cookie)
        .uri("/api/backups/..tar.gz/restore")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);

    let req = with_cookie(test::TestRequest::delete(), &admin_cookie)
        .uri("/api/backups/not-a-backup.zip")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);
}

#[actix_web::test]
async fn repeated_failed_logins_do_not_lock_the_owner_out() {
    // Regression for the permanent-lockout DoS (B-HIGH-1): a stream of bad passwords
    // must NOT freeze the account. Every wrong attempt returns a uniform 401 (never
    // a distinct 429 that would leak account existence, B-MED-1), and the legitimate
    // owner's correct password still authenticates afterwards.
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;
    create_user_as_admin(&app, &admin_cookie, "lockme", "lockme-password").await;

    for _ in 0..6 {
        let req = test::TestRequest::post()
            .uri("/api/auth/login")
            .set_json(json!({ "username": "lockme", "password": "wrong-password" }))
            .to_request();
        let resp = test::call_service(&app, req).await;
        assert_eq!(
            resp.status(),
            401,
            "a bad password must return a uniform 401, not an account-lock 429"
        );
    }

    // The owner can still log in — the failed attempts did not lock the account.
    let req = test::TestRequest::post()
        .uri("/api/auth/login")
        .set_json(json!({ "username": "lockme", "password": "lockme-password" }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(
        resp.status().is_success(),
        "correct password must still authenticate after repeated failures"
    );
}

#[actix_web::test]
async fn login_does_not_leak_account_existence_via_status() {
    // B-MED-1: unknown, disabled, and wrong-password accounts must all return the
    // same 401 so an attacker cannot enumerate usernames from the response.
    let _env = TestEnv::new();
    let (db, admin_cookie, app) = setup_test_app().await;
    create_user_as_admin(&app, &admin_cookie, "realuser", "realuser-password").await;

    // Disable a second account.
    create_user_as_admin(&app, &admin_cookie, "disableduser", "disabled-password").await;
    sqlx::query(
        "UPDATE users SET disabled_at = CURRENT_TIMESTAMP WHERE LOWER(username) = 'disableduser'",
    )
    .execute(&db.pool().await)
    .await
    .expect("disable user");

    for username in ["realuser", "disableduser", "ghostuser"] {
        let req = test::TestRequest::post()
            .uri("/api/auth/login")
            .set_json(json!({ "username": username, "password": "wrong-password" }))
            .to_request();
        let resp = test::call_service(&app, req).await;
        assert_eq!(
            resp.status(),
            401,
            "login for {username} must return 401 regardless of account state"
        );
    }
}

#[actix_web::test]
async fn login_is_rate_limited_by_ip_across_usernames() {
    let _env = TestEnv::new();
    let _attempts_guard = EnvVarGuard::set("LOGIN_RATE_LIMIT_ATTEMPTS", "3");
    let _window_guard = EnvVarGuard::set("LOGIN_RATE_LIMIT_WINDOW_SECONDS", "600");
    let (_db, app) = setup_test_app_raw().await;

    for i in 0..3 {
        let req = test::TestRequest::post()
            .uri("/api/auth/login")
            .insert_header(("x-real-ip", "203.0.113.50"))
            .set_json(json!({ "username": format!("nouser-{i}"), "password": "wrong-password" }))
            .to_request();
        let resp = test::call_service(&app, req).await;
        assert_eq!(resp.status(), 401);
    }

    let req = test::TestRequest::post()
        .uri("/api/auth/login")
        .insert_header(("x-real-ip", "203.0.113.50"))
        .set_json(json!({ "username": "another-user", "password": "wrong-password" }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 429);
}

#[actix_web::test]
async fn csrf_blocks_mutating_authenticated_requests_without_origin_in_production_mode() {
    let _env = TestEnv::new();
    let session_cfg = auth::SessionConfig::for_env("production");
    let (_db, app) = setup_test_app_raw_with_cfg(session_cfg).await;

    let cookie = login_cookie(&app, ADMIN_USERNAME, ADMIN_PASSWORD).await;

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/auth/change-password")
        .set_json(json!({
            "current_password": ADMIN_PASSWORD,
            "new_password": ADMIN_PASSWORD_CHANGED
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 403);

    let req = with_same_origin(with_cookie(test::TestRequest::post(), &cookie))
        .uri("/api/auth/change-password")
        .set_json(json!({
            "current_password": ADMIN_PASSWORD,
            "new_password": ADMIN_PASSWORD_CHANGED
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());
}

#[actix_web::test]
async fn csrf_blocks_login_without_origin_in_production_mode() {
    // B-LOW-1: the login endpoint skips session auth but still establishes a
    // session, so it must honour the CSRF origin check like any other mutating
    // request. A cross-site POST (no matching Origin) is rejected; a same-origin
    // POST succeeds.
    let _env = TestEnv::new();
    let session_cfg = auth::SessionConfig::for_env("production");
    let (_db, app) = setup_test_app_raw_with_cfg(session_cfg).await;

    let req = test::TestRequest::post()
        .uri("/api/auth/login")
        .set_json(json!({ "username": ADMIN_USERNAME, "password": ADMIN_PASSWORD }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(
        resp.status(),
        403,
        "cross-site login must be blocked by CSRF"
    );

    let req = with_same_origin(test::TestRequest::post())
        .uri("/api/auth/login")
        .set_json(json!({ "username": ADMIN_USERNAME, "password": ADMIN_PASSWORD }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success(), "same-origin login must succeed");
}

#[actix_web::test]
async fn request_ip_trusts_x_real_ip_only_when_configured() {
    // B-LOW-4: the spoofable X-Real-IP header is only honoured when we're told we
    // sit behind a trusted proxy; otherwise the real peer address is used so a
    // client can't forge its source IP to dodge per-IP rate limiting.
    use std::net::SocketAddr;
    use swolemate_server::auth::rate_limit::request_ip;

    let _env = TestEnv::new(); // sets TRUST_PROXY_HEADERS=true
    let peer: SocketAddr = "203.0.113.9:5555".parse().unwrap();
    let build = || {
        test::TestRequest::default()
            .peer_addr(peer)
            .insert_header(("x-real-ip", "198.51.100.23"))
            .to_http_request()
    };

    // Trusted proxy: the forwarded client IP wins.
    assert_eq!(request_ip(&build()).as_deref(), Some("198.51.100.23"));

    // Not trusted: the spoofable header is ignored, real peer address used.
    let _guard = EnvVarGuard::set("TRUST_PROXY_HEADERS", "false");
    assert_eq!(request_ip(&build()).as_deref(), Some("203.0.113.9"));
}

#[actix_web::test]
async fn admin_disable_user_revokes_existing_session() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    let user_id = create_user_as_admin(&app, &admin_cookie, "disableme", "passwordpassword").await;
    let user_cookie = login_cookie_active(&app, "disableme", "passwordpassword").await;

    let req = with_cookie(test::TestRequest::post(), &admin_cookie)
        .uri(&format!("/api/admin/users/{user_id}/disable"))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());

    let req = with_cookie(test::TestRequest::get(), &user_cookie)
        .uri("/api/workouts")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 401);
}

#[actix_web::test]
async fn mcp_auth_is_rate_limited_per_ip_before_db_lookup() {
    // B-MED-3: an unauthenticated flood of bogus bearer tokens is throttled by IP
    // (before any token DB lookup) so it cannot amplify into unbounded DB work.
    let _env = TestEnv::new();
    let _limit = EnvVarGuard::set("MCP_AUTH_RATE_LIMIT_PER_MINUTE", "3");
    let (_db, app) = setup_test_app_raw().await;

    let ip = "198.51.100.77";
    let mut statuses = Vec::new();
    for _ in 0..4 {
        let req = test::TestRequest::post()
            .uri("/mcp")
            .insert_header(("x-real-ip", ip))
            .insert_header((actix_web::http::header::AUTHORIZATION, "Bearer bogus-token"))
            .set_json(json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {} }))
            .to_request();
        statuses.push(test::call_service(&app, req).await.status().as_u16());
    }

    // The first three bogus attempts are admitted (and rejected as unauthorized);
    // the fourth is throttled before it reaches the token lookup.
    assert_eq!(statuses[0], 401);
    assert_eq!(
        statuses[3], 429,
        "auth attempts must be rate limited per IP"
    );
}

#[actix_web::test]
async fn changing_password_revokes_mcp_tokens() {
    // B-MED-4: a leaked MCP bearer token must not survive the owner rotating their
    // password — the canonical response to compromise.
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;
    create_user_as_admin(&app, &admin_cookie, "mcp-pw-revoke", "passwordpassword").await;
    let user_cookie = login_cookie_active(&app, "mcp-pw-revoke", "passwordpassword").await;

    let created =
        create_mcp_personal_token(&app, &user_cookie, "Leaked", &["workouts.read"], Some(30)).await;
    let token = created["token"].as_str().unwrap().to_string();

    // The token works before the password change.
    let req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {token}"),
        ))
        .set_json(json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {} }))
        .to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 200);

    // The owner changes their password.
    let change_req = with_cookie(test::TestRequest::post(), &user_cookie)
        .uri("/api/auth/change-password")
        .set_json(json!({
            // login_cookie_active already rotated the password to `<pw>-changed`.
            "current_password": "passwordpassword-changed",
            "new_password": "brand-new-password"
        }))
        .to_request();
    assert!(test::call_service(&app, change_req)
        .await
        .status()
        .is_success());

    // The previously-valid token is now rejected.
    let req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {token}"),
        ))
        .set_json(json!({ "jsonrpc": "2.0", "id": 2, "method": "initialize", "params": {} }))
        .to_request();
    assert_eq!(
        test::call_service(&app, req).await.status(),
        401,
        "MCP token must be revoked by a password change"
    );
}

#[actix_web::test]
async fn admin_cannot_disable_last_admin_and_can_re_enable_users() {
    // B-MED-7: disabling the last active admin is rejected (mirrors delete_user),
    // and a disabled account can be recovered via the new enable route.
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    // Find the sole admin's id.
    let req = with_cookie(test::TestRequest::get(), &admin_cookie)
        .uri("/api/admin/users")
        .to_request();
    let users = json_body(test::call_service(&app, req).await).await;
    let admin_id = users
        .as_array()
        .unwrap()
        .iter()
        .find(|u| u["role"] == "admin")
        .expect("admin present")["id"]
        .as_i64()
        .expect("admin id");

    // Disabling the only admin must be rejected with a conflict.
    let req = with_cookie(test::TestRequest::post(), &admin_cookie)
        .uri(&format!("/api/admin/users/{admin_id}/disable"))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(
        resp.status(),
        409,
        "must not be able to disable the last admin"
    );

    // A normal user can be disabled then re-enabled.
    let user_id = create_user_as_admin(&app, &admin_cookie, "toggleme", "passwordpassword").await;

    let req = with_cookie(test::TestRequest::post(), &admin_cookie)
        .uri(&format!("/api/admin/users/{user_id}/disable"))
        .to_request();
    assert!(test::call_service(&app, req).await.status().is_success());

    // While disabled, login fails.
    let req = test::TestRequest::post()
        .uri("/api/auth/login")
        .set_json(json!({ "username": "toggleme", "password": "passwordpassword" }))
        .to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 401);

    // Re-enable, and login works again.
    let req = with_cookie(test::TestRequest::post(), &admin_cookie)
        .uri(&format!("/api/admin/users/{user_id}/enable"))
        .to_request();
    assert!(test::call_service(&app, req).await.status().is_success());

    let req = test::TestRequest::post()
        .uri("/api/auth/login")
        .set_json(json!({ "username": "toggleme", "password": "passwordpassword" }))
        .to_request();
    assert!(
        test::call_service(&app, req).await.status().is_success(),
        "re-enabled user must be able to log in"
    );
}

#[actix_web::test]
async fn session_is_rotated_when_near_expiry() {
    let _env = TestEnv::new();
    let mut session_cfg = auth::SessionConfig::for_env("development");
    session_cfg.session_ttl_days = 90;
    session_cfg.rotate_if_expires_within_days = 30;
    let (db, app) = setup_test_app_raw_with_cfg(session_cfg).await;

    let cookie = login_cookie(&app, ADMIN_USERNAME, ADMIN_PASSWORD).await;
    let cookie =
        change_password_cookie(&app, &cookie, ADMIN_PASSWORD, ADMIN_PASSWORD_CHANGED).await;
    let old_token = cookie.value().to_string();
    let old_hash = auth::hash_session_token(&old_token);

    let pool = db.pool().await;
    sqlx::query(
        r#"
        UPDATE sessions
        SET expires_at = datetime('now', '+1 day')
        WHERE session_hash = ?
        "#,
    )
    .bind(&old_hash)
    .execute(&pool)
    .await
    .expect("set session expiry");

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/workouts")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());
    let set_cookie = resp
        .headers()
        .get(actix_web::http::header::SET_COOKIE)
        .expect("rotation set-cookie")
        .to_str()
        .expect("set-cookie str")
        .to_string();
    let new_cookie = actix_web::cookie::Cookie::parse(
        set_cookie
            .split(';')
            .next()
            .expect("cookie pair")
            .to_string(),
    )
    .expect("parse cookie")
    .into_owned();
    assert_ne!(new_cookie.value(), old_token);

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/workouts")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 401);

    let req = with_cookie(test::TestRequest::get(), &new_cookie)
        .uri("/api/workouts")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());
}

#[actix_web::test]
async fn api_concurrency_returns_503_when_queue_times_out() {
    let _env = TestEnv::new();
    let _max_inflight = EnvVarGuard::set("API_MAX_INFLIGHT", "1");
    let _timeout_ms = EnvVarGuard::set("API_CONCURRENCY_TIMEOUT_MS", "15");

    let (_db, app) =
        setup_test_app_raw_with_cfg_and_concurrency(auth::SessionConfig::for_env("development"))
            .await;
    let cookie = login_cookie(&app, ADMIN_USERNAME, ADMIN_PASSWORD).await;
    let cookie =
        change_password_cookie(&app, &cookie, ADMIN_PASSWORD, ADMIN_PASSWORD_CHANGED).await;

    let slow_call = async {
        let req = with_cookie(test::TestRequest::get(), &cookie)
            .uri("/api/test/slow")
            .to_request();
        test::call_service(&app, req).await
    };
    let busy_call = async {
        let mut statuses = Vec::new();
        for delay in [10u64, 40, 80, 120] {
            tokio::time::sleep(std::time::Duration::from_millis(delay)).await;
            let req = with_cookie(test::TestRequest::get(), &cookie)
                .uri("/api/workouts")
                .to_request();
            statuses.push(test::call_service(&app, req).await.status().as_u16());
        }
        statuses
    };

    let (slow_resp, busy_statuses) = tokio::join!(slow_call, busy_call);
    assert!(slow_resp.status().is_success());
    assert!(
        busy_statuses.contains(&503),
        "expected at least one 503, got statuses: {:?}",
        busy_statuses
    );
}

#[actix_web::test]
async fn replace_sets_endpoint_replaces_existing_sets_and_validates_payload() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "sets-user", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "sets-user", "passwordpassword").await;
    let now = chrono::Utc::now();

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/workouts")
        .set_json(json!({ "date": now, "start_time": now, "notes": "sets workout" }))
        .to_request();
    let workout_id = json_body(test::call_service(&app, req).await).await["id"]
        .as_i64()
        .expect("workout id");

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/exercises"))
        .set_json(json!({ "exercise_type": "Squat", "start_time": now }))
        .to_request();
    let exercise_id = json_body(test::call_service(&app, req).await).await["id"]
        .as_i64()
        .expect("exercise id");

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/exercises/{exercise_id}/sets"))
        .set_json(json!({ "reps": 5, "weight": 80.0 }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 201);

    let req = with_cookie(test::TestRequest::put(), &cookie)
        .uri(&format!("/api/exercises/{exercise_id}/sets"))
        .set_json(json!([
            { "reps": 3, "weight": 90.0, "notes": "heavy" },
            { "reps": 0, "weight": 20.0, "duration_seconds": 75 }
        ]))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());
    let replaced = json_body(resp).await;
    assert_eq!(replaced.as_array().unwrap().len(), 2);

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}"))
        .to_request();
    let workout = json_body(test::call_service(&app, req).await).await;
    let sets = workout["exercises"][0]["sets"].as_array().unwrap();
    assert_eq!(sets.len(), 2);
    assert_eq!(sets[0]["reps"], 3);
    assert_eq!(sets[0]["weight"], 90.0);
    assert_eq!(sets[1]["reps"], 0);
    assert_eq!(sets[1]["duration_seconds"], 75);

    let req = with_cookie(test::TestRequest::put(), &cookie)
        .uri(&format!("/api/exercises/{exercise_id}/sets"))
        .set_json(json!([
            { "reps": 10, "weight": 20.0, "weight_left": 10.0 }
        ]))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/exercises/{exercise_id}/sets"))
        .set_json(json!({ "reps": 0, "weight": 0.0 }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);

    // B-LOW-7: the REST replace-sets endpoint bounds the array size (the same
    // MAX_SETS_PER_EXERCISE_REPLACE cap the MCP tool enforces), so a client can't
    // submit an unbounded payload.
    let too_many_sets = (0..101)
        .map(|_| json!({ "reps": 5, "weight": 20.0 }))
        .collect::<Vec<_>>();
    let req = with_cookie(test::TestRequest::put(), &cookie)
        .uri(&format!("/api/exercises/{exercise_id}/sets"))
        .set_json(json!(too_many_sets))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);
    assert!(json_body(resp).await["error"]
        .as_str()
        .unwrap()
        .contains("at most 100"));
}

#[actix_web::test]
async fn exercise_and_progress_endpoints_are_covered() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "phase2-user", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "phase2-user", "passwordpassword").await;
    let now = chrono::Utc::now();

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/workouts")
        .set_json(json!({ "date": now, "start_time": now, "notes": "phase2" }))
        .to_request();
    let workout_id = json_body(test::call_service(&app, req).await).await["id"]
        .as_i64()
        .expect("workout id");

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/exercises"))
        .set_json(json!({
            "exercise_type": "Incline Bench",
            "start_time": now,
            "notes": "first"
        }))
        .to_request();
    let exercise_id = json_body(test::call_service(&app, req).await).await["id"]
        .as_i64()
        .expect("exercise id");

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/exercises/{exercise_id}/sets"))
        .set_json(json!({ "reps": 6, "weight": 70.0 }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 201);

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/exercises/types")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());
    let types = json_body(resp).await;
    assert!(types
        .as_array()
        .unwrap()
        .iter()
        .any(|t| t.as_str() == Some("Incline Bench")));

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/exercises/last/Incline%20Bench")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());
    // The session is still running, and "last time" is a session that counts.
    // `tests/exercise_standing.rs` covers what it gives once one does.
    let last = json_body(resp).await;
    assert!(last.is_null(), "{last}");

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/progress/exercise/Incline%20Bench")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());
    let progress = json_body(resp).await;
    assert!(!progress.as_array().unwrap().is_empty());

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/progress/volume?exercise_type=Incline%20Bench")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());
    let volume = json_body(resp).await;
    assert!(volume["weekly_volume"].is_array());
    assert!(volume["monthly_volume"].is_array());
    assert!(volume["personal_records"].is_object());

    let req = with_cookie(test::TestRequest::delete(), &cookie)
        .uri(&format!("/api/exercises/{exercise_id}"))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}"))
        .to_request();
    let workout = json_body(test::call_service(&app, req).await).await;
    assert_eq!(workout["exercises"].as_array().unwrap().len(), 0);

    let req = with_cookie(test::TestRequest::delete(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}"))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}"))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 404);
}

#[actix_web::test]
async fn progress_overview_reports_periods_timed_stats_and_pr_feed() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "overview-user", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "overview-user", "passwordpassword").await;

    let current_time = chrono::Utc::now() - chrono::Duration::days(1);
    let previous_period_time = current_time - chrono::Duration::days(8);

    let previous_workout = create_workout_with_times(
        &app,
        &cookie,
        previous_period_time,
        previous_period_time + chrono::Duration::minutes(45),
    )
    .await;
    let previous_bench = create_exercise_for_workout(
        &app,
        &cookie,
        previous_workout,
        "Bench Press",
        previous_period_time,
        previous_period_time + chrono::Duration::minutes(20),
    )
    .await;
    create_set_for_exercise(&app, &cookie, previous_bench, 5, 80.0, None).await;

    let current_workout = create_workout_with_times(
        &app,
        &cookie,
        current_time,
        current_time + chrono::Duration::minutes(60),
    )
    .await;
    let current_bench = create_exercise_for_workout(
        &app,
        &cookie,
        current_workout,
        "Bench Press",
        current_time,
        current_time + chrono::Duration::minutes(25),
    )
    .await;
    create_set_for_exercise(&app, &cookie, current_bench, 5, 90.0, None).await;

    let current_plank = create_exercise_for_workout(
        &app,
        &cookie,
        current_workout,
        "Plank",
        current_time + chrono::Duration::minutes(30),
        current_time + chrono::Duration::minutes(40),
    )
    .await;
    create_set_for_exercise(&app, &cookie, current_plank, 0, 0.0, Some(45)).await;
    create_set_for_exercise(&app, &cookie, current_plank, 0, 0.0, Some(75)).await;

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/progress/overview?timezone_offset_minutes=0")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());
    let overview = json_body(resp).await;

    assert_eq!(overview["last_7_days"]["label"], "Last 7 days");
    assert_eq!(overview["last_7_days"]["workouts"], 1);
    assert_eq!(overview["last_7_days"]["timed_sets"], 2);
    assert_eq!(overview["last_7_days"]["total_timed_duration_seconds"], 120);
    assert_eq!(overview["last_7_days"]["comparison"]["workouts_delta"], 0);
    assert!(overview["last_7_days"]["pr_count"].as_i64().unwrap() >= 1);
    assert!(
        overview["last_7_days"]["recent_best_count"]
            .as_i64()
            .unwrap()
            >= 1
    );

    let prs = overview["recent_prs"].as_array().expect("recent prs");
    let recent_bests = overview["recent_bests"].as_array().expect("recent bests");
    assert!(prs.iter().any(|pr| {
        pr["exercise_type"] == "Bench Press"
            && pr["pr_type"] == "estimated_1rm"
            && pr["previous_value"].as_f64() == Some(90.0)
    }));
    assert!(prs.iter().any(|pr| {
        pr["exercise_type"] == "Plank"
            && pr["pr_type"] == "timed_duration"
            && pr["previous_value"].as_f64() == Some(45.0)
    }));
    assert!(recent_bests.iter().any(|pr| {
        pr["exercise_type"] == "Plank"
            && pr["pr_type"] == "timed_duration"
            && pr["previous_value"].as_f64() == Some(45.0)
    }));

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/progress/volume?exercise_type=Plank")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());
    let volume = json_body(resp).await;
    assert_eq!(volume["timed_records"]["longest_set_seconds"], 75);
    assert_eq!(
        volume["timed_records"]["best_session_duration_seconds"],
        120
    );
    assert_eq!(volume["timed_records"]["lifetime_duration_seconds"], 120);
    assert_eq!(volume["timed_records"]["average_set_duration_seconds"], 60);
}

#[actix_web::test]
async fn last_exercise_data_can_exclude_the_active_workout() {
    // "Last time" should mean a prior session, never the one the card is in.
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "last-exclude", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "last-exclude", "passwordpassword").await;

    let prev_start = chrono::Utc::now() - chrono::Duration::days(7);
    let prev_workout = create_workout_with_times(
        &app,
        &cookie,
        prev_start,
        prev_start + chrono::Duration::minutes(30),
    )
    .await;
    let prev_exercise = create_exercise_for_workout(
        &app,
        &cookie,
        prev_workout,
        "Lat pulldown",
        prev_start,
        prev_start + chrono::Duration::minutes(20),
    )
    .await;
    create_set_for_exercise(&app, &cookie, prev_exercise, 10, 40.0, None).await;

    // A current, in-progress occurrence of the same exercise.
    // In the past, so that no time below lies in the future.
    let now = chrono::Utc::now() - chrono::Duration::minutes(40);
    let current_workout =
        create_workout_with_times(&app, &cookie, now, now + chrono::Duration::minutes(30)).await;
    let current_exercise = create_exercise_for_workout(
        &app,
        &cookie,
        current_workout,
        "Lat pulldown",
        now,
        now + chrono::Duration::minutes(20),
    )
    .await;

    // It has no set yet, so it is not a session of the exercise.
    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/exercises/last/Lat%20pulldown")
        .to_request();
    let last = json_body(test::call_service(&app, req).await).await;
    assert_eq!(last["exercise"]["workout_id"], prev_workout);

    // With a set, and without exclusion, the latest occurrence is the current one.
    create_set_for_exercise(&app, &cookie, current_exercise, 8, 45.0, None).await;
    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/exercises/last/Lat%20pulldown")
        .to_request();
    let last = json_body(test::call_service(&app, req).await).await;
    assert_eq!(last["exercise"]["workout_id"], current_workout);

    // Excluding the active workout returns the prior session instead.
    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri(&format!(
            "/api/exercises/last/Lat%20pulldown?exclude_workout_id={current_workout}"
        ))
        .to_request();
    let last = json_body(test::call_service(&app, req).await).await;
    assert_eq!(last["exercise"]["id"], prev_exercise);
    assert_eq!(last["exercise"]["workout_id"], prev_workout);
    assert_eq!(last["sets"].as_array().unwrap().len(), 1);
}

#[actix_web::test]
async fn volume_estimated_1rm_ignores_high_rep_sets() {
    // The Brzycki estimate is only valid for 1–12 reps. A high-rep set must not
    // inflate the estimated 1RM baseline used by the Today PR markers.
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "est-1rm-cap", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "est-1rm-cap", "passwordpassword").await;

    // In the past, so that no time below lies in the future.
    let now = chrono::Utc::now() - chrono::Duration::minutes(40);
    let workout =
        create_workout_with_times(&app, &cookie, now, now + chrono::Duration::minutes(30)).await;
    let exercise = create_exercise_for_workout(
        &app,
        &cookie,
        workout,
        "Abs crunches",
        now,
        now + chrono::Duration::minutes(20),
    )
    .await;

    // 20 reps @ 12kg would give an inflated 25.41 if uncapped; 10 reps @ 15kg
    // gives a valid 20.0. The capped estimate must be 20.0, not 25.41.
    create_set_for_exercise(&app, &cookie, exercise, 20, 12.0, None).await;
    create_set_for_exercise(&app, &cookie, exercise, 10, 15.0, None).await;

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/progress/volume?exercise_type=Abs%20crunches")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());
    let volume = json_body(resp).await;

    assert_eq!(
        volume["personal_records"]["estimated_max_1rm"].as_f64(),
        Some(20.0)
    );
    let weekly = volume["weekly_volume"].as_array().expect("weekly volume");
    let max_weekly = weekly
        .iter()
        .filter_map(|w| w["max_estimated_1rm"].as_f64())
        .fold(0.0_f64, f64::max);
    assert_eq!(max_weekly, 20.0);
}

#[actix_web::test]
async fn volume_stats_can_exclude_the_active_workout() {
    // The Today PR baseline must exclude the in-progress workout, otherwise a
    // current-session PR set would be compared against a baseline already
    // containing it and the marker would vanish on reload.
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "volume-exclude", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "volume-exclude", "passwordpassword").await;

    let prev_start = chrono::Utc::now() - chrono::Duration::days(7);
    let prev_workout = create_workout_with_times(
        &app,
        &cookie,
        prev_start,
        prev_start + chrono::Duration::minutes(30),
    )
    .await;
    let prev_exercise = create_exercise_for_workout(
        &app,
        &cookie,
        prev_workout,
        "Deadlift",
        prev_start,
        prev_start + chrono::Duration::minutes(20),
    )
    .await;
    // 5 reps @ 100kg -> estimated 1RM 112.5
    create_set_for_exercise(&app, &cookie, prev_exercise, 5, 100.0, None).await;

    // In the past, so that no time below lies in the future.
    let now = chrono::Utc::now() - chrono::Duration::minutes(40);
    let current_workout =
        create_workout_with_times(&app, &cookie, now, now + chrono::Duration::minutes(30)).await;
    let current_exercise = create_exercise_for_workout(
        &app,
        &cookie,
        current_workout,
        "Deadlift",
        now,
        now + chrono::Duration::minutes(20),
    )
    .await;
    // 5 reps @ 120kg -> estimated 1RM 135.0 (a fresh PR in the active session)
    create_set_for_exercise(&app, &cookie, current_exercise, 5, 120.0, None).await;

    // Default: baseline includes the current PR set.
    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/progress/volume?exercise_type=Deadlift")
        .to_request();
    let volume = json_body(test::call_service(&app, req).await).await;
    assert_eq!(
        volume["personal_records"]["estimated_max_1rm"].as_f64(),
        Some(135.0)
    );

    // Excluding the active workout yields the prior-session baseline only.
    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri(&format!(
            "/api/progress/volume?exercise_type=Deadlift&exclude_workout_id={current_workout}"
        ))
        .to_request();
    let volume = json_body(test::call_service(&app, req).await).await;
    assert_eq!(
        volume["personal_records"]["estimated_max_1rm"].as_f64(),
        Some(112.5)
    );
    assert_eq!(
        volume["personal_records"]["all_time_max_weight"].as_f64(),
        Some(100.0)
    );
}

#[actix_web::test]
async fn progress_overview_empty_and_invalid_timezone_are_handled() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "overview-empty", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "overview-empty", "passwordpassword").await;

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/progress/overview?timezone_offset_minutes=0")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());
    let overview = json_body(resp).await;
    assert_eq!(overview["last_7_days"]["workouts"], 0);
    assert_eq!(overview["last_30_days"]["sets"], 0);
    assert_eq!(overview["recent_prs"].as_array().unwrap().len(), 0);
    assert_eq!(overview["recent_bests"].as_array().unwrap().len(), 0);

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/progress/overview?timezone_offset_minutes=900")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);
}

#[actix_web::test]
async fn validation_boundaries_reject_out_of_range_and_oversized_payloads() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "bounds-user", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "bounds-user", "passwordpassword").await;
    let now = chrono::Utc::now();

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/workouts")
        .set_json(json!({
            "date": now,
            "start_time": now,
            "timezone_offset_minutes": 900
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/workouts")
        .set_json(json!({
            "date": now,
            "start_time": now,
            "timezone_offset_minutes": -841
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/workouts")
        .set_json(json!({
            "date": now,
            "start_time": now,
            "notes": "N".repeat(2001)
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/workouts")
        .set_json(json!({ "date": now, "start_time": now, "notes": "ok" }))
        .to_request();
    let workout_id = json_body(test::call_service(&app, req).await).await["id"]
        .as_i64()
        .expect("workout id");

    let req = with_cookie(test::TestRequest::put(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/end"))
        .set_json(json!({
            "end_time": now + chrono::Duration::minutes(1),
            "feedback": "amazing"
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);

    let req = with_cookie(test::TestRequest::put(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/times"))
        .set_json(json!({
            "start_time": now,
            "end_time": now + chrono::Duration::minutes(2),
            "feedback": "excellent"
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);

    let long_type = "X".repeat(81);
    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/exercises"))
        .set_json(json!({
            "exercise_type": long_type,
            "start_time": now
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);

    let long_key = "K".repeat(65);
    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/exercises"))
        .set_json(json!({
            "exercise_type": "Rows",
            "start_time": now,
            "settings": [{ "key": long_key, "value": "1" }]
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);

    let long_value = "V".repeat(129);
    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/exercises"))
        .set_json(json!({
            "exercise_type": "Rows",
            "start_time": now,
            "settings": [{ "key": "pin", "value": long_value }]
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/exercises"))
        .set_json(json!({
            "exercise_type": "Rows",
            "start_time": now,
            "notes": "N".repeat(2001)
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}/exercises"))
        .set_json(json!({
            "exercise_type": "Rows",
            "start_time": now
        }))
        .to_request();
    let exercise_id = json_body(test::call_service(&app, req).await).await["id"]
        .as_i64()
        .expect("exercise id");

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/exercises/{exercise_id}/sets"))
        .set_json(json!({ "reps": 501, "weight": 80.0 }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri(&format!("/api/exercises/{exercise_id}/sets"))
        .set_json(json!({ "reps": 8, "weight": 2001.0 }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);
}

#[actix_web::test]
async fn backup_failure_paths_are_handled_without_crashing() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    let malformed_name = "swolemate_2099-01-02_00-00_manual.tar.gz";
    let malformed_path = std::env::current_dir()
        .expect("cwd")
        .join("backups")
        .join(malformed_name);
    let mut f = std::fs::File::create(&malformed_path).expect("create malformed backup");
    f.write_all(b"not-a-valid-tar-gz")
        .expect("write malformed backup");

    let req = with_cookie(test::TestRequest::get(), &admin_cookie)
        .uri("/api/backups")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());
    let backups = json_body(resp).await;
    assert!(backups.is_array());

    let req = with_cookie(test::TestRequest::delete(), &admin_cookie)
        .uri("/api/backups/swolemate_2099-01-03_00-00_manual.tar.gz")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());
}

#[actix_web::test]
async fn malformed_backup_restore_fails_safely() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    let malformed_name = "swolemate_2099-01-02_00-00_manual.tar.gz";
    let malformed_path = std::env::current_dir()
        .expect("cwd")
        .join("backups")
        .join(malformed_name);
    let mut f = std::fs::File::create(&malformed_path).expect("create malformed backup");
    f.write_all(b"not-a-valid-tar-gz")
        .expect("write malformed backup");

    let req = with_cookie(test::TestRequest::post(), &admin_cookie)
        .uri(&format!("/api/backups/{malformed_name}/restore"))
        .to_request();
    let resp = test::call_service(&app, req).await;
    // The malformed archive is now rejected up front (400) with the live pool intact
    // rather than propagating a 500 after tearing the pool down (B-MED-8).
    assert_eq!(resp.status(), 400);

    // The app is still usable afterwards.
    let req = with_cookie(test::TestRequest::get(), &admin_cookie)
        .uri("/api/workouts")
        .to_request();
    assert!(test::call_service(&app, req).await.status().is_success());
}

#[actix_web::test]
async fn missing_backup_restore_fails_safely() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    let missing_name = "swolemate_2099-01-01_00-00_manual.tar.gz";
    let req = with_cookie(test::TestRequest::post(), &admin_cookie)
        .uri(&format!("/api/backups/{missing_name}/restore"))
        .to_request();
    let resp = test::call_service(&app, req).await;
    // A missing archive is rejected up front (400) without tearing down the pool.
    assert_eq!(resp.status(), 400);

    let req = with_cookie(test::TestRequest::get(), &admin_cookie)
        .uri("/api/workouts")
        .to_request();
    assert!(test::call_service(&app, req).await.status().is_success());
}

#[actix_web::test]
async fn auth_negative_paths_are_rejected() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "auth-neg", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "auth-neg", "passwordpassword").await;

    let req = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/auth/change-password")
        .set_json(json!({
            "current_password": "wrong-password",
            "new_password": "passwordpassword-changed"
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 401);

    let req = test::TestRequest::post()
        .uri("/api/auth/logout")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 401);
}

#[actix_web::test]
async fn admin_list_users_returns_expected_shape_and_members() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    let _ = create_user_as_admin(&app, &admin_cookie, "list-user-a", "passwordpassword").await;
    let _ = create_user_as_admin(&app, &admin_cookie, "list-user-b", "passwordpassword").await;

    let req = with_cookie(test::TestRequest::get(), &admin_cookie)
        .uri("/api/admin/users")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());
    let users = json_body(resp).await;
    let arr = users.as_array().expect("users array");
    assert!(arr
        .iter()
        .any(|u| u["username"] == "admin" && u["role"] == "admin"));
    assert!(arr
        .iter()
        .any(|u| u["username"] == "list-user-a" && u["role"] == "user"));
    assert!(arr
        .iter()
        .any(|u| u["username"] == "list-user-b" && u["role"] == "user"));
    assert!(arr.iter().all(|u| {
        u.get("id").is_some()
            && u.get("username").is_some()
            && u.get("role").is_some()
            && u.get("disabled_at").is_some()
    }));
}

#[actix_web::test]
async fn negative_contract_paths_return_expected_errors() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "neg-user", "passwordpassword").await;
    let cookie = login_cookie_active(&app, "neg-user", "passwordpassword").await;

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/exercises/last/NoSuchExercise")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.status().is_success());
    let body = json_body(resp).await;
    assert!(body.is_null());

    let req = with_cookie(test::TestRequest::delete(), &cookie)
        .uri("/api/exercises/999999")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 404);

    let req = with_cookie(test::TestRequest::delete(), &cookie)
        .uri("/api/workouts/999999")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 404);

    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/progress/volume")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);
}

#[actix_web::test]
async fn api_concurrency_enforces_logs_backups_and_restore_class_limits() {
    let _env = TestEnv::new();
    let _global = EnvVarGuard::set("API_MAX_INFLIGHT", "8");
    let _logs = EnvVarGuard::set("API_MAX_INFLIGHT_LOGS", "1");
    let _backups = EnvVarGuard::set("API_MAX_INFLIGHT_BACKUPS", "1");
    let _restore = EnvVarGuard::set("API_MAX_INFLIGHT_BACKUP_RESTORE", "1");
    let _timeout = EnvVarGuard::set("API_CONCURRENCY_TIMEOUT_MS", "15");

    let (_db, app) =
        setup_test_app_raw_with_cfg_and_concurrency(auth::SessionConfig::for_env("development"))
            .await;
    let cookie = login_cookie(&app, ADMIN_USERNAME, ADMIN_PASSWORD).await;
    let cookie =
        change_password_cookie(&app, &cookie, ADMIN_PASSWORD, ADMIN_PASSWORD_CHANGED).await;

    for (slow_uri, same_class_uri) in [
        ("/api/logs-slow", "/api/logs-slow"),
        ("/api/backups-slow", "/api/backups-slow"),
        ("/api/backups-slow/restore", "/api/backups-slow/restore"),
    ] {
        let hold = async {
            let req = with_cookie(test::TestRequest::post(), &cookie)
                .uri(slow_uri)
                .to_request();
            test::call_service(&app, req).await
        };

        let contended = async {
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            let req = with_cookie(test::TestRequest::post(), &cookie)
                .uri(same_class_uri)
                .to_request();
            test::call_service(&app, req).await
        };

        let unaffected_global = async {
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            let req = with_cookie(test::TestRequest::get(), &cookie)
                .uri("/api/workouts")
                .to_request();
            test::call_service(&app, req).await
        };

        let (hold_resp, contended_resp, global_resp) =
            tokio::join!(hold, contended, unaffected_global);
        assert!(hold_resp.status().is_success());
        assert_eq!(contended_resp.status(), 503, "uri={same_class_uri}");
        assert!(global_resp.status().is_success(), "uri={same_class_uri}");
    }
}

#[actix_web::test]
async fn oauth_metadata_and_client_registration_work() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (_db, _admin_cookie, app) = setup_test_app().await;

    let req = test::TestRequest::get()
        .uri("/.well-known/oauth-authorization-server")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    let metadata = json_body(resp).await;
    assert!(metadata["authorization_endpoint"]
        .as_str()
        .unwrap()
        .ends_with("/oauth/authorize"));
    assert!(metadata["token_endpoint"]
        .as_str()
        .unwrap()
        .ends_with("/oauth/token"));

    let req = test::TestRequest::get()
        .uri("/.well-known/oauth-protected-resource")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    let resource = json_body(resp).await;
    assert!(resource["resource"].as_str().unwrap().ends_with("/mcp"));
    assert_eq!(
        resource["scopes_supported"].as_array().unwrap(),
        &vec![
            json!("workouts.read"),
            json!("progress.read"),
            json!("workouts.write")
        ]
    );

    let registered = register_oauth_client(&app, "workouts.read progress.read").await;
    assert_eq!(registered["token_endpoint_auth_method"], "none");
    assert_eq!(registered["response_types"][0], "code");

    let req = test::TestRequest::post()
        .uri("/oauth/register")
        .set_json(json!({
            "client_name": "Invalid Scope Client",
            "redirect_uris": ["https://client.example/callback"],
            "scope": "workouts.read admin.write"
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);
    let body = json_body(resp).await;
    assert_eq!(body["error"], "invalid_scope");
}

#[actix_web::test]
async fn oauth_registration_rejects_non_loopback_http_redirect_uris() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (_db, _admin_cookie, app) = setup_test_app().await;

    let req = test::TestRequest::post()
        .uri("/oauth/register")
        .set_json(json!({
            "client_name": "Bad Client",
            "redirect_uris": ["http://evil.example/callback"],
            "scope": "workouts.read"
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);
    let body = json_body(resp).await;
    assert_eq!(body["error"], "invalid_redirect_uri");
}

#[actix_web::test]
async fn oauth_registration_allows_registered_native_app_redirect_uris() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (_db, _admin_cookie, app) = setup_test_app().await;

    let registered = register_oauth_client_with_redirects(
        &app,
        "workouts.read",
        json!(["swolemate://oauth/callback"]),
    )
    .await;

    assert_eq!(registered["redirect_uris"][0], "swolemate://oauth/callback");
}

#[actix_web::test]
async fn oauth_authorize_page_displays_redirect_host() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (_db, _admin_cookie, app) = setup_test_app().await;

    let registered = register_oauth_client(&app, "workouts.read").await;
    let client_id = registered["client_id"].as_str().unwrap();
    let challenge = pkce_challenge("display-host-verifier");

    let req = test::TestRequest::get()
        .uri(&format!(
            "/oauth/authorize?response_type=code&client_id={}&redirect_uri={}&scope={}&state=test-state&code_challenge={}&code_challenge_method=S256",
            urlencoding::encode(client_id),
            urlencoding::encode("https://client.example/callback"),
            urlencoding::encode("workouts.read"),
            urlencoding::encode(&challenge),
        ))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    let body = String::from_utf8(test::read_body(resp).await.to_vec()).expect("html body");
    assert!(body.contains("Redirect host:</strong> client.example"));
}

#[actix_web::test]
async fn oauth_token_flow_and_read_only_mcp_tools_work() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "mcp-user", "passwordpassword").await;
    let user_cookie = login_cookie_active(&app, "mcp-user", "passwordpassword").await;
    let user_password = "passwordpassword-changed";

    let req = with_cookie(test::TestRequest::post(), &user_cookie)
        .uri("/api/workouts")
        .set_json(json!({
            "date": chrono::Utc::now(),
            "start_time": chrono::Utc::now(),
            "notes": "mcp session"
        }))
        .to_request();
    let workout_resp = test::call_service(&app, req).await;
    assert_eq!(workout_resp.status(), 201);
    let workout_id = json_body(workout_resp).await["id"].as_i64().unwrap();

    let req = with_cookie(test::TestRequest::post(), &user_cookie)
        .uri(&format!("/api/workouts/{workout_id}/exercises"))
        .set_json(json!({
            "exercise_type": "Bench Press",
            "start_time": chrono::Utc::now()
        }))
        .to_request();
    let exercise_resp = test::call_service(&app, req).await;
    assert_eq!(exercise_resp.status(), 201);

    let registered = register_oauth_client(&app, "workouts.read progress.read").await;
    let client_id = registered["client_id"].as_str().unwrap();
    let verifier = "batch2-test-verifier";
    let code = authorize_oauth_code(
        &app,
        client_id,
        "mcp-user",
        user_password,
        "workouts.read progress.read",
        verifier,
    )
    .await;
    let tokens = exchange_token(&app, client_id, &code, verifier).await;
    let access_token = tokens["access_token"].as_str().unwrap();

    let req = test::TestRequest::post()
        .uri("/mcp")
        .set_json(json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {}
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 401);
    let challenge = resp
        .headers()
        .get(actix_web::http::header::WWW_AUTHENTICATE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_string();
    assert!(challenge.contains("Bearer"));
    assert!(challenge.contains(r#"realm="SwoleMate MCP""#));
    assert!(challenge.contains("Authorization: Bearer smcp_..."));
    assert!(!challenge.contains("resource_metadata="));
    let body = json_body(resp).await;
    assert_eq!(body["auth_type"], "bearer_token");
    assert_eq!(body["token_prefix"], "smcp_");
    assert_eq!(body["settings_path"], "/settings");

    let req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {access_token}"),
        ))
        .set_json(json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {}
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    let initialize = json_body(resp).await;
    assert_eq!(initialize["result"]["serverInfo"]["name"], "swolemate");
    assert!(initialize["result"]["instructions"]
        .as_str()
        .unwrap()
        .contains("replace_sets is destructive"));

    let req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {access_token}"),
        ))
        .set_json(json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/list",
            "params": {}
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    let listed = json_body(resp).await;
    assert!(listed["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .any(|tool| tool["name"] == "list_workouts"));
    assert!(listed["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .any(|tool| tool["name"] == "list_templates"));
    assert!(listed["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .any(|tool| {
            tool["name"] == "list_exercise_types"
                && tool["description"]
                    .as_str()
                    .unwrap()
                    .contains("under the spelling used most recently")
        }));

    let listed_types = mcp_call(&app, access_token, 22, "list_exercise_types", json!({})).await;
    assert!(listed_types["result"]["structuredContent"]
        .as_array()
        .unwrap()
        .iter()
        .any(|name| name == "Bench Press"));

    let req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {access_token}"),
        ))
        .set_json(json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {
                "name": "get_workout",
                "arguments": { "id": workout_id }
            }
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    let called = json_body(resp).await;
    assert_eq!(
        called["result"]["structuredContent"]["workout"]["id"],
        workout_id
    );

    let registered = register_oauth_client(&app, "workouts.read").await;
    let limited_client_id = registered["client_id"].as_str().unwrap();
    let limited_code = authorize_oauth_code(
        &app,
        limited_client_id,
        "mcp-user",
        user_password,
        "workouts.read",
        "limited-verifier",
    )
    .await;
    let limited_tokens =
        exchange_token(&app, limited_client_id, &limited_code, "limited-verifier").await;
    let limited_access_token = limited_tokens["access_token"].as_str().unwrap();

    let req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {limited_access_token}"),
        ))
        .set_json(json!({
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {
                "name": "get_workout_stats",
                "arguments": {}
            }
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    let body = json_body(resp).await;
    assert_eq!(body["error"]["message"], "Forbidden");
}

#[actix_web::test]
async fn mcp_initialize_uses_current_protocol_and_rejects_invalid_request_ids() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "mcp-jsonrpc", "passwordpassword").await;
    let user_cookie = login_cookie_active(&app, "mcp-jsonrpc", "passwordpassword").await;
    let created =
        create_mcp_personal_token(&app, &user_cookie, "JSON-RPC", &["workouts.read"], Some(30))
            .await;
    let token = created["token"].as_str().unwrap();

    let req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {token}"),
        ))
        .set_json(json!({
            "jsonrpc": "2.0",
            "id": "init-1",
            "method": "initialize",
            "params": {
                "protocolVersion": "2025-11-25",
                "capabilities": {},
                "clientInfo": {
                    "name": "test-client",
                    "version": "1.0.0"
                }
            }
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    let body = json_body(resp).await;
    assert_eq!(body["id"], "init-1");
    assert_eq!(body["result"]["protocolVersion"], "2025-11-25");
    assert!(body["result"]["instructions"]
        .as_str()
        .unwrap()
        .contains("list_exercise_types"));

    let req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {token}"),
        ))
        .set_json(json!({
            "jsonrpc": "2.0",
            "method": "notifications/unknown",
            "params": {}
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), actix_web::http::StatusCode::ACCEPTED);

    let req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {token}"),
        ))
        .set_json(json!({
            "jsonrpc": "2.0",
            "id": 99,
            "result": {}
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), actix_web::http::StatusCode::ACCEPTED);

    for invalid_payload in [
        json!({
            "jsonrpc": "2.0",
            "id": null,
            "method": "ping",
            "params": {}
        }),
        json!({
            "jsonrpc": "2.0",
            "id": 1.5,
            "method": "ping",
            "params": {}
        }),
    ] {
        let req = test::TestRequest::post()
            .uri("/mcp")
            .insert_header((
                actix_web::http::header::AUTHORIZATION,
                format!("Bearer {token}"),
            ))
            .set_json(invalid_payload)
            .to_request();
        let resp = test::call_service(&app, req).await;
        assert_eq!(resp.status(), 200);
        let body = json_body(resp).await;
        assert_eq!(body["error"]["code"], -32600);
        assert_eq!(body["error"]["message"], "Invalid Request");
    }
}

#[actix_web::test]
async fn mcp_notifications_do_not_emit_json_rpc_responses() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "mcp-notify", "passwordpassword").await;
    let user_cookie = login_cookie_active(&app, "mcp-notify", "passwordpassword").await;
    let created =
        create_mcp_personal_token(&app, &user_cookie, "Notify", &["workouts.read"], Some(30)).await;
    let token = created["token"].as_str().unwrap();

    let req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {token}"),
        ))
        .set_json(json!({
            "jsonrpc": "2.0",
            "method": "notifications/initialized",
            "params": {}
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), actix_web::http::StatusCode::ACCEPTED);
}

#[actix_web::test]
async fn mcp_accepts_json_rpc_batches_and_skips_notification_responses() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "mcp-batch", "passwordpassword").await;
    let user_cookie = login_cookie_active(&app, "mcp-batch", "passwordpassword").await;
    let created =
        create_mcp_personal_token(&app, &user_cookie, "Batch", &["workouts.read"], Some(30)).await;
    let token = created["token"].as_str().unwrap();

    let req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {token}"),
        ))
        .set_json(json!([
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "ping",
                "params": {}
            },
            {
                "jsonrpc": "2.0",
                "method": "notifications/initialized",
                "params": {}
            },
            {
                "jsonrpc": "2.0",
                "id": "tools",
                "method": "tools/list",
                "params": {}
            },
            {
                "jsonrpc": "2.0",
                "method": "resources/list",
                "params": {}
            }
        ]))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    let body = json_body(resp).await;
    let responses = body.as_array().unwrap();
    assert_eq!(responses.len(), 2);
    assert_eq!(responses[0]["id"], 1);
    assert!(responses[0]["result"].is_object());
    assert_eq!(responses[1]["id"], "tools");
    assert!(responses[1]["result"]["tools"].as_array().unwrap().len() > 1);
}

#[actix_web::test]
async fn mcp_transport_rejects_bad_origin_and_protocol_headers() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "mcp-transport", "passwordpassword").await;
    let user_cookie = login_cookie_active(&app, "mcp-transport", "passwordpassword").await;
    let created = create_mcp_personal_token(
        &app,
        &user_cookie,
        "Transport",
        &["workouts.read"],
        Some(30),
    )
    .await;
    let token = created["token"].as_str().unwrap();

    let req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {token}"),
        ))
        .insert_header((actix_web::http::header::ORIGIN, "https://evil.example"))
        .set_json(json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "ping",
            "params": {}
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), actix_web::http::StatusCode::FORBIDDEN);

    let req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {token}"),
        ))
        .insert_header((actix_web::http::header::ORIGIN, "http://localhost:2470"))
        .insert_header(("MCP-Protocol-Version", "2025-11-25"))
        .set_json(json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "ping",
            "params": {}
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {token}"),
        ))
        .insert_header(("MCP-Protocol-Version", "not-a-version"))
        .set_json(json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "ping",
            "params": {}
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), actix_web::http::StatusCode::BAD_REQUEST);

    let req = test::TestRequest::get()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {token}"),
        ))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(
        resp.status(),
        actix_web::http::StatusCode::METHOD_NOT_ALLOWED
    );
}

#[actix_web::test]
async fn oauth_registration_is_disabled_by_default() {
    let _env = TestEnv::new();
    let (_db, _admin_cookie, app) = setup_test_app().await;

    let req = test::TestRequest::post()
        .uri("/oauth/register")
        .set_json(json!({
            "client_name": "Blocked Client",
            "redirect_uris": ["https://client.example/callback"],
            "scope": "workouts.read"
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 404);
}

#[actix_web::test]
async fn oauth_authorize_is_rate_limited_by_ip() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let _attempts_guard = EnvVarGuard::set("LOGIN_RATE_LIMIT_ATTEMPTS", "2");
    let _window_guard = EnvVarGuard::set("LOGIN_RATE_LIMIT_WINDOW_SECONDS", "600");
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "oauth-lock", "passwordpassword").await;
    let _cookie = login_cookie_active(&app, "oauth-lock", "passwordpassword").await;
    let registered = register_oauth_client(&app, "workouts.read").await;
    let client_id = registered["client_id"].as_str().unwrap();
    let redirect_uri = "https://client.example/callback";
    let challenge = pkce_challenge("oauth-rate-limit-verifier");

    for _ in 0..2 {
        let req = test::TestRequest::post()
            .uri("/oauth/authorize")
            .insert_header(("x-real-ip", "203.0.113.60"))
            .set_form([
                ("response_type", "code"),
                ("client_id", client_id),
                ("redirect_uri", redirect_uri),
                ("scope", "workouts.read"),
                ("state", "oauth-rate-limit"),
                ("code_challenge", challenge.as_str()),
                ("code_challenge_method", "S256"),
                ("username", "oauth-lock"),
                ("password", "wrong-password"),
                ("approve", "yes"),
            ])
            .to_request();
        let resp = test::call_service(&app, req).await;
        assert_eq!(resp.status(), 401);
    }

    let req = test::TestRequest::post()
        .uri("/oauth/authorize")
        .insert_header(("x-real-ip", "203.0.113.60"))
        .set_form([
            ("response_type", "code"),
            ("client_id", client_id),
            ("redirect_uri", redirect_uri),
            ("scope", "workouts.read"),
            ("state", "oauth-rate-limit"),
            ("code_challenge", challenge.as_str()),
            ("code_challenge_method", "S256"),
            ("username", "oauth-lock"),
            ("password", "wrong-password"),
            ("approve", "yes"),
        ])
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 429);
}

#[actix_web::test]
async fn invalid_oauth_token_exchange_does_not_burn_authorization_code() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "oauth-code", "passwordpassword").await;
    let _cookie = login_cookie_active(&app, "oauth-code", "passwordpassword").await;
    let registered = register_oauth_client(&app, "workouts.read").await;
    let client_id = registered["client_id"].as_str().unwrap();
    let verifier = "oauth-good-verifier";
    let code = authorize_oauth_code(
        &app,
        client_id,
        "oauth-code",
        "passwordpassword-changed",
        "workouts.read",
        verifier,
    )
    .await;

    let req = test::TestRequest::post()
        .uri("/oauth/token")
        .insert_header((
            actix_web::http::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        ))
        .set_form([
            ("grant_type", "authorization_code"),
            ("client_id", client_id),
            ("code", code.as_str()),
            ("redirect_uri", "https://client.example/callback"),
            ("code_verifier", "wrong-verifier"),
        ])
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);
    assert_eq!(
        resp.headers()
            .get(actix_web::http::header::CACHE_CONTROL)
            .and_then(|value| value.to_str().ok()),
        Some("no-store")
    );
    assert_eq!(
        resp.headers()
            .get(actix_web::http::header::PRAGMA)
            .and_then(|value| value.to_str().ok()),
        Some("no-cache")
    );

    let tokens = exchange_token(&app, client_id, &code, verifier).await;
    assert!(tokens["access_token"].as_str().is_some());
}

#[actix_web::test]
async fn oauth_token_responses_set_no_store_headers() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "oauth-cache", "passwordpassword").await;
    let _cookie = login_cookie_active(&app, "oauth-cache", "passwordpassword").await;
    let registered = register_oauth_client(&app, "workouts.read").await;
    let client_id = registered["client_id"].as_str().unwrap();
    let verifier = "oauth-cache-verifier";
    let code = authorize_oauth_code(
        &app,
        client_id,
        "oauth-cache",
        "passwordpassword-changed",
        "workouts.read",
        verifier,
    )
    .await;

    let req = test::TestRequest::post()
        .uri("/oauth/token")
        .insert_header((
            actix_web::http::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        ))
        .set_form([
            ("grant_type", "authorization_code"),
            ("client_id", client_id),
            ("code", code.as_str()),
            ("redirect_uri", "https://client.example/callback"),
            ("code_verifier", verifier),
        ])
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    assert_eq!(
        resp.headers()
            .get(actix_web::http::header::CACHE_CONTROL)
            .and_then(|value| value.to_str().ok()),
        Some("no-store")
    );
    assert_eq!(
        resp.headers()
            .get(actix_web::http::header::PRAGMA)
            .and_then(|value| value.to_str().ok()),
        Some("no-cache")
    );
}

#[actix_web::test]
async fn refresh_tokens_rotate_and_old_refresh_token_is_rejected() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "oauth-refresh", "passwordpassword").await;
    let _cookie = login_cookie_active(&app, "oauth-refresh", "passwordpassword").await;
    let registered = register_oauth_client(&app, "workouts.read").await;
    let client_id = registered["client_id"].as_str().unwrap();
    let verifier = "refresh-rotate-verifier";
    let code = authorize_oauth_code(
        &app,
        client_id,
        "oauth-refresh",
        "passwordpassword-changed",
        "workouts.read",
        verifier,
    )
    .await;
    let tokens = exchange_token(&app, client_id, &code, verifier).await;
    let refresh_token = tokens["refresh_token"].as_str().unwrap();

    let req = test::TestRequest::post()
        .uri("/oauth/token")
        .insert_header((
            actix_web::http::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        ))
        .set_form([
            ("grant_type", "refresh_token"),
            ("client_id", client_id),
            ("refresh_token", refresh_token),
        ])
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    let refreshed = json_body(resp).await;
    let next_refresh = refreshed["refresh_token"].as_str().unwrap();
    assert_ne!(next_refresh, refresh_token);

    let req = test::TestRequest::post()
        .uri("/oauth/token")
        .insert_header((
            actix_web::http::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        ))
        .set_form([
            ("grant_type", "refresh_token"),
            ("client_id", client_id),
            ("refresh_token", refresh_token),
        ])
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);
    let body = json_body(resp).await;
    assert_eq!(body["error"], "invalid_grant");
}

#[actix_web::test]
async fn refresh_token_reuse_revokes_the_whole_family() {
    // B-MED-2: replaying an already-rotated refresh token (the stolen-token replay
    // scenario) must revoke every descendant token in the family, not just reject
    // the presented token — so a thief's live tokens die too.
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "oauth-reuse", "passwordpassword").await;
    let _cookie = login_cookie_active(&app, "oauth-reuse", "passwordpassword").await;
    let registered = register_oauth_client(&app, "workouts.read").await;
    let client_id = registered["client_id"].as_str().unwrap();
    let verifier = "refresh-reuse-verifier";
    let code = authorize_oauth_code(
        &app,
        client_id,
        "oauth-reuse",
        "passwordpassword-changed",
        "workouts.read",
        verifier,
    )
    .await;
    let tokens = exchange_token(&app, client_id, &code, verifier).await;
    let rt1 = tokens["refresh_token"].as_str().unwrap().to_string();

    let refresh = |token: String| {
        let client_id = client_id.to_string();
        test::TestRequest::post()
            .uri("/oauth/token")
            .insert_header((
                actix_web::http::header::CONTENT_TYPE,
                "application/x-www-form-urlencoded",
            ))
            .set_form(&[
                ("grant_type", "refresh_token".to_string()),
                ("client_id", client_id),
                ("refresh_token", token),
            ])
            .to_request()
    };

    // Rotate RT1 -> RT2 (a thief's descendant token).
    let resp = test::call_service(&app, refresh(rt1.clone())).await;
    assert_eq!(resp.status(), 200);
    let rt2 = json_body(resp).await["refresh_token"]
        .as_str()
        .unwrap()
        .to_string();

    // The legit client replays RT1 -> reuse detected -> family revoked.
    let resp = test::call_service(&app, refresh(rt1)).await;
    assert_eq!(resp.status(), 400);

    // RT2 (issued in the same family) is now dead too.
    let resp = test::call_service(&app, refresh(rt2)).await;
    assert_eq!(
        resp.status(),
        400,
        "reuse detection must revoke the descendant refresh token"
    );
    assert_eq!(json_body(resp).await["error"], "invalid_grant");
}

#[actix_web::test]
async fn authorize_appends_code_with_correct_separator_for_query_redirect() {
    // B-LOW-8: a registered redirect_uri may already carry a query string. The
    // authorization code must be appended with "&", not a second "?", so the
    // callback URL stays well-formed.
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "oauth-qredir", "passwordpassword").await;
    let _cookie = login_cookie_active(&app, "oauth-qredir", "passwordpassword").await;

    let redirect_uri = "https://client.example/callback?foo=bar";
    let registered =
        register_oauth_client_with_redirects(&app, "workouts.read", json!([redirect_uri])).await;
    let client_id = registered["client_id"].as_str().unwrap();
    let verifier = "query-redirect-verifier";
    let challenge = pkce_challenge(verifier);

    let req = test::TestRequest::post()
        .uri("/oauth/authorize")
        .set_form([
            ("response_type", "code"),
            ("client_id", client_id),
            ("redirect_uri", redirect_uri),
            ("scope", "workouts.read"),
            ("state", "test-state"),
            ("code_challenge", challenge.as_str()),
            ("code_challenge_method", "S256"),
            ("username", "oauth-qredir"),
            ("password", "passwordpassword-changed"),
            ("approve", "yes"),
        ])
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 302);
    let location = resp
        .headers()
        .get(actix_web::http::header::LOCATION)
        .unwrap()
        .to_str()
        .unwrap();

    assert!(
        location.starts_with("https://client.example/callback?foo=bar&code="),
        "code must be appended with & to the existing query, got: {location}"
    );
    // Exactly one '?' — no malformed second query delimiter.
    assert_eq!(location.matches('?').count(), 1, "got: {location}");
}

#[actix_web::test]
async fn replaying_authorization_code_revokes_issued_tokens() {
    // B-LOW-2: exchanging an authorization code twice signals the code leaked.
    // The replay must revoke every token already issued from that code (its
    // rotation family), not just reject the second exchange.
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "oauth-replay", "passwordpassword").await;
    let _cookie = login_cookie_active(&app, "oauth-replay", "passwordpassword").await;
    let registered = register_oauth_client(&app, "workouts.read").await;
    let client_id = registered["client_id"].as_str().unwrap();
    let verifier = "authcode-replay-verifier";
    let code = authorize_oauth_code(
        &app,
        client_id,
        "oauth-replay",
        "passwordpassword-changed",
        "workouts.read",
        verifier,
    )
    .await;

    // First exchange succeeds and yields a working access token.
    let tokens = exchange_token(&app, client_id, &code, verifier).await;
    let access_token = tokens["access_token"].as_str().unwrap().to_string();

    let mcp_probe = |token: String| {
        test::TestRequest::post()
            .uri("/mcp")
            .insert_header((
                actix_web::http::header::AUTHORIZATION,
                format!("Bearer {token}"),
            ))
            .set_json(json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {} }))
            .to_request()
    };

    // The access token works before the replay.
    let resp = test::call_service(&app, mcp_probe(access_token.clone())).await;
    assert_eq!(resp.status(), 200);

    // Replay the same authorization code -> rejected...
    let replay = test::TestRequest::post()
        .uri("/oauth/token")
        .insert_header((
            actix_web::http::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        ))
        .set_form([
            ("grant_type", "authorization_code"),
            ("client_id", client_id),
            ("code", &code),
            ("redirect_uri", "https://client.example/callback"),
            ("code_verifier", verifier),
        ])
        .to_request();
    let resp = test::call_service(&app, replay).await;
    assert_eq!(resp.status(), 400);
    assert_eq!(json_body(resp).await["error"], "invalid_grant");

    // ...and the token issued from the first exchange is now revoked.
    let resp = test::call_service(&app, mcp_probe(access_token)).await;
    assert_eq!(
        resp.status(),
        401,
        "replaying the authorization code must revoke tokens issued from it"
    );
}

#[actix_web::test]
async fn oauth_revoke_revokes_access_token_for_mcp() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "oauth-revoke", "passwordpassword").await;
    let _cookie = login_cookie_active(&app, "oauth-revoke", "passwordpassword").await;
    let registered = register_oauth_client(&app, "workouts.read").await;
    let client_id = registered["client_id"].as_str().unwrap();
    let verifier = "revoke-verifier";
    let code = authorize_oauth_code(
        &app,
        client_id,
        "oauth-revoke",
        "passwordpassword-changed",
        "workouts.read",
        verifier,
    )
    .await;
    let tokens = exchange_token(&app, client_id, &code, verifier).await;
    let access_token = tokens["access_token"].as_str().unwrap();

    let req = test::TestRequest::post()
        .uri("/oauth/revoke")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {access_token}"),
        ))
        .insert_header((
            actix_web::http::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        ))
        .set_form([
            ("token", access_token),
            ("client_id", client_id),
            ("token_type_hint", "access_token"),
        ])
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {access_token}"),
        ))
        .set_json(json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {}
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 401);
}

#[actix_web::test]
async fn oauth_revoke_requires_authorized_bearer_from_same_client() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "oauth-revoke-auth", "passwordpassword").await;
    let _cookie = login_cookie_active(&app, "oauth-revoke-auth", "passwordpassword").await;

    let registered_a = register_oauth_client(&app, "workouts.read").await;
    let client_a = registered_a["client_id"].as_str().unwrap();
    let code_a = authorize_oauth_code(
        &app,
        client_a,
        "oauth-revoke-auth",
        "passwordpassword-changed",
        "workouts.read",
        "revoke-auth-a",
    )
    .await;
    let tokens_a = exchange_token(&app, client_a, &code_a, "revoke-auth-a").await;
    let access_a = tokens_a["access_token"].as_str().unwrap();

    let registered_b = register_oauth_client(&app, "workouts.read").await;
    let client_b = registered_b["client_id"].as_str().unwrap();
    let code_b = authorize_oauth_code(
        &app,
        client_b,
        "oauth-revoke-auth",
        "passwordpassword-changed",
        "workouts.read",
        "revoke-auth-b",
    )
    .await;
    let tokens_b = exchange_token(&app, client_b, &code_b, "revoke-auth-b").await;
    let access_b = tokens_b["access_token"].as_str().unwrap();

    let unauthenticated = test::TestRequest::post()
        .uri("/oauth/revoke")
        .insert_header((
            actix_web::http::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        ))
        .set_form([
            ("token", access_a),
            ("client_id", client_a),
            ("token_type_hint", "access_token"),
        ])
        .to_request();
    let resp = test::call_service(&app, unauthenticated).await;
    assert_eq!(resp.status(), 401);

    let wrong_client = test::TestRequest::post()
        .uri("/oauth/revoke")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {access_b}"),
        ))
        .insert_header((
            actix_web::http::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        ))
        .set_form([
            ("token", access_a),
            ("client_id", client_a),
            ("token_type_hint", "access_token"),
        ])
        .to_request();
    let resp = test::call_service(&app, wrong_client).await;
    assert_eq!(resp.status(), 403);
}

#[actix_web::test]
async fn oauth_revoke_allows_refresh_token_self_revoke_after_access_token_is_gone() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(
        &app,
        &admin_cookie,
        "oauth-revoke-refresh",
        "passwordpassword",
    )
    .await;
    let _cookie = login_cookie_active(&app, "oauth-revoke-refresh", "passwordpassword").await;

    let registered = register_oauth_client(&app, "workouts.read").await;
    let client_id = registered["client_id"].as_str().unwrap();
    let verifier = "revoke-refresh-verifier";
    let code = authorize_oauth_code(
        &app,
        client_id,
        "oauth-revoke-refresh",
        "passwordpassword-changed",
        "workouts.read",
        verifier,
    )
    .await;
    let tokens = exchange_token(&app, client_id, &code, verifier).await;
    let access_token = tokens["access_token"].as_str().unwrap();
    let refresh_token = tokens["refresh_token"].as_str().unwrap();

    let revoke_access = test::TestRequest::post()
        .uri("/oauth/revoke")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {access_token}"),
        ))
        .insert_header((
            actix_web::http::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        ))
        .set_form([
            ("token", access_token),
            ("client_id", client_id),
            ("token_type_hint", "access_token"),
        ])
        .to_request();
    let resp = test::call_service(&app, revoke_access).await;
    assert_eq!(resp.status(), 200);

    let revoke_refresh = test::TestRequest::post()
        .uri("/oauth/revoke")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {refresh_token}"),
        ))
        .insert_header((
            actix_web::http::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        ))
        .set_form([
            ("token", refresh_token),
            ("client_id", client_id),
            ("token_type_hint", "refresh_token"),
        ])
        .to_request();
    let resp = test::call_service(&app, revoke_refresh).await;
    assert_eq!(resp.status(), 200);

    let refresh_exchange = test::TestRequest::post()
        .uri("/oauth/token")
        .insert_header((
            actix_web::http::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        ))
        .set_form([
            ("grant_type", "refresh_token"),
            ("client_id", client_id),
            ("refresh_token", refresh_token),
        ])
        .to_request();
    let resp = test::call_service(&app, refresh_exchange).await;
    assert_eq!(resp.status(), 400);
    let body = json_body(resp).await;
    assert_eq!(body["error"], "invalid_grant");
}

#[actix_web::test]
async fn disabled_oauth_client_cannot_refresh_or_access_mcp() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "oauth-disabled", "passwordpassword").await;
    let _cookie = login_cookie_active(&app, "oauth-disabled", "passwordpassword").await;
    let registered = register_oauth_client(&app, "workouts.read").await;
    let client_id = registered["client_id"].as_str().unwrap().to_string();
    let verifier = "disabled-client-verifier";
    let code = authorize_oauth_code(
        &app,
        &client_id,
        "oauth-disabled",
        "passwordpassword-changed",
        "workouts.read",
        verifier,
    )
    .await;
    let tokens = exchange_token(&app, &client_id, &code, verifier).await;
    let access_token = tokens["access_token"].as_str().unwrap().to_string();
    let refresh_token = tokens["refresh_token"].as_str().unwrap().to_string();

    let pool = db.pool().await;
    sqlx::query("UPDATE oauth_clients SET disabled_at = CURRENT_TIMESTAMP WHERE client_id = ?")
        .bind(&client_id)
        .execute(&pool)
        .await
        .expect("disable oauth client");

    let req = test::TestRequest::post()
        .uri("/oauth/token")
        .insert_header((
            actix_web::http::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        ))
        .set_form([
            ("grant_type", "refresh_token"),
            ("client_id", client_id.as_str()),
            ("refresh_token", refresh_token.as_str()),
        ])
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);
    let body = json_body(resp).await;
    assert_eq!(body["error"], "invalid_grant");

    let req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {access_token}"),
        ))
        .set_json(json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {}
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 401);
}

#[actix_web::test]
async fn oauth_token_flow_and_write_mcp_tools_work() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "mcp-write", "passwordpassword").await;
    let _user_cookie = login_cookie_active(&app, "mcp-write", "passwordpassword").await;

    let registered =
        register_oauth_client(&app, "workouts.read progress.read workouts.write").await;
    let client_id = registered["client_id"].as_str().unwrap();
    let verifier = "batch3-write-verifier";
    let code = authorize_oauth_code(
        &app,
        client_id,
        "mcp-write",
        "passwordpassword-changed",
        "workouts.read progress.read workouts.write",
        verifier,
    )
    .await;
    let tokens = exchange_token(&app, client_id, &code, verifier).await;
    let access_token = tokens["access_token"].as_str().unwrap();

    // An hour ago, so that the workout the agent logs ends in the past and the
    // one it starts from the plan starts now.
    let now = chrono::Utc::now() - chrono::Duration::minutes(60);
    let created = mcp_call(
        &app,
        access_token,
        1,
        "create_workout",
        json!({
            "date": now,
            "start_time": now,
            "notes": "mcp write batch"
        }),
    )
    .await;
    let workout_id = created["result"]["structuredContent"]["id"]
        .as_i64()
        .unwrap();

    let add_exercise = mcp_call(
        &app,
        access_token,
        2,
        "add_exercise",
        json!({
            "workout_id": workout_id,
            "exercise_type": "bench press",
            "start_time": now,
            "notes": "heavy day",
            "settings": [{"key": "bench", "value": "flat"}]
        }),
    )
    .await;
    let exercise_id = add_exercise["result"]["structuredContent"]["id"]
        .as_i64()
        .unwrap();

    let replaced = mcp_call(
        &app,
        access_token,
        3,
        "replace_sets",
        json!({
            "exercise_id": exercise_id,
            "sets": [
                { "reps": 5, "weight": 100.0 },
                { "reps": 5, "weight": 102.5, "notes": "top set" }
            ]
        }),
    )
    .await;
    assert_eq!(
        replaced["result"]["structuredContent"]
            .as_array()
            .unwrap()
            .len(),
        2
    );

    let ended_exercise = mcp_call(
        &app,
        access_token,
        4,
        "end_exercise",
        json!({
            "id": exercise_id,
            "end_time": now + chrono::Duration::minutes(30),
            "notes": "done"
        }),
    )
    .await;
    assert_eq!(
        ended_exercise["result"]["structuredContent"]["message"],
        "Exercise ended successfully"
    );

    let ended_workout = mcp_call(
        &app,
        access_token,
        5,
        "end_workout",
        json!({
            "id": workout_id,
            "end_time": now + chrono::Duration::minutes(45),
            "notes": "wrapped",
            "feedback": "😊"
        }),
    )
    .await;
    assert_eq!(
        ended_workout["result"]["structuredContent"]["message"],
        "Workout ended successfully"
    );

    let fetched = mcp_call(
        &app,
        access_token,
        6,
        "get_workout",
        json!({ "id": workout_id }),
    )
    .await;
    assert_eq!(
        fetched["result"]["structuredContent"]["exercises"][0]["sets"]
            .as_array()
            .unwrap()
            .len(),
        2
    );

    let created_template = mcp_call(
        &app,
        access_token,
        7,
        "create_template_from_workout",
        json!({
            "workout_id": workout_id,
            "name": "MCP Push A"
        }),
    )
    .await;
    let template_id = created_template["result"]["structuredContent"]["template"]["id"]
        .as_i64()
        .unwrap();
    assert_eq!(
        created_template["result"]["structuredContent"]["exercises"][0]["exercise_type"],
        "bench press"
    );

    let list_templates = mcp_call(&app, access_token, 8, "list_templates", json!({})).await;
    assert!(list_templates["result"]["structuredContent"]
        .as_array()
        .unwrap()
        .iter()
        .any(|template| template["id"] == template_id));

    let duplicated = mcp_call(
        &app,
        access_token,
        9,
        "duplicate_template",
        json!({
            "id": template_id,
            "name": "MCP Push A Copy"
        }),
    )
    .await;
    let duplicate_id = duplicated["result"]["structuredContent"]["template"]["id"]
        .as_i64()
        .unwrap();
    assert_ne!(duplicate_id, template_id);

    let started = mcp_call(
        &app,
        access_token,
        10,
        "start_workout_from_template",
        json!({
            "template_id": duplicate_id,
            "date": now + chrono::Duration::minutes(60),
            "start_time": now + chrono::Duration::minutes(60),
            "timezone_offset_minutes": -60
        }),
    )
    .await;
    let started_workout_id = started["result"]["structuredContent"]["id"]
        .as_i64()
        .unwrap();

    let started_workout = mcp_call(
        &app,
        access_token,
        11,
        "get_workout",
        json!({ "id": started_workout_id }),
    )
    .await;
    let started_workout = &started_workout["result"]["structuredContent"];
    assert_eq!(started_workout["exercises"].as_array().unwrap().len(), 0);
    assert_eq!(started_workout["plan"]["id"], duplicate_id);
    assert_eq!(started_workout["plan"]["name"], "MCP Push A Copy");
}

#[actix_web::test]
async fn mcp_personal_token_create_list_and_hash_storage_work() {
    let _env = TestEnv::new();
    let (db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "mcp-token-user", "passwordpassword").await;
    let user_cookie = login_cookie_active(&app, "mcp-token-user", "passwordpassword").await;

    let created = create_mcp_personal_token(
        &app,
        &user_cookie,
        "Local AI",
        &["workouts.read", "progress.read"],
        Some(30),
    )
    .await;
    let token = created["token"].as_str().unwrap();
    assert!(token.starts_with("smcp_"));

    let req = with_cookie(test::TestRequest::get(), &user_cookie)
        .uri("/api/mcp/tokens")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    let body = json_body(resp).await;
    assert_eq!(body.as_array().unwrap().len(), 1);
    assert!(body[0].get("token").is_none());
    assert_eq!(body[0]["name"], "Local AI");

    let pool = db.pool().await;
    let row = sqlx::query("SELECT token_hash FROM mcp_tokens LIMIT 1")
        .fetch_one(&pool)
        .await
        .expect("fetch mcp token hash");
    let token_hash: String = row.get("token_hash");
    assert_eq!(token_hash, auth::hash_session_token(token));
    assert_ne!(token_hash, token);
}

#[actix_web::test]
async fn mcp_personal_token_creation_is_not_cacheable_and_defaults_to_expiry() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(
        &app,
        &admin_cookie,
        "mcp-token-default-expiry",
        "passwordpassword",
    )
    .await;
    let user_cookie =
        login_cookie_active(&app, "mcp-token-default-expiry", "passwordpassword").await;

    let before = chrono::Utc::now();
    let req = with_cookie(test::TestRequest::post(), &user_cookie)
        .uri("/api/mcp/tokens")
        .set_json(json!({
            "name": "Default expiry",
            "scopes": ["workouts.read"]
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 201);
    assert_eq!(
        resp.headers()
            .get(actix_web::http::header::CACHE_CONTROL)
            .and_then(|value| value.to_str().ok()),
        Some("no-store")
    );
    assert_eq!(
        resp.headers()
            .get(actix_web::http::header::PRAGMA)
            .and_then(|value| value.to_str().ok()),
        Some("no-cache")
    );

    let body = json_body(resp).await;
    let expires_at = chrono::DateTime::parse_from_rfc3339(body["expires_at"].as_str().unwrap())
        .expect("parse expires_at")
        .with_timezone(&chrono::Utc);
    let min_expected = before + chrono::Duration::days(29);
    let max_expected = before + chrono::Duration::days(31);
    assert!(
        expires_at >= min_expected,
        "expires_at too early: {expires_at}"
    );
    assert!(
        expires_at <= max_expected,
        "expires_at too late: {expires_at}"
    );
}

#[actix_web::test]
async fn mcp_personal_read_only_token_can_read_but_not_write() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "mcp-personal-read", "passwordpassword").await;
    let user_cookie = login_cookie_active(&app, "mcp-personal-read", "passwordpassword").await;

    let req = with_cookie(test::TestRequest::post(), &user_cookie)
        .uri("/api/workouts")
        .set_json(json!({
            "date": chrono::Utc::now(),
            "start_time": chrono::Utc::now(),
            "notes": "personal token workout"
        }))
        .to_request();
    let workout_resp = test::call_service(&app, req).await;
    assert_eq!(workout_resp.status(), 201);
    let workout_id = json_body(workout_resp).await["id"].as_i64().unwrap();

    let created = create_mcp_personal_token(
        &app,
        &user_cookie,
        "Read only",
        &["workouts.read", "progress.read"],
        Some(30),
    )
    .await;
    let token = created["token"].as_str().unwrap();

    let read = mcp_call(&app, token, 1, "get_workout", json!({ "id": workout_id })).await;
    assert_eq!(
        read["result"]["structuredContent"]["workout"]["id"],
        workout_id
    );

    let write = mcp_call(
        &app,
        token,
        2,
        "create_workout",
        json!({
            "date": chrono::Utc::now(),
            "start_time": chrono::Utc::now()
        }),
    )
    .await;
    assert_eq!(write["error"]["message"], "Forbidden");
}

#[actix_web::test]
async fn mcp_personal_write_token_can_write_and_updates_last_used() {
    let _env = TestEnv::new();
    let (db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(
        &app,
        &admin_cookie,
        "mcp-personal-write",
        "passwordpassword",
    )
    .await;
    let user_cookie = login_cookie_active(&app, "mcp-personal-write", "passwordpassword").await;

    let created = create_mcp_personal_token(
        &app,
        &user_cookie,
        "Writer",
        &["workouts.read", "progress.read", "workouts.write"],
        Some(30),
    )
    .await;
    let token = created["token"].as_str().unwrap();
    let token_id = created["id"].as_i64().unwrap();

    let write = mcp_call(
        &app,
        token,
        1,
        "create_workout",
        json!({
            "date": chrono::Utc::now(),
            "start_time": chrono::Utc::now()
        }),
    )
    .await;
    assert!(write["result"]["structuredContent"]["id"]
        .as_i64()
        .is_some());

    let pool = db.pool().await;
    let row = sqlx::query("SELECT last_used_at FROM mcp_tokens WHERE id = ?")
        .bind(token_id)
        .fetch_one(&pool)
        .await
        .expect("fetch mcp token last_used_at");
    let last_used_at: Option<String> = row.get("last_used_at");
    assert!(last_used_at.is_some());
}

#[actix_web::test]
async fn revoked_or_expired_mcp_personal_tokens_cannot_access_mcp() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(
        &app,
        &admin_cookie,
        "mcp-personal-revoke",
        "passwordpassword",
    )
    .await;
    let user_cookie = login_cookie_active(&app, "mcp-personal-revoke", "passwordpassword").await;

    let created =
        create_mcp_personal_token(&app, &user_cookie, "Revoked", &["workouts.read"], Some(30))
            .await;
    let token_id = created["id"].as_i64().unwrap();
    let token = created["token"].as_str().unwrap();

    let revoke_req = with_cookie(test::TestRequest::post(), &user_cookie)
        .uri(&format!("/api/mcp/tokens/{token_id}/revoke"))
        .to_request();
    let revoke_resp = test::call_service(&app, revoke_req).await;
    assert_eq!(revoke_resp.status(), 200);

    let req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {token}"),
        ))
        .set_json(json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {}
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 401);

    let expired =
        create_mcp_personal_token(&app, &user_cookie, "Expired", &["workouts.read"], Some(1)).await;
    let expired_token = expired["token"].as_str().unwrap().to_string();
    let expired_id = expired["id"].as_i64().unwrap();

    let pool = _db.pool().await;
    sqlx::query("UPDATE mcp_tokens SET expires_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(expired_id)
        .execute(&pool)
        .await
        .expect("expire mcp token");

    let req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {expired_token}"),
        ))
        .set_json(json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "initialize",
            "params": {}
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 401);
}

#[actix_web::test]
async fn user_cannot_revoke_another_users_mcp_token() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "mcp-token-a", "passwordpassword").await;
    create_user_as_admin(&app, &admin_cookie, "mcp-token-b", "passwordpassword").await;
    let cookie_a = login_cookie_active(&app, "mcp-token-a", "passwordpassword").await;
    let cookie_b = login_cookie_active(&app, "mcp-token-b", "passwordpassword").await;

    let created =
        create_mcp_personal_token(&app, &cookie_a, "A token", &["workouts.read"], Some(30)).await;
    let token_id = created["id"].as_i64().unwrap();

    let revoke_req = with_cookie(test::TestRequest::post(), &cookie_b)
        .uri(&format!("/api/mcp/tokens/{token_id}/revoke"))
        .to_request();
    let revoke_resp = test::call_service(&app, revoke_req).await;
    assert_eq!(revoke_resp.status(), 404);
}

#[actix_web::test]
async fn mcp_personal_token_rotate_revokes_old_token_and_mints_new_one() {
    let _env = TestEnv::new();
    let (db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "mcp-token-rotate", "passwordpassword").await;
    let user_cookie = login_cookie_active(&app, "mcp-token-rotate", "passwordpassword").await;

    let created = create_mcp_personal_token(
        &app,
        &user_cookie,
        "Rotating token",
        &["workouts.read", "progress.read"],
        Some(30),
    )
    .await;
    let old_id = created["id"].as_i64().unwrap();
    let old_token = created["token"].as_str().unwrap().to_string();

    let rotate_req = with_cookie(test::TestRequest::post(), &user_cookie)
        .uri(&format!("/api/mcp/tokens/{old_id}/rotate"))
        .to_request();
    let rotate_resp = test::call_service(&app, rotate_req).await;
    assert_eq!(rotate_resp.status(), 201);
    assert_eq!(
        rotate_resp
            .headers()
            .get(actix_web::http::header::CACHE_CONTROL)
            .and_then(|value| value.to_str().ok()),
        Some("no-store")
    );

    let body = json_body(rotate_resp).await;
    let new_id = body["id"].as_i64().unwrap();
    let new_token = body["token"].as_str().unwrap().to_string();
    assert_ne!(new_id, old_id);
    assert_ne!(new_token, old_token);
    assert_eq!(body["name"], "Rotating token");

    let old_req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {old_token}"),
        ))
        .set_json(json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {}
        }))
        .to_request();
    let old_resp = test::call_service(&app, old_req).await;
    assert_eq!(old_resp.status(), 401);

    let new_req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {new_token}"),
        ))
        .set_json(json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "initialize",
            "params": {}
        }))
        .to_request();
    let new_resp = test::call_service(&app, new_req).await;
    assert_eq!(new_resp.status(), 200);
    let new_init = json_body(new_resp).await;
    assert_eq!(new_init["result"]["serverInfo"]["name"], "swolemate");

    let pool = db.pool().await;
    let old_row = sqlx::query("SELECT revoked_at FROM mcp_tokens WHERE id = ?")
        .bind(old_id)
        .fetch_one(&pool)
        .await
        .expect("fetch rotated old token");
    let revoked_at: Option<String> = old_row.get("revoked_at");
    assert!(revoked_at.is_some());

    let new_row = sqlx::query("SELECT token_hash, revoked_at FROM mcp_tokens WHERE id = ?")
        .bind(new_id)
        .fetch_one(&pool)
        .await
        .expect("fetch rotated new token");
    let token_hash: String = new_row.get("token_hash");
    let new_revoked_at: Option<String> = new_row.get("revoked_at");
    assert_eq!(token_hash, auth::hash_session_token(&new_token));
    assert!(new_revoked_at.is_none());
}

#[actix_web::test]
async fn mcp_personal_token_rotate_reapplies_lifetime() {
    // B-LOW-9: rotation re-applies the original token's lifetime from now rather
    // than copying its (possibly nearly-elapsed) absolute expiry, so the rotated
    // token never expires earlier than the original and keeps roughly a full
    // window.
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(
        &app,
        &admin_cookie,
        "mcp-token-rotate-expiry",
        "passwordpassword",
    )
    .await;
    let user_cookie =
        login_cookie_active(&app, "mcp-token-rotate-expiry", "passwordpassword").await;

    let created = create_mcp_personal_token(
        &app,
        &user_cookie,
        "Short lived",
        &["workouts.read", "progress.read"],
        Some(7),
    )
    .await;
    let old_id = created["id"].as_i64().unwrap();
    let original_expires_at: chrono::DateTime<chrono::Utc> =
        created["expires_at"].as_str().unwrap().parse().unwrap();

    let rotate_req = with_cookie(test::TestRequest::post(), &user_cookie)
        .uri(&format!("/api/mcp/tokens/{old_id}/rotate"))
        .to_request();
    let rotate_resp = test::call_service(&app, rotate_req).await;
    assert_eq!(rotate_resp.status(), 201);

    let body = json_body(rotate_resp).await;
    let rotated_expires_at: chrono::DateTime<chrono::Utc> =
        body["expires_at"].as_str().unwrap().parse().unwrap();

    // The refreshed expiry is never earlier than the original (created moments ago)
    // and still lands ~7 days out from now.
    assert!(
        rotated_expires_at >= original_expires_at,
        "rotated expiry {rotated_expires_at} should be >= original {original_expires_at}"
    );
    let remaining = rotated_expires_at - chrono::Utc::now();
    assert!(
        remaining > chrono::Duration::days(6)
            && remaining <= chrono::Duration::days(7) + chrono::Duration::minutes(1),
        "rotated token should have ~7 days remaining, got {remaining}"
    );
}

#[actix_web::test]
async fn read_only_mcp_token_cannot_write() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "mcp-readonly", "passwordpassword").await;
    let _user_cookie = login_cookie_active(&app, "mcp-readonly", "passwordpassword").await;

    let registered = register_oauth_client(&app, "workouts.read progress.read").await;
    let client_id = registered["client_id"].as_str().unwrap();
    let verifier = "batch3-readonly-verifier";
    let code = authorize_oauth_code(
        &app,
        client_id,
        "mcp-readonly",
        "passwordpassword-changed",
        "workouts.read progress.read",
        verifier,
    )
    .await;
    let tokens = exchange_token(&app, client_id, &code, verifier).await;
    let access_token = tokens["access_token"].as_str().unwrap();

    let body = mcp_call(
        &app,
        access_token,
        1,
        "create_workout",
        json!({
            "date": chrono::Utc::now(),
            "start_time": chrono::Utc::now()
        }),
    )
    .await;
    assert_eq!(body["error"]["message"], "Forbidden");
}

#[actix_web::test]
async fn write_mcp_token_cannot_mutate_another_users_workout() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "mcp-owner-a", "passwordpassword").await;
    create_user_as_admin(&app, &admin_cookie, "mcp-owner-b", "passwordpassword").await;
    let user_a_cookie = login_cookie_active(&app, "mcp-owner-a", "passwordpassword").await;
    let user_b_cookie = login_cookie_active(&app, "mcp-owner-b", "passwordpassword").await;

    let req = with_cookie(test::TestRequest::post(), &user_b_cookie)
        .uri("/api/workouts")
        .set_json(json!({
            "date": chrono::Utc::now(),
            "start_time": chrono::Utc::now(),
            "notes": "belongs to b"
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 201);
    let other_workout_id = json_body(resp).await["id"].as_i64().unwrap();

    let registered = register_oauth_client(&app, "workouts.read workouts.write").await;
    let client_id = registered["client_id"].as_str().unwrap();
    let verifier = "batch3-owner-verifier";
    let code = authorize_oauth_code(
        &app,
        client_id,
        "mcp-owner-a",
        "passwordpassword-changed",
        "workouts.read workouts.write",
        verifier,
    )
    .await;
    let tokens = exchange_token(&app, client_id, &code, verifier).await;
    let access_token = tokens["access_token"].as_str().unwrap();

    let own_workout_resp = with_cookie(test::TestRequest::post(), &user_a_cookie)
        .uri("/api/workouts")
        .set_json(json!({
            "date": chrono::Utc::now(),
            "start_time": chrono::Utc::now(),
            "notes": "belongs to a"
        }))
        .to_request();
    let own_workout_resp = test::call_service(&app, own_workout_resp).await;
    assert_eq!(own_workout_resp.status(), 201);

    let body = mcp_call(
        &app,
        access_token,
        1,
        "add_exercise",
        json!({
            "workout_id": other_workout_id,
            "exercise_type": "squat",
            "start_time": chrono::Utc::now()
        }),
    )
    .await;
    assert_eq!(body["error"]["message"], "Not found");
}

#[actix_web::test]
async fn write_mcp_tools_are_audited_for_success_and_failure() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "mcp-audit", "passwordpassword").await;
    let _user_cookie = login_cookie_active(&app, "mcp-audit", "passwordpassword").await;

    let registered = register_oauth_client(&app, "workouts.read workouts.write").await;
    let client_id = registered["client_id"].as_str().unwrap();
    let verifier = "batch3-audit-verifier";
    let code = authorize_oauth_code(
        &app,
        client_id,
        "mcp-audit",
        "passwordpassword-changed",
        "workouts.read workouts.write",
        verifier,
    )
    .await;
    let tokens = exchange_token(&app, client_id, &code, verifier).await;
    let access_token = tokens["access_token"].as_str().unwrap();

    let _created = mcp_call(
        &app,
        access_token,
        1,
        "create_workout",
        json!({
            "date": chrono::Utc::now(),
            "start_time": chrono::Utc::now()
        }),
    )
    .await;
    let failed = mcp_call(
        &app,
        access_token,
        2,
        "end_workout",
        json!({
            "id": 999999,
            "end_time": chrono::Utc::now()
        }),
    )
    .await;
    assert_eq!(failed["error"]["message"], "Not found");

    let entries = latest_mcp_audit_entries(&db, 2).await;
    assert_eq!(entries[0].0, "end_workout");
    assert!(!entries[0].1);
    assert_eq!(entries[0].2.as_deref(), Some("not_found"));
    assert_eq!(entries[1].0, "create_workout");
    assert!(entries[1].1);
}

#[actix_web::test]
async fn mcp_audit_log_stores_only_structural_argument_summaries() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "mcp-redact", "passwordpassword").await;
    let _user_cookie = login_cookie_active(&app, "mcp-redact", "passwordpassword").await;

    let registered = register_oauth_client(&app, "workouts.write").await;
    let client_id = registered["client_id"].as_str().unwrap();
    let verifier = "redact-verifier";
    let code = authorize_oauth_code(
        &app,
        client_id,
        "mcp-redact",
        "passwordpassword-changed",
        "workouts.write",
        verifier,
    )
    .await;
    let tokens = exchange_token(&app, client_id, &code, verifier).await;
    let access_token = tokens["access_token"].as_str().unwrap();

    let _ = mcp_call(
        &app,
        access_token,
        1,
        "create_workout",
        json!({
            "date": chrono::Utc::now(),
            "start_time": chrono::Utc::now(),
            "notes": "secret note",
            "feedback": "should not appear",
            "settings": [{ "key": "pin", "value": "12345" }]
        }),
    )
    .await;

    let payload = latest_mcp_audit_payload(&db).await;
    assert_eq!(payload["notes"]["type"], "string");
    assert_eq!(payload["feedback"]["type"], "string");
    assert_eq!(payload["notes"]["length"], 11);
    assert_eq!(payload["feedback"]["length"], 17);
    assert_eq!(payload["settings"]["count"], 1);
    assert_eq!(payload["settings"]["items"][0]["key"]["length"], 3);
    assert_eq!(payload["settings"]["items"][0]["value"]["length"], 5);
}

#[actix_web::test]
async fn invalid_write_mcp_payload_returns_json_rpc_error() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "mcp-invalid", "passwordpassword").await;
    let _user_cookie = login_cookie_active(&app, "mcp-invalid", "passwordpassword").await;

    let registered = register_oauth_client(&app, "workouts.write").await;
    let client_id = registered["client_id"].as_str().unwrap();
    let verifier = "batch3-invalid-verifier";
    let code = authorize_oauth_code(
        &app,
        client_id,
        "mcp-invalid",
        "passwordpassword-changed",
        "workouts.write",
        verifier,
    )
    .await;
    let tokens = exchange_token(&app, client_id, &code, verifier).await;
    let access_token = tokens["access_token"].as_str().unwrap();

    let body = mcp_call(
        &app,
        access_token,
        1,
        "replace_sets",
        json!({
            "exercise_id": 123,
            "sets": [
                { "reps": 5, "weight": 20.0, "weight_left": 10.0 }
            ]
        }),
    )
    .await;
    assert_eq!(body["error"]["code"], -32602);
    assert_eq!(body["error"]["message"], "Invalid params");
    assert_eq!(body["error"]["data"]["code"], "invalid_params");
    assert!(body["error"]["data"]["detail"]
        .as_str()
        .unwrap()
        .contains("weight_left and weight_right"));

    let too_many_sets = (0..101)
        .map(|_| json!({ "reps": 5, "weight": 20.0 }))
        .collect::<Vec<_>>();
    let body = mcp_call(
        &app,
        access_token,
        2,
        "replace_sets",
        json!({
            "exercise_id": 123,
            "sets": too_many_sets
        }),
    )
    .await;
    assert_eq!(body["error"]["code"], -32602);
    assert_eq!(body["error"]["message"], "Invalid params");
    assert_eq!(body["error"]["data"]["code"], "invalid_params");
    assert!(body["error"]["data"]["detail"]
        .as_str()
        .unwrap()
        .contains("at most 100"));
}

#[actix_web::test]
async fn mcp_write_rate_limit_returns_json_rpc_error() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let _rate_guard = EnvVarGuard::set("MCP_RATE_LIMIT_PER_MINUTE", "2");
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "mcp-throttle", "passwordpassword").await;
    let _user_cookie = login_cookie_active(&app, "mcp-throttle", "passwordpassword").await;

    let registered = register_oauth_client(&app, "workouts.write").await;
    let client_id = registered["client_id"].as_str().unwrap();
    let verifier = "batch3-throttle-verifier";
    let code = authorize_oauth_code(
        &app,
        client_id,
        "mcp-throttle",
        "passwordpassword-changed",
        "workouts.write",
        verifier,
    )
    .await;
    let tokens = exchange_token(&app, client_id, &code, verifier).await;
    let access_token = tokens["access_token"].as_str().unwrap();

    for id in 1..=2 {
        let body = mcp_call(
            &app,
            access_token,
            id,
            "create_workout",
            json!({
                "date": chrono::Utc::now(),
                "start_time": chrono::Utc::now()
            }),
        )
        .await;
        assert!(body.get("result").is_some());
    }

    let body = mcp_call(
        &app,
        access_token,
        3,
        "create_workout",
        json!({
            "date": chrono::Utc::now(),
            "start_time": chrono::Utc::now()
        }),
    )
    .await;
    assert_eq!(body["error"]["code"], -32029);
    assert_eq!(body["error"]["message"], "Too Many Requests");
}

#[actix_web::test]
async fn mcp_non_tool_requests_are_rate_limited_too() {
    let _env = TestEnv::new();
    let _registration_guard = EnvVarGuard::set("OAUTH_ALLOW_DYNAMIC_CLIENT_REGISTRATION", "true");
    let _rate_guard = EnvVarGuard::set("MCP_RATE_LIMIT_PER_MINUTE", "2");
    let (_db, admin_cookie, app) = setup_test_app().await;

    create_user_as_admin(&app, &admin_cookie, "mcp-init-throttle", "passwordpassword").await;
    let _user_cookie = login_cookie_active(&app, "mcp-init-throttle", "passwordpassword").await;

    let registered = register_oauth_client(&app, "workouts.read").await;
    let client_id = registered["client_id"].as_str().unwrap();
    let verifier = "batch3-init-throttle-verifier";
    let code = authorize_oauth_code(
        &app,
        client_id,
        "mcp-init-throttle",
        "passwordpassword-changed",
        "workouts.read",
        verifier,
    )
    .await;
    let tokens = exchange_token(&app, client_id, &code, verifier).await;
    let access_token = tokens["access_token"].as_str().unwrap();

    for id in 1..=2 {
        let req = test::TestRequest::post()
            .uri("/mcp")
            .insert_header((
                actix_web::http::header::AUTHORIZATION,
                format!("Bearer {access_token}"),
            ))
            .set_json(json!({
                "jsonrpc": "2.0",
                "id": id,
                "method": "tools/list",
                "params": {}
            }))
            .to_request();
        let resp = test::call_service(&app, req).await;
        assert_eq!(resp.status(), 200);
        let body = json_body(resp).await;
        assert!(body.get("result").is_some());
    }

    let req = test::TestRequest::post()
        .uri("/mcp")
        .insert_header((
            actix_web::http::header::AUTHORIZATION,
            format!("Bearer {access_token}"),
        ))
        .set_json(json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "ping",
            "params": {}
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    let body = json_body(resp).await;
    assert_eq!(body["error"]["code"], -32029);
    assert_eq!(body["error"]["message"], "Too Many Requests");
}

#[actix_web::test]
async fn create_workout_is_idempotent_on_replayed_key() {
    // F-HIGH-3: a retried offline-sync create carrying the same Idempotency-Key
    // must return the original workout, not create a duplicate.
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    let username = "idem-workout-user";
    let password = "idem-workout-password";
    create_user_as_admin(&app, &admin_cookie, username, password).await;
    let cookie = login_cookie_active(&app, username, password).await;

    let start = chrono::Utc::now();
    let make = || {
        with_cookie(test::TestRequest::post(), &cookie)
            .uri("/api/workouts")
            .insert_header(("Idempotency-Key", "w:-100"))
            .set_json(json!({
                "date": start,
                "start_time": start,
                "timezone_offset_minutes": 0
            }))
            .to_request()
    };

    let first = json_body(test::call_service(&app, make()).await).await["id"]
        .as_i64()
        .expect("first id");
    let second = json_body(test::call_service(&app, make()).await).await["id"]
        .as_i64()
        .expect("second id");

    assert_eq!(
        first, second,
        "replayed key must return the same workout id"
    );

    // Exactly one workout exists for this user.
    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri("/api/workouts")
        .to_request();
    let body = json_body(test::call_service(&app, req).await).await;
    assert_eq!(
        body.as_array().expect("workouts array").len(),
        1,
        "duplicate create must not produce a second workout"
    );

    // A different key creates a distinct workout.
    let other = with_cookie(test::TestRequest::post(), &cookie)
        .uri("/api/workouts")
        .insert_header(("Idempotency-Key", "w:-200"))
        .set_json(json!({ "date": start, "start_time": start, "timezone_offset_minutes": 0 }))
        .to_request();
    let other_id = json_body(test::call_service(&app, other).await).await["id"]
        .as_i64()
        .expect("other id");
    assert_ne!(other_id, first, "a different key must create a new workout");
}

#[actix_web::test]
async fn create_exercise_is_idempotent_on_replayed_key() {
    let _env = TestEnv::new();
    let (_db, admin_cookie, app) = setup_test_app().await;

    let username = "idem-exercise-user";
    let password = "idem-exercise-password";
    create_user_as_admin(&app, &admin_cookie, username, password).await;
    let cookie = login_cookie_active(&app, username, password).await;

    let start = chrono::Utc::now();
    let workout_id = create_workout_with_times(&app, &cookie, start, start).await;

    let make = || {
        with_cookie(test::TestRequest::post(), &cookie)
            .uri(&format!("/api/workouts/{workout_id}/exercises"))
            .insert_header(("Idempotency-Key", "e:-1"))
            .set_json(json!({ "exercise_type": "Bench", "start_time": start }))
            .to_request()
    };

    let first = json_body(test::call_service(&app, make()).await).await["id"]
        .as_i64()
        .expect("first id");
    let second = json_body(test::call_service(&app, make()).await).await["id"]
        .as_i64()
        .expect("second id");

    assert_eq!(
        first, second,
        "replayed key must return the same exercise id"
    );

    // The workout has exactly one exercise.
    let req = with_cookie(test::TestRequest::get(), &cookie)
        .uri(&format!("/api/workouts/{workout_id}"))
        .to_request();
    let body = json_body(test::call_service(&app, req).await).await;
    assert_eq!(
        body["exercises"].as_array().expect("exercises array").len(),
        1,
        "duplicate create must not produce a second exercise"
    );
}
