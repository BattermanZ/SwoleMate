//! Schema version 16: the sessions the app closed by itself end at their last
//! activity, every time of the sessions table has one text format, and the view
//! `workout_facts` says which sessions run and which count.
//!
//! Each test takes a database of version 15 to version 16 with invented rows.

use sqlx::sqlite::SqlitePoolOptions;
use sqlx::{Pool, Row, Sqlite};
use std::sync::Mutex;
use swolemate_server::schema;
use tempfile::TempDir;

static ENV_LOCK: Mutex<()> = Mutex::new(());

/// A scratch folder as the working directory, because the migration backs the
/// database up next to it. One test at a time: the working directory and the
/// environment belong to the whole process.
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
        std::fs::create_dir_all(temp_dir.path().join("database")).expect("database dir");
        std::fs::File::create(temp_dir.path().join("database").join("swolemate.db"))
            .expect("create db file");
        std::env::set_current_dir(temp_dir.path()).expect("set_current_dir");
        std::env::set_var("DATABASE_URL", "sqlite:database/swolemate.db");
        std::env::set_var("APP_ENV", "test");
        // The first setup creates the admin account. Its password is put together
        // here and used nowhere.
        std::env::set_var("BOOTSTRAP_ADMIN_USERNAME", "admin");
        std::env::set_var(
            "BOOTSTRAP_ADMIN_PASSWORD",
            ["only", "for", "this", "scratch", "database"].join("-"),
        );
        Self {
            prev_dir,
            _temp_dir: temp_dir,
            _lock: lock,
        }
    }
}

impl Drop for ScratchEnv {
    fn drop(&mut self) {
        let _ = std::env::set_current_dir(&self.prev_dir);
    }
}

/// A database as version 15 left it: the tables of today, no version 16 marker
/// and no view.
async fn version_15_database() -> (Pool<Sqlite>, i64) {
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite:database/swolemate.db")
        .await
        .expect("connect sqlite");
    schema::setup_schema(&pool).await.expect("setup_schema");

    sqlx::query("DELETE FROM schema_version WHERE version >= 16")
        .execute(&pool)
        .await
        .expect("remove the version 16 marker");
    sqlx::query("DROP VIEW IF EXISTS workout_facts")
        .execute(&pool)
        .await
        .expect("drop the view");

    let user_id: i64 = sqlx::query_scalar("SELECT id FROM users ORDER BY id ASC LIMIT 1")
        .fetch_one(&pool)
        .await
        .expect("default user id");
    (pool, user_id)
}

struct SessionRow<'a> {
    start: &'a str,
    end: &'a str,
    last_activity: Option<&'a str>,
    auto_closed_at: Option<&'a str>,
}

async fn insert_session(pool: &Pool<Sqlite>, user_id: i64, row: SessionRow<'_>) -> i64 {
    sqlx::query(
        r#"
        INSERT INTO workouts (user_id, date, start_time, end_time, last_activity_time, auto_closed_at)
        VALUES (?, ?, ?, ?, ?, ?)
        RETURNING id
        "#,
    )
    .bind(user_id)
    .bind(row.start)
    .bind(row.start)
    .bind(row.end)
    .bind(row.last_activity)
    .bind(row.auto_closed_at)
    .fetch_one(pool)
    .await
    .expect("insert session")
    .get("id")
}

async fn insert_exercise(
    pool: &Pool<Sqlite>,
    user_id: i64,
    workout_id: i64,
    start: &str,
    end: &str,
) {
    sqlx::query(
        r#"
        INSERT INTO exercises (user_id, workout_id, exercise_type, start_time, end_time)
        VALUES (?, ?, 'Squat', ?, ?)
        "#,
    )
    .bind(user_id)
    .bind(workout_id)
    .bind(start)
    .bind(end)
    .execute(pool)
    .await
    .expect("insert exercise");
}

/// The five time columns of one session, as the text the database holds.
async fn stored_times(pool: &Pool<Sqlite>, id: i64) -> [Option<String>; 5] {
    let row = sqlx::query(
        "SELECT date, start_time, end_time, last_activity_time, auto_closed_at FROM workouts WHERE id = ?",
    )
    .bind(id)
    .fetch_one(pool)
    .await
    .expect("session row");
    [
        row.get("date"),
        row.get("start_time"),
        row.get("end_time"),
        row.get("last_activity_time"),
        row.get("auto_closed_at"),
    ]
}

async fn stored_end(pool: &Pool<Sqlite>, id: i64) -> String {
    stored_times(pool, id).await[2].clone().expect("end_time")
}

/// (running, counts, duration_minutes) as the view reports them.
async fn facts(pool: &Pool<Sqlite>, id: i64) -> (bool, bool, Option<i64>) {
    let row = sqlx::query(
        "SELECT running, counts, duration_minutes FROM workout_facts WHERE workout_id = ?",
    )
    .bind(id)
    .fetch_one(pool)
    .await
    .expect("facts row");
    (
        row.get::<i64, _>("running") != 0,
        row.get::<i64, _>("counts") != 0,
        row.get("duration_minutes"),
    )
}

const CLOSED_AT: &str = "2026-05-20T03:00:00.123456789+00:00";

#[actix_web::test]
async fn version_16_ends_auto_closed_sessions_at_their_last_activity() {
    let _env = ScratchEnv::new();
    let (pool, user) = version_15_database().await;

    // Closed 30 minutes after the last activity, the end written by SQLite's
    // datetime(): no "T", no offset, no fraction.
    let ordinary = insert_session(
        &pool,
        user,
        SessionRow {
            start: "2026-05-04T17:00:00.000+00:00",
            end: "2026-05-04 18:11:12",
            last_activity: Some("2026-05-04T17:41:12.345678901+00:00"),
            auto_closed_at: Some(CLOSED_AT),
        },
    )
    .await;
    // The old end fell on the next day, the one case Progress still counted.
    let over_midnight = insert_session(
        &pool,
        user,
        SessionRow {
            start: "2026-05-07T23:50:00.000+00:00",
            end: "2026-05-08 00:40:00",
            last_activity: Some("2026-05-08T00:10:00.500+00:00"),
            auto_closed_at: Some(CLOSED_AT),
        },
    )
    .await;
    // Nothing logged: the last activity is the start.
    let nothing_logged = insert_session(
        &pool,
        user,
        SessionRow {
            start: "2026-05-05T17:00:00.000+00:00",
            end: "2026-05-05 17:30:00",
            last_activity: Some("2026-05-05T17:00:00.000+00:00"),
            auto_closed_at: Some(CLOSED_AT),
        },
    )
    .await;
    // Something touched the session weeks after it was closed, so the stored last
    // activity is no longer what the end was made from: the old end less the
    // 30 minutes is the earlier of the two.
    let touched_later = insert_session(
        &pool,
        user,
        SessionRow {
            start: "2026-05-06T17:00:00.000+00:00",
            end: "2026-05-06 17:50:00",
            last_activity: Some("2026-06-01T09:00:00.000+00:00"),
            auto_closed_at: Some(CLOSED_AT),
        },
    )
    .await;
    // The last activity lies before the start: the session cannot end before it began.
    let activity_before_start = insert_session(
        &pool,
        user,
        SessionRow {
            start: "2026-06-10T17:00:00.000+00:00",
            end: "2026-06-10 17:26:00",
            last_activity: Some("2026-06-10T16:56:00.000+00:00"),
            auto_closed_at: Some(CLOSED_AT),
        },
    )
    .await;
    // Older than the last-activity time: version 7 filled it with the start, yet
    // the session holds exercises, and the last of them ended at 17:39:40.
    let before_last_activity_existed = insert_session(
        &pool,
        user,
        SessionRow {
            start: "2025-09-01T17:00:00+00:00",
            end: "2025-09-01 17:30:00",
            last_activity: Some("2025-09-01T17:00:00+00:00"),
            auto_closed_at: Some(CLOSED_AT),
        },
    )
    .await;
    insert_exercise(
        &pool,
        user,
        before_last_activity_existed,
        "2025-09-01T17:02:00.000+00:00",
        "2025-09-01T17:20:00.000+00:00",
    )
    .await;
    insert_exercise(
        &pool,
        user,
        before_last_activity_existed,
        "2025-09-01T17:21:00.000+00:00",
        "2025-09-01T17:39:40.000+00:00",
    )
    .await;

    // Sessions the app did not close: one ended by hand, one still running.
    let ended_by_hand = insert_session(
        &pool,
        user,
        SessionRow {
            start: "2026-05-09T10:00:00.000+00:00",
            end: "2026-05-09T10:45:00.000+00:00",
            last_activity: Some("2026-05-09T10:45:00.000+00:00"),
            auto_closed_at: None,
        },
    )
    .await;
    let running = insert_session(
        &pool,
        user,
        SessionRow {
            start: "2026-05-10T10:00:00.000+00:00",
            end: "2026-05-10T10:00:00.000+00:00",
            last_activity: Some("2026-05-10T10:05:00.123456789+00:00"),
            auto_closed_at: None,
        },
    )
    .await;
    let ended_before = stored_times(&pool, ended_by_hand).await;
    let running_before = stored_times(&pool, running).await;

    schema::setup_schema(&pool)
        .await
        .expect("setup_schema applies version 16");

    assert_eq!(
        stored_end(&pool, ordinary).await,
        "2026-05-04T17:41:12.345678901+00:00"
    );
    assert_eq!(
        stored_end(&pool, over_midnight).await,
        "2026-05-08T00:10:00.500+00:00"
    );
    assert_eq!(
        stored_end(&pool, nothing_logged).await,
        "2026-05-05T17:00:00.000+00:00"
    );
    assert_eq!(
        stored_end(&pool, touched_later).await,
        "2026-05-06T17:20:00+00:00"
    );
    assert_eq!(
        stored_end(&pool, activity_before_start).await,
        "2026-06-10T17:00:00.000+00:00"
    );
    assert_eq!(
        stored_end(&pool, before_last_activity_existed).await,
        "2025-09-01T17:39:40.000+00:00"
    );

    // Still marked as closed by the app, with the mark untouched.
    for id in [
        ordinary,
        over_midnight,
        nothing_logged,
        touched_later,
        activity_before_start,
        before_last_activity_existed,
    ] {
        assert_eq!(
            stored_times(&pool, id).await[4].as_deref(),
            Some(CLOSED_AT),
            "session {id}"
        );
    }

    // No other session's times moved.
    assert_eq!(stored_times(&pool, ended_by_hand).await, ended_before);
    assert_eq!(stored_times(&pool, running).await, running_before);

    // One text format in every time column of the sessions.
    let rows = sqlx::query(
        "SELECT id, date, start_time, end_time, last_activity_time, auto_closed_at FROM workouts",
    )
    .fetch_all(&pool)
    .await
    .expect("all sessions");
    assert_eq!(rows.len(), 8);
    for row in rows {
        let id: i64 = row.get("id");
        for column in [
            "date",
            "start_time",
            "end_time",
            "last_activity_time",
            "auto_closed_at",
        ] {
            let Some(value) = row.get::<Option<String>, _>(column) else {
                continue;
            };
            assert!(
                value.len() >= 25
                    && value.as_bytes()[10] == b'T'
                    && value.ends_with("+00:00")
                    && chrono::DateTime::parse_from_rfc3339(&value).is_ok(),
                "session {id}, {column}: {value}"
            );
        }
    }

    // What the view says of them.
    assert_eq!(facts(&pool, ordinary).await, (false, true, Some(41)));
    assert_eq!(facts(&pool, over_midnight).await, (false, true, Some(20)));
    assert_eq!(facts(&pool, nothing_logged).await, (false, false, None));
    assert_eq!(facts(&pool, touched_later).await, (false, true, Some(20)));
    assert_eq!(
        facts(&pool, activity_before_start).await,
        (false, false, None)
    );
    assert_eq!(
        facts(&pool, before_last_activity_existed).await,
        (false, true, Some(40))
    );
    assert_eq!(facts(&pool, ended_by_hand).await, (false, true, Some(45)));
    assert_eq!(facts(&pool, running).await, (true, false, None));
}

#[actix_web::test]
async fn version_16_rewrites_a_stray_time_without_moving_it() {
    let _env = ScratchEnv::new();
    let (pool, user) = version_15_database().await;

    // Ended by hand, its times written with "Z" and with another offset.
    let stray = insert_session(
        &pool,
        user,
        SessionRow {
            start: "2026-07-01T10:00:00Z",
            end: "2026-07-01T12:45:40.250+02:00",
            last_activity: None,
            auto_closed_at: None,
        },
    )
    .await;

    schema::setup_schema(&pool)
        .await
        .expect("setup_schema applies version 16");

    assert_eq!(
        stored_times(&pool, stray).await,
        [
            Some("2026-07-01T10:00:00.000+00:00".to_string()),
            Some("2026-07-01T10:00:00.000+00:00".to_string()),
            Some("2026-07-01T10:45:40.250+00:00".to_string()),
            None,
            None,
        ]
    );
    assert_eq!(facts(&pool, stray).await, (false, true, Some(46)));
}

#[actix_web::test]
async fn version_16_refuses_a_time_it_cannot_read_and_changes_nothing() {
    let _env = ScratchEnv::new();
    let (pool, user) = version_15_database().await;

    let auto_closed = insert_session(
        &pool,
        user,
        SessionRow {
            start: "2026-05-04T17:00:00.000+00:00",
            end: "2026-05-04 18:11:12",
            last_activity: Some("2026-05-04T17:41:12.000+00:00"),
            auto_closed_at: Some(CLOSED_AT),
        },
    )
    .await;
    insert_session(
        &pool,
        user,
        SessionRow {
            start: "2026-05-09T10:00:00.000+00:00",
            end: "the ninth of May",
            last_activity: None,
            auto_closed_at: None,
        },
    )
    .await;

    let err = schema::setup_schema(&pool)
        .await
        .expect_err("version 16 must refuse an unreadable time");
    assert!(
        err.to_string().contains("1 time value"),
        "the error says how many values are wrong: {err}"
    );

    // Nothing was applied: no marker, and the auto-closed session is as it was.
    let applied: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM schema_version WHERE version = 16")
        .fetch_one(&pool)
        .await
        .expect("count marker");
    assert_eq!(applied, 0);
    assert_eq!(stored_end(&pool, auto_closed).await, "2026-05-04 18:11:12");
}
