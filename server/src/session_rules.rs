//! The rules every figure about a session rests on, and schema version 16, which
//! puts them in the database.
//!
//! **One text format for a time.** A time of the sessions table is RFC 3339 with
//! `T`, the offset `+00:00` and an optional fraction of a second, as in
//! `2026-05-04T17:41:12.345+00:00`. sqlx writes a `DateTime<Utc>` that way.
//! Inside that format the order of the text is the order of the instants, and
//! the queries compare these columns as text.
//!
//! **One definition of "running" and of "counts".** The view `workout_facts`
//! has one row per session:
//!
//! - `running`: the end is not after the start, and the app did not close the
//!   session itself. A session closed with nothing logged ends when it started,
//!   and must not look like it is running again.
//! - `counts`: the session has ended with a length above zero. Only these enter
//!   a session count or an average length.
//! - `duration_minutes`: whole minutes, empty unless the session counts.
//!
//! Every query that asks one of the two questions reads the view, and the
//! sessions the API returns carry the three values, so that the client and the
//! agent door do not work them out a second time.

use crate::backup;
use chrono::{DateTime, Duration, NaiveDateTime, SecondsFormat, Utc};
use sqlx::{Pool, Row, Sqlite, SqliteConnection};

pub const WORKOUT_FACTS_VIEW: &str = r#"
CREATE VIEW workout_facts AS
SELECT
    id AS workout_id,
    user_id,
    (end_time <= start_time AND auto_closed_at IS NULL) AS running,
    (end_time > start_time) AS counts,
    CASE
        WHEN end_time > start_time
            THEN CAST(ROUND((julianday(end_time) - julianday(start_time)) * 24 * 60) AS INTEGER)
    END AS duration_minutes
FROM workouts
"#;

/// The inactivity limit the auto-close ran with before version 16. Every
/// auto-closed session of the data of 24 December 2026 ended 30 minutes after
/// its last activity.
const OLD_INACTIVITY_LIMIT_MINUTES: i64 = 30;

/// The time columns of the sessions table.
const TIME_COLUMNS: [&str; 5] = [
    "date",
    "start_time",
    "end_time",
    "last_activity_time",
    "auto_closed_at",
];

/// SQL that is true when `column` holds a time in the common format.
fn is_common_format(column: &str) -> String {
    const DATE_TIME: &str =
        "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]";
    format!(
        "({column} GLOB '{DATE_TIME}+00:00' \
         OR ({column} GLOB '{DATE_TIME}.[0-9]*+00:00' \
             AND substr({column}, 21, length({column}) - 26) NOT GLOB '*[^0-9]*'))"
    )
}

fn in_common_format(at: DateTime<Utc>) -> String {
    at.to_rfc3339_opts(SecondsFormat::AutoSi, false)
}

/// The stored text when it is already in the common format, else the instant
/// written in it.
fn text_in_common_format(text: &str, at: DateTime<Utc>) -> String {
    let common = text.as_bytes().get(10) == Some(&b'T')
        && text.ends_with("+00:00")
        && DateTime::parse_from_rfc3339(text).is_ok();
    if common {
        text.to_string()
    } else {
        in_common_format(at)
    }
}

/// Reads a stored time: the common format, or the `YYYY-MM-DD HH:MM:SS` in UTC
/// that SQLite's `datetime()` writes.
fn read_time(text: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(text)
        .map(|at| at.with_timezone(&Utc))
        .or_else(|_| {
            NaiveDateTime::parse_from_str(text, "%Y-%m-%d %H:%M:%S").map(|at| at.and_utc())
        })
        .ok()
}

/// Where a session the app closed before version 16 really ended.
///
/// The old auto-close wrote the last activity plus the inactivity limit, cut to
/// the second. So the end is the stored last activity, unless something moved
/// that time after the session was closed: then it is the old end less the
/// limit. A session from before the last-activity time existed has its start
/// there, and ends at its latest exercise instead. No session ends before it
/// starts.
///
/// Each time is given as the stored text and its instant, and the text of the
/// one chosen is returned, so that the end is that same text.
fn corrected_end(
    start: (&str, DateTime<Utc>),
    old_end: DateTime<Utc>,
    last_activity: Option<(&str, DateTime<Utc>)>,
    latest_exercise: Option<(&str, DateTime<Utc>)>,
) -> String {
    let old_end_less_limit = old_end - Duration::minutes(OLD_INACTIVITY_LIMIT_MINUTES);
    let (text, at) = match last_activity {
        // Within the second the old end was cut to: the stored value is the one.
        Some((text, at)) if at < old_end_less_limit + Duration::seconds(1) => {
            (text.to_string(), at)
        }
        _ => (in_common_format(old_end_less_limit), old_end_less_limit),
    };
    if at > start.1 {
        return text;
    }
    match latest_exercise {
        Some((text, at)) if at > start.1 => text.to_string(),
        _ => start.0.to_string(),
    }
}

/// Schema version 16. In one transaction: every time of the sessions table gets
/// the common format, the sessions the app closed by itself end at their last
/// activity, and the view is created. It fails, and changes nothing, when a
/// time cannot be read.
pub async fn migrate_session_times(pool: &Pool<Sqlite>) -> Result<(), sqlx::Error> {
    let session_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workouts")
        .fetch_one(pool)
        .await?;
    if session_count > 0 {
        backup::create_backup(backup::BackupType::Auto)
            .await
            .map_err(|e| sqlx::Error::Protocol(format!("Failed to create backup: {}", e)))?;
    }

    let mut tx = pool.begin().await?;

    rewrite_stray_times(&mut tx).await?;
    let corrected = correct_auto_closed_ends(&mut tx).await?;

    let not_common = TIME_COLUMNS
        .iter()
        .map(|column| {
            format!(
                "SUM({column} IS NOT NULL AND NOT {})",
                is_common_format(column)
            )
        })
        .collect::<Vec<_>>()
        .join(" + ");
    let wrong: i64 = sqlx::query_scalar(&format!("SELECT COALESCE({not_common}, 0) FROM workouts"))
        .fetch_one(&mut *tx)
        .await?;
    if wrong > 0 {
        return Err(sqlx::Error::Protocol(format!(
            "schema v16: {wrong} time value{} of the sessions table {} not in the common format \
             (RFC 3339 with T and +00:00) and cannot be read",
            if wrong == 1 { "" } else { "s" },
            if wrong == 1 { "is" } else { "are" },
        )));
    }

    sqlx::query("DROP VIEW IF EXISTS workout_facts")
        .execute(&mut *tx)
        .await?;
    sqlx::query(WORKOUT_FACTS_VIEW).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO schema_version (version) VALUES (16)")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    if corrected > 0 {
        log::info!("schema v16: {corrected} auto-closed session(s) now end at their last activity");
    }
    Ok(())
}

/// A time SQLite can read but that is written another way, such as with `Z` or
/// another offset, becomes the same instant in the common format. The end of a
/// session the app closed is left to `correct_auto_closed_ends`.
async fn rewrite_stray_times(tx: &mut SqliteConnection) -> Result<(), sqlx::Error> {
    const REWRITTEN: &str = "strftime('%Y-%m-%dT%H:%M:%f+00:00', {column})";
    for column in TIME_COLUMNS {
        let rewritten = REWRITTEN.replace("{column}", column);
        let only = if column == "end_time" {
            "AND auto_closed_at IS NULL"
        } else {
            ""
        };
        sqlx::query(&format!(
            "UPDATE workouts SET {column} = {rewritten} \
             WHERE {column} IS NOT NULL AND NOT {} AND {rewritten} IS NOT NULL {only}",
            is_common_format(column)
        ))
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}

/// Rewrites the end of every session the old auto-close closed, which are the
/// auto-closed ones whose end is not in the common format. Returns how many.
async fn correct_auto_closed_ends(tx: &mut SqliteConnection) -> Result<u64, sqlx::Error> {
    let rows = sqlx::query(&format!(
        "SELECT id, start_time, end_time, last_activity_time FROM workouts \
         WHERE auto_closed_at IS NOT NULL AND NOT {}",
        is_common_format("end_time")
    ))
    .fetch_all(&mut *tx)
    .await?;

    let mut corrected = 0;
    for row in rows {
        let id: i64 = row.get("id");
        let start_text: String = row.get("start_time");
        let end_text: String = row.get("end_time");
        let last_activity_text: Option<String> = row.get("last_activity_time");

        // A time that cannot be read stays as it is, and the check that follows
        // refuses the migration.
        let (Some(start), Some(old_end)) = (read_time(&start_text), read_time(&end_text)) else {
            continue;
        };
        let last_activity = last_activity_text
            .as_deref()
            .and_then(|text| read_time(text).map(|at| (text, at)));

        let exercise_times: Vec<String> = sqlx::query_scalar(
            "SELECT start_time FROM exercises WHERE workout_id = ?1 \
             UNION ALL SELECT end_time FROM exercises WHERE workout_id = ?1",
        )
        .bind(id)
        .fetch_all(&mut *tx)
        .await?;
        // An exercise's time keeps its own text, as the last activity does.
        let latest_exercise = exercise_times
            .iter()
            .filter_map(|text| read_time(text).map(|at| (text.as_str(), at)))
            .max_by_key(|(_, at)| *at)
            .map(|(text, at)| (text_in_common_format(text, at), at));
        let latest_exercise = latest_exercise
            .as_ref()
            .map(|(text, at)| (text.as_str(), *at));

        let end = corrected_end(
            (&start_text, start),
            old_end,
            last_activity,
            latest_exercise,
        );
        sqlx::query("UPDATE workouts SET end_time = ? WHERE id = ?")
            .bind(end)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        corrected += 1;
    }
    Ok(corrected)
}
