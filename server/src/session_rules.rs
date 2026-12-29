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

use crate::backup::Fallback;
use chrono::{DateTime, Duration, NaiveDateTime, SecondsFormat, Utc};
use sqlx::{Pool, Row, Sqlite};

macro_rules! facts_view {
    ($source:literal) => {
        concat!(
            r#"
CREATE VIEW workout_facts AS
SELECT
    id AS workout_id,
    user_id,
    "#,
            $source,
            r#"
    (end_time <= start_time AND auto_closed_at IS NULL) AS running,
    (end_time > start_time) AS counts,
    CASE
        WHEN end_time > start_time
            THEN CAST(ROUND((julianday(end_time) - julianday(start_time)) * 24 * 60) AS INTEGER)
    END AS duration_minutes
FROM workouts
"#
        )
    };
}
pub const PREVIOUS_FACTS_VIEW: &str = facts_view!("");
pub const WORKOUT_FACTS_VIEW: &str =
    facts_view!("closed_by_app AND auto_closed_at IS NOT NULL AS closed_by_app,");

/// The inactivity limit the auto-close runs with: the setting
/// `AUTO_CLOSE_INACTIVITY_MINUTES`, 30 when it is not set. 0 turns the
/// auto-close off.
pub fn inactivity_limit_minutes() -> i64 {
    std::env::var("AUTO_CLOSE_INACTIVITY_MINUTES")
        .ok()
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(30)
}

/// The inactivity limit as a length of time, and 30 minutes when the
/// auto-close is turned off: what "too long with nothing logged" means where
/// the auto-close itself does not decide.
pub fn inactivity_limit_or_default() -> Duration {
    Duration::minutes(match inactivity_limit_minutes() {
        minutes if minutes > 0 => minutes,
        _ => 30,
    })
}

/// The instant a stored time names, written in RFC 3339 or the way
/// `datetime()` writes one. `None` for a text that is neither.
pub fn instant_of(text: &str) -> Option<DateTime<Utc>> {
    StoredTime::read(text).map(|time| time.at)
}

/// The time columns of the sessions table.
const TIME_COLUMNS: [&str; 5] = [
    "date",
    "start_time",
    "end_time",
    "last_activity_time",
    "auto_closed_at",
];
const START_TIME: usize = 1;
const END_TIME: usize = 2;
const LAST_ACTIVITY_TIME: usize = 3;
const AUTO_CLOSED_AT: usize = 4;

/// How SQLite's `datetime()` writes a time, in UTC. The auto-close wrote the
/// end of a session that way before version 16, and nothing else did.
const DATETIME_FORMAT: &str = "%Y-%m-%d %H:%M:%S";

/// True when `text` is a time in the common format.
fn is_common_format(text: &str) -> bool {
    let Some(date_time) = text.strip_suffix("+00:00") else {
        return false;
    };
    let (seconds, fraction) = match date_time.split_once('.') {
        Some((seconds, fraction)) => (seconds, Some(fraction)),
        None => (date_time, None),
    };
    let whole_fraction = match fraction {
        Some(digits) => !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()),
        None => true,
    };
    seconds.len() == 19
        && seconds.as_bytes()[10] == b'T'
        && whole_fraction
        && DateTime::parse_from_rfc3339(text).is_ok()
}

/// A time of the database: the text to store, and the instant it names.
#[derive(Clone)]
struct StoredTime {
    text: String,
    at: DateTime<Utc>,
}

impl StoredTime {
    /// The instant as sqlx writes one, so with no fraction when it has none.
    fn of(at: DateTime<Utc>) -> Self {
        Self {
            text: at.to_rfc3339_opts(SecondsFormat::AutoSi, false),
            at,
        }
    }

    /// Reads a stored time, written in RFC 3339 or the way `datetime()` writes
    /// one. A text already in the common format is kept to the letter, and any
    /// other becomes the same instant in that format.
    fn read(text: &str) -> Option<Self> {
        let at = DateTime::parse_from_rfc3339(text)
            .map(|at| at.with_timezone(&Utc))
            .or_else(|_| {
                NaiveDateTime::parse_from_str(text, DATETIME_FORMAT).map(|at| at.and_utc())
            })
            .ok()?;
        Some(if is_common_format(text) {
            Self {
                text: text.to_string(),
                at,
            }
        } else {
            Self::of(at)
        })
    }
}

/// Where a session the app closed before version 16 really ended.
///
/// The old auto-close wrote the last activity plus the inactivity limit, cut to
/// the second. A stored last activity that lies before that old end is the one
/// the end was made from, whatever the limit was, and the session ends there.
/// One that lies after it was moved by something logged after the close: then
/// the end is the old end less `old_limit`. When that leaves the session no
/// length, it ends at the latest time one of its exercises carries, which is
/// the case of a session from before the last-activity time existed. No session
/// ends before it starts.
fn corrected_end(
    start: &StoredTime,
    old_end: DateTime<Utc>,
    last_activity: Option<&StoredTime>,
    latest_exercise: Option<&StoredTime>,
    old_limit: Duration,
) -> String {
    let by_activity = match last_activity {
        Some(last_activity) if last_activity.at < old_end => last_activity.clone(),
        _ => StoredTime::of(old_end - old_limit),
    };
    if by_activity.at > start.at {
        return by_activity.text;
    }
    match latest_exercise {
        Some(exercise) if exercise.at > start.at => exercise.text.clone(),
        _ => start.text.clone(),
    }
}

/// One time to write: the session, the column and the new text.
struct TimeChange {
    id: i64,
    column: &'static str,
    text: String,
}

/// What version 16 will write, worked out before anything is changed.
struct TimePlan {
    changes: Vec<TimeChange>,
    corrected_ends: u64,
    unreadable: u64,
}

async fn all_session_times(
    executor: impl sqlx::Executor<'_, Database = Sqlite>,
) -> Result<Vec<(i64, [Option<String>; 5])>, sqlx::Error> {
    let rows = sqlx::query(
        "SELECT id, date, start_time, end_time, last_activity_time, auto_closed_at FROM workouts",
    )
    .fetch_all(executor)
    .await?;
    Ok(rows
        .iter()
        .map(|row| (row.get("id"), TIME_COLUMNS.map(|column| row.get(column))))
        .collect())
}

/// Reads every time of the sessions table and says what to write: a time
/// written another way becomes the same instant in the common format, and the
/// end the old auto-close wrote becomes `corrected_end`.
async fn plan_session_times(
    pool: &Pool<Sqlite>,
    old_limit: Duration,
) -> Result<TimePlan, sqlx::Error> {
    let mut plan = TimePlan {
        changes: Vec::new(),
        corrected_ends: 0,
        unreadable: 0,
    };

    for (id, texts) in all_session_times(pool).await? {
        if texts.iter().flatten().all(|text| is_common_format(text)) {
            continue;
        }
        let times = texts
            .each_ref()
            .map(|text| text.as_deref().and_then(StoredTime::read));

        let end_by_old_auto_close = match &texts[END_TIME] {
            Some(end) if texts[AUTO_CLOSED_AT].is_some() => {
                NaiveDateTime::parse_from_str(end, DATETIME_FORMAT).is_ok()
            }
            _ => false,
        };

        for (index, column) in TIME_COLUMNS.into_iter().enumerate() {
            let Some(text) = &texts[index] else {
                continue;
            };
            let Some(time) = &times[index] else {
                plan.unreadable += 1;
                continue;
            };
            if index == END_TIME && end_by_old_auto_close {
                // Without a start there is nothing to correct the end against,
                // and the start was counted as unreadable.
                let Some(start) = &times[START_TIME] else {
                    continue;
                };
                let exercise_times: Vec<String> = sqlx::query_scalar(
                    "SELECT start_time FROM exercises WHERE workout_id = ?1 \
                     UNION ALL SELECT end_time FROM exercises WHERE workout_id = ?1",
                )
                .bind(id)
                .fetch_all(pool)
                .await?;
                let latest_exercise = exercise_times
                    .iter()
                    .filter_map(|text| StoredTime::read(text))
                    .max_by_key(|exercise| exercise.at);
                plan.changes.push(TimeChange {
                    id,
                    column,
                    text: corrected_end(
                        start,
                        time.at,
                        times[LAST_ACTIVITY_TIME].as_ref(),
                        latest_exercise.as_ref(),
                        old_limit,
                    ),
                });
                plan.corrected_ends += 1;
            } else if time.text != *text {
                plan.changes.push(TimeChange {
                    id,
                    column,
                    text: time.text.clone(),
                });
            }
        }
    }
    Ok(plan)
}

fn values(count: u64) -> String {
    format!("{count} time value{}", if count == 1 { "" } else { "s" })
}

/// Schema version 16: every time of the sessions table gets the common format,
/// the sessions the app closed by itself end at their last activity, and the
/// view is created.
///
/// It reads everything first, and refuses before the backup and before any
/// write when a time cannot be read. The writes, the view and the version
/// marker are one transaction, which ends with a check that every time now has
/// the common format.
pub async fn migrate_session_times(
    pool: &Pool<Sqlite>,
    fallback: Fallback,
) -> Result<(), sqlx::Error> {
    // The limit the old auto-close ran with is the one in force now, as far as
    // anyone can tell. It only matters for a session whose last activity moved
    // after the app closed it.
    let old_limit = inactivity_limit_or_default();
    let plan = plan_session_times(pool, old_limit).await?;
    if plan.unreadable > 0 {
        return Err(sqlx::Error::Protocol(format!(
            "schema v16: {} of the sessions table cannot be read as a time. Nothing was changed.",
            values(plan.unreadable)
        )));
    }

    let session_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workouts")
        .fetch_one(pool)
        .await?;
    if session_count > 0 {
        fallback.make_ready().await?;
    }

    let mut tx = pool.begin().await?;
    for change in &plan.changes {
        // The column is one of TIME_COLUMNS, never text from outside.
        sqlx::query(&format!(
            "UPDATE workouts SET {} = ? WHERE id = ?",
            change.column
        ))
        .bind(&change.text)
        .bind(change.id)
        .execute(&mut *tx)
        .await?;
    }

    let not_common = all_session_times(&mut *tx)
        .await?
        .iter()
        .flat_map(|(_, texts)| texts.iter().flatten())
        .filter(|text| !is_common_format(text))
        .count() as u64;
    if not_common > 0 {
        return Err(sqlx::Error::Protocol(format!(
            "schema v16: {} of the sessions table would not be in the common format \
             (RFC 3339 with T and +00:00). Nothing was changed.",
            values(not_common)
        )));
    }

    sqlx::query("DROP VIEW IF EXISTS workout_facts")
        .execute(&mut *tx)
        .await?;
    sqlx::query(PREVIOUS_FACTS_VIEW).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO schema_version (version) VALUES (16)")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    if plan.corrected_ends > 0 {
        log::info!(
            "schema v16: {} auto-closed session(s) now end at their last activity",
            plan.corrected_ends
        );
    }
    Ok(())
}
