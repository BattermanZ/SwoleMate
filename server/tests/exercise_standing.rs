//! Where an exercise stands, and which names are the same exercise.
//!
//! The exercise card of Today says how many sessions in a row ended on the
//! same best set. The count comes from `GET /api/exercises/standing/{name}`,
//! which reads every earlier session of the exercise under the one rule for
//! names: capitals and spaces at the ends make no difference, anything else
//! does. The list of names, "last time" and the agent door's answers about one
//! exercise follow the same rule.
//!
//! `exercise_page/mod.rs` holds the tests of the exercise's page and of the agent
//! door's `get_exercise_figures`, which read the same sessions, and
//! `exercise_list/mod.rs` those of the list Progress opens on.
//! `session_history/mod.rs` holds those of the list History shows.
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

/// A moment so many days ago, on the millisecond as a phone's clock gives it.
fn days_ago(days: i64) -> DateTime<Utc> {
    (Utc::now() - Duration::days(days)).trunc_subsecs(3)
}

/// An exercise as a test names it: its name, what the request adds to it
/// (tracking, per-side weight), and its sets.
type Logged<'a> = (&'a str, Value, Vec<Value>);

fn lift(weight: f64, reps: i64) -> Value {
    json!({ "reps": reps, "weight": weight })
}

fn reps(reps: i64) -> Value {
    json!({ "reps": reps, "weight": 0.0 })
}

fn hold(seconds: i64) -> Value {
    json!({ "reps": 0, "weight": 0.0, "duration_seconds": seconds })
}

fn tracking(fields: &str) -> Value {
    json!({ "settings": [{ "key": "_tracking_fields", "value": fields }] })
}

/// Logs a session that started `days` ago through the routes the client uses,
/// ends it an hour after its start, and gives back its id.
macro_rules! log_session {
    ($app:expr, $cookie:expr, $days:expr, $exercises:expr) => {{
        let session = log_running_session!($app, $cookie, $days, $exercises);
        end_session!(
            $app,
            $cookie,
            session,
            days_ago($days) + Duration::minutes(60)
        );
        session
    }};
}

macro_rules! end_session {
    ($app:expr, $cookie:expr, $session:expr, $at:expr) => {{
        let (status, body) = call!(
            $app,
            $cookie,
            put,
            format!("/api/workouts/{}/end", $session),
            json!({ "end_time": $at })
        );
        assert_eq!(status, 200, "end the session: {body}");
    }};
}

/// The same, left running.
macro_rules! log_running_session {
    ($app:expr, $cookie:expr, $days:expr, $exercises:expr) => {{
        let start = days_ago($days);
        let (status, body) = call!(
            $app,
            $cookie,
            post,
            "/api/workouts",
            json!({ "date": start, "start_time": start, "timezone_offset_minutes": -60 })
        );
        assert_eq!(status, 201, "start a session: {body}");
        let session = body["id"].as_i64().expect("session id");
        let exercises: Vec<Logged> = $exercises;
        for (place, (name, extra, sets)) in exercises.into_iter().enumerate() {
            let at = start + Duration::minutes(5 * (place as i64 + 1));
            let mut request = json!({ "exercise_type": name, "start_time": at });
            for (key, value) in extra.as_object().cloned().unwrap_or_default() {
                request[key] = value;
            }
            let (status, body) = call!(
                $app,
                $cookie,
                post,
                format!("/api/workouts/{session}/exercises"),
                request
            );
            assert_eq!(status, 201, "add {name}: {body}");
            let exercise = body["id"].as_i64().expect("exercise id");
            for mut set in sets {
                set["logged_at"] = json!(at);
                let (status, body) = call!(
                    $app,
                    $cookie,
                    post,
                    format!("/api/exercises/{exercise}/sets"),
                    set
                );
                assert_eq!(status, 201, "log a set of {name}: {body}");
            }
        }
        session
    }};
}

macro_rules! standing {
    ($app:expr, $cookie:expr, $name:expr) => {
        standing!($app, $cookie, $name, "")
    };
    ($app:expr, $cookie:expr, $name:expr, $query:expr) => {
        read!(
            $app,
            $cookie,
            format!(
                "/api/exercises/standing/{}{}",
                urlencoding::encode($name),
                $query
            )
        )
    };
}

/// Another account, signed in: its cookie.
macro_rules! second_account {
    ($app:expr, $admin:expr) => {{
        let first = ["second", "account", "first", "word"].join("-");
        let changed = ["second", "account", "changed", "word"].join("-");
        let (status, body) = call!(
            $app,
            $admin,
            post,
            "/api/admin/users",
            json!({ "username": "second", "password": first, "role": "user" })
        );
        assert_eq!(status, 201, "{body}");
        sign_in!($app, "second", first, changed)
    }};
}

/// Calls a tool of the agent door with a token that may read the figures.
macro_rules! door {
    ($app:expr, $cookie:expr, $method:expr, $params:expr) => {{
        let (status, created) = call!(
            $app,
            $cookie,
            post,
            "/api/mcp/tokens",
            json!({ "name": "Door", "scopes": ["workouts.read", "progress.read"], "expires_in_days": 30 })
        );
        assert_eq!(status, 201, "{created}");
        let resp = send!(
            $app,
            test::TestRequest::post()
                .uri("/mcp")
                .insert_header((
                    actix_web::http::header::AUTHORIZATION,
                    format!("Bearer {}", created["token"].as_str().expect("token")),
                ))
                .set_json(json!({ "jsonrpc": "2.0", "id": 1, "method": $method, "params": $params }))
        );
        assert_eq!(resp.status(), 200);
        serde_json::from_slice::<Value>(&test::read_body(resp).await).expect("json")
    }};
}

/// What a tool of the agent door answers.
macro_rules! door_answer {
    ($app:expr, $cookie:expr, $tool:expr, $arguments:expr) => {{
        let call = json!({ "name": $tool, "arguments": $arguments });
        let answer = door!($app, $cookie, "tools/call", call);
        assert!(answer["error"].is_null(), "{}: {answer}", $tool);
        answer["result"]["structuredContent"].clone()
    }};
}

/// The page of one exercise. After the macros above, which it uses.
mod exercise_page;

/// The list of every exercise, which Progress opens on.
mod exercise_list;

/// The list of sessions History shows, and what follows a change of times.
mod session_history;

/// Five sessions end on 30 kg x 12, under three spellings of the name that
/// differ by capitals and by spaces at the ends. A name that differs by an
/// inner space is another exercise.
#[actix_web::test]
async fn sessions_in_a_row_are_counted_across_spellings_of_one_name() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    log_session!(
        app,
        cookie,
        30,
        vec![("Seated row", json!({}), vec![lift(27.5, 12)])]
    );
    for (days, name) in [
        (20, "Seated row"),
        (16, "seated ROW"),
        (12, "Seated row"),
        (8, " Seated Row "),
        (4, "Seated row"),
    ] {
        let sets = vec![lift(25.0, 12), lift(30.0, 12), lift(30.0, 10)];
        log_session!(app, cookie, days, vec![(name, json!({}), sets)]);
    }
    log_session!(
        app,
        cookie,
        2,
        vec![("Seated  row", json!({}), vec![lift(50.0, 5)])]
    );

    let found = standing!(app, cookie, "seated row");
    assert_eq!(found["sessions"], 6, "{found}");
    assert_eq!(found["streak"], 5, "{found}");
    assert_eq!(found["best"]["weight"], 30.0);
    assert_eq!(found["best"]["reps"], 12);
    assert_eq!(found["previous"]["weight"], 27.5);
    assert_eq!(found["change"], "up");
    assert_eq!(
        found["to_beat"],
        json!({ "weight": 30.0, "reps": 12, "duration_seconds": null })
    );

    let apart = standing!(app, cookie, "Seated  row");
    assert_eq!(
        apart["sessions"], 1,
        "an inner space makes another exercise: {apart}"
    );
}

/// The line reads the same for an exercise with reps only and for a hold.
#[actix_web::test]
async fn reps_only_and_holds_are_counted_by_their_own_measure() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    for (days, most) in [(9, 12), (6, 14), (3, 14)] {
        let sets = vec![reps(10), reps(most), reps(8)];
        log_session!(app, cookie, days, vec![("Push-up", tracking("reps"), sets)]);
    }
    for (days, longest) in [(9, 75), (6, 70), (3, 75)] {
        let sets = vec![hold(longest), hold(40)];
        log_session!(app, cookie, days, vec![("Plank", tracking("time"), sets)]);
    }

    let push_up = standing!(app, cookie, "Push-up");
    assert_eq!(
        (&push_up["sessions"], &push_up["streak"]),
        (&json!(3), &json!(2)),
        "{push_up}"
    );
    assert_eq!(push_up["best"]["reps"], 14);
    assert_eq!(
        push_up["tracked"],
        json!({ "weight": false, "reps": true, "time": false })
    );
    assert_eq!(
        push_up["to_beat"],
        json!({ "weight": null, "reps": 14, "duration_seconds": null })
    );

    let plank = standing!(app, cookie, "Plank");
    assert_eq!(plank["streak"], 1, "{plank}");
    assert_eq!(plank["best"]["duration_seconds"], 75);
    assert_eq!(plank["previous"]["duration_seconds"], 70);
    assert_eq!(plank["change"], "up");
    assert_eq!(
        plank["to_beat"],
        json!({ "weight": null, "reps": null, "duration_seconds": 75 })
    );
}

/// A session that holds the exercise twice is one session of it, with all its
/// sets: its best set can stand in the second one.
#[actix_web::test]
async fn the_same_exercise_twice_in_a_session_counts_as_one() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    log_session!(
        app,
        cookie,
        9,
        vec![("Leg press", json!({}), vec![lift(80.0, 10)])]
    );
    log_session!(
        app,
        cookie,
        5,
        vec![
            ("Leg press", json!({}), vec![lift(70.0, 10)]),
            ("Plank", tracking("time"), vec![hold(60)]),
            ("leg press", json!({}), vec![lift(80.0, 10)]),
        ]
    );

    let found = standing!(app, cookie, "Leg press");
    assert_eq!(found["sessions"], 2, "{found}");
    assert_eq!(found["streak"], 2, "{found}");
}

/// An exercise that was added and got no set is not a session of it.
#[actix_web::test]
async fn an_exercise_with_no_set_is_not_a_session() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    log_session!(
        app,
        cookie,
        9,
        vec![("Leg press", json!({}), vec![lift(80.0, 10)])]
    );
    log_session!(app, cookie, 5, vec![("Leg press", json!({}), vec![])]);

    let found = standing!(app, cookie, "Leg press");
    assert_eq!(
        (&found["sessions"], &found["streak"]),
        (&json!(1), &json!(1)),
        "{found}"
    );
}

/// Weight per side counts twice, and left and right apart are added up. The
/// best set comes back the way it was logged.
#[actix_web::test]
async fn per_side_weights_are_compared_in_all_and_shown_as_logged() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let apart = json!({ "per_side_weight": true, "split_weight": true });
    let left_right = |left: f64, right: f64| json!({ "reps": 10, "weight": 0.0, "weight_left": left, "weight_right": right });
    log_session!(
        app,
        cookie,
        9,
        vec![("Curl", json!({}), vec![lift(20.0, 10)])]
    );
    log_session!(
        app,
        cookie,
        6,
        vec![(
            "Curl",
            json!({ "per_side_weight": true }),
            vec![lift(10.0, 10)]
        )]
    );
    log_session!(
        app,
        cookie,
        3,
        vec![("Curl", apart, vec![left_right(9.0, 11.0)])]
    );

    let found = standing!(app, cookie, "Curl");
    assert_eq!(found["streak"], 3, "20 kg in all, three ways: {found}");
    assert_eq!(found["best"]["weight_left"], 9.0);
    assert_eq!(found["best"]["weight_right"], 11.0);
    assert_eq!(found["best"]["split_weight"], true);
    assert_eq!(found["to_beat"]["weight"], 20.0);
}

/// Only a session that counts is an earlier session: the one now running is
/// none, whether or not the request names it, and neither is one that ended
/// with no length. A record is judged by what the exercise tracks now.
#[actix_web::test]
async fn only_sessions_that_count_are_counted_and_a_record_follows_what_is_tracked_now() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    log_session!(
        app,
        cookie,
        9,
        vec![("Dip", json!({}), vec![lift(10.0, 8)])]
    );
    let latest = log_session!(
        app,
        cookie,
        5,
        vec![("Dip", json!({}), vec![lift(5.0, 12)])]
    );
    let no_length = log_running_session!(
        app,
        cookie,
        3,
        vec![("Dip", json!({}), vec![lift(60.0, 1)])]
    );
    let started = days_ago(3);
    // Ending it would give it the length of what was logged, so its times are
    // edited instead, as History lets a person do.
    let (status, body) = call!(
        app,
        cookie,
        put,
        format!("/api/workouts/{no_length}/times"),
        json!({ "start_time": started, "end_time": started })
    );
    assert_eq!(status, 200, "give the session no length: {body}");
    let running = log_running_session!(
        app,
        cookie,
        0,
        vec![("Dip", json!({}), vec![lift(40.0, 1)])]
    );

    let unnamed = standing!(app, cookie, "Dip");
    assert_eq!(unnamed["sessions"], 2, "{unnamed}");

    let found = standing!(app, cookie, "Dip", format!("?exclude_workout_id={running}"));
    assert_eq!(found, unnamed);
    assert_eq!(found["best"]["weight"], 5.0);
    assert_eq!(
        found["to_beat"],
        json!({ "weight": 10.0, "reps": 8, "duration_seconds": null })
    );

    let by_reps = standing!(
        app,
        cookie,
        "Dip",
        format!("?exclude_workout_id={running}&tracks=reps")
    );
    assert_eq!(
        by_reps["to_beat"],
        json!({ "weight": null, "reps": 12, "duration_seconds": null })
    );
    assert_eq!(
        by_reps["streak"], found["streak"],
        "the line does not follow it"
    );

    // A session that counts is left out when the request names it.
    let without = standing!(app, cookie, "Dip", format!("?exclude_workout_id={latest}"));
    assert_eq!(without["sessions"], 1, "{without}");
    assert_eq!(without["best"]["weight"], 10.0);
}

/// A name may hold a percent sign, a slash or another mark an address gives a
/// meaning to. Every route and every tool of the agent door that takes a name
/// reads it once, and finds the exercise under exactly that name.
#[actix_web::test]
async fn a_name_with_a_percent_sign_or_a_slash_is_found() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    for name in [
        "Tempo 50%50",
        "Pull/push 70%80",
        "Slow 100% down",
        "Row %2F press",
        "Clean & jerk + squat?",
    ] {
        log_session!(app, cookie, 4, vec![(name, json!({}), vec![lift(20.0, 8)])]);
        let encoded = urlencoding::encode(name);

        let found = standing!(app, cookie, name);
        assert_eq!(found["sessions"], 1, "{name}: {found}");
        let last = read!(app, cookie, format!("/api/exercises/last/{encoded}"));
        assert_eq!(last["exercise"]["exercise_type"], name, "last time: {last}");
        let page = read!(app, cookie, format!("/api/exercises/page?name={encoded}"));
        assert_eq!(page["name"], name, "its page: {page}");

        let asked = json!({ "exercise_type": name });
        let last = door_answer!(app, cookie, "get_last_exercise_data", asked);
        assert_eq!(last["exercise"]["exercise_type"], name, "the door: {last}");
        let history = door_answer!(app, cookie, "get_exercise_progress", asked);
        assert_eq!(history[0]["exercise"]["exercise_type"], name, "{history}");
        let volume = door_answer!(app, cookie, "get_volume_stats", asked);
        assert_eq!(
            volume["personal_records"]["all_time_max_weight"], 20.0,
            "{name}: {volume}"
        );
        let figures = door_answer!(app, cookie, "get_exercise_figures", asked);
        assert_eq!(figures["name"], name, "{figures}");
    }
}

#[actix_web::test]
async fn an_exercise_never_done_has_nothing_to_compare_with() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let found = standing!(app, cookie, "Farmer carry");
    assert_eq!(found["sessions"], 0, "{found}");
    assert_eq!(found["streak"], 0);
    assert_eq!(found["best"], Value::Null);
    assert_eq!(found["to_beat"], Value::Null);
}

#[actix_web::test]
async fn what_the_exercise_tracks_now_has_to_name_reps_or_time() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    for tracks in ["weight", "nothing", ""] {
        let resp = send!(
            app,
            test::TestRequest::get()
                .uri(&format!("/api/exercises/standing/Dip?tracks={tracks}"))
                .cookie(cookie.clone())
        );
        assert_eq!(resp.status().as_u16(), 400, "tracks={tracks}");
    }
}

/// Nobody's sessions count for another account, whatever the name.
#[actix_web::test]
async fn another_accounts_sessions_are_not_counted() {
    let _env = ScratchEnv::new();
    let (_db, app, admin) = signed_in_app!();
    log_session!(
        app,
        admin,
        5,
        vec![("Squat", json!({}), vec![lift(100.0, 5)])]
    );

    let first = ["second", "account", "first", "word"].join("-");
    let changed = ["second", "account", "changed", "word"].join("-");
    let (status, body) = call!(
        app,
        admin,
        post,
        "/api/admin/users",
        json!({ "username": "second", "password": first, "role": "user" })
    );
    assert_eq!(status, 201, "{body}");
    let other = sign_in!(app, "second", first, changed);

    let found = standing!(app, other, "Squat");
    assert_eq!(found["sessions"], 0, "{found}");
    let names = read!(app, other, "/api/exercises/types");
    assert_eq!(names, json!([]));
}

/// The list of names holds each exercise once, under the spelling used most
/// recently, without the spaces at its ends.
#[actix_web::test]
async fn the_list_of_names_holds_each_exercise_once_under_its_latest_spelling() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    log_session!(
        app,
        cookie,
        9,
        vec![("bench press", json!({}), vec![lift(60.0, 8)])]
    );
    log_session!(
        app,
        cookie,
        5,
        vec![
            ("Bench Press ", json!({}), vec![lift(60.0, 8)]),
            ("Lat pulldown", json!({}), vec![lift(40.0, 10)]),
        ]
    );
    log_session!(
        app,
        cookie,
        7,
        vec![("BENCH PRESS", json!({}), vec![lift(60.0, 8)])]
    );
    log_session!(
        app,
        cookie,
        3,
        vec![("Lat pull down", json!({}), vec![lift(40.0, 10)])]
    );

    let names = read!(app, cookie, "/api/exercises/types");
    assert_eq!(
        names,
        json!(["Bench Press", "Lat pull down", "Lat pulldown"])
    );
}

/// "Last time" and the Progress answers that take a name find the exercise
/// under any of its spellings, and leave the one that differs by more alone.
#[actix_web::test]
async fn last_time_and_progress_find_an_exercise_under_any_of_its_spellings() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    log_session!(
        app,
        cookie,
        9,
        vec![("Bench press", json!({}), vec![lift(60.0, 8)])]
    );
    log_session!(
        app,
        cookie,
        5,
        vec![(" bench PRESS ", json!({}), vec![lift(62.5, 8)])]
    );
    log_session!(
        app,
        cookie,
        2,
        vec![("Bench  press", json!({}), vec![lift(90.0, 1)])]
    );

    for asked in ["Bench press", "bench press ", "BENCH PRESS"] {
        let name = urlencoding::encode(asked);

        let last = read!(app, cookie, format!("/api/exercises/last/{name}"));
        assert_eq!(
            last["sets"][0]["weight"], 62.5,
            "last time of {asked:?}: {last}"
        );

        let arguments = json!({ "exercise_type": asked });
        let history = door_answer!(app, cookie, "get_exercise_progress", arguments);
        assert_eq!(
            history.as_array().expect("history").len(),
            2,
            "history of {asked:?}: {history}"
        );

        let volume = door_answer!(app, cookie, "get_volume_stats", arguments);
        assert_eq!(
            volume["personal_records"]["all_time_max_weight"], 62.5,
            "volume of {asked:?}: {volume}"
        );
    }
}

/// The records the agent door lists name an exercise once, under the spelling used
/// most recently, whatever spelling each record was logged under.
#[actix_web::test]
async fn the_records_of_the_agent_door_show_the_latest_spelling() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    for (days, name, weight) in [
        (10, "Bench Press", 50.0),
        (6, "Bench Press", 55.0),
        (2, " bench press ", 60.0),
    ] {
        log_session!(
            app,
            cookie,
            days,
            vec![(name, json!({}), vec![lift(weight, 5)])]
        );
    }

    let overview = door_answer!(app, cookie, "get_progress_overview", json!({}));
    for list in ["recent_prs", "recent_bests"] {
        let events = overview[list].as_array().expect("events");
        assert!(events.len() >= 2, "{list}: {overview}");
        for event in events {
            assert_eq!(event["exercise_type"], "bench press", "{list}: {event}");
        }
    }
}

/// "Last time" reads the same sessions as the line under it: one where the
/// exercise got no set is passed over, one still running is none, and two
/// turns of the exercise in one session are read together.
#[actix_web::test]
async fn last_time_follows_the_sessions_the_line_counts() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let twice = log_session!(
        app,
        cookie,
        9,
        vec![
            ("Row", json!({}), vec![lift(20.0, 10)]),
            ("Plank", tracking("time"), vec![hold(60)]),
            ("row", json!({}), vec![lift(25.0, 8), lift(25.0, 7)]),
        ]
    );
    log_session!(app, cookie, 5, vec![("Row", json!({}), vec![])]);
    log_running_session!(
        app,
        cookie,
        0,
        vec![("Row", json!({}), vec![lift(90.0, 1)])]
    );

    let last = read!(app, cookie, "/api/exercises/last/Row");
    assert_eq!(last["exercise"]["workout_id"], twice, "{last}");
    let weights: Vec<f64> = last["sets"]
        .as_array()
        .expect("sets")
        .iter()
        .map(|set| set["weight"].as_f64().expect("weight"))
        .collect();
    assert_eq!(weights, [20.0, 25.0, 25.0], "{last}");
}
