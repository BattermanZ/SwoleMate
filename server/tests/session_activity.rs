//! A session's length is the time the person trained.
//!
//! A set carries the time it was logged. A session's last activity follows that
//! time and never the moment a request arrived, and no late request makes a
//! session longer than what was logged in it: "End session" tapped days later,
//! sets sent late from the offline queue, an edit of the times, the agent door.
//!
//! Every row here is invented.

use actix_web::{test, web, App};
use chrono::{DateTime, Duration, SubsecRound, Utc};
use serde_json::{json, Value};
use sqlx::sqlite::SqlitePoolOptions;
use sqlx::{Pool, Row, Sqlite};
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
        std::env::remove_var("AUTO_CLOSE_INACTIVITY_MINUTES");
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

/// The app as `main` builds it, signed in as the admin of the scratch database.
macro_rules! signed_in_app {
    () => { signed_in_app!(scratch_pool().await) };
    ($pool:expr) => {{
        let pool = $pool;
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

        let first = send!(
            app,
            test::TestRequest::post()
                .uri("/api/auth/login")
                .insert_header((actix_web::http::header::HOST, "app.local"))
                .insert_header((actix_web::http::header::ORIGIN, "http://app.local"))
                .set_json(json!({ "username": ADMIN, "password": first_password() }))
        );
        assert!(first.status().is_success(), "sign in");
        let cookie = cookie_of(&first);
        let changed = send!(
            app,
            test::TestRequest::post()
                .uri("/api/auth/change-password")
                .cookie(cookie)
                .set_json(json!({
                    "current_password": first_password(),
                    "new_password": changed_password()
                }))
        );
        assert!(changed.status().is_success(), "change the first password");
        let cookie = cookie_of(&changed);
        (db, app, cookie)
    }};
}

macro_rules! send {
    ($app:expr, $request:expr) => {
        test::call_service(&$app, $request.to_request()).await
    };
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

fn time_of(value: &Value) -> DateTime<Utc> {
    value
        .as_str()
        .unwrap_or_else(|| panic!("a time, not {value}"))
        .parse()
        .expect("a time")
}

macro_rules! start_session {
    ($app:expr, $cookie:expr, $start:expr) => {{
        let (status, body) = call!(
            $app,
            $cookie,
            post,
            "/api/workouts",
            json!({ "date": $start, "start_time": $start, "timezone_offset_minutes": 0 })
        );
        assert_eq!(status, 201, "start a session: {body}");
        body["id"].as_i64().expect("session id")
    }};
}

macro_rules! add_exercise {
    ($app:expr, $cookie:expr, $session:expr, $start:expr) => {{
        let (status, body) = call!(
            $app,
            $cookie,
            post,
            format!("/api/workouts/{}/exercises", $session),
            json!({ "exercise_type": "Squat", "start_time": $start })
        );
        assert_eq!(status, 201, "add an exercise: {body}");
        body["id"].as_i64().expect("exercise id")
    }};
}

macro_rules! log_set {
    ($app:expr, $cookie:expr, $exercise:expr, $logged_at:expr) => {{
        call!(
            $app,
            $cookie,
            post,
            format!("/api/exercises/{}/sets", $exercise),
            json!({ "reps": 5, "weight": 60.0, "logged_at": $logged_at })
        )
    }};
}

macro_rules! end_session {
    ($app:expr, $cookie:expr, $session:expr, $end:expr) => {{
        call!(
            $app,
            $cookie,
            put,
            format!("/api/workouts/{}/end", $session),
            json!({ "end_time": $end, "feedback": "😊" })
        )
    }};
}

/// The session as `/api/workouts` lists it.
macro_rules! listed {
    ($app:expr, $cookie:expr, $session:expr) => {{
        let list = read!($app, $cookie, "/api/workouts");
        list.as_array()
            .expect("a list")
            .iter()
            .find(|w| w["id"].as_i64() == Some($session))
            .expect("the session is listed")
            .clone()
    }};
}

async fn last_activity(db: &Database, session: i64) -> DateTime<Utc> {
    let text: String = sqlx::query_scalar("SELECT last_activity_time FROM workouts WHERE id = ?")
        .bind(session)
        .fetch_one(&db.pool().await)
        .await
        .expect("last activity");
    text.parse().expect("a time")
}

async fn set_count(db: &Database, exercise: i64) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM sets WHERE exercise_id = ?")
        .bind(exercise)
        .fetch_one(&db.pool().await)
        .await
        .expect("count sets")
}

const TWO_DAYS: i64 = 52 * 60;
#[actix_web::test]
async fn concurrent_exercise_completion() {
    let _env = ScratchEnv::new();
    let pool = SqlitePoolOptions::new()
        .max_connections(6)
        .connect_with(
            sqlx::sqlite::SqliteConnectOptions::new()
                .filename("database/swolemate.db")
                .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal),
        )
        .await
        .unwrap();
    let (_db, app, cookie) = signed_in_app!(pool);
    let start = ago(5);
    let session = start_session!(app, cookie, start);
    let mut ids = Vec::new();
    for _ in 0..6 {
        ids.push(add_exercise!(app, cookie, session, start));
    }
    let request = async |id: i64| {
        call!(
            app,
            cookie,
            put,
            format!("/api/exercises/{id}/end"),
            json!({"end_time": Utc::now()})
        )
    };
    let requests = ids.into_iter().map(request);
    for (status, body) in futures_util::future::join_all(requests).await {
        assert_eq!(status, 200, "{body}");
    }
}

#[actix_web::test]
/// Ending a session two days late keeps the time actually trained.
async fn a_session_ended_by_hand_two_days_later_ends_at_the_last_thing_logged() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let start = ago(TWO_DAYS);
    let session = start_session!(app, cookie, start);
    let exercise = add_exercise!(app, cookie, session, start + Duration::minutes(1));
    for minute in [10, 30, 48] {
        let (status, body) = log_set!(app, cookie, exercise, start + Duration::minutes(minute));
        assert_eq!(status, 201, "log a set: {body}");
    }

    let (status, body) = end_session!(app, cookie, session, Utc::now());
    assert_eq!(status, 200, "end the session: {body}");

    let ended = listed!(app, cookie, session);
    assert_eq!(ended["duration_minutes"], 48, "{ended}");
    assert_eq!(ended["counts"], true);
    assert_eq!(ended["running"], false);
    assert_eq!(ended["feedback"], "😊", "what the person entered is kept");
    assert!(
        ended["auto_closed_at"].is_string(),
        "the app chose this end, and says so: {ended}"
    );
}

/// The same tap when the app had already closed the session: its end and its
/// mark stay.
#[actix_web::test]
async fn ending_by_hand_a_session_the_app_closed_long_ago_keeps_its_end() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();

    let start = ago(TWO_DAYS);
    let session = start_session!(app, cookie, start);
    let exercise = add_exercise!(app, cookie, session, start + Duration::minutes(1));
    let (status, _) = log_set!(app, cookie, exercise, start + Duration::minutes(48));
    assert_eq!(status, 201);
    assert_eq!(db.auto_close_stale_workouts(30).await.expect("close"), 1);

    // "End session" on the stale page first ends the exercise still open.
    let (status, _) = call!(
        app,
        cookie,
        put,
        format!("/api/exercises/{exercise}/end"),
        json!({ "end_time": Utc::now() })
    );
    assert_eq!(status, 200);
    let (status, _) = end_session!(app, cookie, session, Utc::now());
    assert_eq!(status, 200);

    let ended = listed!(app, cookie, session);
    assert_eq!(ended["duration_minutes"], 48, "{ended}");
    assert!(ended["auto_closed_at"].is_string());
    assert_eq!(ended["feedback"], "😊");
}

/// "End session" within the inactivity limit of the last thing logged is the
/// person's own end.
#[actix_web::test]
async fn a_session_ended_by_hand_in_time_ends_when_the_person_said() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    // The phone kept the moment of the tap and sends it three days later.
    let start = ago(3 * 24 * 60);
    let session = start_session!(app, cookie, start);
    let exercise = add_exercise!(app, cookie, session, start + Duration::minutes(1));
    let (status, _) = log_set!(app, cookie, exercise, start + Duration::minutes(50));
    assert_eq!(status, 201);

    let end = start + Duration::minutes(58);
    let (status, _) = end_session!(app, cookie, session, end);
    assert_eq!(status, 200);

    let ended = listed!(app, cookie, session);
    assert_eq!(ended["duration_minutes"], 58, "{ended}");
    assert_eq!(time_of(&ended["end_time"]), end);
    assert!(ended["auto_closed_at"].is_null());

    // A second "End session", tapped now, leaves a session that has its end alone.
    let (status, _) = end_session!(app, cookie, session, Utc::now());
    assert_eq!(status, 200);
    let again = listed!(app, cookie, session);
    assert_eq!(again["duration_minutes"], 58, "{again}");
    assert!(again["auto_closed_at"].is_null());
}

/// The offline queue sends a whole training a day late. Each set keeps the time
/// it was logged, the session ends at the last of them, and sending the queue a
/// second time stores nothing twice.
#[actix_web::test]
async fn sets_sent_a_day_late_keep_the_time_they_were_logged() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();

    let start = ago(26 * 60);
    let session = start_session!(app, cookie, start);
    // Nothing reached the server while the person trained, so the app closed
    // the session with nothing logged.
    assert_eq!(db.auto_close_stale_workouts(30).await.expect("close"), 1);
    assert_eq!(listed!(app, cookie, session)["counts"], false);

    let exercise = add_exercise!(app, cookie, session, start + Duration::minutes(2));
    let logged = [start + Duration::minutes(10), start + Duration::minutes(40)];
    let queue = json!([
        { "reps": 5, "weight": 60.0, "logged_at": logged[0] },
        { "reps": 5, "weight": 62.5, "logged_at": logged[1] }
    ]);
    for _ in 0..2 {
        let (status, body) = call!(
            app,
            cookie,
            put,
            format!("/api/exercises/{exercise}/sets"),
            queue.clone()
        );
        assert_eq!(status, 200, "send the queue: {body}");
    }

    assert_eq!(set_count(&db, exercise).await, 2, "each set once");
    let detail = read!(app, cookie, format!("/api/workouts/{session}"));
    let sets = detail["exercises"][0]["sets"].as_array().expect("sets");
    let stored: Vec<DateTime<Utc>> = sets.iter().map(|s| time_of(&s["logged_at"])).collect();
    assert_eq!(stored, logged);

    assert_eq!(last_activity(&db, session).await, logged[1]);
    let late = listed!(app, cookie, session);
    assert_eq!(time_of(&late["end_time"]), logged[1]);
    assert_eq!(late["duration_minutes"], 40, "{late}");
    assert_eq!(late["running"], false);
    assert!(late["auto_closed_at"].is_string());

    // The phone had kept the moment "End session" was tapped.
    let end = start + Duration::minutes(45);
    let (status, _) = end_session!(app, cookie, session, end);
    assert_eq!(status, 200);
    let ended = listed!(app, cookie, session);
    assert_eq!(ended["duration_minutes"], 45, "{ended}");
    assert!(ended["auto_closed_at"].is_null());
}

/// Sets the offline queue sends late into a session that is still running do
/// not push its last activity to the moment they arrive.
#[actix_web::test]
async fn a_late_set_does_not_keep_a_running_session_open() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();

    let start = ago(50);
    let session = start_session!(app, cookie, start);
    let exercise = add_exercise!(app, cookie, session, start + Duration::minutes(1));
    let logged = start + Duration::minutes(10);
    let (status, _) = log_set!(app, cookie, exercise, logged);
    assert_eq!(status, 201);

    assert_eq!(last_activity(&db, session).await, logged);
    assert_eq!(db.auto_close_stale_workouts(30).await.expect("close"), 1);
    assert_eq!(listed!(app, cookie, session)["duration_minutes"], 10);
}

#[actix_web::test]
async fn a_set_logged_in_the_future_is_refused() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();

    let session = start_session!(app, cookie, ago(5));
    let exercise = add_exercise!(app, cookie, session, ago(4));

    let (status, body) = log_set!(app, cookie, exercise, Utc::now() + Duration::hours(1));
    assert_eq!(status, 400, "{body}");
    let (status, body) = call!(
        app,
        cookie,
        put,
        format!("/api/exercises/{exercise}/sets"),
        json!([{ "reps": 5, "weight": 60.0, "logged_at": Utc::now() + Duration::hours(1) }])
    );
    assert_eq!(status, 400, "{body}");
    assert_eq!(set_count(&db, exercise).await, 0);

    // A phone's clock may run a little ahead of the server's.
    let (status, body) = log_set!(app, cookie, exercise, Utc::now() + Duration::seconds(30));
    assert_eq!(status, 201, "{body}");
}

/// A request that leaves the time out, as the agent door and an older app do:
/// the server's clock while the session is being logged, and no time at all for
/// a correction of an old session.
#[actix_web::test]
async fn a_set_sent_without_its_time() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();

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
            serde_json::from_slice::<Value>(&bytes).expect("json")
        }};
    }

    // An old session, ended by hand after 45 minutes.
    let old_start = ago(3 * 24 * 60);
    let old = start_session!(app, cookie, old_start);
    let old_exercise = add_exercise!(app, cookie, old, old_start + Duration::minutes(1));
    let old_logged = old_start + Duration::minutes(40);
    let (status, _) = log_set!(app, cookie, old_exercise, old_logged);
    assert_eq!(status, 201);
    let (status, _) = end_session!(app, cookie, old, old_start + Duration::minutes(45));
    assert_eq!(status, 200);

    // The agent corrects its set and adds one that was forgotten.
    let before = Utc::now();
    let answer = door!(
        "replace_sets",
        json!({ "exercise_id": old_exercise, "sets": [
            { "reps": 6, "weight": 60.0 },
            { "reps": 4, "weight": 65.0 }
        ] })
    );
    let sets = answer["result"]["structuredContent"]
        .as_array()
        .unwrap_or_else(|| panic!("sets, not {answer}"));
    assert_eq!(
        time_of(&sets[0]["logged_at"]),
        old_logged,
        "a set that is corrected keeps the time it was logged"
    );
    assert!(
        sets[1].get("logged_at").is_none_or(Value::is_null),
        "a set added days later has no time: {}",
        sets[1]
    );
    assert_eq!(last_activity(&db, old).await, old_logged);
    let corrected = listed!(app, cookie, old);
    assert_eq!(corrected["duration_minutes"], 45, "{corrected}");

    // A session being logged now, through the agent door.
    let live = start_session!(app, cookie, ago(5));
    let live_exercise = add_exercise!(app, cookie, live, ago(4));
    let answer = door!(
        "replace_sets",
        json!({ "exercise_id": live_exercise, "sets": [{ "reps": 5, "weight": 60.0 }] })
    );
    let logged_at = time_of(&answer["result"]["structuredContent"][0]["logged_at"]);
    assert!(logged_at >= before - Duration::seconds(1) && logged_at <= Utc::now());
    assert_eq!(last_activity(&db, live).await, logged_at);

    // The agent ends it two days late in its own words: the same rule.
    let stale_start = ago(TWO_DAYS + 60);
    let (status, _) = end_session!(app, cookie, live, Utc::now());
    assert_eq!(status, 200);
    let stale = start_session!(app, cookie, stale_start);
    let stale_exercise = add_exercise!(app, cookie, stale, stale_start + Duration::minutes(1));
    let (status, _) = log_set!(
        app,
        cookie,
        stale_exercise,
        stale_start + Duration::minutes(20)
    );
    assert_eq!(status, 201);
    let answer = door!(
        "end_workout",
        json!({ "id": stale, "end_time": Utc::now() })
    );
    assert!(answer["error"].is_null(), "{answer}");
    assert_eq!(listed!(app, cookie, stale)["duration_minutes"], 20);
}

/// The app closed the session while the person was still training: the first
/// set comes more than the limit after the start. The session runs again, so
/// Today keeps it, and it ends at what is logged in it.
#[actix_web::test]
async fn logging_right_after_the_app_closed_a_session_makes_it_run_again() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();

    let start = ago(45);
    let session = start_session!(app, cookie, start);
    assert_eq!(db.auto_close_stale_workouts(30).await.expect("close"), 1);
    let closed = listed!(app, cookie, session);
    assert_eq!(closed["running"], false);
    assert_eq!(closed["counts"], false);
    assert_eq!(closed["can_resume"], false);

    // Counted from the start, so that the length below does not depend on how
    // long the requests above took.
    let logged = start + Duration::minutes(45);
    let exercise = add_exercise!(app, cookie, session, logged);
    let (status, _) = log_set!(app, cookie, exercise, logged);
    assert_eq!(status, 201);

    let running = listed!(app, cookie, session);
    assert_eq!(running["running"], true, "{running}");
    assert!(running["auto_closed_at"].is_null());
    assert_eq!(last_activity(&db, session).await, logged);

    // Left alone again, it ends at that set. A limit of no minutes stands in
    // for the half hour nobody waits for here.
    assert_eq!(db.auto_close_stale_workouts(0).await.expect("close"), 1);
    let closed = listed!(app, cookie, session);
    assert_eq!(closed["running"], false);
    assert_eq!(time_of(&closed["end_time"]), logged, "{closed}");
    assert_eq!(closed["duration_minutes"], 45);
    assert_eq!(closed["can_resume"], true);
}

/// The person has started another session since: the closed one does not run
/// again next to it. Its end still follows what is logged in it.
#[actix_web::test]
async fn a_closed_session_does_not_run_again_next_to_a_running_one() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();

    let start = ago(45);
    let closed = start_session!(app, cookie, start);
    assert_eq!(db.auto_close_stale_workouts(30).await.expect("close"), 1);
    let other = start_session!(app, cookie, ago(1));

    let exercise = add_exercise!(app, cookie, closed, ago(0));
    let logged = Utc::now().trunc_subsecs(3);
    let (status, _) = log_set!(app, cookie, exercise, logged);
    assert_eq!(status, 201);

    let session = listed!(app, cookie, closed);
    assert_eq!(session["running"], false, "{session}");
    assert_eq!(time_of(&session["end_time"]), logged);
    assert_eq!(listed!(app, cookie, other)["running"], true);
}

/// A page left open for two days still shows the old session, and the person
/// logs into it. What they log is kept, and the old session's length is not
/// two days.
#[actix_web::test]
async fn what_is_logged_days_after_a_session_does_not_move_its_end() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();

    let start = ago(TWO_DAYS);
    let session = start_session!(app, cookie, start);
    let exercise = add_exercise!(app, cookie, session, start + Duration::minutes(1));
    let logged = start + Duration::minutes(48);
    let (status, _) = log_set!(app, cookie, exercise, logged);
    assert_eq!(status, 201);
    assert_eq!(db.auto_close_stale_workouts(30).await.expect("close"), 1);

    let (status, _) = log_set!(app, cookie, exercise, Utc::now());
    assert_eq!(status, 201);
    add_exercise!(app, cookie, session, Utc::now());

    assert_eq!(set_count(&db, exercise).await, 2);
    assert_eq!(last_activity(&db, session).await, logged);
    let after = listed!(app, cookie, session);
    assert_eq!(after["running"], false, "{after}");
    assert_eq!(after["duration_minutes"], 48);
}

/// Times typed by hand are the person's own word. The last activity follows the
/// end they typed, not the moment of the edit, and a time in the future is
/// refused.
#[actix_web::test]
async fn an_edit_of_the_times_sets_the_last_activity_to_the_typed_end() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();

    let start = ago(3 * 24 * 60);
    let session = start_session!(app, cookie, start);
    let end = start + Duration::minutes(70);
    let (status, body) = call!(
        app,
        cookie,
        put,
        format!("/api/workouts/{session}/times"),
        json!({ "start_time": start, "end_time": end })
    );
    assert_eq!(status, 200, "{body}");
    assert_eq!(last_activity(&db, session).await, end);
    assert_eq!(listed!(app, cookie, session)["duration_minutes"], 70);

    let (status, body) = call!(
        app,
        cookie,
        put,
        format!("/api/workouts/{session}/times"),
        json!({ "start_time": start, "end_time": Utc::now() + Duration::days(1) })
    );
    assert_eq!(status, 400, "{body}");
    assert_eq!(listed!(app, cookie, session)["duration_minutes"], 70);
}

/// The whole of a long training reaches the server in one go, a day late: one
/// exercise with a set every ten minutes for more than two hours. Each set
/// follows the one before, so the session is as long as the training.
#[actix_web::test]
async fn a_long_training_sent_late_in_one_go_keeps_its_length() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();

    let start = ago(26 * 60);
    let session = start_session!(app, cookie, start);
    assert_eq!(db.auto_close_stale_workouts(30).await.expect("close"), 1);
    let exercise = add_exercise!(app, cookie, session, start + Duration::minutes(1));
    let queue: Vec<Value> = (1..=13)
        .map(|n| json!({ "reps": 5, "weight": 60.0, "logged_at": start + Duration::minutes(n * 10) }))
        .collect();
    let (status, body) = call!(
        app,
        cookie,
        put,
        format!("/api/exercises/{exercise}/sets"),
        json!(queue)
    );
    assert_eq!(status, 200, "{body}");

    assert_eq!(
        last_activity(&db, session).await,
        start + Duration::minutes(130)
    );
    assert_eq!(listed!(app, cookie, session)["duration_minutes"], 130);

    let (status, _) = end_session!(app, cookie, session, start + Duration::minutes(132));
    assert_eq!(status, 200);
    let ended = listed!(app, cookie, session);
    assert_eq!(ended["duration_minutes"], 132, "{ended}");
    assert!(ended["auto_closed_at"].is_null());
}

/// The offline queue sends the exercises in the order of the list, not in the
/// order they were done. The one done last is sent first, more than two hours
/// after anything the server holds: its sets count once the others arrive.
#[actix_web::test]
async fn exercises_sent_in_another_order_than_they_were_done() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();

    let start = ago(26 * 60);
    let session = start_session!(app, cookie, start);
    assert_eq!(db.auto_close_stale_workouts(30).await.expect("close"), 1);
    let done_last = add_exercise!(app, cookie, session, start + Duration::minutes(1));
    let done_first = add_exercise!(app, cookie, session, start + Duration::minutes(1));
    for (exercise, minutes) in [(done_last, [125, 132, 140]), (done_first, [5, 60, 115])] {
        let queue: Vec<Value> = minutes
            .iter()
            .map(|m| json!({ "reps": 5, "weight": 60.0, "logged_at": start + Duration::minutes(*m) }))
            .collect();
        let (status, body) = call!(
            app,
            cookie,
            put,
            format!("/api/exercises/{exercise}/sets"),
            json!(queue)
        );
        assert_eq!(status, 200, "{body}");
    }

    assert_eq!(
        last_activity(&db, session).await,
        start + Duration::minutes(140)
    );
    assert_eq!(listed!(app, cookie, session)["duration_minutes"], 140);
}

/// One more set goes into an exercise a day after the training, and the queue
/// sends the lot together. The stray set is kept and the session keeps the
/// length of the training.
#[actix_web::test]
async fn a_stray_set_a_day_later_does_not_shorten_the_session() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();

    let start = ago(50 * 60);
    let session = start_session!(app, cookie, start);
    assert_eq!(db.auto_close_stale_workouts(30).await.expect("close"), 1);
    let exercise = add_exercise!(app, cookie, session, start + Duration::minutes(1));
    let queue: Vec<Value> = [5, 30, 50, 24 * 60]
        .iter()
        .map(|m| json!({ "reps": 5, "weight": 60.0, "logged_at": start + Duration::minutes(*m) }))
        .collect();
    let (status, body) = call!(
        app,
        cookie,
        put,
        format!("/api/exercises/{exercise}/sets"),
        json!(queue)
    );
    assert_eq!(status, 200, "{body}");

    assert_eq!(set_count(&db, exercise).await, 4);
    assert_eq!(listed!(app, cookie, session)["duration_minutes"], 50);
}

/// A phone whose clock runs an hour ahead is told so when the session starts,
/// not after it has started one it can neither log in nor end. A clock a few
/// minutes ahead works: the session starts, and ends when the phone says.
#[actix_web::test]
async fn a_phone_whose_clock_runs_ahead() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let an_hour_ahead = Utc::now() + Duration::hours(1);
    let (status, body) = call!(
        app,
        cookie,
        post,
        "/api/workouts",
        json!({ "date": an_hour_ahead, "start_time": an_hour_ahead, "timezone_offset_minutes": 0 })
    );
    assert_eq!(status, 400, "{body}");
    assert!(body.to_string().contains("Check the clock"), "{body}");

    let start = (Utc::now() + Duration::minutes(3)).trunc_subsecs(3);
    let session = start_session!(app, cookie, start);
    let (status, body) = call!(
        app,
        cookie,
        post,
        format!("/api/workouts/{session}/exercises"),
        json!({ "exercise_type": "Squat", "start_time": an_hour_ahead })
    );
    assert_eq!(status, 400, "{body}");

    let exercise = add_exercise!(app, cookie, session, start);
    let (status, _) = log_set!(app, cookie, exercise, start + Duration::seconds(20));
    assert_eq!(status, 201);
    let end = start + Duration::minutes(1);
    let (status, body) = end_session!(app, cookie, session, end);
    assert_eq!(status, 200, "{body}");
    let ended = listed!(app, cookie, session);
    assert_eq!(ended["running"], false, "{ended}");
    assert_eq!(time_of(&ended["end_time"]), end);
}

/// An end before the start cannot be right, whatever clock gave it. The
/// request is not refused, or the offline queue would send it for ever: the
/// session ends at the last thing logged in it.
#[actix_web::test]
async fn an_end_before_the_start_ends_the_session_at_the_last_thing_logged() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let start = ago(60);
    let session = start_session!(app, cookie, start);
    let exercise = add_exercise!(app, cookie, session, start + Duration::minutes(1));
    let (status, _) = log_set!(app, cookie, exercise, start + Duration::minutes(10));
    assert_eq!(status, 201);

    let (status, body) = end_session!(app, cookie, session, start - Duration::minutes(5));
    assert_eq!(status, 200, "{body}");
    let ended = listed!(app, cookie, session);
    assert_eq!(ended["running"], false, "{ended}");
    assert_eq!(ended["duration_minutes"], 10);
}

/// A set that comes without a time into a session the app has just closed gets
/// the server's clock, as it does in a running one: an older app, or the agent
/// door, after a rest of more than the limit.
#[actix_web::test]
async fn a_set_without_a_time_in_a_session_the_app_just_closed() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();

    let start = ago(45);
    let session = start_session!(app, cookie, start);
    let exercise = add_exercise!(app, cookie, session, start + Duration::minutes(1));
    assert_eq!(db.auto_close_stale_workouts(30).await.expect("close"), 1);
    assert_eq!(listed!(app, cookie, session)["duration_minutes"], 1);

    let before = Utc::now();
    let (status, set) = call!(
        app,
        cookie,
        post,
        format!("/api/exercises/{exercise}/sets"),
        json!({ "reps": 5, "weight": 60.0 })
    );
    assert_eq!(status, 201, "{set}");
    let logged_at = time_of(&set["logged_at"]);
    assert!(logged_at >= before - Duration::seconds(1) && logged_at <= Utc::now());

    let running = listed!(app, cookie, session);
    assert_eq!(running["running"], true, "{running}");
    assert_eq!(last_activity(&db, session).await, logged_at);
}

/// "Start session" was tapped and nothing logged for more than two hours, then
/// a page left open logs into the session. The server cannot tell a wait from a
/// training whose first part is still on its way, so it moves nothing: what is
/// logged is kept, and the session does not become as long as the wait.
#[actix_web::test]
async fn what_is_logged_long_after_an_empty_session_started_is_kept_and_moves_nothing() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();

    let start = ago(200);
    let session = start_session!(app, cookie, start);
    assert_eq!(db.auto_close_stale_workouts(30).await.expect("close"), 1);
    let exercise = add_exercise!(app, cookie, session, ago(20));
    for minutes in [15, 2] {
        let (status, _) = log_set!(app, cookie, exercise, ago(minutes));
        assert_eq!(status, 201);
    }
    assert_eq!(set_count(&db, exercise).await, 2);

    let (status, _) = end_session!(app, cookie, session, Utc::now());
    assert_eq!(status, 200);
    let ended = listed!(app, cookie, session);
    assert_eq!(time_of(&ended["start_time"]), start, "{ended}");
    assert_eq!(ended["counts"], false);
    assert_eq!(ended["running"], false);
    assert_eq!(ended["feedback"], "😊");
}

// ── Schema version 17 ────────────────────────────────────────────────────────

/// A database as version 16 left it: no time on a set, no version 17 marker.
async fn version_16_database() -> (Pool<Sqlite>, i64) {
    let pool = scratch_pool().await;
    schema::setup_schema(&pool).await.expect("setup_schema");
    sqlx::query("DELETE FROM schema_version WHERE version >= 17")
        .execute(&pool)
        .await
        .expect("remove the version 17 marker");
    sqlx::query("ALTER TABLE sets DROP COLUMN logged_at")
        .execute(&pool)
        .await
        .expect("drop the column");
    let user_id: i64 = sqlx::query_scalar("SELECT id FROM users ORDER BY id ASC LIMIT 1")
        .fetch_one(&pool)
        .await
        .expect("user id");
    (pool, user_id)
}

struct OldSession<'a> {
    end: &'a str,
    last_activity: &'a str,
    auto_closed_at: Option<&'a str>,
    /// The start and the end of each exercise.
    exercises: &'a [(&'a str, &'a str)],
}

const OLD_START: &str = "2026-05-04T17:00:00.250+00:00";

async fn insert_old_session(pool: &Pool<Sqlite>, user_id: i64, row: OldSession<'_>) -> i64 {
    let id: i64 = sqlx::query(
        r#"
        INSERT INTO workouts (user_id, date, start_time, end_time, last_activity_time, auto_closed_at)
        VALUES (?, ?, ?, ?, ?, ?)
        RETURNING id
        "#,
    )
    .bind(user_id)
    .bind(OLD_START)
    .bind(OLD_START)
    .bind(row.end)
    .bind(row.last_activity)
    .bind(row.auto_closed_at)
    .fetch_one(pool)
    .await
    .expect("insert session")
    .get("id");
    for (start, end) in row.exercises {
        let exercise: i64 = sqlx::query(
            r#"
            INSERT INTO exercises (user_id, workout_id, exercise_type, start_time, end_time)
            VALUES (?, ?, 'Squat', ?, ?)
            RETURNING id
            "#,
        )
        .bind(user_id)
        .bind(id)
        .bind(start)
        .bind(end)
        .fetch_one(pool)
        .await
        .expect("insert exercise")
        .get("id");
        sqlx::query("INSERT INTO sets (user_id, exercise_id, reps, weight) VALUES (?, ?, 5, 60.0)")
            .bind(user_id)
            .bind(exercise)
            .execute(pool)
            .await
            .expect("insert set");
    }
    id
}

async fn end_and_mark(pool: &Pool<Sqlite>, id: i64) -> (String, String, Option<String>) {
    let row = sqlx::query(
        "SELECT end_time, last_activity_time, auto_closed_at FROM workouts WHERE id = ?",
    )
    .bind(id)
    .fetch_one(pool)
    .await
    .expect("session");
    (
        row.get("end_time"),
        row.get("last_activity_time"),
        row.get("auto_closed_at"),
    )
}

#[actix_web::test]
async fn version_17_gives_sets_a_time_and_ends_old_sessions_at_the_last_thing_logged() {
    let _env = ScratchEnv::new();
    let (pool, user_id) = version_16_database().await;

    // "End session" two days late: the end and the last activity are the same
    // instant, 3,140 minutes after the start, and the last exercise ended 48
    // minutes in. One exercise was never marked done.
    let late_end = "2026-05-06T21:20:00.250+00:00";
    let last_logged = "2026-05-04T17:48:00.250+00:00";
    let long = insert_old_session(
        &pool,
        user_id,
        OldSession {
            end: late_end,
            last_activity: late_end,
            auto_closed_at: None,
            exercises: &[
                ("2026-05-04T17:01:00+00:00", "2026-05-04T17:01:00+00:00"),
                ("2026-05-04T17:02:00.250+00:00", last_logged),
            ],
        },
    )
    .await;
    // Ended by hand 20 minutes after its last exercise.
    let in_time_end = "2026-05-04T18:15:00.250+00:00";
    let in_time = insert_old_session(
        &pool,
        user_id,
        OldSession {
            end: in_time_end,
            last_activity: in_time_end,
            auto_closed_at: None,
            exercises: &[("2026-05-04T17:02:00.250+00:00", last_logged)],
        },
    )
    .await;
    // Times typed by hand: the last activity is the moment of the edit.
    let typed = insert_old_session(
        &pool,
        user_id,
        OldSession {
            end: late_end,
            last_activity: "2026-06-01T08:00:00.123456789+00:00",
            auto_closed_at: None,
            exercises: &[("2026-05-04T17:02:00.250+00:00", last_logged)],
        },
    )
    .await;
    // Ended by hand seven hours after its start with nothing in it.
    let seven_hours = "2026-05-05T00:00:00.250+00:00";
    let empty = insert_old_session(
        &pool,
        user_id,
        OldSession {
            end: seven_hours,
            last_activity: seven_hours,
            auto_closed_at: None,
            exercises: &[],
        },
    )
    .await;
    // Three and a half hours, the last exercise marked done early on. It may
    // be a long quiet end of a real training: under six hours nothing is
    // certain enough to rewrite.
    let afternoon_end = "2026-05-04T20:30:00.250+00:00";
    let afternoon = insert_old_session(
        &pool,
        user_id,
        OldSession {
            end: afternoon_end,
            last_activity: afternoon_end,
            auto_closed_at: None,
            exercises: &[("2026-05-04T17:02:00.250+00:00", last_logged)],
        },
    )
    .await;
    // Seven hours of training with no pause of two hours: a real long day.
    let long_day = insert_old_session(
        &pool,
        user_id,
        OldSession {
            end: seven_hours,
            last_activity: seven_hours,
            auto_closed_at: None,
            exercises: &[
                ("2026-05-04T17:02:00+00:00", "2026-05-04T18:50:00+00:00"),
                ("2026-05-04T18:55:00+00:00", "2026-05-04T20:40:00+00:00"),
                ("2026-05-04T20:45:00+00:00", "2026-05-04T22:30:00+00:00"),
            ],
        },
    )
    .await;
    // Seven hours, and its exercises carry no time but the start: where the
    // logging stopped cannot be read, so it is left as it is.
    let no_trace = insert_old_session(
        &pool,
        user_id,
        OldSession {
            end: seven_hours,
            last_activity: seven_hours,
            auto_closed_at: None,
            exercises: &[(OLD_START, OLD_START), (OLD_START, OLD_START)],
        },
    )
    .await;
    // Closed by the app: version 16 already put its end right.
    let closed_mark = "2026-05-04T18:25:10.000000001+00:00";
    let closed = insert_old_session(
        &pool,
        user_id,
        OldSession {
            end: last_logged,
            last_activity: last_logged,
            auto_closed_at: Some(closed_mark),
            exercises: &[("2026-05-04T17:02:00.250+00:00", last_logged)],
        },
    )
    .await;
    // Still running.
    let running = insert_old_session(
        &pool,
        user_id,
        OldSession {
            end: OLD_START,
            last_activity: OLD_START,
            auto_closed_at: None,
            exercises: &[],
        },
    )
    .await;

    schema::setup_schema(&pool).await.expect("to version 17");

    let applied: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM schema_version WHERE version = 17")
        .fetch_one(&pool)
        .await
        .expect("version");
    assert_eq!(applied, 1);
    let with_time: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM sets WHERE logged_at IS NOT NULL")
            .fetch_one(&pool)
            .await
            .expect("the column exists");
    assert_eq!(with_time, 0, "a set from before has no time");

    let (end, last, mark) = end_and_mark(&pool, long).await;
    assert_eq!(end, last_logged);
    assert_eq!(last, last_logged);
    assert!(mark.is_some(), "the app chose this end");
    let minutes: i64 =
        sqlx::query_scalar("SELECT duration_minutes FROM workout_facts WHERE workout_id = ?")
            .bind(long)
            .fetch_one(&pool)
            .await
            .expect("length");
    assert_eq!(minutes, 48);

    assert_eq!(
        end_and_mark(&pool, in_time).await,
        (in_time_end.to_string(), in_time_end.to_string(), None)
    );
    let (end, _, mark) = end_and_mark(&pool, typed).await;
    assert_eq!((end.as_str(), mark), (late_end, None));
    let (end, _, mark) = end_and_mark(&pool, empty).await;
    assert_eq!(end, OLD_START, "nothing was logged in it");
    assert!(mark.is_some());
    assert_eq!(
        end_and_mark(&pool, afternoon).await,
        (afternoon_end.to_string(), afternoon_end.to_string(), None)
    );
    for untouched in [long_day, no_trace] {
        assert_eq!(
            end_and_mark(&pool, untouched).await,
            (seven_hours.to_string(), seven_hours.to_string(), None),
            "session {untouched}"
        );
    }
    assert_eq!(
        end_and_mark(&pool, closed).await,
        (
            last_logged.to_string(),
            last_logged.to_string(),
            Some(closed_mark.to_string())
        )
    );
    assert_eq!(end_and_mark(&pool, running).await.2, None);
    let still_running: i64 =
        sqlx::query_scalar("SELECT running FROM workout_facts WHERE workout_id = ?")
            .bind(running)
            .fetch_one(&pool)
            .await
            .expect("running");
    assert_eq!(still_running, 1);

    // Every time is still in the one text format the queries compare.
    let odd: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*) FROM workouts
        WHERE end_time NOT LIKE '____-__-__T__:__:__%+00:00'
           OR auto_closed_at NOT LIKE '____-__-__T__:__:__%+00:00'
        "#,
    )
    .fetch_one(&pool)
    .await
    .expect("formats");
    assert_eq!(odd, 0);

    // A second start changes nothing.
    schema::setup_schema(&pool).await.expect("again");
    assert_eq!(end_and_mark(&pool, long).await.0, last_logged);
}

#[actix_web::test]
async fn version_22_tracks_only_new_automatic_closures() {
    let _env = ScratchEnv::new();
    let pool = scratch_pool().await;
    schema::setup_schema(&pool).await.unwrap();
    sqlx::raw_sql(
        "DROP VIEW workout_facts;
        ALTER TABLE workouts DROP COLUMN closed_by_app;

        DELETE FROM schema_version WHERE version = 22;",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(swolemate_server::session_rules::PREVIOUS_FACTS_VIEW)
        .execute(&pool)
        .await
        .unwrap();
    schema::setup_schema(&pool).await.unwrap();
    let (_db, app, cookie) = signed_in_app!(pool);
    let id = start_session!(app, cookie, ago(55));
    let exercise = add_exercise!(app, cookie, id, ago(50));
    assert_eq!(log_set!(app, cookie, exercise, ago(45)).0, 201);
    assert_eq!(end_session!(app, cookie, id, Utc::now()).0, 200);
    let ended = listed!(app, cookie, id);
    assert!(!ended["auto_closed_at"].is_null());
    assert_eq!(ended["closed_by_app"], false);
    assert_eq!(ended["can_resume"], false);
    assert_eq!(log_set!(app, cookie, exercise, Utc::now()).0, 201);
    assert_eq!(listed!(app, cookie, id)["running"], false);
    assert_eq!(
        call!(
            app,
            cookie,
            put,
            format!("/api/workouts/{id}/notes"),
            json!({"notes":"pause"})
        )
        .0,
        200
    );
    assert_eq!(listed!(app, cookie, id)["notes"], "pause");
}
