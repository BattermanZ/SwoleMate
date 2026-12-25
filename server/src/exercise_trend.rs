//! Whether an exercise moves: the best set of its last three sessions against
//! the best of the three before.
//!
//! The rule of `docs/decisions.md`, "The rules behind the figures", and this
//! is the only place that applies it. With fewer than four sessions there is no
//! trend yet. With four or five, "the three before" are the one or two there
//! are. Which set is better is `best_set`'s to say.

use crate::best_set::{best_of, rank, LoggedSet, Measures};
use serde::Serialize;
use std::cmp::Ordering;

/// How many sessions each side of the comparison holds at most.
const SIDE: usize = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Direction {
    Up,
    Holding,
    Down,
    /// Too new to tell.
    New,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Trend {
    pub direction: Direction,
    /// The best set of the three sessions before the last three, as it was
    /// logged. Absent when it is too new to tell.
    pub before: Option<LoggedSet>,
}

/// `bests` holds the best set of each session that can be compared, oldest
/// first, all judged by `by`.
pub fn trend(bests: &[&LoggedSet], by: Measures) -> Trend {
    let (earlier, last) = bests.split_at(bests.len().saturating_sub(SIDE));
    let three_before = &earlier[earlier.len().saturating_sub(SIDE)..];
    let (Some(now), Some(before)) = (
        best_of(last.iter().copied(), by),
        best_of(three_before.iter().copied(), by),
    ) else {
        return Trend {
            direction: Direction::New,
            before: None,
        };
    };
    Trend {
        direction: match rank(now, by).cmp(&rank(before, by)) {
            Ordering::Greater => Direction::Up,
            Ordering::Equal => Direction::Holding,
            Ordering::Less => Direction::Down,
        },
        before: Some(before.clone()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::best_set::tests::{hold, lift, reps, HOLD, REPS, WEIGHT};

    fn of(by: Measures, bests: &[LoggedSet]) -> (Direction, Option<LoggedSet>) {
        let bests: Vec<&LoggedSet> = bests.iter().collect();
        let found = trend(&bests, by);
        (found.direction, found.before)
    }

    #[test]
    fn an_exercise_with_weight() {
        let rising = [70.0, 75.0, 75.0, 80.0, 80.0, 85.0].map(|weight| lift(weight, 10));
        assert_eq!(
            of(WEIGHT, &rising),
            (Direction::Up, Some(lift(75.0, 10))),
            "rising"
        );
        let more_reps = [8, 8, 8, 8, 8, 9].map(|count| lift(80.0, count));
        assert_eq!(
            of(WEIGHT, &more_reps),
            (Direction::Up, Some(lift(80.0, 8))),
            "rising by one rep at the same weight"
        );
        let flat = [30.0; 6].map(|weight| lift(weight, 12));
        assert_eq!(
            of(WEIGHT, &flat),
            (Direction::Holding, Some(lift(30.0, 12))),
            "flat"
        );
        let falling = [40.0, 40.0, 37.5, 37.5, 35.0, 35.0].map(|weight| lift(weight, 10));
        assert_eq!(
            of(WEIGHT, &falling),
            (Direction::Down, Some(lift(40.0, 10))),
            "falling"
        );
        assert_eq!(
            of(WEIGHT, &rising[..3]),
            (Direction::New, None),
            "three sessions"
        );
        assert_eq!(
            of(WEIGHT, &rising[..1]),
            (Direction::New, None),
            "one session"
        );
    }

    #[test]
    fn an_exercise_with_reps_only() {
        assert_eq!(
            of(REPS, &[9, 10, 10, 12, 12, 14].map(reps)),
            (Direction::Up, Some(reps(10))),
            "rising"
        );
        assert_eq!(
            of(REPS, &[15; 6].map(reps)),
            (Direction::Holding, Some(reps(15))),
            "flat"
        );
        assert_eq!(
            of(REPS, &[14, 12, 12, 10, 10, 9].map(reps)),
            (Direction::Down, Some(reps(14))),
            "falling"
        );
        assert_eq!(
            of(REPS, &[10, 12, 14].map(reps)),
            (Direction::New, None),
            "three sessions"
        );
        assert_eq!(of(REPS, &[reps(10)]), (Direction::New, None), "one session");
    }

    #[test]
    fn a_hold() {
        assert_eq!(
            of(HOLD, &[45, 50, 60, 60, 70, 75].map(hold)),
            (Direction::Up, Some(hold(60))),
            "rising"
        );
        assert_eq!(
            of(HOLD, &[300; 6].map(hold)),
            (Direction::Holding, Some(hold(300))),
            "flat"
        );
        assert_eq!(
            of(HOLD, &[75, 70, 60, 60, 50, 45].map(hold)),
            (Direction::Down, Some(hold(75))),
            "falling"
        );
        assert_eq!(
            of(HOLD, &[45, 60, 75].map(hold)),
            (Direction::New, None),
            "three sessions"
        );
        assert_eq!(of(HOLD, &[hold(45)]), (Direction::New, None), "one session");
    }

    #[test]
    fn the_best_of_three_counts_and_not_the_latest() {
        // A light last session after two heavier ones is no fall.
        let bests = [30.0, 30.0, 30.0, 32.5, 32.5, 25.0].map(|weight| lift(weight, 10));
        assert_eq!(of(WEIGHT, &bests), (Direction::Up, Some(lift(30.0, 10))));
    }

    #[test]
    fn four_sessions_compare_the_last_three_with_the_first() {
        let bests = [30.0, 27.5, 27.5, 27.5].map(|weight| lift(weight, 10));
        assert_eq!(of(WEIGHT, &bests), (Direction::Down, Some(lift(30.0, 10))));
    }

    #[test]
    fn sessions_before_the_last_six_play_no_part() {
        let bests = [90.0, 30.0, 30.0, 30.0, 30.0, 30.0, 30.0].map(|weight| lift(weight, 10));
        assert_eq!(
            of(WEIGHT, &bests),
            (Direction::Holding, Some(lift(30.0, 10)))
        );
    }
}
