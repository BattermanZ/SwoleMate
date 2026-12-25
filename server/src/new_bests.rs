//! The new bests of an exercise: each session whose best set stands above the
//! best of every session before it.
//!
//! Which set is better is `best_set`'s to say. The exercise is judged by what
//! its latest session tracked, as on its page, so that the last new best is
//! the best set the page shows. The first session is no new best: there was
//! nothing to beat.

use crate::best_set::{comparable_best, rank, ExerciseSession, LoggedSet, Measures};

#[derive(Debug, Clone, PartialEq)]
pub struct NewBest<'a> {
    /// The place of its session in the sessions given.
    pub session: usize,
    pub set: &'a LoggedSet,
    /// The best set until then.
    pub previous: &'a LoggedSet,
}

/// `sessions` are the sessions of one exercise, oldest first, and so are the
/// new bests.
pub fn new_bests(sessions: &[ExerciseSession], by: Measures) -> Vec<NewBest<'_>> {
    let mut found = Vec::new();
    let mut top: Option<&LoggedSet> = None;
    for (session, logged) in sessions.iter().enumerate() {
        let Some(set) = comparable_best(logged, by) else {
            continue;
        };
        match top {
            Some(previous) if rank(set, by) <= rank(previous, by) => continue,
            Some(previous) => found.push(NewBest {
                session,
                set,
                previous,
            }),
            None => {}
        }
        top = Some(set);
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::best_set::tests::{hold, lift, reps, session, HOLD, REPS, WEIGHT};

    /// One session per set: the place, the set and the one it beat.
    fn of(by: Measures, bests: &[LoggedSet]) -> Vec<(usize, LoggedSet, LoggedSet)> {
        let sessions: Vec<ExerciseSession> = bests
            .iter()
            .map(|set| session(by, vec![set.clone()]))
            .collect();
        seen(&sessions, by)
    }

    fn seen(sessions: &[ExerciseSession], by: Measures) -> Vec<(usize, LoggedSet, LoggedSet)> {
        new_bests(sessions, by)
            .into_iter()
            .map(|best| (best.session, best.set.clone(), best.previous.clone()))
            .collect()
    }

    #[test]
    fn a_set_has_to_beat_every_session_before_it() {
        // The third session beats the second and not the first.
        let bests = [
            lift(80.0, 8),
            lift(70.0, 8),
            lift(75.0, 8),
            lift(80.0, 8),
            lift(80.0, 9),
            lift(82.5, 5),
        ];
        assert_eq!(
            of(WEIGHT, &bests),
            vec![
                (4, lift(80.0, 9), lift(80.0, 8)),
                (5, lift(82.5, 5), lift(80.0, 9)),
            ]
        );
    }

    #[test]
    fn reps_alone_and_holds_have_new_bests_too() {
        assert_eq!(
            of(REPS, &[12, 12, 14].map(reps)),
            vec![(2, reps(14), reps(12))]
        );
        assert_eq!(
            of(HOLD, &[60, 75, 70].map(hold)),
            vec![(1, hold(75), hold(60))]
        );
    }

    #[test]
    fn the_first_session_beats_nothing() {
        assert_eq!(of(WEIGHT, &[lift(80.0, 8)]), vec![]);
        assert_eq!(of(WEIGHT, &[]), vec![]);
    }

    #[test]
    fn a_session_counts_once_with_its_best_set() {
        let sessions = vec![
            session(WEIGHT, vec![lift(60.0, 8)]),
            session(WEIGHT, vec![lift(62.5, 8), lift(65.0, 8), lift(67.5, 6)]),
        ];
        assert_eq!(
            seen(&sessions, WEIGHT),
            vec![(1, lift(67.5, 6), lift(60.0, 8))]
        );
    }

    #[test]
    fn sessions_that_tracked_something_else_neither_set_nor_beat_a_best() {
        // Dips by reps alone, then with a weight: the first weight is no new
        // best, for there was no weight to beat.
        let sessions = vec![
            session(REPS, vec![reps(20)]),
            session(REPS, vec![reps(25)]),
            session(WEIGHT, vec![lift(5.0, 8)]),
            session(WEIGHT, vec![lift(7.5, 8)]),
        ];
        assert_eq!(
            seen(&sessions, WEIGHT),
            vec![(3, lift(7.5, 8), lift(5.0, 8))]
        );
    }
}
