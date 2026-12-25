//! The server saves a whole plan in one checked step.
//!
//! It checks every rule for a plan itself and says which rule and which
//! exercise each refusal is about. An update names the version of the plan it
//! started from and is refused when the plan has moved on. A plan created
//! twice under one key is one plan.
//!
//! Every row here is invented.

use actix_web::{test, web, App};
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

/// A plan the rules accept: one exercise with a setting and its own tracking,
/// one with left and right apart, and one that says nothing but its name.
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
            { "exercise_type": "Plank", "settings": [{ "key": "_tracking_fields", "value": "time" }] }
        ]
    })
}

/// `push_day` with one of its exercises replaced.
fn push_day_with(position: usize, exercise: Value) -> Value {
    let mut plan = push_day();
    plan["exercises"][position] = exercise;
    plan
}

macro_rules! save_plan {
    ($app:expr, $cookie:expr, $plan:expr) => {{
        let (status, body) = call!($app, $cookie, post, "/api/templates", $plan);
        assert_eq!(status, 201, "save a plan: {body}");
        body
    }};
}

fn id_of(plan: &Value) -> i64 {
    plan["template"]["id"].as_i64().expect("plan id")
}

fn version_of(plan: &Value) -> i64 {
    plan["template"]["version"].as_i64().expect("plan version")
}

/// The refusals of an answer, as (rule, field, exercise, setting).
fn refusals_of(body: &Value) -> Vec<(String, String, Option<u64>, Option<u64>)> {
    assert_eq!(body["code"], "plan_refused", "{body}");
    body["refusals"]
        .as_array()
        .unwrap_or_else(|| panic!("refusals: {body}"))
        .iter()
        .map(|refusal| {
            (
                refusal["rule"].as_str().expect("rule").to_string(),
                refusal["field"].as_str().expect("field").to_string(),
                refusal["exercise"].as_u64(),
                refusal["setting"].as_u64(),
            )
        })
        .collect()
}

fn refusal(
    rule: &str,
    field: &str,
    exercise: Option<u64>,
    setting: Option<u64>,
) -> (String, String, Option<u64>, Option<u64>) {
    (rule.to_string(), field.to_string(), exercise, setting)
}

// ── The rules ────────────────────────────────────────────────────────────────

/// A plan has at least one exercise. Without one it is refused, and nothing
/// is saved.
#[actix_web::test]
async fn a_new_plan_with_no_exercise_is_refused() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let (status, body) = call!(
        app,
        cookie,
        post,
        "/api/templates",
        json!({ "name": "Empty", "exercises": [] })
    );

    assert_eq!(status, 400, "{body}");
    assert_eq!(
        refusals_of(&body),
        vec![refusal("exercise_count", "exercises", None, None)]
    );
    assert_eq!(body["refusals"][0]["message"], "Add at least one exercise.");
    assert_eq!(body["error"], "Add at least one exercise.");
    assert_eq!(read!(app, cookie, "/api/templates"), json!([]));
}

/// Sends a plan that breaks one rule and gives back the answer, after
/// checking that it is a refusal and that nothing was saved.
macro_rules! refused {
    ($app:expr, $cookie:expr, $plan:expr) => {{
        let (status, body) = call!($app, $cookie, post, "/api/templates", $plan);
        assert_eq!(status, 400, "{body}");
        assert_eq!(
            read!($app, $cookie, "/api/templates"),
            json!([]),
            "nothing saved"
        );
        body
    }};
}

#[actix_web::test]
async fn a_plan_needs_a_name() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let mut plan = push_day();
    plan["name"] = json!("   ");

    let body = refused!(app, cookie, plan);

    assert_eq!(
        refusals_of(&body),
        vec![refusal("plan_name", "name", None, None)]
    );
    assert_eq!(body["refusals"][0]["message"], "Give the plan a name.");
}

#[actix_web::test]
async fn a_plan_holds_64_exercises_at_most() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let exercise = |n: usize| json!({ "exercise_type": format!("Exercise number {n}") });

    let full: Vec<Value> = (0..64).map(exercise).collect();
    let saved = save_plan!(app, cookie, json!({ "name": "Full", "exercises": full }));
    assert_eq!(saved["template"]["exercise_count"], 64);

    let over: Vec<Value> = (0..66).map(exercise).collect();
    let (status, body) = call!(
        app,
        cookie,
        post,
        "/api/templates",
        json!({ "name": "Over", "exercises": over })
    );
    assert_eq!(status, 400, "{body}");
    assert_eq!(
        refusals_of(&body),
        vec![refusal("exercise_count", "exercises", None, None)]
    );
    assert_eq!(
        body["refusals"][0]["message"],
        "A plan holds 64 exercises at most. Remove 2."
    );
}

#[actix_web::test]
async fn every_exercise_needs_a_name() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let body = refused!(
        app,
        cookie,
        push_day_with(1, json!({ "exercise_type": " " }))
    );

    assert_eq!(
        refusals_of(&body),
        vec![refusal("exercise_name", "exercise_type", Some(1), None)]
    );
    assert_eq!(body["refusals"][0]["message"], "Exercise 2 needs a name.");
}

#[actix_web::test]
async fn every_exercise_tracks_reps_or_time() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    for tracks in ["weight", ""] {
        let body = refused!(
            app,
            cookie,
            push_day_with(
                2,
                json!({
                    "exercise_type": "Plank",
                    "settings": [{ "key": "_tracking_fields", "value": tracks }]
                })
            )
        );

        assert_eq!(
            refusals_of(&body),
            vec![refusal("tracks_reps_or_time", "tracking", Some(2), Some(0))],
            "tracking {tracks:?}"
        );
        assert_eq!(
            body["refusals"][0]["message"],
            "Plank: track reps or time, or both."
        );
    }
}

#[actix_web::test]
async fn per_side_needs_weight() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let body = refused!(
        app,
        cookie,
        push_day_with(
            0,
            json!({
                "exercise_type": "Side Plank",
                "per_side_weight": true,
                "settings": [{ "key": "_tracking_fields", "value": "time" }]
            })
        )
    );

    assert_eq!(
        refusals_of(&body),
        vec![refusal(
            "per_side_needs_weight",
            "per_side_weight",
            Some(0),
            None
        )]
    );
    assert_eq!(
        body["refusals"][0]["message"],
        "Side Plank: \"Per side\" needs weight."
    );
}

/// "Per side" without weight is said at once, also for an exercise that
/// tracks neither reps nor time: the person fixes both in one go.
#[actix_web::test]
async fn per_side_needs_weight_whatever_else_is_wrong_with_the_tracking() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let body = refused!(
        app,
        cookie,
        push_day_with(
            0,
            json!({
                "exercise_type": "Side Plank",
                "per_side_weight": true,
                "settings": [{ "key": "_tracking_fields", "value": "" }]
            })
        )
    );

    assert_eq!(
        refusals_of(&body),
        vec![
            refusal("tracks_reps_or_time", "tracking", Some(0), Some(0)),
            refusal("per_side_needs_weight", "per_side_weight", Some(0), None),
        ]
    );
}

#[actix_web::test]
async fn left_and_right_apart_needs_per_side() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let body = refused!(
        app,
        cookie,
        push_day_with(
            1,
            json!({
                "exercise_type": "Dumbbell Press",
                "per_side_weight": false,
                "split_weight": true
            })
        )
    );

    assert_eq!(
        refusals_of(&body),
        vec![refusal(
            "split_needs_per_side",
            "split_weight",
            Some(1),
            None
        )]
    );
    assert_eq!(
        body["refusals"][0]["message"],
        "Dumbbell Press: \"Left and right apart\" needs \"Per side\"."
    );
}

#[actix_web::test]
async fn a_setting_needs_a_name_and_a_value() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let body = refused!(
        app,
        cookie,
        push_day_with(
            0,
            json!({
                "exercise_type": "Bench Press",
                "settings": [
                    { "key": "Bench", "value": "Flat" },
                    { "key": "Grip", "value": " " },
                    { "key": "", "value": "Wide" }
                ]
            })
        )
    );

    assert_eq!(
        refusals_of(&body),
        vec![
            refusal("setting_incomplete", "settings", Some(0), Some(1)),
            refusal("setting_incomplete", "settings", Some(0), Some(2)),
        ]
    );
    assert_eq!(
        body["refusals"][0]["message"],
        "Bench Press: a setting needs a name and a value. Fill it in or remove it."
    );
}

/// Every broken rule comes in one answer, in the order of the plan, and
/// `error` holds all the messages for a client that shows one line.
#[actix_web::test]
async fn every_broken_rule_comes_at_once() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let body = refused!(
        app,
        cookie,
        json!({
            "name": "",
            "exercises": [
                { "exercise_type": "" , "per_side_weight": false, "split_weight": true },
                {
                    "exercise_type": "Side Plank",
                    "per_side_weight": true,
                    "settings": [
                        { "key": "_tracking_fields", "value": "time" },
                        { "key": "Mat", "value": "" }
                    ]
                }
            ]
        })
    );

    assert_eq!(
        refusals_of(&body),
        vec![
            refusal("plan_name", "name", None, None),
            refusal("exercise_name", "exercise_type", Some(0), None),
            refusal("split_needs_per_side", "split_weight", Some(0), None),
            refusal("per_side_needs_weight", "per_side_weight", Some(1), None),
            refusal("setting_incomplete", "settings", Some(1), Some(1)),
        ]
    );
    assert_eq!(
        body["error"],
        "Give the plan a name. Exercise 1 needs a name. Exercise 1: \"Left and right apart\" needs \"Per side\". Side Plank: \"Per side\" needs weight. Side Plank: a setting needs a name and a value. Fill it in or remove it."
    );
}

/// A long list of broken rules comes whole, for an editor that marks every
/// field. The one line for a page that shows a single message spells out the
/// first eight and counts the rest.
#[actix_web::test]
async fn a_long_list_of_broken_rules_is_summed_up_in_the_one_line() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let nameless: Vec<Value> = (0..11).map(|_| json!({ "exercise_type": "" })).collect();

    let body = refused!(
        app,
        cookie,
        json!({ "name": "Push day", "exercises": nameless })
    );

    assert_eq!(refusals_of(&body).len(), 11);
    assert_eq!(
        body["error"],
        "Exercise 1 needs a name. Exercise 2 needs a name. Exercise 3 needs a name. Exercise 4 needs a name. Exercise 5 needs a name. Exercise 6 needs a name. Exercise 7 needs a name. Exercise 8 needs a name. And 3 more."
    );
}

/// The limits on length and on the number of settings held before this, with
/// one plain message for the first of them. They hold still, each with its
/// rule and its field.
#[actix_web::test]
async fn the_limits_on_length_still_hold() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let many_settings: Vec<Value> = (0..25)
        .map(|n| json!({ "key": format!("Setting {n}"), "value": "On" }))
        .collect();

    let body = refused!(
        app,
        cookie,
        json!({
            "name": "n".repeat(121),
            "exercises": [
                { "exercise_type": "e".repeat(81) },
                { "exercise_type": "Bench Press", "notes": "n".repeat(2001) },
                {
                    "exercise_type": "Squat",
                    "settings": [
                        { "key": "k".repeat(65), "value": "On" },
                        { "key": "Rack", "value": "v".repeat(129) }
                    ]
                },
                { "exercise_type": "Row", "settings": many_settings },
                {
                    "exercise_type": "Curl",
                    "settings": [
                        { "key": "_tracking_fields", "value": format!("reps,{}", "x".repeat(124)) }
                    ]
                }
            ]
        })
    );

    assert_eq!(
        refusals_of(&body),
        vec![
            refusal("plan_name", "name", None, None),
            refusal("exercise_name", "exercise_type", Some(0), None),
            refusal("note_length", "notes", Some(1), None),
            refusal("setting_length", "settings", Some(2), Some(0)),
            refusal("setting_length", "settings", Some(2), Some(1)),
            refusal("setting_count", "settings", Some(3), None),
            refusal("setting_length", "tracking", Some(4), Some(0)),
        ]
    );
    let messages: Vec<&str> = body["refusals"]
        .as_array()
        .expect("refusals")
        .iter()
        .map(|refusal| refusal["message"].as_str().expect("message"))
        .collect();
    assert_eq!(
        messages,
        vec![
            "The plan's name is too long: 120 characters at most.",
            "Exercise 1: the name is too long, 80 characters at most.",
            "Bench Press: the note is too long, 2000 characters at most.",
            "Squat: the name of a setting is too long, 64 characters at most.",
            "Squat: the value of a setting is too long, 128 characters at most.",
            "Row: an exercise holds 24 settings at most. Remove 1.",
            "Curl: what it tracks is too long, 128 characters at most.",
        ]
    );
}

/// What the rules accept is saved as it was sent. An exercise that says
/// nothing about what it tracks tracks reps and weight, as everywhere in the
/// app. "Left and right apart" with no word on "per side" means both, as it
/// did before.
#[actix_web::test]
async fn a_plan_the_rules_accept_is_saved_whole() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let saved = save_plan!(
        app,
        cookie,
        push_day_with(
            1,
            json!({ "exercise_type": "Dumbbell Press", "split_weight": true })
        )
    );

    assert_eq!(saved["template"]["name"], "Push day");
    assert_eq!(saved["template"]["exercise_count"], 3);
    assert_eq!(version_of(&saved), 1);
    let exercises = saved["exercises"].as_array().expect("exercises");
    let names: Vec<&str> = exercises
        .iter()
        .map(|exercise| exercise["exercise_type"].as_str().expect("name"))
        .collect();
    assert_eq!(names, vec!["Bench Press", "Dumbbell Press", "Plank"]);
    assert_eq!(exercises[0]["notes"], "Touch the chest");
    assert_eq!(exercises[0]["settings"][0]["key"], "Bench");
    assert_eq!(exercises[0]["settings"][1]["value"], "reps,weight");
    assert_eq!(exercises[1]["per_side_weight"], true);
    assert_eq!(exercises[1]["split_weight"], true);
    assert_eq!(
        read!(app, cookie, format!("/api/templates/{}", id_of(&saved))),
        saved
    );

    // What the rules accept, a start accepts too.
    let start = now();
    let (status, started) = call!(
        app,
        cookie,
        post,
        format!("/api/templates/{}/start", id_of(&saved)),
        json!({ "date": start, "start_time": start })
    );
    assert_eq!(status, 201, "{started}");
}

/// Duplicate names are allowed: two plans may share a name, whether the second
/// one is saved new under it or renamed to it.
#[actix_web::test]
async fn two_plans_may_share_a_name() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let first = save_plan!(app, cookie, push_day());

    let second = save_plan!(app, cookie, push_day());
    assert_ne!(id_of(&first), id_of(&second));
    assert_eq!(second["template"]["name"], "Push day");

    let mut other = push_day();
    other["name"] = json!("Pull day");
    let third = save_plan!(app, cookie, other);
    let (status, renamed) = call!(
        app,
        cookie,
        put,
        format!("/api/templates/{}", id_of(&third)),
        from_version(push_day(), version_of(&third))
    );
    assert_eq!(status, 200, "{renamed}");
    assert_eq!(renamed["template"]["name"], "Push day");

    let plans = read!(app, cookie, "/api/templates");
    let names: Vec<&str> = plans
        .as_array()
        .expect("plans")
        .iter()
        .map(|plan| plan["name"].as_str().expect("name"))
        .collect();
    assert_eq!(names, vec!["Push day"; 3]);
}

// ── Updates and versions ─────────────────────────────────────────────────────

/// `plan` as an update that started from `version`.
fn from_version(mut plan: Value, version: i64) -> Value {
    plan["version"] = json!(version);
    plan
}

macro_rules! read_plan {
    ($app:expr, $cookie:expr, $id:expr) => {
        read!($app, $cookie, format!("/api/templates/{}", $id))
    };
}

#[actix_web::test]
async fn an_update_with_no_exercise_is_refused_and_changes_nothing() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let saved = save_plan!(app, cookie, push_day());
    let id = id_of(&saved);

    let (status, body) = call!(
        app,
        cookie,
        put,
        format!("/api/templates/{id}"),
        json!({ "name": "Push day", "exercises": [], "version": 1 })
    );

    assert_eq!(status, 400, "{body}");
    assert_eq!(
        refusals_of(&body),
        vec![refusal("exercise_count", "exercises", None, None)]
    );
    assert_eq!(read_plan!(app, cookie, id), saved);
}

/// Every save gives the plan a new version, which the plan and the list of
/// plans both show.
#[actix_web::test]
async fn every_update_moves_the_version_on() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let saved = save_plan!(app, cookie, push_day());
    let id = id_of(&saved);
    assert_eq!(version_of(&saved), 1);

    let mut heavier = push_day();
    heavier["name"] = json!("Push day, heavier");
    let (status, updated) = call!(
        app,
        cookie,
        put,
        format!("/api/templates/{id}"),
        from_version(heavier, 1)
    );

    assert_eq!(status, 200, "{updated}");
    assert_eq!(version_of(&updated), 2);
    assert_eq!(updated["template"]["name"], "Push day, heavier");
    assert_eq!(read_plan!(app, cookie, id), updated);
    let listed = read!(app, cookie, "/api/templates");
    assert_eq!(listed[0]["version"], 2);
}

/// Two editors open the same plan. The first one saves. The second one's save
/// started from the version before, so it is refused: the answer holds the
/// plan as the first one left it, and that plan is untouched.
#[actix_web::test]
async fn an_update_from_an_older_version_is_refused_with_the_newer_plan() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let id = id_of(&save_plan!(app, cookie, push_day()));

    let first = json!({
        "name": "Push day, first editor",
        "exercises": [{ "exercise_type": "Bench Press" }, { "exercise_type": "Dips" }]
    });
    let (status, newer) = call!(
        app,
        cookie,
        put,
        format!("/api/templates/{id}"),
        from_version(first, 1)
    );
    assert_eq!(status, 200, "{newer}");

    let second = json!({
        "name": "Push day, second editor",
        "exercises": [{ "exercise_type": "Overhead Press" }]
    });
    let (status, body) = call!(
        app,
        cookie,
        put,
        format!("/api/templates/{id}"),
        from_version(second.clone(), 1)
    );

    assert_eq!(status, 409, "{body}");
    assert_eq!(body["code"], "plan_changed");
    assert_eq!(
        body["error"],
        "This plan was changed somewhere else after you opened it, so nothing was saved. Open it again to see it as it is now."
    );
    assert_eq!(body["current"], newer, "the answer holds the newer plan");
    assert_eq!(version_of(&body["current"]), 2);
    assert_eq!(
        read_plan!(app, cookie, id),
        newer,
        "the newer plan is intact"
    );

    // A version the plan never had is refused the same way.
    let (status, body) = call!(
        app,
        cookie,
        put,
        format!("/api/templates/{id}"),
        from_version(second.clone(), 7)
    );
    assert_eq!(status, 409, "{body}");
    assert_eq!(read_plan!(app, cookie, id), newer);

    // From the version it has now, the second editor's save goes through.
    let (status, saved) = call!(
        app,
        cookie,
        put,
        format!("/api/templates/{id}"),
        from_version(second, 2)
    );
    assert_eq!(status, 200, "{saved}");
    assert_eq!(version_of(&saved), 3);
    assert_eq!(saved["template"]["name"], "Push day, second editor");
}

/// An update is sent, saved, and its answer lost. The page sends it again
/// from the version it still holds. The plan already is what the update asks
/// for, so the answer is the saved plan and not a refusal, and nothing is
/// saved a second time.
#[actix_web::test]
async fn an_update_sent_twice_is_saved_once() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let id = id_of(&save_plan!(app, cookie, push_day()));
    let mut heavier = push_day_with(
        1,
        json!({ "exercise_type": "Dumbbell Press", "split_weight": true, "notes": "Slow" }),
    );
    heavier["name"] = json!("Push day, heavier");

    let (status, first) = call!(
        app,
        cookie,
        put,
        format!("/api/templates/{id}"),
        from_version(heavier.clone(), 1)
    );
    assert_eq!(status, 200, "{first}");
    let (status, again) = call!(
        app,
        cookie,
        put,
        format!("/api/templates/{id}"),
        from_version(heavier.clone(), 1)
    );

    assert_eq!(status, 200, "{again}");
    assert_eq!(again, first, "the plan the first one saved");
    assert_eq!(version_of(&again), 2);

    // From an older version with anything else in it, it is a refusal.
    heavier["exercises"][0]["notes"] = json!("Pause on the chest");
    let (status, body) = call!(
        app,
        cookie,
        put,
        format!("/api/templates/{id}"),
        from_version(heavier, 1)
    );
    assert_eq!(status, 409, "{body}");
    assert_eq!(read_plan!(app, cookie, id), first);
}

/// Two saves that reach the server at the same moment, on a database with
/// several connections as the app has, come one after the other: of two
/// updates from one version one is saved and one refused, and two new plans
/// under one key are one plan.
#[actix_web::test]
async fn two_saves_at_once_come_one_after_the_other() {
    let _env = ScratchEnv::new();
    let (_one_connection, app, cookie) = signed_in_app!();
    let id = id_of(&save_plan!(app, cookie, push_day()));

    let pool = SqlitePoolOptions::new()
        .max_connections(4)
        .connect("sqlite:database/swolemate.db")
        .await
        .expect("connect sqlite");
    let db = Database::new(pool);
    let session_cfg = auth::SessionConfig::for_env("development");
    let app = test::init_service(
        App::new()
            .wrap(swolemate_server::middleware::SessionAuth::new(
                db.clone(),
                session_cfg.clone(),
            ))
            .app_data(web::Data::new(db.clone()))
            .app_data(web::Data::new(session_cfg))
            .configure(routes::config),
    )
    .await;

    for round in 0..5 {
        let version = round + 1;
        let request = |name: &str| {
            test::TestRequest::put()
                .uri(&format!("/api/templates/{id}"))
                .cookie(cookie.clone())
                .set_json(json!({
                    "name": name,
                    "exercises": [{ "exercise_type": name }],
                    "version": version
                }))
                .to_request()
        };
        let (one, other) = futures_util::future::join(
            test::call_service(&app, request("One")),
            test::call_service(&app, request("Other")),
        )
        .await;
        let mut statuses = [one.status().as_u16(), other.status().as_u16()];
        statuses.sort();
        assert_eq!(statuses, [200, 409], "round {round}");
        let plan = read_plan!(app, cookie, id);
        assert_eq!(version_of(&plan), version + 1);
        assert_eq!(plan["exercises"].as_array().expect("exercises").len(), 1);
        assert_eq!(
            plan["exercises"][0]["exercise_type"],
            plan["template"]["name"]
        );
    }

    let create = || {
        test::TestRequest::post()
            .uri("/api/templates")
            .cookie(cookie.clone())
            .insert_header(("Idempotency-Key", "sent-twice-at-once"))
            .set_json(push_day())
            .to_request()
    };
    let (one, other) = futures_util::future::join(
        test::call_service(&app, create()),
        test::call_service(&app, create()),
    )
    .await;
    assert_eq!(one.status().as_u16(), 201);
    assert_eq!(other.status().as_u16(), 201);
    let one: Value = test::read_body_json(one).await;
    let other: Value = test::read_body_json(other).await;
    assert_eq!(one, other);
    let plans = read!(app, cookie, "/api/templates");
    assert_eq!(plans.as_array().expect("plans").len(), 2, "{plans}");
}

/// The web route does not take an update that says no version: it could be
/// written over a newer plan.
#[actix_web::test]
async fn the_web_route_asks_an_update_for_its_version() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let saved = save_plan!(app, cookie, push_day());
    let id = id_of(&saved);

    let mut renamed = push_day();
    renamed["name"] = json!("Renamed");
    let (status, body) = call!(app, cookie, put, format!("/api/templates/{id}"), renamed);

    assert_eq!(status, 400, "{body}");
    assert_eq!(
        body["error"],
        "This page is from an older version of SwoleMate. Reload it, then save the plan again."
    );
    assert_eq!(read_plan!(app, cookie, id), saved);
}

// ── A save sent twice ────────────────────────────────────────────────────────

/// A new plan sent twice under one key, as when the first answer was lost, is
/// one plan: the second answer is the plan the first one made.
#[actix_web::test]
async fn a_plan_created_twice_with_one_key_is_one_plan() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let (status, first) = call_with_key!(app, cookie, "/api/templates", "plan-key-1", push_day());
    assert_eq!(status, 201, "{first}");
    let (status, second) = call_with_key!(app, cookie, "/api/templates", "plan-key-1", push_day());
    assert_eq!(status, 201, "{second}");

    assert_eq!(second, first);
    let plans = read!(app, cookie, "/api/templates");
    assert_eq!(plans.as_array().expect("plans").len(), 1, "{plans}");

    // Another key is another save, and so is a save with no key: two plans may
    // share a name.
    let (status, other) = call_with_key!(app, cookie, "/api/templates", "plan-key-2", push_day());
    assert_eq!(status, 201, "{other}");
    assert_ne!(id_of(&other), id_of(&first));
    save_plan!(app, cookie, push_day());
    save_plan!(app, cookie, push_day());
    let plans = read!(app, cookie, "/api/templates");
    assert_eq!(plans.as_array().expect("plans").len(), 4, "{plans}");
}

/// A key is used up by the plan it made, not by a refusal, and it is free
/// again once that plan is deleted.
#[actix_web::test]
async fn a_key_stands_for_the_plan_it_made_and_nothing_else() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let (status, refused) = call_with_key!(
        app,
        cookie,
        "/api/templates",
        "plan-key-1",
        json!({ "name": "Empty", "exercises": [] })
    );
    assert_eq!(status, 400, "{refused}");
    let (status, made) = call_with_key!(app, cookie, "/api/templates", "plan-key-1", push_day());
    assert_eq!(status, 201, "{made}");
    assert_eq!(made["template"]["exercise_count"], 3);

    let deleted = send!(
        app,
        test::TestRequest::delete()
            .uri(&format!("/api/templates/{}", id_of(&made)))
            .cookie(cookie.clone())
    );
    assert_eq!(deleted.status().as_u16(), 204);
    let (status, again) = call_with_key!(app, cookie, "/api/templates", "plan-key-1", push_day());
    assert_eq!(status, 201, "{again}");
    assert_ne!(id_of(&again), id_of(&made));
    assert_eq!(read_plan!(app, cookie, id_of(&again)), again);
    let plans = read!(app, cookie, "/api/templates");
    assert_eq!(plans.as_array().expect("plans").len(), 1, "{plans}");
}

// ── Every way a plan is saved ────────────────────────────────────────────────

fn now() -> chrono::DateTime<chrono::Utc> {
    use chrono::SubsecRound;
    (chrono::Utc::now() - chrono::Duration::minutes(5)).trunc_subsecs(3)
}

/// Writes a plan the routes would refuse straight into the database, as a
/// plan saved before the rules existed: "Side Plank" is per side and tracks no
/// weight, and "Dumbbell Press" has left and right apart without per side.
async fn store_a_plan_that_breaks_the_rules(pool: &Pool<Sqlite>, user_id: i64) -> i64 {
    let plan: i64 = sqlx::query_scalar(
        r#"
        INSERT INTO workout_templates (user_id, name, created_at, updated_at)
        VALUES (?, 'From before', '2026-05-01T08:00:00+00:00', '2026-05-01T08:00:00+00:00')
        RETURNING id
        "#,
    )
    .bind(user_id)
    .fetch_one(pool)
    .await
    .expect("insert plan");
    for (position, (name, per_side, split)) in
        [("Side Plank", true, false), ("Dumbbell Press", false, true)]
            .into_iter()
            .enumerate()
    {
        let exercise: i64 = sqlx::query_scalar(
            r#"
            INSERT INTO workout_template_exercises (
                user_id, template_id, position, exercise_type, per_side_weight, split_weight
            )
            VALUES (?, ?, ?, ?, ?, ?)
            RETURNING id
            "#,
        )
        .bind(user_id)
        .bind(plan)
        .bind(position as i64)
        .bind(name)
        .bind(per_side)
        .bind(split)
        .fetch_one(pool)
        .await
        .expect("insert exercise");
        if per_side {
            sqlx::query(
                r#"
                INSERT INTO workout_template_exercise_settings (
                    user_id, template_exercise_id, setting_key, setting_value
                )
                VALUES (?, ?, '_tracking_fields', 'time')
                "#,
            )
            .bind(user_id)
            .bind(exercise)
            .execute(pool)
            .await
            .expect("insert setting");
        }
    }
    plan
}

async fn admin_id(pool: &Pool<Sqlite>) -> i64 {
    sqlx::query_scalar("SELECT id FROM users WHERE username = ?")
        .bind(ADMIN)
        .fetch_one(pool)
        .await
        .expect("admin id")
}

/// A stored plan as the request that saves it again unchanged.
fn as_saved_again(plan: &Value) -> Value {
    let exercises: Vec<Value> = plan["exercises"]
        .as_array()
        .expect("exercises")
        .iter()
        .map(|exercise| {
            let settings: Vec<Value> = exercise["settings"]
                .as_array()
                .expect("settings")
                .iter()
                .map(|setting| json!({ "key": setting["key"], "value": setting["value"] }))
                .collect();
            json!({
                "exercise_type": exercise["exercise_type"],
                "notes": exercise["notes"],
                "per_side_weight": exercise["per_side_weight"],
                "split_weight": exercise["split_weight"],
                "settings": settings
            })
        })
        .collect();
    json!({
        "name": plan["template"]["name"],
        "exercises": exercises,
        "version": plan["template"]["version"]
    })
}

/// A plan saved before the rules existed is left as it is: it opens, it
/// starts a session, and only saving it again asks for the rules.
#[actix_web::test]
async fn a_stored_plan_that_breaks_a_rule_still_opens_and_starts_a_session() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();
    let pool = db.pool().await;
    let id = store_a_plan_that_breaks_the_rules(&pool, admin_id(&pool).await).await;

    let opened = read_plan!(app, cookie, id);
    assert_eq!(opened["template"]["name"], "From before");
    assert_eq!(opened["exercises"].as_array().expect("exercises").len(), 2);

    let start = now();
    let (status, started) = call!(
        app,
        cookie,
        post,
        format!("/api/templates/{id}/start"),
        json!({ "date": start, "start_time": start, "timezone_offset_minutes": 60 })
    );
    assert_eq!(status, 201, "{started}");
    let session = read!(app, cookie, format!("/api/workouts/{}", started["id"]));
    assert_eq!(session["plan"]["id"], id);
    assert_eq!(
        session["plan"]["exercises"][0]["exercise_type"],
        "Side Plank"
    );
    assert_eq!(session["plan"]["exercises"][1]["split_weight"], true);

    // Saved again unchanged, it is held to the rules, and stays as it was.
    let (status, body) = call!(
        app,
        cookie,
        put,
        format!("/api/templates/{id}"),
        as_saved_again(&opened)
    );
    assert_eq!(status, 400, "{body}");
    assert_eq!(
        refusals_of(&body),
        vec![
            refusal("per_side_needs_weight", "per_side_weight", Some(0), None),
            refusal("split_needs_per_side", "split_weight", Some(1), None),
        ]
    );
    assert_eq!(read_plan!(app, cookie, id), opened);
}

/// The plan a device sends with a session it started with no connection is a
/// record of what the plan was, not a plan being saved. A copy taken before a
/// rule existed still comes in, and the session with it.
#[actix_web::test]
async fn the_plan_copy_a_device_sends_with_a_session_is_not_held_to_the_new_rules() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let copies = [
        json!({ "name": "No exercise", "exercises": [] }),
        json!({ "name": "Per side, no weight", "exercises": [{
            "exercise_type": "Side Plank",
            "per_side_weight": true,
            "settings": [{ "key": "_tracking_fields", "value": "time" }]
        }] }),
        json!({ "name": "Apart, not per side", "exercises": [{
            "exercise_type": "Dumbbell Press",
            "per_side_weight": false,
            "split_weight": true
        }] }),
        json!({ "name": "Tracks weight alone", "exercises": [{
            "exercise_type": "Carry",
            "settings": [{ "key": "_tracking_fields", "value": "weight" }]
        }] }),
    ];
    for copy in copies {
        let start = now();
        let (status, answer) = call!(
            app,
            cookie,
            post,
            "/api/workouts",
            json!({ "date": start, "start_time": start, "plan": copy })
        );
        assert_eq!(status, 201, "{answer} for {}", copy["name"]);
        let session = read!(app, cookie, format!("/api/workouts/{}", answer["id"]));
        assert_eq!(session["plan"]["name"], copy["name"]);
    }
}

// ── One account and another ──────────────────────────────────────────────────

fn other_first_password() -> String {
    ["another", "account", "of", "this", "scratch", "database"].join("-")
}

fn other_changed_password() -> String {
    ["changed", "for", "another", "account", "here"].join("-")
}

/// Makes a token for the agent door, for the signed-in person.
macro_rules! door_token {
    ($app:expr, $cookie:expr) => {{
        let (status, created) = call!(
            $app,
            $cookie,
            post,
            "/api/mcp/tokens",
            json!({ "name": "Door", "scopes": ["workouts.read", "workouts.write"], "expires_in_days": 30 })
        );
        assert_eq!(status, 201, "{created}");
        created["token"].as_str().expect("token").to_string()
    }};
}

/// Calls a tool of the agent door and gives back the whole answer.
macro_rules! door {
    ($app:expr, $token:expr, $name:expr, $arguments:expr) => {{
        let resp = send!(
            $app,
            test::TestRequest::post()
                .uri("/mcp")
                .insert_header((
                    actix_web::http::header::AUTHORIZATION,
                    format!("Bearer {}", $token),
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

/// The security pass of the changed routes: a second account cannot read a
/// plan of the first, update it, or learn its version, through the web routes
/// or the agent door, whatever version or key it sends.
#[actix_web::test]
async fn another_account_cannot_read_update_or_learn_the_version_of_a_plan() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let (status, made) = call_with_key!(app, cookie, "/api/templates", "shared-key", push_day());
    assert_eq!(status, 201, "{made}");
    let id = id_of(&made);
    let mut renamed = push_day();
    renamed["name"] = json!("Push day, mine");
    let (status, mine) = call!(
        app,
        cookie,
        put,
        format!("/api/templates/{id}"),
        from_version(renamed, 1)
    );
    assert_eq!(status, 200, "{mine}");
    assert_eq!(version_of(&mine), 2);

    let (status, user) = call!(
        app,
        cookie,
        post,
        "/api/admin/users",
        json!({ "username": "other", "password": other_first_password(), "role": "user" })
    );
    assert_eq!(status, 201, "{user}");
    let other = sign_in!(
        app,
        "other",
        other_first_password(),
        other_changed_password()
    );

    // Reading.
    assert_eq!(read!(app, other, "/api/templates"), json!([]));
    let (status, body) = call!(app, other, get, format!("/api/templates/{id}"), json!({}));
    assert_eq!(status, 404, "{body}");

    // Updating: from the right version, from an older one, from one it never
    // had. Each answers as for a plan that does not exist, and none says a
    // version or holds the plan.
    let theirs = json!({ "name": "Taken over", "exercises": [{ "exercise_type": "Curl" }] });
    for version in [2, 1, 9] {
        let (status, body) = call!(
            app,
            other,
            put,
            format!("/api/templates/{id}"),
            from_version(theirs.clone(), version)
        );
        assert_eq!(status, 404, "from version {version}: {body}");
        assert_eq!(
            body,
            json!({ "error": format!("Template #{id} not found") })
        );
    }
    // A plan that breaks a rule says the rule, which is about the request
    // alone, whoever holds the plan.
    let (status, body) = call!(
        app,
        other,
        put,
        format!("/api/templates/{id}"),
        json!({ "name": "Taken over", "exercises": [], "version": 2 })
    );
    assert_eq!(status, 400, "{body}");
    assert!(body.get("current").is_none(), "{body}");

    // The other ways in.
    let (status, body) = call!(
        app,
        other,
        post,
        format!("/api/templates/{id}/start"),
        json!({ "date": now(), "start_time": now() })
    );
    assert_eq!(status, 404, "{body}");
    let (status, body) = call!(
        app,
        other,
        delete,
        format!("/api/templates/{id}"),
        json!({})
    );
    assert_eq!(status, 404, "{body}");

    // The key the first account used makes the second account a plan of its
    // own. It never answers with the first one's.
    let (status, own) = call_with_key!(app, other, "/api/templates", "shared-key", theirs.clone());
    assert_eq!(status, 201, "{own}");
    assert_ne!(id_of(&own), id);
    assert_eq!(own["template"]["name"], "Taken over");

    // The agent door, with the second account's token.
    let token = door_token!(app, other);
    for tool in ["get_template", "duplicate_template"] {
        let answer = door!(app, token, tool, json!({ "id": id }));
        assert_eq!(answer["error"]["data"]["code"], "not_found", "{answer}");
    }
    for arguments in [
        json!({ "id": id, "name": "Taken over", "exercises": [{ "exercise_type": "Curl" }] }),
        json!({ "id": id, "name": "Taken over", "exercises": [{ "exercise_type": "Curl" }], "version": 2 }),
        json!({ "id": id, "name": "Taken over", "exercises": [{ "exercise_type": "Curl" }], "version": 1 }),
    ] {
        let answer = door!(app, token, "update_template", arguments);
        assert_eq!(answer["error"]["data"]["code"], "not_found", "{answer}");
        assert_eq!(
            answer["error"]["data"]["detail"],
            format!("Template #{id} not found")
        );
    }
    let listed = door!(app, token, "list_templates", json!({}));
    assert_eq!(
        listed["result"]["structuredContent"]
            .as_array()
            .expect("plans")
            .len(),
        1,
        "its own plan alone: {listed}"
    );

    // The first account's plan is as it left it.
    assert_eq!(read_plan!(app, cookie, id), mine);
}

// ── The agent door ───────────────────────────────────────────────────────────

/// The door's plan tools keep their shape and answer as before for a plan the
/// rules accept. They refuse what the web routes refuse. The version is theirs
/// to give or to leave out.
#[actix_web::test]
async fn the_agent_door_holds_plans_to_the_same_rules() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let token = door_token!(app, cookie);

    // No exercise, on create.
    let refused = door!(
        app,
        token,
        "create_template",
        json!({ "name": "Empty", "exercises": [] })
    );
    assert_eq!(refused["error"]["code"], -32602, "{refused}");
    assert_eq!(refused["error"]["data"]["code"], "invalid_params");
    assert_eq!(
        refused["error"]["data"]["detail"],
        "Add at least one exercise."
    );
    assert_eq!(
        door!(app, token, "list_templates", json!({}))["result"]["structuredContent"],
        json!([])
    );

    // A plan the rules accept, answered in the shape the web route gives.
    let created = door!(app, token, "create_template", push_day());
    assert!(created["error"].is_null(), "{created}");
    let created = created["result"]["structuredContent"].clone();
    let id = id_of(&created);
    assert_eq!(created, read_plan!(app, cookie, id));
    assert_eq!(created["template"]["exercise_count"], 3);
    assert_eq!(version_of(&created), 1);

    // An update that says no version goes through, as it did before.
    let mut update = push_day();
    update["id"] = json!(id);
    update["name"] = json!("Push day, by the agent");
    let updated = door!(app, token, "update_template", update.clone());
    assert!(updated["error"].is_null(), "{updated}");
    let updated = updated["result"]["structuredContent"].clone();
    assert_eq!(updated["template"]["name"], "Push day, by the agent");
    assert_eq!(version_of(&updated), 2);

    // No exercise, on update, and a rule that names its exercise.
    let refused = door!(
        app,
        token,
        "update_template",
        json!({ "id": id, "name": "Empty", "exercises": [] })
    );
    assert_eq!(
        refused["error"]["data"]["code"], "invalid_params",
        "{refused}"
    );
    assert_eq!(
        refused["error"]["data"]["detail"],
        "Add at least one exercise."
    );
    let refused = door!(
        app,
        token,
        "update_template",
        json!({ "id": id, "name": "Push day", "exercises": [
            { "exercise_type": "Bench Press" },
            { "exercise_type": "Side Plank", "per_side_weight": true,
              "settings": [{ "key": "_tracking_fields", "value": "time" }] }
        ] })
    );
    assert_eq!(
        refused["error"]["data"]["detail"], "Side Plank: \"Per side\" needs weight.",
        "{refused}"
    );
    // The rule, the field and the place of the exercise come too, as on the
    // web route.
    assert_eq!(
        refused["error"]["data"]["refusals"],
        json!([{
            "rule": "per_side_needs_weight",
            "field": "per_side_weight",
            "exercise": 1,
            "setting": null,
            "message": "Side Plank: \"Per side\" needs weight."
        }])
    );

    // An update that names an older version is refused, and one that names
    // the version the plan has goes through.
    update["version"] = json!(1);
    update["name"] = json!("Push day, from an old read");
    let stale = door!(app, token, "update_template", update.clone());
    assert_eq!(stale["error"]["code"], -32009, "{stale}");
    assert_eq!(stale["error"]["data"]["code"], "conflict");
    assert_eq!(
        stale["error"]["data"]["detail"],
        "The template has changed: it is now at version 2. Nothing was saved. Read it again with get_template, then update from that version."
    );
    assert_eq!(read_plan!(app, cookie, id), updated, "nothing was written");
    assert_eq!(
        stale["error"]["data"]["current"], updated,
        "the answer holds the plan as it stands"
    );
    update["version"] = json!(2);
    let fresh = door!(app, token, "update_template", update);
    assert!(fresh["error"].is_null(), "{fresh}");
    assert_eq!(version_of(&fresh["result"]["structuredContent"]), 3);

    // The other plan tools answer as before.
    let read = door!(app, token, "get_template", json!({ "id": id }));
    assert_eq!(
        read["result"]["structuredContent"],
        read_plan!(app, cookie, id)
    );
    let copy = door!(app, token, "duplicate_template", json!({ "id": id }));
    assert_eq!(
        copy["result"]["structuredContent"]["template"]["name"], "Push day, from an old read Copy",
        "{copy}"
    );
    let deleted = door!(app, token, "delete_template", json!({ "id": id }));
    assert_eq!(
        deleted["result"]["structuredContent"],
        json!({ "message": "Template deleted successfully" })
    );
}

/// The door copies a plan, and makes one from a session, in one step. Both save
/// a plan, and pass through the same rules as a plan typed in.
#[actix_web::test]
async fn the_one_step_tools_of_the_agent_door_are_held_to_the_same_rules() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();
    let pool = db.pool().await;
    let broken = store_a_plan_that_breaks_the_rules(&pool, admin_id(&pool).await).await;
    let token = door_token!(app, cookie);
    let rules_of = |answer: &Value| -> Vec<String> {
        answer["error"]["data"]["refusals"]
            .as_array()
            .unwrap_or_else(|| panic!("refusals: {answer}"))
            .iter()
            .map(|refusal| refusal["rule"].as_str().expect("rule").to_string())
            .collect()
    };

    let answer = door!(app, token, "duplicate_template", json!({ "id": broken }));
    assert_eq!(
        rules_of(&answer),
        ["per_side_needs_weight", "split_needs_per_side"]
    );

    // A session with no exercise would make a plan with none.
    let start = now();
    let (status, session) = call!(
        app,
        cookie,
        post,
        "/api/workouts",
        json!({ "date": start, "start_time": start })
    );
    assert_eq!(status, 201, "{session}");
    let answer = door!(
        app,
        token,
        "create_template_from_workout",
        json!({ "workout_id": session["id"], "name": " " })
    );
    assert_eq!(rules_of(&answer), ["plan_name", "exercise_count"]);

    let original = save_plan!(app, cookie, push_day());
    for (name, message) in [
        (
            "n".repeat(121),
            "The plan's name is too long: 120 characters at most.",
        ),
        (" ".to_string(), "Give the plan a name."),
    ] {
        let answer = door!(
            app,
            token,
            "duplicate_template",
            json!({ "id": id_of(&original), "name": name })
        );
        assert_eq!(rules_of(&answer), ["plan_name"]);
        assert_eq!(
            answer["error"]["data"]["refusals"][0]["message"], message,
            "{answer}"
        );
    }

    let plans = read!(app, cookie, "/api/templates");
    assert_eq!(
        plans.as_array().expect("plans").len(),
        2,
        "only the two that were stored: {plans}"
    );
}

/// A copy the caller did not name is "<name> Copy". A name with no room left
/// for " Copy" is cut, between two characters, so that the copy's name fits.
#[actix_web::test]
async fn the_door_names_a_copy_so_that_it_fits() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let token = door_token!(app, cookie);

    for (name, expected) in [
        ("Push day".to_string(), "Push day Copy".to_string()),
        ("ж".repeat(115), format!("{} Copy", "ж".repeat(115))),
        ("ж".repeat(116), format!("{} Copy", "ж".repeat(115))),
        ("ж".repeat(120), format!("{} Copy", "ж".repeat(115))),
        // Cut right after a space: one space is left before "Copy".
        (
            format!("{} {}", "n".repeat(114), "m".repeat(5)),
            format!("{} Copy", "n".repeat(114)),
        ),
    ] {
        let mut plan = push_day();
        plan["name"] = json!(name);
        let original = save_plan!(app, cookie, &plan);

        let answer = door!(
            app,
            token,
            "duplicate_template",
            json!({ "id": id_of(&original) })
        );
        let copy = answer["result"]["structuredContent"].clone();
        assert_eq!(copy["template"]["name"], json!(expected), "{answer}");

        // The copy can be saved again as it is.
        let (status, body) = call!(
            app,
            cookie,
            put,
            format!("/api/templates/{}", id_of(&copy)),
            as_saved_again(&copy)
        );
        assert_eq!(status, 200, "{body}");
        assert_eq!(body["template"]["name"], json!(expected));
    }
}

/// The exercises of a plan as an editor sends them, without the numbers the
/// server gave them.
fn exercises_of(plan: &Value) -> Vec<Value> {
    let settings = |exercise: &Value| -> Vec<Value> {
        exercise["settings"]
            .as_array()
            .expect("settings")
            .iter()
            .map(|setting| json!({ "key": setting["key"], "value": setting["value"] }))
            .collect()
    };
    plan["exercises"]
        .as_array()
        .unwrap_or_else(|| panic!("exercises: {plan}"))
        .iter()
        .map(|exercise| {
            json!({
                "exercise_type": exercise["exercise_type"],
                "notes": exercise["notes"],
                "per_side_weight": exercise["per_side_weight"],
                "split_weight": exercise["split_weight"],
                "settings": settings(exercise),
            })
        })
        .collect()
}

/// What the one-step tools of the door make: everything an exercise holds
/// comes along, and a copy starts at its own first version.
#[actix_web::test]
async fn the_one_step_tools_of_the_agent_door_carry_everything_over() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let token = door_token!(app, cookie);
    let original = save_plan!(app, cookie, push_day());

    let answer = door!(
        app,
        token,
        "duplicate_template",
        json!({ "id": id_of(&original) })
    );
    let copy = &answer["result"]["structuredContent"];
    assert_eq!(copy["template"]["name"], "Push day Copy", "{answer}");
    assert_eq!(version_of(copy), 1);
    assert_eq!(copy["template"]["exercise_count"], 3);
    assert_eq!(exercises_of(copy), exercises_of(&original));

    let start = now();
    let (status, session) = call!(
        app,
        cookie,
        post,
        "/api/workouts",
        json!({ "date": start, "start_time": start })
    );
    assert_eq!(status, 201, "{session}");
    for mut exercise in exercises_of(&original) {
        exercise["start_time"] = json!(start);
        let uri = format!("/api/workouts/{}/exercises", session["id"]);
        let (status, body) = call!(app, cookie, post, uri, exercise);
        assert_eq!(status, 201, "{body}");
    }
    let answer = door!(
        app,
        token,
        "create_template_from_workout",
        json!({ "workout_id": session["id"], "name": "From a session" })
    );
    let made = &answer["result"]["structuredContent"];
    assert_eq!(made["template"]["name"], "From a session", "{answer}");
    assert_eq!(exercises_of(made), exercises_of(&original));
}

/// A merge as the client saves it: it reads the plans and sends one new plan
/// with the exercises of both. The two it was made from stay byte for byte
/// what they were.
#[actix_web::test]
async fn a_merged_plan_holds_both_plans_and_leaves_them_as_they_were() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    macro_rules! bytes_of {
        ($id:expr) => {{
            let resp = send!(
                app,
                test::TestRequest::get()
                    .uri(&format!("/api/templates/{}", $id))
                    .cookie(cookie.clone())
            );
            assert_eq!(resp.status(), 200);
            test::read_body(resp).await
        }};
    }
    let push = save_plan!(app, cookie, push_day());
    let mut other = push_day();
    other["name"] = json!("Push day, short");
    other["exercises"]
        .as_array_mut()
        .expect("exercises")
        .truncate(2);
    let short = save_plan!(app, cookie, other);
    let (push_before, short_before) = (bytes_of!(id_of(&push)), bytes_of!(id_of(&short)));

    let joined = [exercises_of(&short), exercises_of(&push)].concat();
    let merged = save_plan!(
        app,
        cookie,
        json!({ "name": "Push day, short + Push day", "exercises": joined })
    );

    assert_eq!(
        exercises_of(&merged),
        joined,
        "in order, duplicates kept: {merged}"
    );
    assert_eq!(merged["template"]["exercise_count"], 5);
    assert_eq!(bytes_of!(id_of(&push)), push_before);
    assert_eq!(bytes_of!(id_of(&short)), short_before);
}

/// The client builds a copy, and a plan from a session, and saves it whole.
/// The routes that did both in one step are gone.
#[actix_web::test]
async fn the_one_step_web_routes_are_gone() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let plan = save_plan!(app, cookie, push_day());
    let start = now();
    let (_, session) = call!(
        app,
        cookie,
        post,
        "/api/workouts",
        json!({ "date": start, "start_time": start })
    );

    for uri in [
        format!("/api/templates/{}/duplicate", id_of(&plan)),
        format!("/api/workouts/{}/template", session["id"]),
    ] {
        let (status, body) = call!(app, cookie, post, uri, json!({ "name": "One step" }));
        assert_eq!(status, 404, "{uri}: {body}");
    }
    let plans = read!(app, cookie, "/api/templates");
    assert_eq!(plans.as_array().expect("plans").len(), 1, "{plans}");
}

/// The door says in its list of tools that `update_template` takes a version
/// and still asks for none.
#[actix_web::test]
async fn the_agent_door_lists_the_version_as_optional() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let token = door_token!(app, cookie);

    let resp = send!(
        app,
        test::TestRequest::post()
            .uri("/mcp")
            .insert_header((
                actix_web::http::header::AUTHORIZATION,
                format!("Bearer {token}"),
            ))
            .set_json(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }))
    );
    let bytes = test::read_body(resp).await;
    let listed = serde_json::from_slice::<Value>(&bytes).expect("json");
    let update = listed["result"]["tools"]
        .as_array()
        .expect("tools")
        .iter()
        .find(|tool| tool["name"] == "update_template")
        .expect("update_template")
        .clone();

    assert_eq!(
        update["inputSchema"]["properties"]["version"]["type"], "integer",
        "{update}"
    );
    assert_eq!(
        update["inputSchema"]["required"],
        json!(["id", "name", "exercises"])
    );
}

// ── Schema version 19 ────────────────────────────────────────────────────────

/// Every row of a table, as text, in the order of its ids, without the
/// columns named.
async fn rows_of(pool: &Pool<Sqlite>, table: &str, without: &[&str]) -> Vec<String> {
    let columns: Vec<String> =
        sqlx::query_scalar(&format!("SELECT name FROM pragma_table_info('{table}')"))
            .fetch_all(pool)
            .await
            .expect("columns");
    let quoted: Vec<String> = columns
        .iter()
        .filter(|column| !without.contains(&column.as_str()))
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

/// A database of version 18, with plans and a session in it, goes to version
/// 19. Every plan gets version 1 and nothing else has changed.
#[actix_web::test]
async fn version_19_gives_every_plan_a_version_and_changes_nothing_else() {
    let _env = ScratchEnv::new();
    let pool = scratch_pool().await;
    schema::setup_schema(&pool).await.expect("setup_schema");

    // Back to version 18: no column, no marker.
    sqlx::query("ALTER TABLE workout_templates DROP COLUMN version")
        .execute(&pool)
        .await
        .expect("drop the column");
    sqlx::query("DELETE FROM schema_version WHERE version >= 19")
        .execute(&pool)
        .await
        .expect("remove the version 19 marker");
    let user_id = admin_id(&pool).await;

    // Two plans, one of them a plan the rules of today would refuse, and a
    // session, so that the update finds something to keep.
    let broken = store_a_plan_that_breaks_the_rules(&pool, user_id).await;
    let plain: i64 = sqlx::query_scalar(
        r#"
        INSERT INTO workout_templates (user_id, name, created_at, updated_at)
        VALUES (?, 'Push day', '2026-06-01T08:00:00+00:00', '2026-06-02T09:30:00+00:00')
        RETURNING id
        "#,
    )
    .bind(user_id)
    .fetch_one(&pool)
    .await
    .expect("insert plan");
    sqlx::query(
        r#"
        INSERT INTO workout_template_exercises (user_id, template_id, position, exercise_type, notes)
        VALUES (?, ?, 0, 'Bench Press', 'Touch the chest')
        "#,
    )
    .bind(user_id)
    .bind(plain)
    .execute(&pool)
    .await
    .expect("insert exercise");
    sqlx::query(
        r#"
        INSERT INTO workouts (user_id, date, start_time, end_time, last_activity_time)
        VALUES (?, '2026-06-03T08:00:00.000+00:00', '2026-06-03T08:00:00.000+00:00',
                '2026-06-03T09:00:00.000+00:00', '2026-06-03T09:00:00.000+00:00')
        "#,
    )
    .bind(user_id)
    .execute(&pool)
    .await
    .expect("insert session");

    const KEPT: [&str; 6] = [
        "workout_templates",
        "workout_template_exercises",
        "workout_template_exercise_settings",
        "workouts",
        "idempotency_keys",
        "users",
    ];
    let mut before = Vec::new();
    for table in KEPT {
        before.push(rows_of(&pool, table, &["version"]).await);
    }
    assert_eq!(before[0].len(), 2, "two plans");
    assert_eq!(before[1].len(), 3, "three exercises");
    let schema_before = tables_and_views(&pool).await;

    schema::setup_schema(&pool).await.expect("to version 19");

    let applied: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM schema_version WHERE version = 19")
        .fetch_one(&pool)
        .await
        .expect("version");
    assert_eq!(applied, 1);
    let versions: Vec<i64> =
        sqlx::query_scalar("SELECT version FROM workout_templates ORDER BY id")
            .fetch_all(&pool)
            .await
            .expect("versions");
    assert_eq!(
        versions,
        vec![1, 1],
        "every plan that existed gets a version"
    );
    for (table, rows) in KEPT.iter().zip(&before) {
        assert_eq!(&rows_of(&pool, table, &["version"]).await, rows, "{table}");
    }
    // Only the definition of the plans table differs.
    let schema_after = tables_and_views(&pool).await;
    let changed: Vec<&String> = schema_after
        .iter()
        .filter(|definition| !schema_before.contains(definition))
        .collect();
    assert_eq!(changed.len(), 1, "{changed:?}");
    assert!(
        changed[0].starts_with("table workout_templates "),
        "{changed:?}"
    );

    // A second start changes nothing.
    schema::setup_schema(&pool).await.expect("again");
    for (table, rows) in KEPT.iter().zip(&before) {
        assert_eq!(
            &rows_of(&pool, table, &["version"]).await,
            rows,
            "{table} after a second start"
        );
    }
    assert_eq!(tables_and_views(&pool).await, schema_after);

    // The app on the updated database: both plans open at version 1, and one
    // is saved from there.
    drop(pool);
    let (_db, app, cookie) = signed_in_app!();
    let listed = read!(app, cookie, "/api/templates");
    assert_eq!(listed.as_array().expect("plans").len(), 2);
    assert_eq!(version_of(&read_plan!(app, cookie, broken)), 1);
    let opened = read_plan!(app, cookie, plain);
    assert_eq!(version_of(&opened), 1);
    assert_eq!(opened["template"]["name"], "Push day");
    assert_eq!(opened["exercises"][0]["notes"], "Touch the chest");
    let (status, saved) = call!(
        app,
        cookie,
        put,
        format!("/api/templates/{plain}"),
        as_saved_again(&opened)
    );
    assert_eq!(status, 200, "{saved}");
    assert_eq!(version_of(&saved), 2);
}
