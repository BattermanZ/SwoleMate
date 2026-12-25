//! The figures of one exercise over all its sessions: the best set ever, the
//! trend, how many sessions in a row ended on the same best set, and the
//! estimated one-rep max. Its page, the list of Progress and the agent door all
//! read them here.
//!
//! Which set is the best is `best_set`'s to say, the row of sessions
//! `exercise_standing`'s and the trend `exercise_trend`'s. The exercise is
//! judged by what its latest session tracked, as on the card of Today.

use crate::best_set::{best_of, comparable_best, rank, ExerciseSession, LoggedSet, Measures, Rank};
use crate::exercise_standing::standing;
use crate::exercise_trend::{trend, Trend};
use serde::Serialize;

/// Under this weight an estimated one-rep max says nothing.
const ONE_REP_MAX_FROM_KG: f64 = 20.0;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ExerciseFigures {
    /// Sessions in which the exercise got at least one set.
    pub sessions: usize,
    /// Of those, the ones that tracked what the latest one tracked. Every
    /// figure below is worked out over these.
    pub compared: usize,
    /// What the latest session tracked: what the sets below are judged and
    /// shown by.
    pub tracked: Option<Measures>,
    /// The best set ever, as it was logged. Of two that stand the same, the
    /// earlier.
    pub best: Option<LoggedSet>,
    /// The best set of the latest session.
    pub latest: Option<LoggedSet>,
    /// How many sessions in a row, counted back from the latest, ended on the
    /// same best set as it.
    pub streak: usize,
    pub trend: Trend,
    /// In whole kilos, from the best set ever. Only for an exercise with
    /// weight whose best set is 20 kg or more.
    pub one_rep_max_kg: Option<i64>,
}

/// `sessions` are the sessions of one exercise, oldest first.
pub fn figures(sessions: &[ExerciseSession]) -> ExerciseFigures {
    let standing = standing(sessions, None);
    let by = standing.tracked.unwrap_or(Measures::REPS_AND_WEIGHT);
    let bests: Vec<&LoggedSet> = sessions
        .iter()
        .filter_map(|session| comparable_best(session, by))
        .collect();
    let best = best_of(bests.iter().copied(), by);

    ExerciseFigures {
        sessions: standing.sessions,
        compared: standing.compared,
        tracked: standing.tracked,
        best: best.cloned(),
        latest: standing.best,
        streak: standing.streak,
        trend: trend(&bests, by),
        one_rep_max_kg: best.and_then(|set| one_rep_max_kg(set, by)),
    }
}

/// How many sessions the small line of an exercise goes back.
const LINE_SESSIONS: usize = 12;

/// The small line of the last 12 sessions in the list of Progress, oldest
/// first: how high each session stands among them, 0 for the lowest. Two
/// sessions whose best sets tie stand as high. Only the order is in it, no kilos
/// and no reps, so that the line rises exactly where the rule for the best
/// set says better, one rep more at the same weight included.
pub fn line(sessions: &[ExerciseSession], by: Measures) -> Vec<usize> {
    let mut last: Vec<Rank> = sessions
        .iter()
        .rev()
        .filter_map(|session| comparable_best(session, by))
        .take(LINE_SESSIONS)
        .map(|set| rank(set, by))
        .collect();
    last.reverse();
    let mut steps = last.clone();
    steps.sort();
    steps.dedup();
    last.iter()
        .map(|rank| steps.partition_point(|step| step < rank))
        .collect()
}

/// What the person could lift once, estimated from `set`. Brzycki's formula up
/// to 10 reps, as the volume figures use, and Epley's above. The two give the
/// same at 10 reps; Brzycki's grows without bound towards 37.
fn one_rep_max_kg(set: &LoggedSet, by: Measures) -> Option<i64> {
    let weight = set.total_weight();
    if !by.weight || !by.reps || set.reps < 1 || weight < ONE_REP_MAX_FROM_KG {
        return None;
    }
    let reps = set.reps as f64;
    let estimate = if set.reps <= 10 {
        weight * 36.0 / (37.0 - reps)
    } else {
        weight * (1.0 + reps / 30.0)
    };
    Some(estimate.round() as i64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::best_set::tests::{hold, lift, reps, session, HOLD, REPS, WEIGHT};
    use crate::exercise_trend::Direction;

    /// One session per set, oldest first.
    fn history(measures: Measures, bests: &[LoggedSet]) -> Vec<ExerciseSession> {
        bests
            .iter()
            .map(|set| session(measures, vec![set.clone()]))
            .collect()
    }

    fn one_rep_max(measures: Measures, set: LoggedSet) -> Option<i64> {
        figures(&history(measures, &[set])).one_rep_max_kg
    }

    #[test]
    fn the_best_set_ever_is_not_the_latest_one() {
        let sessions = history(
            WEIGHT,
            &[
                lift(40.0, 8),
                lift(40.0, 10),
                lift(37.5, 10),
                lift(35.0, 10),
                lift(35.0, 10),
                lift(35.0, 10),
            ],
        );
        let found = figures(&sessions);
        assert_eq!((found.sessions, found.compared), (6, 6));
        assert_eq!(found.best, Some(lift(40.0, 10)));
        assert_eq!(found.latest, Some(lift(35.0, 10)));
        assert_eq!(found.streak, 3);
        assert_eq!(found.trend.direction, Direction::Down);
        assert_eq!(found.trend.before, Some(lift(40.0, 10)));
    }

    #[test]
    fn an_exercise_never_finished_has_no_figures() {
        let found = figures(&[session(WEIGHT, vec![])]);
        assert_eq!((found.sessions, found.streak), (0, 0));
        assert_eq!((found.best, found.latest), (None, None));
        assert_eq!(found.trend.direction, Direction::New);
        assert_eq!(found.one_rep_max_kg, None);
    }

    #[test]
    fn sessions_that_tracked_something_else_enter_no_figure() {
        // Three sessions by reps alone, then three with a weighted vest: six
        // sessions, and only three to compare.
        let mut sessions = history(REPS, &[20, 22, 24].map(reps));
        sessions.extend(history(WEIGHT, &[lift(5.0, 8), lift(5.0, 9), lift(5.0, 9)]));
        let found = figures(&sessions);
        assert_eq!((found.sessions, found.compared), (6, 3));
        assert_eq!(found.best, Some(lift(5.0, 9)));
        assert_eq!(found.trend.direction, Direction::New);
    }

    #[test]
    fn the_line_rises_and_falls_as_the_rule_says() {
        let of = |bests: &[LoggedSet]| line(&history(WEIGHT, bests), WEIGHT);
        // One rep more at the same weight is a step up, and so is more weight
        // for fewer reps.
        assert_eq!(
            of(&[
                lift(80.0, 8),
                lift(80.0, 9),
                lift(82.5, 5),
                lift(80.0, 8),
                lift(82.5, 5),
            ]),
            vec![0, 1, 2, 0, 2]
        );
        assert_eq!(of(&[lift(30.0, 12), lift(30.0, 12)]), vec![0, 0], "flat");
        assert_eq!(of(&[lift(30.0, 12)]), vec![0], "one session");
        assert_eq!(of(&[]), Vec::<usize>::new());
    }

    #[test]
    fn the_line_goes_back_twelve_sessions_that_can_be_compared() {
        let mut sessions = history(WEIGHT, &[lift(100.0, 1), lift(20.0, 5)]);
        sessions.extend(history(
            WEIGHT,
            &(1..=11).map(|n| lift(20.0, 5 + n)).collect::<Vec<_>>(),
        ));
        sessions.push(session(REPS, vec![reps(40)]));
        sessions.push(session(WEIGHT, vec![]));
        assert_eq!(line(&sessions, WEIGHT), (0..12).collect::<Vec<_>>());
    }

    #[test]
    fn the_one_rep_max_starts_at_twenty_kilos() {
        assert_eq!(one_rep_max(WEIGHT, lift(17.5, 10)), None);
        // 20 x 36 / 27
        assert_eq!(one_rep_max(WEIGHT, lift(20.0, 10)), Some(27));
    }

    #[test]
    fn the_one_rep_max_counts_both_sides() {
        let per_side = |weight: f64| LoggedSet {
            per_side_weight: true,
            ..lift(weight, 10)
        };
        assert_eq!(one_rep_max(WEIGHT, per_side(8.75)), None);
        assert_eq!(one_rep_max(WEIGHT, per_side(10.0)), Some(27));
    }

    #[test]
    fn the_one_rep_max_of_a_single_is_its_weight_and_grows_with_the_reps() {
        assert_eq!(one_rep_max(WEIGHT, lift(100.0, 1)), Some(100));
        assert_eq!(one_rep_max(WEIGHT, lift(100.0, 10)), Some(133));
        assert_eq!(one_rep_max(WEIGHT, lift(100.0, 12)), Some(140));
        assert_eq!(one_rep_max(WEIGHT, lift(100.0, 40)), Some(233));
    }

    #[test]
    fn only_an_exercise_with_weight_and_reps_has_a_one_rep_max() {
        assert_eq!(one_rep_max(REPS, lift(40.0, 10)), None);
        assert_eq!(one_rep_max(HOLD, hold(75)), None);
        let carry = Measures {
            weight: true,
            reps: false,
            time: true,
        };
        let carried = LoggedSet {
            duration_seconds: Some(40),
            ..lift(40.0, 0)
        };
        assert_eq!(one_rep_max(carry, carried), None);
    }
}
