//! Reads a session and writes what `session_activity.rs` decides: where its
//! last activity and its end go when something is logged in it, and when it is
//! ended by hand. No other code moves a session's times because of
//! something logged or of "End session". The others that write them state
//! them: a session that is created, an edit of the times
//! (`update_workout_times`), the auto-close and the migrations.
//!
//! Every function works on the caller's connection, so that what was logged and
//! what it does to the session are one transaction.

use crate::errors::AppError;
use crate::session_activity::{self, EndAfter, HandEnd, Limit, SessionTimes};
use crate::session_rules::{inactivity_limit_minutes, inactivity_limit_or_default, instant_of};
use chrono::{DateTime, Utc};
use log::error;
use sqlx::{Row, SqliteConnection};

/// A session of the workout log (not a sign-in) and its times.
pub(crate) struct Session {
    pub id: i64,
    pub times: SessionTimes,
}

fn current_limit() -> Limit {
    Limit {
        length: inactivity_limit_or_default(),
        auto_close_runs: inactivity_limit_minutes() > 0,
    }
}

pub(super) fn can_resume(times: SessionTimes, another_runs: bool) -> bool {
    if !times.auto_closed || !times.counts {
        return false;
    }
    let now = Utc::now();
    session_activity::when_logged(&times, &[now], now, current_limit(), another_runs)
        .is_some_and(|change| matches!(change.end, EndAfter::Runs))
}

fn failed(what: &'static str) -> impl Fn(sqlx::Error) -> AppError {
    move |e| {
        error!(target: "database", "Failed to {}: {}", what, e);
        AppError::DatabaseError(e)
    }
}

const SESSION: &str = r#"
    SELECT
        w.id,
        w.start_time,
        w.end_time,
        w.last_activity_time,
        f.closed_by_app AS auto_closed,
        f.running,
        f.counts
    FROM workouts w
    JOIN workout_facts f ON f.workout_id = w.id
"#;

fn session_from(row: sqlx::sqlite::SqliteRow) -> Session {
    Session {
        id: row.get("id"),
        times: SessionTimes {
            start: row.get("start_time"),
            end: row.get("end_time"),
            last_activity: row.get("last_activity_time"),
            auto_closed: row.get("auto_closed"),
            running: row.get("running"),
            counts: row.get("counts"),
        },
    }
}

pub(crate) async fn session(
    conn: &mut SqliteConnection,
    user_id: i64,
    workout_id: i64,
) -> Result<Option<Session>, AppError> {
    let row = sqlx::query(&format!("{SESSION} WHERE w.id = ? AND w.user_id = ?"))
        .bind(workout_id)
        .bind(user_id)
        .fetch_optional(conn)
        .await
        .map_err(failed("read a session's times"))?;
    Ok(row.map(session_from))
}

/// The session an exercise belongs to.
pub(crate) async fn session_of_exercise(
    conn: &mut SqliteConnection,
    user_id: i64,
    exercise_id: i64,
) -> Result<Option<Session>, AppError> {
    let row = sqlx::query(&format!(
        "{SESSION} WHERE w.user_id = ?1 \
         AND w.id = (SELECT workout_id FROM exercises WHERE id = ?2 AND user_id = ?1)"
    ))
    .bind(user_id)
    .bind(exercise_id)
    .fetch_optional(conn)
    .await
    .map_err(failed("read the session of an exercise"))?;
    Ok(row.map(session_from))
}

/// Something was logged in the session: a set, or an exercise that was added.
/// Call it after the write, on the same transaction. It weighs the time of
/// everything logged in the session, and moves the last activity and the end
/// as `session_activity::when_logged` says.
pub(crate) async fn something_logged(
    conn: &mut SqliteConnection,
    user_id: i64,
    session: &Session,
    now: DateTime<Utc>,
) -> Result<(), AppError> {
    let texts: Vec<Option<String>> = sqlx::query_scalar(
        r#"
        SELECT start_time FROM exercises WHERE workout_id = ?1
        UNION ALL
        SELECT s.logged_at
        FROM sets s
        JOIN exercises e ON e.id = s.exercise_id
        WHERE e.workout_id = ?1 AND s.logged_at IS NOT NULL
        "#,
    )
    .bind(session.id)
    .fetch_all(&mut *conn)
    .await
    .map_err(failed("read what was logged in a session"))?;
    let logged: Vec<DateTime<Utc>> = texts
        .iter()
        .flatten()
        .filter_map(|text| instant_of(text))
        .collect();

    let another_runs = if session.times.auto_closed {
        let count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM workout_facts WHERE user_id = ? AND running = 1 AND workout_id <> ?",
        )
        .bind(user_id)
        .bind(session.id)
        .fetch_one(&mut *conn)
        .await
        .map_err(failed("look for another running session"))?;
        count > 0
    } else {
        false
    };

    let limit = current_limit();
    let Some(moved) =
        session_activity::when_logged(&session.times, &logged, now, limit, another_runs)
    else {
        return Ok(());
    };

    let last = moved.last_activity;
    // A time is bound, or copied from another of these columns. Running is
    // "ends when it started, and the app did not close it".
    let query = match moved.end {
        EndAfter::Stays => {
            sqlx::query("UPDATE workouts SET last_activity_time = ? WHERE id = ?").bind(last)
        }
        EndAfter::Follows => {
            sqlx::query("UPDATE workouts SET last_activity_time = ?, end_time = ? WHERE id = ?")
                .bind(last)
                .bind(last)
        }
        EndAfter::Runs => sqlx::query(
            "UPDATE workouts SET last_activity_time = ?, end_time = start_time, auto_closed_at = NULL WHERE id = ?",
        )
        .bind(last),
    };
    query
        .bind(session.id)
        .execute(conn)
        .await
        .map_err(failed("move a session's last activity"))?;
    Ok(())
}

/// "End session", from the app or from the agent door: stores the notes and the
/// feedback, ends the session as `session_activity::hand_end` says, and returns
/// what it said.
pub(crate) async fn end_by_hand(
    conn: &mut SqliteConnection,
    session: &Session,
    given_end: DateTime<Utc>,
    notes: Option<String>,
    feedback: Option<String>,
    now: DateTime<Utc>,
) -> Result<HandEnd, AppError> {
    let decision =
        session_activity::hand_end(&session.times, given_end, inactivity_limit_or_default());
    let query = match decision {
        HandEnd::AtGiven => sqlx::query(
            "UPDATE workouts SET closed_by_app = FALSE, notes = ?, feedback = ?, end_time = ?, auto_closed_at = NULL WHERE id = ?",
        )
        .bind(notes)
        .bind(feedback)
        .bind(given_end),
        // The end is a copy of the last activity or of the start, as the
        // auto-close writes it.
        HandEnd::AtLastLogged => sqlx::query(
            r#"
            UPDATE workouts
            SET closed_by_app = FALSE, notes = ?,
                feedback = ?,
                end_time = CASE
                    WHEN last_activity_time > start_time THEN last_activity_time
                    ELSE start_time
                END,
                auto_closed_at = COALESCE(auto_closed_at, ?)
            WHERE id = ?
            "#,
        )
        .bind(notes)
        .bind(feedback)
        .bind(now),
        HandEnd::Kept => {
            sqlx::query("UPDATE workouts SET closed_by_app = FALSE, notes = ?, feedback = ? WHERE id = ?")
                .bind(notes)
                .bind(feedback)
        }
    };
    query
        .bind(session.id)
        .execute(conn)
        .await
        .map_err(failed("end a session"))?;
    Ok(decision)
}
