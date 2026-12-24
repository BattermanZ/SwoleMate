//! When a session's last activity and its end move, and schema version 17,
//! which gives a set the time it was logged.
//!
//! A session's length is the time the person trained. These rules keep it so,
//! whatever arrives and however late:
//!
//! - **The last activity is the time of the last thing logged**: a set's
//!   `logged_at`, or the start of an exercise that was added. It is never the
//!   moment a request arrived. Ending an exercise, a note and a setting are not
//!   something logged.
//! - **One visit.** The things logged in a session follow each other: each one
//!   counts when it comes no more than `SAME_VISIT_MINUTES` after the one
//!   before. What comes later than that is kept, and moves nothing: it is not
//!   part of that training. The end of a session the app closed follows what
//!   counts, and the session runs again when it is being logged right now.
//! - **"End session" long after.** An end given by hand more than the
//!   inactivity limit after the last activity is not when the training ended.
//!   A session that has no end yet then ends at its last activity, as the
//!   auto-close would have ended it, and carries the "Auto-closed" mark.
//!
//! The functions here decide. `db/activity.rs` reads a session and writes what
//! they say. Whether a session runs or counts still comes from the view
//! `workout_facts` (`session_rules.rs`).

use crate::backup;
use crate::session_rules::instant_of;
use chrono::{DateTime, Duration, Utc};
use sqlx::{Pool, Row, Sqlite};

/// How long after the last thing logged something still belongs to the same
/// training.
pub const SAME_VISIT_MINUTES: i64 = 120;

/// How far ahead of the server's clock a time from a device may be. Past that
/// it is refused as a time in the future.
pub const CLOCK_TOLERANCE_MINUTES: i64 = 5;

/// A session from before sets had a time is corrected only when it is longer
/// than this: no training lasts so long, and what its rows say about the
/// logging is too thin to rewrite a shorter one.
const OLD_SESSION_TOO_LONG_HOURS: i64 = 6;

fn one_visit() -> Duration {
    Duration::minutes(SAME_VISIT_MINUTES)
}

/// Refuses a time more than the tolerance ahead of `now`. `what` names the
/// time in the message, which the app shows to the person as it is.
pub fn refuse_future(what: &str, at: DateTime<Utc>, now: DateTime<Utc>) -> Result<(), String> {
    if at > now + Duration::minutes(CLOCK_TOLERANCE_MINUTES) {
        return Err(format!(
            "{what} is in the future. Check the clock of this device."
        ));
    }
    Ok(())
}

/// What the rules need to know of a session. `running` and `counts` are the
/// values of the view `workout_facts`.
#[derive(Debug, Clone, Copy)]
pub struct SessionTimes {
    pub start: DateTime<Utc>,
    pub end: DateTime<Utc>,
    pub last_activity: Option<DateTime<Utc>>,
    pub auto_closed: bool,
    pub running: bool,
    pub counts: bool,
}

impl SessionTimes {
    /// The time of the last thing logged, which is the start when nothing was.
    pub fn last_logged(&self) -> DateTime<Utc> {
        match self.last_activity {
            Some(last) if last > self.start => last,
            _ => self.start,
        }
    }

    /// True while the person has not ended the session: it runs, or the app
    /// closed it.
    fn open(&self) -> bool {
        self.running || self.auto_closed
    }

    /// The time to give a set that came without one: the server's clock while
    /// the session is being logged, and none for a correction of an old one.
    pub fn time_of_a_set_sent_without(&self, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
        (self.open() && now - self.last_logged() <= one_visit()).then_some(now)
    }
}

/// What happens to the end of a session when its last activity moves.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum EndAfter {
    /// It stays where it is.
    Stays,
    /// The app had closed the session: its end moves to the last activity.
    Follows,
    /// The app had closed the session and it is being logged right now: it
    /// runs again.
    Runs,
}

/// What the things logged in a session do to it.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub struct Moved {
    pub last_activity: DateTime<Utc>,
    pub end: EndAfter,
}

/// The inactivity limit, and whether the auto-close runs.
#[derive(Debug, Clone, Copy)]
pub struct Limit {
    /// The limit, or 30 minutes when the auto-close is turned off.
    pub length: Duration,
    pub auto_close_runs: bool,
}

/// Decides what the things logged in a session do to it, or `None` when they
/// move nothing. `logged` holds the time of everything logged in the session,
/// in any order: every time is weighed again at each call, so the result does
/// not depend on the order the requests came in. `another_runs` says whether
/// the person has another session running.
pub fn when_logged(
    session: &SessionTimes,
    logged: &[DateTime<Utc>],
    now: DateTime<Utc>,
    limit: Limit,
    another_runs: bool,
) -> Option<Moved> {
    // A clock a little ahead of the server's is let through, and the last
    // activity still never lies in the future.
    let mut logged: Vec<DateTime<Utc>> = logged.iter().map(|at| (*at).min(now)).collect();
    logged.sort();

    let before = session.last_logged();
    let mut last = before;
    for at in logged {
        if at <= last {
            continue;
        }
        if at - last > one_visit() {
            break;
        }
        last = at;
    }
    if last == before {
        return None;
    }

    let end = if !session.auto_closed {
        EndAfter::Stays
    } else if limit.auto_close_runs && now - last < limit.length && !another_runs {
        EndAfter::Runs
    } else if last > session.end {
        EndAfter::Follows
    } else {
        EndAfter::Stays
    };
    Some(Moved {
        last_activity: last,
        end,
    })
}

/// What an end given by hand does to its session.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum HandEnd {
    /// The session ends when the person said, and loses the "Auto-closed" mark.
    AtGiven,
    /// The end cannot be when the training ended: the session ends at the last
    /// thing logged, marked "Auto-closed".
    AtLastLogged,
    /// The end cannot be when the training ended, and the session already has
    /// an end: it stays.
    Kept,
}

/// An end counts when it comes after the start and no more than `limit` after
/// the last thing logged.
pub fn hand_end(session: &SessionTimes, given: DateTime<Utc>, limit: Duration) -> HandEnd {
    if given > session.start && given - session.last_logged() <= limit {
        HandEnd::AtGiven
    } else if session.counts {
        HandEnd::Kept
    } else {
        HandEnd::AtLastLogged
    }
}

/// Where the logging of an old session stopped, read from the times its
/// exercises carry, because its sets have none: the last of them that is not
/// more than one visit after the one before, counted from the start.
fn last_logged_of_old(
    start: DateTime<Utc>,
    end: DateTime<Utc>,
    mut exercise_times: Vec<DateTime<Utc>>,
) -> DateTime<Utc> {
    exercise_times.sort();
    let mut last = start;
    for at in exercise_times {
        if at <= last || at > end {
            continue;
        }
        if at - last > one_visit() {
            break;
        }
        last = at;
    }
    last
}

/// One old session whose end was given long after its last activity.
struct LateEnd {
    id: i64,
    /// The time of the last thing logged, or none when nothing was.
    last_logged: Option<DateTime<Utc>>,
}

/// The old sessions that "End session" ended long after the last thing logged
/// in them, as far as their rows can show it.
///
/// Such an end is recognised by the last activity being the very same instant:
/// only that button wrote both from one value. Times typed by hand left
/// another last activity, and are the person's own word. A session is taken
/// only when it is longer than a training can be, and when its rows say where
/// the logging stopped: it holds no exercise at all, or the times of its
/// exercises, followed from the start, reach a pause of more than one visit
/// that lies more than one visit before the end. It ends where that pause
/// begins, as one visit is one training. One whose exercises carry no time
/// after the start is left as it is.
async fn late_hand_ends(pool: &Pool<Sqlite>) -> Result<Vec<LateEnd>, sqlx::Error> {
    let rows = sqlx::query(
        r#"
        SELECT w.id, w.start_time, w.end_time
        FROM workouts w
        JOIN workout_facts f ON f.workout_id = w.id
        WHERE f.counts = 1
          AND w.auto_closed_at IS NULL
          AND w.last_activity_time = w.end_time
        "#,
    )
    .fetch_all(pool)
    .await?;

    let mut late = Vec::new();
    for row in rows {
        let id: i64 = row.get("id");
        let start: DateTime<Utc> = row.get("start_time");
        let end: DateTime<Utc> = row.get("end_time");
        if end - start <= Duration::hours(OLD_SESSION_TOO_LONG_HOURS) {
            continue;
        }
        // The times of the exercises are older than the common format of the
        // sessions' own, so they are read as text.
        let exercise_times: Vec<Option<String>> = sqlx::query_scalar(
            "SELECT start_time FROM exercises WHERE workout_id = ?1 \
             UNION ALL SELECT end_time FROM exercises WHERE workout_id = ?1",
        )
        .bind(id)
        .fetch_all(pool)
        .await?;
        if exercise_times.is_empty() {
            late.push(LateEnd {
                id,
                last_logged: None,
            });
            continue;
        }
        let exercise_times = exercise_times
            .iter()
            .flatten()
            .filter_map(|text| instant_of(text))
            .collect();
        let last = last_logged_of_old(start, end, exercise_times);
        if last > start && end - last > one_visit() {
            late.push(LateEnd {
                id,
                last_logged: Some(last),
            });
        }
    }
    Ok(late)
}

/// Schema version 17: a set gets the column `logged_at`, empty for every set
/// logged before, and the old sessions that "End session" ended long after the
/// last thing logged in them end there, with the "Auto-closed" mark
/// (`late_hand_ends` says which).
///
/// It reads first, backs the database up, and writes in one transaction that
/// records the version.
pub async fn migrate_logged_times(pool: &Pool<Sqlite>) -> Result<(), sqlx::Error> {
    let late = late_hand_ends(pool).await?;

    let session_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workouts")
        .fetch_one(pool)
        .await?;
    if session_count > 0 {
        backup::create_backup(backup::BackupType::Auto)
            .await
            .map_err(|e| sqlx::Error::Protocol(format!("Failed to create backup: {}", e)))?;
    }

    let mut tx = pool.begin().await?;
    let has_column: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM pragma_table_info('sets') WHERE name = 'logged_at'",
    )
    .fetch_one(&mut *tx)
    .await?;
    if has_column == 0 {
        sqlx::query("ALTER TABLE sets ADD COLUMN logged_at DATETIME")
            .execute(&mut *tx)
            .await?;
    }

    let now = Utc::now();
    for session in &late {
        match session.last_logged {
            Some(last) => {
                sqlx::query(
                    "UPDATE workouts SET end_time = ?, last_activity_time = ?, auto_closed_at = ? WHERE id = ?",
                )
                .bind(last)
                .bind(last)
                .bind(now)
                .bind(session.id)
                .execute(&mut *tx)
                .await?;
            }
            // Nothing was logged: it ends when it started, to the letter.
            None => {
                sqlx::query(
                    "UPDATE workouts SET end_time = start_time, last_activity_time = start_time, auto_closed_at = ? WHERE id = ?",
                )
                .bind(now)
                .bind(session.id)
                .execute(&mut *tx)
                .await?;
            }
        }
    }

    sqlx::query("INSERT INTO schema_version (version) VALUES (17)")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    if !late.is_empty() {
        log::info!(
            "schema v17: {} session(s) ended by hand long after their last activity now end there",
            late.len()
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(minutes: i64) -> DateTime<Utc> {
        "2026-05-04T17:00:00Z".parse::<DateTime<Utc>>().unwrap() + Duration::minutes(minutes)
    }

    const LIMIT: Limit = Limit {
        length: Duration::minutes(30),
        auto_close_runs: true,
    };

    fn running(last_activity: i64) -> SessionTimes {
        SessionTimes {
            start: at(0),
            end: at(0),
            last_activity: Some(at(last_activity)),
            auto_closed: false,
            running: true,
            counts: false,
        }
    }

    fn closed_by_the_app(end: i64) -> SessionTimes {
        SessionTimes {
            end: at(end),
            auto_closed: true,
            running: false,
            counts: end > 0,
            ..running(end)
        }
    }

    fn ended_by_hand(end: i64, last_activity: i64) -> SessionTimes {
        SessionTimes {
            end: at(end),
            running: false,
            counts: true,
            ..running(last_activity)
        }
    }

    fn moved(last_activity: i64, end: EndAfter) -> Option<Moved> {
        Some(Moved {
            last_activity: at(last_activity),
            end,
        })
    }

    #[test]
    fn something_logged_moves_the_last_activity_within_one_visit_only() {
        let session = running(20);
        let now = at(500);
        let logged = |minutes: i64| when_logged(&session, &[at(minutes)], now, LIMIT, false);
        assert_eq!(logged(25), moved(25, EndAfter::Stays));
        assert_eq!(logged(20), None);
        assert_eq!(logged(5), None);
        assert_eq!(
            logged(20 + SAME_VISIT_MINUTES),
            moved(20 + SAME_VISIT_MINUTES, EndAfter::Stays)
        );
        assert_eq!(logged(21 + SAME_VISIT_MINUTES), None);
    }

    #[test]
    fn the_things_logged_follow_each_other_in_whatever_order_they_come() {
        let session = running(1);
        let now = at(5000);
        // Each no more than one visit after the one before: all of them count.
        let times = [at(140), at(10), at(125), at(70)];
        assert_eq!(
            when_logged(&session, &times, now, LIMIT, false),
            moved(140, EndAfter::Stays)
        );
        // The part that leads up to the late ones has not arrived yet.
        assert_eq!(
            when_logged(&session, &[at(140), at(125)], now, LIMIT, false),
            None
        );
        // A stray one a day later is not part of the training.
        assert_eq!(
            when_logged(&session, &[at(10), at(55), at(1500)], now, LIMIT, false),
            moved(55, EndAfter::Stays)
        );
        // Nothing lies in the future.
        assert_eq!(
            when_logged(&session, &[at(30)], at(28), LIMIT, false),
            moved(28, EndAfter::Stays)
        );
    }

    #[test]
    fn a_session_the_app_closed_follows_what_is_logged_in_it() {
        let session = closed_by_the_app(20);
        let logged = |minutes: i64, now: i64, limit: Limit, another_runs: bool| {
            when_logged(&session, &[at(minutes)], at(now), limit, another_runs)
        };
        // Sent late: the end moves, and the session stays closed.
        assert_eq!(logged(40, 900, LIMIT, false), moved(40, EndAfter::Follows));
        // Logged right now: it runs again, unless another one runs.
        assert_eq!(logged(60, 61, LIMIT, false), moved(60, EndAfter::Runs));
        assert_eq!(logged(60, 61, LIMIT, true), moved(60, EndAfter::Follows));
        // With the auto-close off nothing would close it again.
        let off = Limit {
            auto_close_runs: false,
            ..LIMIT
        };
        assert_eq!(logged(60, 61, off, false), moved(60, EndAfter::Follows));
        // Two days later it is another training.
        assert_eq!(logged(3000, 3000, LIMIT, false), None);
        // One the person ended does not follow, and does not run again.
        assert_eq!(
            when_logged(&ended_by_hand(45, 40), &[at(44)], at(46), LIMIT, false),
            moved(44, EndAfter::Stays)
        );
    }

    #[test]
    fn what_is_logged_long_after_an_empty_session_started_moves_nothing() {
        // Logged right now or sent late, after the app closed it or while it
        // still ran with the auto-close off: the server cannot tell a wait
        // from a training whose first part is still on its way.
        let times = [at(200), at(205)];
        for session in [closed_by_the_app(0), running(0)] {
            assert_eq!(when_logged(&session, &times, at(206), LIMIT, false), None);
            assert_eq!(when_logged(&session, &times, at(1700), LIMIT, false), None);
        }
    }

    #[test]
    fn an_end_given_by_hand_counts_only_close_to_the_last_thing_logged() {
        let limit = Duration::minutes(30);
        assert_eq!(hand_end(&running(20), at(50), limit), HandEnd::AtGiven);
        assert_eq!(hand_end(&running(20), at(51), limit), HandEnd::AtLastLogged);
        assert_eq!(
            hand_end(&closed_by_the_app(0), at(3000), limit),
            HandEnd::AtLastLogged
        );
        assert_eq!(
            hand_end(&closed_by_the_app(20), at(3000), limit),
            HandEnd::Kept
        );
        assert_eq!(
            hand_end(&closed_by_the_app(20), at(45), limit),
            HandEnd::AtGiven
        );
        // An end at or before the start cannot be right.
        assert_eq!(hand_end(&running(20), at(-5), limit), HandEnd::AtLastLogged);
        assert_eq!(hand_end(&running(0), at(0), limit), HandEnd::AtLastLogged);
    }

    #[test]
    fn a_set_without_a_time_gets_the_clock_only_while_the_session_is_logged() {
        assert_eq!(running(20).time_of_a_set_sent_without(at(25)), Some(at(25)));
        assert_eq!(running(20).time_of_a_set_sent_without(at(3000)), None);
        // The app closed it a moment ago: the person may still be training.
        assert_eq!(
            closed_by_the_app(20).time_of_a_set_sent_without(at(60)),
            Some(at(60))
        );
        assert_eq!(
            closed_by_the_app(20).time_of_a_set_sent_without(at(3000)),
            None
        );
        // The person ended it: a set added afterwards is a correction.
        assert_eq!(
            ended_by_hand(45, 40).time_of_a_set_sent_without(at(50)),
            None
        );
    }

    #[test]
    fn an_old_session_stopped_where_its_exercise_times_stop_following_each_other() {
        // The exercise left open was ended by the late "End session" itself.
        let times = vec![at(1), at(1), at(2), at(48), at(3140)];
        assert_eq!(last_logged_of_old(at(0), at(3140), times), at(48));
        assert_eq!(last_logged_of_old(at(0), at(3140), vec![]), at(0));
        assert_eq!(
            last_logged_of_old(at(0), at(60), vec![at(-5), at(40), at(70)]),
            at(40)
        );
    }
}
