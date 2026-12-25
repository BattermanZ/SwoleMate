//! Where an exercise stands: how many sessions in a row ended on the same
//! best set, and the set a new record has to beat.
//!
//! Built on `best_set`, with no database in it. `db/exercise_standing.rs`
//! reads the sessions; the exercise card of Today words the line.
//!
//! - A session where the exercise got no set is not a session of it.
//! - The exercise is judged by what its latest session tracked. A session
//!   that did not track one of those measures is left out, and neither breaks
//!   the row of sessions nor takes part in it.

use crate::best_set::{best_set, rank, ExerciseSession, LoggedSet, Measures};
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Change {
    Up,
    Down,
}

/// The best set of every earlier session, as the numbers a set is compared
/// with, in the order of the rule. A measure the exercise does not track is
/// absent.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ToBeat {
    /// The weight moved in all, as Progress adds it up.
    pub weight: Option<f64>,
    pub reps: Option<i64>,
    pub duration_seconds: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Standing {
    /// Sessions in which the exercise got at least one set.
    pub sessions: usize,
    /// Of those, the ones that tracked what the latest one tracked.
    pub compared: usize,
    /// How many of them, counted back from the latest, ended on the same best
    /// set. 0 when the exercise was never done.
    pub streak: usize,
    /// What the latest session tracked: what `best` and `previous` are judged
    /// and shown by.
    pub tracked: Option<Measures>,
    /// The best set of the latest session, as it was logged.
    pub best: Option<LoggedSet>,
    /// The best set of the session before that row of sessions.
    pub previous: Option<LoggedSet>,
    /// Whether `best` stands above or below `previous`.
    pub change: Option<Change>,
    /// What a set of the session now running has to beat to be a record.
    pub to_beat: Option<ToBeat>,
}

/// `sessions` are the earlier sessions of one exercise, oldest first.
/// `tracked_now` is what the exercise tracks in the session now running, when
/// that is known: a record is judged by it. Without it, a record is judged by
/// what the latest session tracked.
pub fn standing(sessions: &[ExerciseSession], tracked_now: Option<Measures>) -> Standing {
    let done: Vec<&ExerciseSession> = sessions
        .iter()
        .filter(|session| !session.sets.is_empty())
        .collect();

    let Some(latest) = done.last() else {
        return Standing {
            sessions: 0,
            compared: 0,
            streak: 0,
            tracked: None,
            best: None,
            previous: None,
            change: None,
            to_beat: None,
        };
    };

    let by = latest.measures;
    let bests: Vec<&LoggedSet> = done
        .iter()
        .filter(|session| session.measures.covers(by))
        .filter_map(|session| best_set(session, by))
        .collect();
    let best = bests[bests.len() - 1];
    let streak = bests
        .iter()
        .rev()
        .take_while(|set| rank(set, by) == rank(best, by))
        .count();
    let previous = bests
        .len()
        .checked_sub(streak + 1)
        .map(|place| bests[place]);

    Standing {
        sessions: done.len(),
        compared: bests.len(),
        streak,
        tracked: Some(by),
        best: Some(best.clone()),
        previous: previous.cloned(),
        change: previous.map(|before| {
            if rank(best, by) > rank(before, by) {
                Change::Up
            } else {
                Change::Down
            }
        }),
        to_beat: to_beat(&done, tracked_now.unwrap_or(by)),
    }
}

fn to_beat(done: &[&ExerciseSession], by: Measures) -> Option<ToBeat> {
    let top = done
        .iter()
        .filter(|session| session.measures.covers(by))
        .filter_map(|session| best_set(session, by))
        .max_by_key(|set| rank(set, by))?;
    Some(ToBeat {
        weight: by.weight.then(|| top.total_weight()),
        reps: by.reps.then_some(top.reps),
        duration_seconds: by.time.then(|| top.duration_seconds.unwrap_or(0)),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::best_set::tests::{hold, lift, reps, session, HOLD, REPS, WEIGHT};

    /// One session per set, oldest first.
    fn history(measures: Measures, bests: &[LoggedSet]) -> Vec<ExerciseSession> {
        bests
            .iter()
            .map(|set| session(measures, vec![set.clone()]))
            .collect()
    }

    /// The four lines of the exercise card, for one kind of exercise. `low`
    /// stands below `high`.
    fn the_four_lines(measures: Measures, low: LoggedSet, high: LoggedSet) {
        let never = standing(&[], None);
        assert_eq!((never.sessions, never.streak), (0, 0), "never done");
        assert_eq!(never.best, None);

        let once = standing(&history(measures, std::slice::from_ref(&low)), None);
        assert_eq!((once.sessions, once.streak), (1, 1), "done once");
        assert_eq!(once.best, Some(low.clone()));
        assert_eq!(once.previous, None);

        let row = standing(
            &history(
                measures,
                &[low.clone(), high.clone(), high.clone(), high.clone()],
            ),
            None,
        );
        assert_eq!((row.sessions, row.streak), (4, 3), "three in a row");
        assert_eq!(row.best, Some(high.clone()));

        let up = standing(
            &history(measures, &[low.clone(), low.clone(), high.clone()]),
            None,
        );
        assert_eq!(up.streak, 1, "first session at this best set");
        assert_eq!(up.best, Some(high.clone()));
        assert_eq!(up.previous, Some(low.clone()));
        assert_eq!(up.change, Some(Change::Up));

        let down = standing(&history(measures, &[high.clone(), low.clone()]), None);
        assert_eq!(down.streak, 1);
        assert_eq!(down.previous, Some(high));
        assert_eq!(down.change, Some(Change::Down));
    }

    #[test]
    fn the_four_lines_for_an_exercise_with_weight() {
        the_four_lines(WEIGHT, lift(27.5, 12), lift(30.0, 12));
        the_four_lines(WEIGHT, lift(30.0, 10), lift(30.0, 12));
    }

    #[test]
    fn the_four_lines_for_an_exercise_with_reps_only() {
        the_four_lines(REPS, reps(12), reps(14));
    }

    #[test]
    fn the_four_lines_for_a_hold() {
        the_four_lines(HOLD, hold(70), hold(75));
    }

    #[test]
    fn a_session_ends_on_its_best_set_whatever_else_was_logged_in_it() {
        let sessions = vec![
            session(WEIGHT, vec![lift(25.0, 12), lift(30.0, 12), lift(30.0, 8)]),
            session(WEIGHT, vec![lift(30.0, 12)]),
            session(WEIGHT, vec![lift(30.0, 12), lift(20.0, 20)]),
        ];
        assert_eq!(standing(&sessions, None).streak, 3);
    }

    #[test]
    fn an_exercise_with_no_set_is_not_a_session_of_it() {
        let sessions = vec![
            session(WEIGHT, vec![lift(30.0, 12)]),
            session(WEIGHT, vec![]),
            session(WEIGHT, vec![lift(30.0, 12)]),
            session(WEIGHT, vec![]),
        ];
        let found = standing(&sessions, None);
        assert_eq!((found.sessions, found.streak), (2, 2));
        assert_eq!(found.best, Some(lift(30.0, 12)));
    }

    #[test]
    fn the_same_load_logged_another_way_keeps_the_row_going() {
        let per_side = LoggedSet {
            per_side_weight: true,
            ..lift(15.0, 12)
        };
        let sessions = vec![
            session(WEIGHT, vec![lift(30.0, 12)]),
            session(WEIGHT, vec![per_side.clone()]),
        ];
        let found = standing(&sessions, None);
        assert_eq!(found.streak, 2);
        assert_eq!(found.best, Some(per_side), "shown the way it was logged");
    }

    #[test]
    fn an_exercise_that_changed_what_it_tracks_is_judged_by_its_latest_session() {
        // Push-ups by reps alone, then with a weighted vest.
        let sessions = vec![
            session(REPS, vec![reps(20)]),
            session(REPS, vec![reps(22)]),
            session(WEIGHT, vec![lift(5.0, 10)]),
            session(WEIGHT, vec![lift(5.0, 10)]),
        ];
        let found = standing(&sessions, None);
        assert_eq!(found.sessions, 4);
        assert_eq!(
            found.compared, 2,
            "the sessions without weight are left out"
        );
        assert_eq!(found.streak, 2);
        assert_eq!(found.previous, None);
        assert_eq!(
            found.to_beat,
            Some(ToBeat {
                weight: Some(5.0),
                reps: Some(10),
                duration_seconds: None
            })
        );
    }

    #[test]
    fn a_session_that_tracked_more_is_still_compared() {
        // Back to reps alone after sessions with weight: those hold reps too.
        let sessions = vec![
            session(WEIGHT, vec![lift(5.0, 10)]),
            session(REPS, vec![reps(10)]),
        ];
        let found = standing(&sessions, None);
        assert_eq!((found.compared, found.streak), (2, 2));
    }

    #[test]
    fn a_left_out_session_does_not_break_the_row() {
        let sessions = vec![
            session(WEIGHT, vec![lift(5.0, 10)]),
            session(REPS, vec![reps(25)]),
            session(WEIGHT, vec![lift(5.0, 10)]),
        ];
        assert_eq!(standing(&sessions, None).streak, 2);
    }

    #[test]
    fn a_record_has_to_beat_the_best_set_of_every_earlier_session() {
        let sessions = history(WEIGHT, &[lift(40.0, 8), lift(42.5, 6), lift(40.0, 12)]);
        assert_eq!(
            standing(&sessions, None).to_beat,
            Some(ToBeat {
                weight: Some(42.5),
                reps: Some(6),
                duration_seconds: None
            })
        );
    }

    #[test]
    fn a_record_is_judged_by_what_the_exercise_tracks_now() {
        // Logged with weight so far, and tracked by reps alone today.
        let sessions = history(WEIGHT, &[lift(40.0, 8), lift(20.0, 15)]);
        assert_eq!(
            standing(&sessions, Some(REPS)).to_beat,
            Some(ToBeat {
                weight: None,
                reps: Some(15),
                duration_seconds: None
            })
        );
        // Tracked as a hold today: no earlier session has a time to beat.
        assert_eq!(standing(&sessions, Some(HOLD)).to_beat, None);
    }

    #[test]
    fn the_weight_to_beat_is_the_weight_moved_in_all() {
        let per_side = LoggedSet {
            per_side_weight: true,
            ..lift(12.5, 10)
        };
        let found = standing(&history(WEIGHT, &[per_side]), None);
        assert_eq!(found.to_beat.and_then(|beat| beat.weight), Some(25.0));
    }
}
