//! A session started from a plan keeps its plan.
//!
//! The session holds the plan's id, its name and a copy of its ordered
//! exercises with their configuration, taken at the start. Starting creates no
//! exercise, and nothing done to the plan afterwards reaches the session.
//!
//! Every row here is invented.

use actix_web::{test, web, App};
use chrono::{DateTime, Duration, SubsecRound, Utc};
use serde_json::{json, Value};
use sqlx::sqlite::SqlitePoolOptions;
use sqlx::{Pool, Sqlite};
use std::sync::Mutex;
use swolemate_server::{auth, db::Database, mcp, oauth, routes, schema};
use tempfile::TempDir;

static ENV_LOCK: Mutex<()> = Mutex::new(());

const ADMIN: &str = "admin";

/// The admin's first password and the one it is changed to, put together while
/// the test runs and used nowhere else.
fn first_password() -> String {
    ["only", "for", "this", "scratch", "database"].join("-")
}

fn changed_password() -> String {
    ["changed", "for", "this", "scratch", "database"].join("-")
}

/// A scratch folder as the working directory, with its own database. One test
/// at a time: the working directory and the environment belong to the process.
struct ScratchEnv {
    prev_dir: std::path::PathBuf,
    _temp_dir: TempDir,
    _lock: std::sync::MutexGuard<'static, ()>,
}

impl ScratchEnv {
    fn new() -> Self {
        let lock = ENV_LOCK.lock().unwrap_or_else(|p| p.into_inner());
        let prev_dir = std::env::current_dir().expect("current_dir");
        let temp_dir = tempfile::tempdir().expect("tempdir");
        for folder in ["database", "backups"] {
            std::fs::create_dir_all(temp_dir.path().join(folder)).expect("scratch folder");
        }
        std::fs::File::create(temp_dir.path().join("database").join("swolemate.db"))
            .expect("create db file");
        std::env::set_current_dir(temp_dir.path()).expect("set_current_dir");
        std::env::set_var("DATABASE_URL", "sqlite:database/swolemate.db");
        std::env::set_var("APP_ENV", "development");
        std::env::set_var("MCP_AUTH_RATE_LIMIT_PER_MINUTE", "1000000");
        std::env::remove_var("AUTO_CLOSE_INACTIVITY_MINUTES");
        std::env::set_var("BOOTSTRAP_ADMIN_USERNAME", ADMIN);
        std::env::set_var("BOOTSTRAP_ADMIN_PASSWORD", first_password());
        swolemate_server::mcp::rate_limit::reset_rate_limit_state();
        Self {
            prev_dir,
            _temp_dir: temp_dir,
            _lock: lock,
        }
    }
}

impl Drop for ScratchEnv {
    fn drop(&mut self) {
        std::env::remove_var("MCP_AUTH_RATE_LIMIT_PER_MINUTE");
        let _ = std::env::set_current_dir(&self.prev_dir);
    }
}

async fn scratch_pool() -> Pool<Sqlite> {
    SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite:database/swolemate.db")
        .await
        .expect("connect sqlite")
}

macro_rules! send {
    ($app:expr, $request:expr) => {
        test::call_service(&$app, $request.to_request()).await
    };
}

/// Signs in, changes the first password as the app demands, and gives back the
/// cookie of the session that follows.
macro_rules! sign_in {
    ($app:expr, $username:expr, $first:expr, $changed:expr) => {{
        let first = send!(
            $app,
            test::TestRequest::post()
                .uri("/api/auth/login")
                .insert_header((actix_web::http::header::HOST, "app.local"))
                .insert_header((actix_web::http::header::ORIGIN, "http://app.local"))
                .set_json(json!({ "username": $username, "password": $first }))
        );
        assert!(first.status().is_success(), "sign in");
        let cookie = cookie_of(&first);
        let changed = send!(
            $app,
            test::TestRequest::post()
                .uri("/api/auth/change-password")
                .cookie(cookie)
                .set_json(json!({ "current_password": $first, "new_password": $changed }))
        );
        assert!(changed.status().is_success(), "change the first password");
        cookie_of(&changed)
    }};
}

/// The app as `main` builds it, signed in as the admin of the scratch database.
macro_rules! signed_in_app {
    () => {{
        let pool = scratch_pool().await;
        schema::setup_schema(&pool).await.expect("setup_schema");
        sqlx::query("PRAGMA foreign_keys = ON")
            .execute(&pool)
            .await
            .expect("pragma");
        let db = Database::new(pool);
        let session_cfg = auth::SessionConfig::for_env("development");
        let oauth_cfg = oauth::OAuthConfig::from_env();
        let app = test::init_service(
            App::new()
                // The limit `main` sets, unless told otherwise.
                .app_data(web::JsonConfig::default().limit(512 * 1024))
                .wrap(swolemate_server::middleware::SessionAuth::new(
                    db.clone(),
                    session_cfg.clone(),
                ))
                .app_data(web::Data::new(db.clone()))
                .app_data(web::Data::new(session_cfg))
                .app_data(web::Data::new(oauth_cfg.clone()))
                .configure(routes::config)
                .service(
                    web::scope("")
                        .wrap(swolemate_server::middleware::McpBearerAuth::new(
                            db.clone(),
                            oauth_cfg.protected_resource_endpoint.clone(),
                            mcp::rate_limit::McpLimits::from_env(),
                        ))
                        .configure(mcp::routes::config),
                ),
        )
        .await;
        let cookie = sign_in!(app, ADMIN, first_password(), changed_password());
        (db, app, cookie)
    }};
}

/// Sends a JSON body as the signed-in person and gives back the status and the
/// answer.
macro_rules! call {
    ($app:expr, $cookie:expr, $method:ident, $uri:expr, $body:expr) => {{
        let resp = send!(
            $app,
            test::TestRequest::$method()
                .uri(&$uri)
                .cookie($cookie.clone())
                .set_json($body)
        );
        let status = resp.status().as_u16();
        let bytes = test::read_body(resp).await;
        let body: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        (status, body)
    }};
}

/// The same, with an `Idempotency-Key`, as the client sends for a start that
/// may be sent twice.
macro_rules! call_with_key {
    ($app:expr, $cookie:expr, $uri:expr, $key:expr, $body:expr) => {{
        let resp = send!(
            $app,
            test::TestRequest::post()
                .uri(&$uri)
                .cookie($cookie.clone())
                .insert_header(("Idempotency-Key", $key))
                .set_json($body)
        );
        let status = resp.status().as_u16();
        let bytes = test::read_body(resp).await;
        let body: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        (status, body)
    }};
}

macro_rules! read {
    ($app:expr, $cookie:expr, $uri:expr) => {{
        let resp = send!(
            $app,
            test::TestRequest::get().uri(&$uri).cookie($cookie.clone())
        );
        assert!(resp.status().is_success(), "GET {}", $uri);
        let bytes = test::read_body(resp).await;
        serde_json::from_slice::<Value>(&bytes).expect("json")
    }};
}

fn cookie_of(resp: &actix_web::dev::ServiceResponse) -> actix_web::cookie::Cookie<'static> {
    let header = resp
        .headers()
        .get(actix_web::http::header::SET_COOKIE)
        .expect("set-cookie header")
        .to_str()
        .expect("set-cookie text");
    actix_web::cookie::Cookie::parse(header.split(';').next().expect("cookie pair").to_string())
        .expect("parse cookie")
        .into_owned()
}

/// A moment so long ago, on the millisecond as a phone's clock gives it.
fn ago(minutes: i64) -> DateTime<Utc> {
    (Utc::now() - Duration::minutes(minutes)).trunc_subsecs(3)
}

/// A plan of three exercises: one with a setting and its own tracking, one
/// with left and right apart, and one that comes twice.
fn push_day() -> Value {
    json!({
        "name": "Push day",
        "exercises": [
            {
                "exercise_type": "Bench Press",
                "notes": "Touch the chest",
                "per_side_weight": false,
                "split_weight": false,
                "settings": [
                    { "key": "Bench", "value": "Flat" },
                    { "key": "_tracking_fields", "value": "reps,weight" }
                ]
            },
            {
                "exercise_type": "Dumbbell Press",
                "per_side_weight": true,
                "split_weight": true
            },
            { "exercise_type": "Bench Press" }
        ]
    })
}

macro_rules! save_plan {
    ($app:expr, $cookie:expr, $plan:expr) => {{
        let (status, body) = call!($app, $cookie, post, "/api/templates", $plan);
        assert_eq!(status, 201, "save a plan: {body}");
        body["template"]["id"].as_i64().expect("plan id")
    }};
}

fn start_body(start: DateTime<Utc>) -> Value {
    json!({ "date": start, "start_time": start, "timezone_offset_minutes": -60 })
}

/// Starts a session from a plan the way Today's picker and the Plans page do.
macro_rules! start_from_plan {
    ($app:expr, $cookie:expr, $plan:expr, $start:expr) => {{
        let (status, body) = call!(
            $app,
            $cookie,
            post,
            format!("/api/templates/{}/start", $plan),
            start_body($start)
        );
        assert_eq!(status, 201, "start from a plan: {body}");
        body["id"].as_i64().expect("session id")
    }};
}

macro_rules! session {
    ($app:expr, $cookie:expr, $session:expr) => {
        read!($app, $cookie, format!("/api/workouts/{}", $session))
    };
}

/// What the copy of `push_day` in a session looks like.
fn push_day_copy(plan_id: Value) -> Value {
    json!({
        "id": plan_id,
        "name": "Push day",
        "exercises": [
            {
                "position": 0,
                "exercise_type": "Bench Press",
                "notes": "Touch the chest",
                "per_side_weight": false,
                "split_weight": false,
                "settings": [
                    { "key": "Bench", "value": "Flat" },
                    { "key": "_tracking_fields", "value": "reps,weight" }
                ]
            },
            {
                "position": 1,
                "exercise_type": "Dumbbell Press",
                "notes": null,
                "per_side_weight": true,
                "split_weight": true,
                "settings": []
            },
            {
                "position": 2,
                "exercise_type": "Bench Press",
                "notes": null,
                "per_side_weight": false,
                "split_weight": false,
                "settings": []
            }
        ]
    })
}

/// The limits on the length of a text. After the macros above, which it uses.
mod text_limits;

/// What one request to the agent door may hold.
mod door_requests;

/// Today's picker and the Plans page send the same request. The session holds
/// the plan, and no exercise exists before the person gets to it.
#[actix_web::test]
async fn a_session_started_from_a_plan_holds_the_plan_and_no_exercise() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let plan = save_plan!(app, cookie, push_day());

    let started = start_from_plan!(app, cookie, plan, ago(5));

    let read = session!(app, cookie, started);
    assert_eq!(read["plan"], push_day_copy(json!(plan)), "{read}");
    assert_eq!(
        read["exercises"].as_array().expect("exercises").len(),
        0,
        "no exercise before the person gets to it: {read}"
    );
    assert_eq!(read["workout"]["running"], true);
    assert_eq!(read["workout"]["timezone_offset_minutes"], -60);
}

/// A session nobody started from a plan answers as it always did.
#[actix_web::test]
async fn a_session_started_without_a_plan_has_none() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let (status, body) = call!(app, cookie, post, "/api/workouts", start_body(ago(5)));
    assert_eq!(status, 201, "{body}");
    let started = body["id"].as_i64().expect("session id");

    let read = session!(app, cookie, started);
    assert!(read.get("plan").is_none(), "{read}");
}

/// The plan is renamed, reordered and shortened while the session runs. The
/// session still shows the plan it started from.
#[actix_web::test]
async fn editing_the_plan_changes_nothing_in_the_running_session() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let plan = save_plan!(app, cookie, push_day());
    let started = start_from_plan!(app, cookie, plan, ago(5));

    let (status, body) = call!(
        app,
        cookie,
        put,
        format!("/api/templates/{plan}"),
        json!({
            "name": "Pull day",
            "exercises": [{ "exercise_type": "Barbell Row", "notes": "Flat back" }],
            "version": 1
        })
    );
    assert_eq!(status, 200, "{body}");
    assert_eq!(body["template"]["name"], "Pull day");

    let read = session!(app, cookie, started);
    assert_eq!(read["plan"], push_day_copy(json!(plan)), "{read}");
}

/// The plan is deleted while the session runs, and the session keeps
/// everything, the plan's id included.
#[actix_web::test]
async fn deleting_the_plan_changes_nothing_in_the_running_session() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let plan = save_plan!(app, cookie, push_day());
    let started = start_from_plan!(app, cookie, plan, ago(5));

    let (status, body) = call!(
        app,
        cookie,
        delete,
        format!("/api/templates/{plan}"),
        json!({})
    );
    assert!((200..300).contains(&status), "delete the plan: {body}");
    let plans = read!(app, cookie, "/api/templates");
    assert_eq!(plans.as_array().expect("plans").len(), 0);

    let read = session!(app, cookie, started);
    assert_eq!(read["plan"], push_day_copy(json!(plan)), "{read}");
    assert_eq!(read["workout"]["running"], true);
}

/// A session started with no connection reaches the server later, with the
/// plan as the device held it. Sent twice, it is one session with one copy.
#[actix_web::test]
async fn a_session_sent_later_brings_its_plan() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let plan = save_plan!(app, cookie, push_day());

    // The plan changes on the server after the device took its copy.
    let mut held = push_day();
    held["id"] = json!(plan);
    let (status, _) = call!(
        app,
        cookie,
        put,
        format!("/api/templates/{plan}"),
        json!({ "name": "Pull day", "exercises": [{ "exercise_type": "Barbell Row" }], "version": 1 })
    );
    assert_eq!(status, 200);

    let mut body = start_body(ago(90));
    body["plan"] = held;
    let (status, first) = call_with_key!(app, cookie, "/api/workouts", "w:-1700000000001", &body);
    assert_eq!(status, 201, "{first}");
    let (status, again) = call_with_key!(app, cookie, "/api/workouts", "w:-1700000000001", &body);
    assert_eq!(status, 201, "{again}");
    assert_eq!(first["id"], again["id"], "one session for one key");

    let started = first["id"].as_i64().expect("session id");
    let read = session!(app, cookie, started);
    assert_eq!(read["plan"], push_day_copy(json!(plan)), "{read}");
    assert_eq!(read["exercises"].as_array().expect("exercises").len(), 0);
    let sessions = read!(app, cookie, "/api/workouts");
    assert_eq!(sessions.as_array().expect("sessions").len(), 1);
}

/// The start is sent, its answer is lost, and the device carries on with a
/// session of its own that it sends later under the same key. Both are the one
/// session the server already made.
#[actix_web::test]
async fn a_start_whose_answer_was_lost_is_not_made_twice() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let plan = save_plan!(app, cookie, push_day());
    let start = ago(20);
    let key = "w:-1700000000002";

    let (status, first) = call_with_key!(
        app,
        cookie,
        format!("/api/templates/{plan}/start"),
        key,
        start_body(start)
    );
    assert_eq!(status, 201, "{first}");

    // Sent again, it is not refused for the session it made itself.
    let (status, again) = call_with_key!(
        app,
        cookie,
        format!("/api/templates/{plan}/start"),
        key,
        start_body(start)
    );
    assert_eq!(status, 201, "{again}");
    assert_eq!(first["id"], again["id"]);

    let mut later = start_body(start);
    later["plan"] = push_day();
    let (status, synced) = call_with_key!(app, cookie, "/api/workouts", key, &later);
    assert_eq!(status, 201, "{synced}");
    assert_eq!(first["id"], synced["id"]);

    let sessions = read!(app, cookie, "/api/workouts");
    assert_eq!(sessions.as_array().expect("sessions").len(), 1);

    // Without the key it is a second start, refused while the first one runs.
    let (status, refused) = call!(
        app,
        cookie,
        post,
        format!("/api/templates/{plan}/start"),
        start_body(ago(1))
    );
    assert_eq!(status, 409, "{refused}");
}

/// The id of a plan is kept only when this account holds that plan. The name
/// and the exercises the device sent are kept either way.
#[actix_web::test]
async fn the_plan_id_is_kept_only_for_a_plan_of_this_account() {
    let _env = ScratchEnv::new();
    let (_db, app, admin) = signed_in_app!();
    let admins_plan = save_plan!(app, admin, push_day());

    let first = ["a", "second", "account", "for", "this", "test"].join("-");
    let changed = ["its", "changed", "word", "for", "this", "test"].join("-");
    let (status, body) = call!(
        app,
        admin,
        post,
        "/api/admin/users",
        json!({ "username": "second", "password": first, "role": "user" })
    );
    assert_eq!(status, 201, "{body}");
    let other = sign_in!(app, "second", first, changed);

    // Another account's plan, and a plan that never existed.
    for (id, key) in [(admins_plan, "w:-1"), (admins_plan + 1000, "w:-2")] {
        let mut body = start_body(ago(30));
        body["plan"] = push_day();
        body["plan"]["id"] = json!(id);
        let (status, created) = call_with_key!(app, other, "/api/workouts", key, &body);
        assert_eq!(status, 201, "{created}");
        let started = created["id"].as_i64().expect("session id");
        let read = session!(app, other, started);
        assert_eq!(read["plan"], push_day_copy(Value::Null), "{read}");
    }

    // The other account's own sessions and plans show nothing of it.
    let admins_sessions = read!(app, admin, "/api/workouts");
    assert_eq!(admins_sessions.as_array().expect("sessions").len(), 0);

    // A plan of this account, deleted before the session it started with no
    // connection is sent: the account no longer holds it, so the id goes too.
    let gone = save_plan!(app, other, push_day());
    let (status, _) = call!(
        app,
        other,
        delete,
        format!("/api/templates/{gone}"),
        json!({})
    );
    assert_eq!(status, 204);
    let mut body = start_body(ago(10));
    body["plan"] = push_day();
    body["plan"]["id"] = json!(gone);
    let (status, created) = call_with_key!(app, other, "/api/workouts", "w:-3", &body);
    assert_eq!(status, 201, "{created}");
    let read = session!(app, other, created["id"].as_i64().expect("session id"));
    assert_eq!(read["plan"], push_day_copy(Value::Null), "{read}");
}

/// A start whose answer was lost made a session. When that session is cancelled
/// from another device, the one the phone sends later under the same key is a
/// new session, not the id of the one that is gone.
#[actix_web::test]
async fn a_session_sent_under_the_key_of_a_cancelled_one_is_a_new_session() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let plan = save_plan!(app, cookie, push_day());
    let start = ago(20);
    let key = "w:-1700000000003";

    let (status, first) = call_with_key!(
        app,
        cookie,
        format!("/api/templates/{plan}/start"),
        key,
        start_body(start)
    );
    assert_eq!(status, 201, "{first}");
    let cancelled = first["id"].as_i64().expect("session id");
    let (status, _) = call!(
        app,
        cookie,
        delete,
        format!("/api/workouts/{cancelled}"),
        json!({})
    );
    assert_eq!(status, 200);

    // The phone sends the plan it held, with the plan's id.
    let mut later = start_body(start);
    later["plan"] = push_day();
    later["plan"]["id"] = json!(plan);
    let (status, synced) = call_with_key!(app, cookie, "/api/workouts", key, &later);
    assert_eq!(status, 201, "{synced}");
    let sent = synced["id"].as_i64().expect("session id");
    assert_ne!(sent, cancelled);
    let read = session!(app, cookie, sent);
    assert_eq!(read["plan"], push_day_copy(json!(plan)), "{read}");

    // Sent once more, it is that same new session.
    let (status, again) = call_with_key!(app, cookie, "/api/workouts", key, &later);
    assert_eq!(status, 201, "{again}");
    assert_eq!(again["id"], synced["id"]);
    let sessions = read!(app, cookie, "/api/workouts");
    assert_eq!(sessions.as_array().expect("sessions").len(), 1);
}

/// A plan stored with a name past the length a saved plan may have still
/// starts a session: the server copies its own plan as it stands. "Duplicate"
/// could store such a name before it passed through the rules for a plan, so
/// the row is written here as it would have been.
#[actix_web::test]
async fn a_plan_whose_name_is_longer_than_a_saved_one_may_be_still_starts() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();
    let plan = save_plan!(app, cookie, push_day());
    let name = format!("{} Copy", "P".repeat(118));
    assert_eq!(name.len(), 123, "this test needs a name past 120");
    sqlx::query("UPDATE workout_templates SET name = ? WHERE id = ?")
        .bind(&name)
        .bind(plan)
        .execute(&db.pool().await)
        .await
        .expect("store the long name");

    let session = start_from_plan!(app, cookie, plan, ago(5));
    let read = session!(app, cookie, session);
    assert_eq!(read["plan"]["name"], json!(name));
    assert_eq!(read["plan"]["exercises"].as_array().expect("copy").len(), 3);
}

/// A copy that breaks the rules of a plan starts nothing.
#[actix_web::test]
async fn a_plan_copy_that_breaks_the_rules_starts_nothing() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let too_many: Vec<Value> = (0..65)
        .map(|n| json!({ "exercise_type": format!("Exercise {n}") }))
        .collect();
    let broken = [
        json!({ "name": "", "exercises": [{ "exercise_type": "Squat" }] }),
        json!({ "name": "Legs", "exercises": [{ "exercise_type": "  " }] }),
        json!({ "name": "Legs", "exercises": too_many }),
        json!({ "name": "Legs", "exercises": [
            { "exercise_type": "Squat", "settings": [{ "key": "", "value": "High bar" }] }
        ] }),
        json!({ "name": "L".repeat(121), "exercises": [{ "exercise_type": "Squat" }] }),
    ];
    for plan in broken {
        let mut body = start_body(ago(30));
        body["plan"] = plan;
        let (status, answer) = call!(app, cookie, post, "/api/workouts", &body);
        assert_eq!(status, 400, "{answer} for {}", body["plan"]["name"]);
    }

    let sessions = read!(app, cookie, "/api/workouts");
    assert_eq!(sessions.as_array().expect("sessions").len(), 0);
}

/// Cancelling a session takes its copy of the plan with it.
#[actix_web::test]
async fn cancelling_a_session_removes_its_copy_of_the_plan() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();
    let plan = save_plan!(app, cookie, push_day());
    let started = start_from_plan!(app, cookie, plan, ago(5));

    let (status, body) = call!(
        app,
        cookie,
        delete,
        format!("/api/workouts/{started}"),
        json!({})
    );
    assert!((200..300).contains(&status), "cancel the session: {body}");

    let pool = db.pool().await;
    for table in [
        "workout_plans",
        "workout_plan_exercises",
        "workout_plan_exercise_settings",
    ] {
        let rows: i64 = sqlx::query_scalar(&format!("SELECT COUNT(*) FROM {table}"))
            .fetch_one(&pool)
            .await
            .expect("count");
        assert_eq!(rows, 0, "{table}");
    }
    // The plan itself is untouched.
    let plans = read!(app, cookie, "/api/templates");
    assert_eq!(plans.as_array().expect("plans").len(), 1);
}

// ── How often a plan was used ────────────────────────────────────────────────

/// A session of 20 minutes from the plan, started `minutes` ago: one exercise
/// added, then "End session".
macro_rules! train_from_plan {
    ($app:expr, $cookie:expr, $plan:expr, $minutes:expr) => {{
        let start = ago($minutes);
        let session = start_from_plan!($app, $cookie, $plan, start);
        let (status, body) = call!(
            $app,
            $cookie,
            post,
            format!("/api/workouts/{session}/exercises"),
            json!({ "exercise_type": "Bench Press", "start_time": start + Duration::minutes(5) })
        );
        assert_eq!(status, 201, "add an exercise: {body}");
        let (status, body) = call!(
            $app,
            $cookie,
            put,
            format!("/api/workouts/{session}/end"),
            json!({ "end_time": start + Duration::minutes(20), "feedback": "😊" })
        );
        assert_eq!(status, 200, "end the session: {body}");
        session
    }};
}

/// The Plans page says how often a plan was used and when last. Both come
/// from the sessions that recorded the plan and count.
#[actix_web::test]
async fn a_plan_says_how_often_and_when_it_was_last_used() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let plan = save_plan!(app, cookie, push_day());
    let other = save_plan!(app, cookie, push_day());

    let first = train_from_plan!(app, cookie, plan, 3000);
    let latest = train_from_plan!(app, cookie, plan, 1500);
    assert!(first < latest);
    let latest_start = session!(app, cookie, latest)["workout"]["start_time"].clone();

    let plans = read!(app, cookie, "/api/templates");
    let listed = |id: i64| {
        plans
            .as_array()
            .expect("plans")
            .iter()
            .find(|listed| listed["id"] == id)
            .expect("the plan is listed")
            .clone()
    };
    assert_eq!(listed(plan)["times_used"], 2, "{plans}");
    assert_eq!(listed(plan)["last_used_at"], latest_start, "{plans}");
    // A plan no session recorded says nothing about its use.
    assert_eq!(listed(other)["times_used"], 0, "{plans}");
    assert_eq!(listed(other)["last_used_at"], Value::Null, "{plans}");

    // One plan read alone says the same.
    let one = read!(app, cookie, format!("/api/templates/{plan}"));
    assert_eq!(one["template"]["times_used"], 2, "{one}");
    assert_eq!(one["template"]["last_used_at"], latest_start, "{one}");
}

/// A session still running, and one cancelled, are no use of the plan yet:
/// the count follows the one rule for a session that counts.
#[actix_web::test]
async fn a_running_or_cancelled_session_is_no_use_of_its_plan() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let plan = save_plan!(app, cookie, push_day());

    let cancelled = start_from_plan!(app, cookie, plan, ago(90));
    let (status, body) = call!(
        app,
        cookie,
        delete,
        format!("/api/workouts/{cancelled}"),
        json!({})
    );
    assert!((200..300).contains(&status), "cancel the session: {body}");
    start_from_plan!(app, cookie, plan, ago(5));

    let plans = read!(app, cookie, "/api/templates");
    assert_eq!(plans[0]["times_used"], 0, "{plans}");
    assert_eq!(plans[0]["last_used_at"], Value::Null, "{plans}");
}

/// Another account's sessions never count for a plan, and a session that
/// kept the plan's name after the plan was deleted counts for no plan.
#[actix_web::test]
async fn the_use_of_a_plan_is_counted_per_plan_of_this_account() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();
    let gone = save_plan!(app, cookie, push_day());
    train_from_plan!(app, cookie, gone, 600);
    let (status, body) = call!(
        app,
        cookie,
        delete,
        format!("/api/templates/{gone}"),
        json!({})
    );
    assert!((200..300).contains(&status), "delete the plan: {body}");

    // A plan saved after that one was deleted starts with no use.
    let fresh = save_plan!(app, cookie, push_day());
    let plans = read!(app, cookie, "/api/templates");
    assert_eq!(plans.as_array().expect("plans").len(), 1);
    assert_eq!(plans[0]["id"], fresh);
    assert_eq!(plans[0]["times_used"], 0, "{plans}");

    // A second account trains from a plan of its own. The server never keeps
    // another account's plan id with a session, so the record of that session
    // is pointed at the first account's plan here, in the database itself.
    let first = ["a", "second", "account", "for", "this", "test"].join("-");
    let changed = ["its", "changed", "word", "for", "this", "test"].join("-");
    let (status, body) = call!(
        app,
        cookie,
        post,
        "/api/admin/users",
        json!({ "username": "second", "password": first, "role": "user" })
    );
    assert_eq!(status, 201, "{body}");
    let other = sign_in!(app, "second", first, changed);
    let theirs = save_plan!(app, other, push_day());
    let their_session = train_from_plan!(app, other, theirs, 300);
    let moved = sqlx::query("UPDATE workout_plans SET plan_id = ? WHERE workout_id = ?")
        .bind(fresh)
        .bind(their_session)
        .execute(&db.pool().await)
        .await
        .expect("point the record at the other account's plan");
    assert_eq!(moved.rows_affected(), 1);

    let plans = read!(app, cookie, "/api/templates");
    assert_eq!(plans[0]["times_used"], 0, "{plans}");
    assert_eq!(plans[0]["last_used_at"], Value::Null, "{plans}");
}

// ── The agent door ───────────────────────────────────────────────────────────

/// The door's tools answer as before, and a session it starts from a plan
/// holds the plan and no exercise.
#[actix_web::test]
async fn the_agent_door_starts_a_session_that_holds_its_plan() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let (status, created) = call!(
        app,
        cookie,
        post,
        "/api/mcp/tokens",
        json!({ "name": "Door", "scopes": ["workouts.read", "workouts.write"], "expires_in_days": 30 })
    );
    assert_eq!(status, 201, "{created}");
    let token = created["token"].as_str().expect("token").to_string();
    macro_rules! door {
        ($name:expr, $arguments:expr) => {{
            let resp = send!(
                app,
                test::TestRequest::post()
                    .uri("/mcp")
                    .insert_header((
                        actix_web::http::header::AUTHORIZATION,
                        format!("Bearer {token}"),
                    ))
                    .set_json(json!({
                        "jsonrpc": "2.0",
                        "id": 1,
                        "method": "tools/call",
                        "params": { "name": $name, "arguments": $arguments }
                    }))
            );
            assert_eq!(resp.status(), 200);
            let bytes = test::read_body(resp).await;
            let answer = serde_json::from_slice::<Value>(&bytes).expect("json");
            assert!(answer["error"].is_null(), "{}: {answer}", $name);
            answer["result"]["structuredContent"].clone()
        }};
    }

    let saved = door!("create_template", push_day());
    let plan = saved["template"]["id"].as_i64().expect("plan id");
    assert_eq!(saved["template"]["exercise_count"], 3);
    assert_eq!(saved["exercises"][0]["exercise_type"], "Bench Press");

    let start = ago(10);
    let started = door!(
        "start_workout_from_template",
        json!({ "template_id": plan, "date": start, "start_time": start, "timezone_offset_minutes": -60 })
    );
    assert_eq!(
        started,
        json!({ "id": started["id"], "message": "Workout started from template" })
    );
    let session = started["id"].as_i64().expect("session id");

    let read = door!("get_workout", json!({ "id": session }));
    assert_eq!(read["plan"], push_day_copy(json!(plan)), "{read}");
    assert_eq!(read["exercises"], json!([]));
    assert_eq!(read["workout"]["id"], session);
    assert_eq!(read["workout"]["running"], true);

    // The agent adds an exercise when it has something to log for it.
    let added = door!(
        "add_exercise",
        json!({ "workout_id": session, "exercise_type": "Bench Press", "start_time": start })
    );
    let exercise = added["id"].as_i64().expect("exercise id");
    let sets = door!(
        "replace_sets",
        json!({ "exercise_id": exercise, "sets": [{ "reps": 5, "weight": 60.0 }] })
    );
    assert_eq!(sets.as_array().expect("sets").len(), 1);

    // Its other tools for plans and sessions answer in their own shape.
    let listed = door!("list_templates", json!({}));
    assert_eq!(listed[0]["id"], plan);
    assert_eq!(listed[0]["name"], "Push day");
    let fetched = door!("get_template", json!({ "id": plan }));
    assert_eq!(fetched["template"]["name"], "Push day");
    assert_eq!(fetched["exercises"].as_array().expect("exercises").len(), 3);
    let sessions = door!("list_workouts", json!({}));
    assert_eq!(sessions[0]["id"], session);
    assert_eq!(sessions[0]["exercise_count"], 1);
    assert!(sessions[0].get("plan").is_none());

    // `create_workout` takes no plan through the door, as before.
    let (status, _) = call!(
        app,
        cookie,
        put,
        format!("/api/workouts/{session}/end"),
        json!({ "end_time": Utc::now(), "feedback": "😊" })
    );
    assert_eq!(status, 200);
    // Whatever stands under `plan`, well formed or not, is ignored.
    for (minutes, plan) in [(2, push_day()), (1, json!("Push day"))] {
        let plain = door!(
            "create_workout",
            json!({ "date": ago(minutes), "start_time": ago(minutes), "plan": plan })
        );
        let plain = plain["id"].as_i64().expect("session id");
        let read = door!("get_workout", json!({ "id": plain }));
        assert!(read.get("plan").is_none(), "{read}");
    }
}

// ── Schema version 18 ────────────────────────────────────────────────────────

/// Every row of a table, as text, in the order of its ids.
async fn rows_of(pool: &Pool<Sqlite>, table: &str) -> Vec<String> {
    let columns: Vec<String> =
        sqlx::query_scalar(&format!("SELECT name FROM pragma_table_info('{table}')"))
            .fetch_all(pool)
            .await
            .expect("columns");
    let quoted: Vec<String> = columns
        .iter()
        .map(|column| format!("quote(\"{column}\")"))
        .collect();
    sqlx::query_scalar(&format!(
        "SELECT {} FROM {table} ORDER BY id",
        quoted.join(" || '|' || ")
    ))
    .fetch_all(pool)
    .await
    .expect("rows")
}

async fn tables_and_views(pool: &Pool<Sqlite>) -> Vec<String> {
    sqlx::query_scalar(
        "SELECT type || ' ' || name || ' ' || COALESCE(sql, '') FROM sqlite_master ORDER BY name",
    )
    .fetch_all(pool)
    .await
    .expect("sqlite_master")
}

const PLAN_TABLES: [&str; 3] = [
    "workout_plan_exercise_settings",
    "workout_plan_exercises",
    "workout_plans",
];

/// A database of version 17, with sessions in it, goes to version 18. Every
/// session is without a plan afterwards and nothing else has changed.
#[actix_web::test]
async fn version_18_leaves_every_session_without_a_plan_and_changes_nothing_else() {
    let _env = ScratchEnv::new();
    let pool = scratch_pool().await;
    schema::setup_schema(&pool).await.expect("setup_schema");

    // Back to version 17: no table of version 18, no marker.
    for table in PLAN_TABLES {
        sqlx::query(&format!("DROP TABLE {table}"))
            .execute(&pool)
            .await
            .expect("drop the table");
    }
    sqlx::query("DELETE FROM schema_version WHERE version >= 18")
        .execute(&pool)
        .await
        .expect("remove the version 18 marker");
    let user_id: i64 = sqlx::query_scalar("SELECT id FROM users ORDER BY id ASC LIMIT 1")
        .fetch_one(&pool)
        .await
        .expect("user id");

    // A plan, a session that came from it the old way (every exercise created
    // at once, one of them never used), and a session that is still running.
    let plan: i64 = sqlx::query_scalar(
        r#"
        INSERT INTO workout_templates (user_id, name, created_at, updated_at)
        VALUES (?, 'Push day', '2026-05-01T08:00:00+00:00', '2026-05-01T08:00:00+00:00')
        RETURNING id
        "#,
    )
    .bind(user_id)
    .fetch_one(&pool)
    .await
    .expect("insert plan");
    for (position, name) in ["Bench Press", "Dumbbell Press"].iter().enumerate() {
        sqlx::query(
            r#"
            INSERT INTO workout_template_exercises (user_id, template_id, position, exercise_type)
            VALUES (?, ?, ?, ?)
            "#,
        )
        .bind(user_id)
        .bind(plan)
        .bind(position as i64)
        .bind(name)
        .execute(&pool)
        .await
        .expect("insert plan exercise");
    }
    for (start, end) in [
        (
            "2026-05-04T17:00:00.250+00:00",
            "2026-05-04T17:48:00.000+00:00",
        ),
        (
            "2026-05-06T17:00:00.000+00:00",
            "2026-05-06T17:00:00.000+00:00",
        ),
    ] {
        let session: i64 = sqlx::query_scalar(
            r#"
            INSERT INTO workouts (user_id, date, start_time, end_time, last_activity_time)
            VALUES (?, ?, ?, ?, ?)
            RETURNING id
            "#,
        )
        .bind(user_id)
        .bind(start)
        .bind(start)
        .bind(end)
        .bind(end)
        .fetch_one(&pool)
        .await
        .expect("insert session");
        for name in ["Bench Press", "Dumbbell Press"] {
            let exercise: i64 = sqlx::query_scalar(
                r#"
                INSERT INTO exercises (user_id, workout_id, exercise_type, start_time, end_time)
                VALUES (?, ?, ?, ?, ?)
                RETURNING id
                "#,
            )
            .bind(user_id)
            .bind(session)
            .bind(name)
            .bind(start)
            .bind(start)
            .fetch_one(&pool)
            .await
            .expect("insert exercise");
            if name == "Bench Press" {
                sqlx::query(
                    "INSERT INTO sets (user_id, exercise_id, reps, weight) VALUES (?, ?, 5, 60.0)",
                )
                .bind(user_id)
                .bind(exercise)
                .execute(&pool)
                .await
                .expect("insert set");
            }
        }
    }

    const KEPT: [&str; 6] = [
        "workouts",
        "exercises",
        "sets",
        "workout_templates",
        "workout_template_exercises",
        "users",
    ];
    let mut before = Vec::new();
    for table in KEPT {
        before.push(rows_of(&pool, table).await);
    }
    assert_eq!(before[0].len(), 2, "two sessions");
    assert_eq!(before[1].len(), 4, "four exercises");
    let schema_before: Vec<String> = tables_and_views(&pool).await;

    schema::setup_schema(&pool).await.expect("to version 18");

    let applied: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM schema_version WHERE version = 18")
        .fetch_one(&pool)
        .await
        .expect("version");
    assert_eq!(applied, 1);
    for table in PLAN_TABLES {
        let rows: i64 = sqlx::query_scalar(&format!("SELECT COUNT(*) FROM {table}"))
            .fetch_one(&pool)
            .await
            .expect("the table exists");
        assert_eq!(rows, 0, "{table}: no existing session gets a plan");
    }
    for (table, rows) in KEPT.iter().zip(&before) {
        assert_eq!(&rows_of(&pool, table).await, rows, "{table}");
    }
    // What existed before is defined as it was: the update only adds.
    let schema_after = tables_and_views(&pool).await;
    for definition in &schema_before {
        assert!(
            schema_after.contains(definition),
            "changed by the update: {definition}"
        );
    }
    let added: Vec<&String> = schema_after
        .iter()
        .filter(|definition| !schema_before.contains(definition))
        .collect();
    assert!(
        added
            .iter()
            .all(|definition| definition.contains("workout_plan")),
        "the update adds only the tables of the plan copy and their indexes: {added:?}"
    );

    // A second start changes nothing.
    schema::setup_schema(&pool).await.expect("again");
    for (table, rows) in KEPT.iter().zip(&before) {
        assert_eq!(
            &rows_of(&pool, table).await,
            rows,
            "{table} after a second start"
        );
    }

    // The app on the updated database: the old sessions have no plan.
    drop(pool);
    let (_db, app, cookie) = signed_in_app!();
    let sessions = read!(app, cookie, "/api/workouts");
    let sessions = sessions.as_array().expect("sessions");
    assert_eq!(sessions.len(), 2);
    for listed in sessions {
        let read = session!(app, cookie, listed["id"].as_i64().expect("id"));
        assert!(read.get("plan").is_none(), "{read}");
        assert_eq!(read["exercises"].as_array().expect("exercises").len(), 2);
    }
}
