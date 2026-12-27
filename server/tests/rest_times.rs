//! How long a person rests after an exercise.
//!
//! The rest timer of Today starts by itself when a set is logged. The time it
//! starts at belongs to the exercise and to the person: it is chosen on one
//! device, kept here, and read by every other one. A choice can be made with
//! no connection and arrive later.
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

/// A moment so many minutes ago, on the millisecond as a phone's clock gives it.
fn minutes_ago(minutes: i64) -> DateTime<Utc> {
    (Utc::now() - Duration::minutes(minutes)).trunc_subsecs(3)
}

const REST_TIMES: &str = "/api/exercises/rest-times";

fn choice(name: &str, seconds: i64, at: DateTime<Utc>) -> Value {
    json!({ "exercise_type": name, "rest_seconds": seconds, "chosen_at": at })
}

macro_rules! choose {
    ($app:expr, $cookie:expr, $name:expr, $seconds:expr, $at:expr) => {{
        let (status, body) = call!($app, $cookie, put, REST_TIMES, choice($name, $seconds, $at));
        assert_eq!(status, 200, "rest {} after {}: {body}", $seconds, $name);
        body
    }};
}

/// A second account, signed in.
macro_rules! second_person {
    ($app:expr, $admin:expr) => {{
        let (status, body) = call!(
            $app,
            $admin,
            post,
            "/api/admin/users",
            json!({ "username": "guest", "password": first_password(), "role": "user" })
        );
        assert_eq!(status, 201, "a second account: {body}");
        let id = body["id"].as_i64().expect("the account's id");
        let cookie = sign_in!($app, "guest", first_password(), changed_password());
        (id, cookie)
    }};
}

#[actix_web::test]
async fn a_rest_time_is_kept_for_the_exercise_whatever_its_capitals() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    assert_eq!(read!(app, cookie, REST_TIMES), json!([]));

    let stands = choose!(app, cookie, "Seated row", 120, minutes_ago(9));
    assert_eq!(
        stands,
        json!({ "exercise_key": "seated row", "rest_seconds": 120 })
    );
    // The same exercise, then two others: one apart by a space inside the
    // name, one with a percent sign in it.
    choose!(app, cookie, " SEATED Row ", 45, minutes_ago(8));
    choose!(app, cookie, "Seated  row", 300, minutes_ago(7));
    choose!(app, cookie, "Row 50%25", 0, minutes_ago(6));

    assert_eq!(
        read!(app, cookie, REST_TIMES),
        json!([
            { "exercise_key": "row 50%25", "rest_seconds": 0 },
            { "exercise_key": "seated  row", "rest_seconds": 300 },
            { "exercise_key": "seated row", "rest_seconds": 45 }
        ])
    );
}

/// A phone with no connection sends its choice hours later. The one made last
/// stands, whichever arrives last, and the answer says which one that is.
#[actix_web::test]
async fn a_choice_that_arrives_late_does_not_replace_a_newer_one() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    choose!(app, cookie, "Plank", 60, minutes_ago(10));
    let stands = choose!(app, cookie, "plank", 180, minutes_ago(240));
    assert_eq!(stands["rest_seconds"], 60);
    assert_eq!(read!(app, cookie, REST_TIMES)[0]["rest_seconds"], 60);

    // The same choice sent twice, because its first answer was lost.
    let at = minutes_ago(5);
    choose!(app, cookie, "Plank", 30, at);
    assert_eq!(choose!(app, cookie, "Plank", 30, at)["rest_seconds"], 30);
}

/// A phone whose clock runs ahead cannot make a choice nothing replaces.
#[actix_web::test]
async fn a_choice_from_the_future_counts_as_made_now() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    choose!(app, cookie, "Plank", 60, minutes_ago(-600));
    let stands = choose!(app, cookie, "Plank", 90, minutes_ago(-600));
    assert_eq!(stands["rest_seconds"], 90);
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    let stands = choose!(app, cookie, "Plank", 120, Utc::now());
    assert_eq!(stands["rest_seconds"], 120);
}

#[actix_web::test]
async fn a_rest_time_out_of_bounds_or_without_an_exercise_is_refused() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let long_name = "a".repeat(81);
    for (name, seconds) in [
        ("Plank", -1),
        ("Plank", 3601),
        ("", 60),
        ("  ", 60),
        // The invisible mark pasted text can start with is no name either.
        ("\u{feff}", 60),
        (long_name.as_str(), 60),
    ] {
        let (status, body) = call!(
            app,
            cookie,
            put,
            REST_TIMES,
            choice(name, seconds, Utc::now())
        );
        assert_eq!(status, 400, "{name:?} at {seconds}: {body}");
    }
    assert_eq!(read!(app, cookie, REST_TIMES), json!([]));
}

#[actix_web::test]
async fn a_rest_time_belongs_to_one_account_and_goes_with_it() {
    let _env = ScratchEnv::new();
    let (db, app, admin) = signed_in_app!();
    let (guest_id, guest) = second_person!(app, admin);

    choose!(app, admin, "Plank", 60, minutes_ago(3));
    choose!(app, guest, "Plank", 300, minutes_ago(2));
    assert_eq!(read!(app, admin, REST_TIMES)[0]["rest_seconds"], 60);
    assert_eq!(read!(app, guest, REST_TIMES)[0]["rest_seconds"], 300);

    let signed_out = send!(app, test::TestRequest::get().uri(REST_TIMES));
    assert_eq!(signed_out.status(), 401);

    let deleted = send!(
        app,
        test::TestRequest::delete()
            .uri(&format!("/api/admin/users/{guest_id}"))
            .cookie(admin.clone())
    );
    assert_eq!(deleted.status(), 204);
    let left: Vec<i64> = sqlx::query_scalar("SELECT rest_seconds FROM exercise_rest_times")
        .fetch_all(&db.pool().await)
        .await
        .expect("rows");
    assert_eq!(left, vec![60]);
}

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

async fn definitions(pool: &Pool<Sqlite>) -> Vec<String> {
    sqlx::query_scalar(
        "SELECT type || ' ' || name || ' ' || COALESCE(sql, '') FROM sqlite_master ORDER BY name",
    )
    .fetch_all(pool)
    .await
    .expect("sqlite_master")
}

/// A database of version 19 with a session in it goes to version 20. It gets
/// the empty table of rest times, and nothing else changes.
#[actix_web::test]
async fn version_20_adds_the_rest_times_and_changes_nothing_else() {
    let _env = ScratchEnv::new();
    let pool = scratch_pool().await;
    schema::setup_schema(&pool).await.expect("setup_schema");

    // Back to version 19.
    sqlx::query("DROP TABLE exercise_rest_times")
        .execute(&pool)
        .await
        .expect("drop the table");
    sqlx::query("DELETE FROM schema_version WHERE version >= 20")
        .execute(&pool)
        .await
        .expect("remove the version 20 marker");
    let user_id: i64 = sqlx::query_scalar("SELECT id FROM users ORDER BY id ASC LIMIT 1")
        .fetch_one(&pool)
        .await
        .expect("user id");
    let start = "2026-05-04T17:00:00.250+00:00";
    let end = "2026-05-04T17:48:00+00:00";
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
    let exercise: i64 = sqlx::query_scalar(
        r#"
        INSERT INTO exercises (user_id, workout_id, exercise_type, start_time, end_time)
        VALUES (?, ?, 'Bench Press', ?, ?)
        RETURNING id
        "#,
    )
    .bind(user_id)
    .bind(session)
    .bind(start)
    .bind(end)
    .fetch_one(&pool)
    .await
    .expect("insert exercise");
    sqlx::query("INSERT INTO sets (user_id, exercise_id, reps, weight) VALUES (?, ?, 5, 60.0)")
        .bind(user_id)
        .bind(exercise)
        .execute(&pool)
        .await
        .expect("insert set");

    const KEPT: [&str; 4] = ["workouts", "exercises", "sets", "users"];
    let mut before = Vec::new();
    for table in KEPT {
        before.push(rows_of(&pool, table).await);
    }
    let defined_before = definitions(&pool).await;

    schema::setup_schema(&pool).await.expect("to version 20");

    let applied: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM schema_version WHERE version = 20")
        .fetch_one(&pool)
        .await
        .expect("version");
    assert_eq!(applied, 1);
    assert_eq!(
        rows_of(&pool, "exercise_rest_times").await,
        Vec::<String>::new()
    );
    for (table, rows) in KEPT.iter().zip(&before) {
        assert_eq!(&rows_of(&pool, table).await, rows, "{table}");
    }
    let added: Vec<String> = definitions(&pool)
        .await
        .into_iter()
        .filter(|definition| !defined_before.contains(definition))
        .collect();
    assert_eq!(
        definitions(&pool).await.len(),
        defined_before.len() + added.len()
    );
    assert!(
        !added.is_empty()
            && added
                .iter()
                .all(|definition| definition.contains("exercise_rest_times")),
        "{added:?}"
    );

    // A second start changes nothing.
    schema::setup_schema(&pool).await.expect("again");
    for (table, rows) in KEPT.iter().zip(&before) {
        assert_eq!(&rows_of(&pool, table).await, rows, "{table}, again");
    }
}

#[actix_web::test]
async fn version_21_adds_exercise_aliases() {
    let _env = ScratchEnv::new();
    let pool = scratch_pool().await;
    schema::setup_schema(&pool).await.unwrap();
    sqlx::raw_sql(
        "DROP TABLE IF EXISTS exercise_aliases; DELETE FROM schema_version WHERE version >= 21",
    )
    .execute(&pool)
    .await
    .unwrap();
    schema::setup_schema(&pool).await.unwrap();
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM exercise_aliases")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 0);
}

#[actix_web::test]
async fn change_exercise_names() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();
    let pool = db.pool().await;
    for (i, (name, weight)) in [("Row", 20.), ("Pull", 30.), ("Row", 40.), ("Pull", 40.)]
        .into_iter()
        .enumerate()
    {
        let start = minutes_ago(100 - i as i64 * 20);
        let end = start + Duration::minutes(10);
        let session:i64=sqlx::query_scalar("INSERT INTO workouts(user_id,date,start_time,end_time,last_activity_time) VALUES(1,?,?,?,?) RETURNING id").bind(start).bind(start).bind(end).bind(end).fetch_one(&pool).await.unwrap();
        let id:i64=sqlx::query_scalar("INSERT INTO exercises(user_id,workout_id,exercise_type,start_time,end_time) VALUES(1,?,?,?,?) RETURNING id").bind(session).bind(name).bind(start).bind(end).fetch_one(&pool).await.unwrap();
        sqlx::query("INSERT INTO sets(user_id,exercise_id,reps,weight) VALUES(1,?,5,?)")
            .bind(id)
            .bind(weight)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO exercise_settings(user_id,exercise_id,setting_key,setting_value) VALUES(1,?,'Seat','3')").bind(id).execute(&pool).await.unwrap();
    }
    let rename = "/api/exercises/rename";
    let merge = "/api/exercises/merge";
    let pair = json!({"from":"Row","to":"Pull"});
    choose!(app, cookie, "Row", 60, minutes_ago(3));
    choose!(app, cookie, "Pull", 120, minutes_ago(2));
    let plan =
        json!({"name":"Pair","exercises":[{"exercise_type":"Row"},{"exercise_type":"Pull"}]});
    assert_eq!(call!(app, cookie, post, "/api/templates", plan).0, 201);
    let preview = read!(app, cookie, "/api/exercises/directory");
    assert_eq!(preview[1]["sessions"], 2);
    assert_eq!(preview[1]["plans"], 1);
    assert_eq!(call!(app, cookie, post, rename, &pair).0, 409);
    assert_eq!(
        call!(
            app,
            cookie,
            post,
            rename,
            json!({"from":"Row","to":" ROW "})
        )
        .0,
        200
    );
    let pair = json!({"from":"Row","to":"Pull","sessions":preview[1]["sessions"],"joining":preview[0]["sessions"],"plans":preview[1]["plans"]});
    let mut before = vec![];
    for table in [
        "exercises",
        "sets",
        "exercise_settings",
        "workout_templates",
        "workout_template_exercises",
        "exercise_rest_times",
    ] {
        before.push((table, rows_of(&pool, table).await));
    }
    sqlx::raw_sql("CREATE TRIGGER fail_merge BEFORE INSERT ON exercise_aliases BEGIN SELECT RAISE(ABORT,'rollback'); END;").execute(&pool).await.unwrap();
    assert_eq!(call!(app, cookie, post, merge, &pair).0, 500);
    assert_eq!(db.exercise_names(1).await.unwrap().len(), 2);
    for (table, rows) in before {
        assert_eq!(rows_of(&pool, table).await, rows);
    }
    sqlx::query("DROP TRIGGER fail_merge")
        .execute(&pool)
        .await
        .unwrap();
    let (status, result) = call!(app, cookie, post, merge, &pair);
    assert_eq!(status, 200);
    assert_eq!(result["sessions"], 2);
    let page = read!(app, cookie, "/api/exercises/page?name=Pull");
    assert_eq!(page["sessions"], 4);
    assert_eq!(page["history"].as_array().unwrap().len(), 4);
    assert_eq!(page["streak"], 2);
    assert_eq!(page["best"]["weight"], 40.0);
    assert_eq!(page["trend"]["direction"], "up");
    assert_eq!(result["plans"], preview[1]["plans"]);
    assert_eq!(db.plans_with_exercise(1, "Row").await.unwrap(), 0);
    let lines: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM workout_template_exercises WHERE exercise_type='Pull'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(lines, 2);
    let _ = call!(app, cookie, put, REST_TIMES, choice("Row", 30, Utc::now()));
    assert_eq!(
        read!(app, cookie, REST_TIMES),
        json!([{"exercise_key":"pull","rest_seconds":120}])
    );
    assert_eq!(db.exercise_names(1).await.unwrap(), vec!["Pull"]);
}

#[actix_web::test]
async fn change_exercise_name_preserves_accounts_and_delayed_writes() {
    let _env = ScratchEnv::new();
    let (db, app, admin) = signed_in_app!();
    let (guest_id, guest) = second_person!(app, admin);
    let pool = db.pool().await;
    let start = minutes_ago(20);
    for user in [1, guest_id] {
        let id:i64=sqlx::query_scalar("INSERT INTO workouts(user_id,date,start_time,end_time,last_activity_time) VALUES(?,?,?,?,?) RETURNING id").bind(user).bind(start).bind(start).bind(start).bind(start).fetch_one(&pool).await.unwrap();
        let cookie = if user == 1 {
            admin.clone()
        } else {
            guest.clone()
        };
        let exercise = json!({"exercise_type":"Lift","start_time":start,"settings":[{"key":"Seat","value":"3"}]});
        assert_eq!(
            call!(
                app,
                cookie,
                post,
                format!("/api/workouts/{id}/exercises"),
                &exercise
            )
            .0,
            201
        );
        let plan = json!({"name":"Day","exercises":[{"exercise_type":"Lift","settings":[{"key":"Seat","value":"3"}]}]});
        assert_eq!(call!(app, cookie, post, "/api/templates", &plan).0, 201);
        choose!(app, cookie, "Lift", 60, start);
    }
    let rename = "/api/exercises/rename";
    let directory = "/api/exercises/directory";
    let before = read!(app, guest, directory);
    let (status, result) = call!(
        app,
        admin,
        post,
        rename,
        json!({"from":"lift","to":"Press"})
    );
    assert_eq!(status, 200);
    assert_eq!(result, before[0]);
    assert_eq!(read!(app, admin, directory)[0]["name"], "Press");
    assert_eq!(read!(app, admin, REST_TIMES)[0]["exercise_key"], "press");
    assert_eq!(read!(app, guest, REST_TIMES)[0]["exercise_key"], "lift");
    assert_eq!(read!(app, guest, directory), before);
    assert_eq!(
        call!(
            app,
            guest,
            post,
            rename,
            json!({"from":"Press","to":"Other"})
        )
        .0,
        404
    );
    assert_eq!(
        call!(
            app,
            guest,
            post,
            "/api/exercises/merge",
            json!({"from":"Lift","to":"Press"})
        )
        .0,
        404
    );
    let delayed = json!({"exercise_type":"Lift","start_time":minutes_ago(10)});
    assert_eq!(
        call!(app, admin, post, "/api/workouts/1/exercises", delayed).0,
        201
    );
    assert_eq!(db.exercise_names(1).await.unwrap(), vec!["Press"]);
    assert_eq!(db.exercise_names(guest_id).await.unwrap(), vec!["Lift"]);
    let draft = json!({"name":"New day","version":2,"exercises":[{"exercise_type":"Lift"}]});
    for _ in 0..2 {
        assert_eq!(call!(app, admin, put, "/api/templates/1", &draft).0, 200);
    }
    for (user, name) in [(1, "Press"), (guest_id, "Lift")] {
        let kept:i64=sqlx::query_scalar("SELECT COUNT(*) FROM exercises e JOIN exercise_settings s ON e.id=s.exercise_id WHERE e.user_id=? AND e.exercise_type=? AND s.setting_value='3'").bind(user).bind(name).fetch_one(&pool).await.unwrap();
        assert_eq!(kept, 1);
        assert_eq!(db.plans_with_exercise(user, name).await.unwrap(), 1);
    }
}
