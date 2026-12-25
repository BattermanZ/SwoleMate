//! Which set of a session is its best, for one exercise.
//!
//! The rule of `docs/decisions.md`, "The rules behind the figures", and this
//! is the only place that states it: with weight, the heaviest set, then the
//! most reps at that weight. Without weight, the most reps. For a hold, the
//! longest. An exercise that counts reps and time together is judged by
//! weight first, then reps, then time.
//!
//! Weight is compared the way Progress adds it up: twice the weight for an
//! exercise tracked per side, left plus right when the two are logged apart.
//! The set itself stays as it was logged, and is shown that way.

use serde::Serialize;
use std::cmp::Reverse;

/// What an exercise is judged by.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Measures {
    pub weight: bool,
    pub reps: bool,
    pub time: bool,
}

impl Measures {
    /// What an exercise tracks when nothing says otherwise.
    pub const REPS_AND_WEIGHT: Measures = Measures {
        weight: true,
        reps: true,
        time: false,
    };

    /// What a tracking setting says. One that names neither reps nor time
    /// says nothing, as on the client.
    pub fn of_setting(value: &str) -> Option<Measures> {
        let measures = Measures::named_in(value);
        (measures.reps || measures.time).then_some(measures)
    }

    /// The measures a tracking setting names, whether or not that is
    /// something an exercise can track.
    pub fn named_in(value: &str) -> Measures {
        let names = |field: &str| value.split(',').any(|part| part.trim() == field);
        Measures {
            weight: names("weight"),
            reps: names("reps"),
            time: names("time"),
        }
    }

    /// What the sets themselves show, for an exercise logged before exercises
    /// had a tracking setting.
    pub fn seen_in(sets: &[LoggedSet]) -> Measures {
        let time = sets.iter().any(|set| set.duration_seconds.unwrap_or(0) > 0);
        let reps = sets.iter().any(|set| set.reps > 0);
        Measures {
            weight: true,
            reps: reps || !time,
            time,
        }
    }

    /// Whether a session judged by `self` can be compared by `other`: it
    /// tracked every measure `other` names.
    pub fn covers(self, other: Measures) -> bool {
        (self.weight || !other.weight) && (self.reps || !other.reps) && (self.time || !other.time)
    }
}

/// A set as it was logged, with how its exercise reads the weight.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LoggedSet {
    pub reps: i64,
    pub weight: f64,
    pub weight_left: Option<f64>,
    pub weight_right: Option<f64>,
    pub duration_seconds: Option<i64>,
    pub per_side_weight: bool,
    pub split_weight: bool,
}

impl LoggedSet {
    /// The weight moved, as Progress adds it up.
    pub fn total_weight(&self) -> f64 {
        if !self.per_side_weight {
            return self.weight;
        }
        match (self.split_weight, self.weight_left, self.weight_right) {
            (true, Some(left), Some(right)) => left + right,
            _ => self.weight * 2.0,
        }
    }
}

/// Where a set stands among others. A measure the exercise does not track
/// counts for nothing. The order of the fields is the order of the rule.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Rank {
    /// In grams, so that two weights entered the same compare the same.
    pub weight: i64,
    pub reps: i64,
    pub seconds: i64,
}

pub fn rank(set: &LoggedSet, by: Measures) -> Rank {
    Rank {
        weight: if by.weight {
            (set.total_weight() * 1000.0).round() as i64
        } else {
            0
        },
        reps: if by.reps { set.reps } else { 0 },
        seconds: if by.time {
            set.duration_seconds.unwrap_or(0)
        } else {
            0
        },
    }
}

/// One exercise in one session: every set logged for it there, in the order
/// logged, also when the session holds the exercise twice.
#[derive(Debug, Clone, PartialEq)]
pub struct ExerciseSession {
    /// What the exercise tracked in this session.
    pub measures: Measures,
    pub sets: Vec<LoggedSet>,
}

/// The best of several sets, judged by `by`. Of two that stand the same, the
/// first.
pub fn best_of<'a, I>(sets: I, by: Measures) -> Option<&'a LoggedSet>
where
    I: IntoIterator<Item = &'a LoggedSet>,
{
    sets.into_iter()
        .enumerate()
        .max_by_key(|(place, set)| (rank(set, by), Reverse(*place)))
        .map(|(_, set)| set)
}

/// The best set of a session of an exercise, judged by `by`. Of two sets that
/// stand the same, the one logged first. `None` when no set was logged.
pub fn best_set(session: &ExerciseSession, by: Measures) -> Option<&LoggedSet> {
    best_of(&session.sets, by)
}

/// The best set of a session that can be compared by `by`. `None` when the
/// session did not track what `by` names, or holds no set.
pub fn comparable_best(session: &ExerciseSession, by: Measures) -> Option<&LoggedSet> {
    if !session.measures.covers(by) {
        return None;
    }
    best_set(session, by)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) const WEIGHT: Measures = Measures::REPS_AND_WEIGHT;
    pub(crate) const REPS: Measures = Measures {
        weight: false,
        reps: true,
        time: false,
    };
    pub(crate) const HOLD: Measures = Measures {
        weight: false,
        reps: false,
        time: true,
    };

    pub(crate) fn lift(weight: f64, reps: i64) -> LoggedSet {
        LoggedSet {
            reps,
            weight,
            weight_left: None,
            weight_right: None,
            duration_seconds: None,
            per_side_weight: false,
            split_weight: false,
        }
    }

    pub(crate) fn reps(reps: i64) -> LoggedSet {
        lift(0.0, reps)
    }

    pub(crate) fn hold(seconds: i64) -> LoggedSet {
        LoggedSet {
            duration_seconds: Some(seconds),
            ..lift(0.0, 0)
        }
    }

    pub(crate) fn session(measures: Measures, sets: Vec<LoggedSet>) -> ExerciseSession {
        ExerciseSession { measures, sets }
    }

    fn best(measures: Measures, sets: Vec<LoggedSet>) -> Option<LoggedSet> {
        best_set(&session(measures, sets), measures).cloned()
    }

    #[test]
    fn at_the_same_weight_more_reps_wins() {
        let sets = vec![lift(30.0, 10), lift(30.0, 12), lift(30.0, 11)];
        assert_eq!(best(WEIGHT, sets), Some(lift(30.0, 12)));
    }

    #[test]
    fn a_heavier_set_wins_over_more_reps() {
        let sets = vec![lift(30.0, 15), lift(32.5, 6), lift(27.5, 20)];
        assert_eq!(best(WEIGHT, sets), Some(lift(32.5, 6)));
    }

    #[test]
    fn without_weight_the_most_reps_in_one_set_wins() {
        let sets = vec![reps(12), reps(14), reps(9)];
        assert_eq!(best(REPS, sets), Some(reps(14)));
    }

    #[test]
    fn a_weight_the_exercise_does_not_track_counts_for_nothing() {
        // Left in the weight field of an exercise judged by reps alone.
        let sets = vec![lift(40.0, 8), lift(0.0, 14)];
        assert_eq!(best(REPS, sets), Some(lift(0.0, 14)));
    }

    #[test]
    fn for_a_hold_the_longest_wins() {
        let sets = vec![hold(60), hold(75), hold(45)];
        assert_eq!(best(HOLD, sets), Some(hold(75)));
    }

    #[test]
    fn with_reps_and_time_together_weight_decides_then_reps_then_time() {
        let all = Measures {
            weight: true,
            reps: true,
            time: true,
        };
        let timed = |weight: f64, reps: i64, seconds: i64| LoggedSet {
            duration_seconds: Some(seconds),
            ..lift(weight, reps)
        };
        assert_eq!(
            best(all, vec![timed(10.0, 20, 90), timed(12.0, 5, 10)]),
            Some(timed(12.0, 5, 10)),
            "weight first"
        );
        assert_eq!(
            best(all, vec![timed(10.0, 8, 90), timed(10.0, 9, 10)]),
            Some(timed(10.0, 9, 10)),
            "then reps"
        );
        assert_eq!(
            best(all, vec![timed(10.0, 8, 30), timed(10.0, 8, 45)]),
            Some(timed(10.0, 8, 45)),
            "then time"
        );
    }

    #[test]
    fn per_side_weight_counts_twice_and_the_set_stays_as_logged() {
        let per_side = LoggedSet {
            per_side_weight: true,
            ..lift(12.5, 10)
        };
        // 2 x 12.5 kg is more than 20 kg in one piece.
        let sets = vec![lift(20.0, 10), per_side.clone()];
        assert_eq!(best(WEIGHT, sets), Some(per_side));
    }

    #[test]
    fn left_and_right_apart_are_added_up_and_the_set_stays_as_logged() {
        let apart = |left: f64, right: f64, reps: i64| LoggedSet {
            weight_left: Some(left),
            weight_right: Some(right),
            per_side_weight: true,
            split_weight: true,
            ..lift(0.0, reps)
        };
        let sets = vec![apart(10.0, 10.0, 12), apart(10.0, 12.5, 8)];
        assert_eq!(best(WEIGHT, sets), Some(apart(10.0, 12.5, 8)));
        assert_eq!(apart(10.0, 12.5, 8).total_weight(), 22.5);
    }

    #[test]
    fn of_two_sets_that_stand_the_same_the_first_logged_is_the_best() {
        let first = LoggedSet {
            per_side_weight: true,
            ..lift(15.0, 12)
        };
        let sets = vec![first.clone(), lift(30.0, 12)];
        assert_eq!(best(WEIGHT, sets), Some(first));
    }

    #[test]
    fn a_session_with_no_set_has_no_best_set() {
        assert_eq!(best(WEIGHT, vec![]), None);
    }

    #[test]
    fn a_tracking_setting_reads_as_the_client_writes_it() {
        assert_eq!(Measures::of_setting("reps,weight"), Some(WEIGHT));
        assert_eq!(Measures::of_setting("time"), Some(HOLD));
        assert_eq!(Measures::of_setting("reps"), Some(REPS));
        assert_eq!(Measures::of_setting("weight"), None);
        assert_eq!(Measures::of_setting(""), None);
    }

    #[test]
    fn sets_logged_before_the_setting_existed_say_what_was_tracked() {
        assert_eq!(Measures::seen_in(&[lift(30.0, 12)]), WEIGHT);
        assert_eq!(
            Measures::seen_in(&[hold(60)]),
            Measures {
                weight: true,
                reps: false,
                time: true
            }
        );
    }
}
