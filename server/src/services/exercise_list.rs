//! Every exercise of an account in one list, and the latest new bests: what
//! Progress opens on.
//!
//! Which set is the best, whether an exercise moves and what is a new best is
//! decided in `exercise_figures` and `new_bests`, as for the exercise's page.

use crate::{
    best_set::{ExerciseSession, LoggedSet, Measures},
    db::{Database, LoggedSession},
    errors::AppError,
    exercise_figures::{figures, line},
    exercise_names::key,
    exercise_trend::Trend,
    new_bests::new_bests,
};
use chrono::{DateTime, Utc};
use serde::Serialize;
use std::cmp::Reverse;

/// How many new bests the list goes back.
const NEW_BESTS: usize = 5;

#[derive(Debug, Serialize)]
pub struct ExerciseList {
    /// The exercise done most recently first.
    pub exercises: Vec<ListedExercise>,
    /// The latest first, at most five.
    pub new_bests: Vec<ListedBest>,
}

/// One exercise. The figures are those of its page (`ExerciseFigures`).
#[derive(Debug, Serialize)]
pub struct ListedExercise {
    /// The spelling used most recently.
    pub name: String,
    /// When its latest session started.
    pub last_done: DateTime<Utc>,
    pub sessions: usize,
    pub compared: usize,
    pub tracked: Measures,
    /// The best set of the latest session.
    pub latest: LoggedSet,
    pub trend: Trend,
    /// How high each of the last 12 sessions stands among them, oldest first.
    pub line: Vec<usize>,
}

#[derive(Debug, Serialize)]
pub struct ListedBest {
    pub name: String,
    /// When its session started.
    pub start_time: DateTime<Utc>,
    pub tracked: Measures,
    pub set: LoggedSet,
    /// The best set until then.
    pub previous: LoggedSet,
}

pub async fn get_exercise_list(db: &Database, user_id: i64) -> Result<ExerciseList, AppError> {
    let mut sessions_of = db.sessions_of_every_exercise(user_id).await?;
    let mut exercises = Vec::new();
    let mut bests = Vec::new();
    for name in db.exercise_names(user_id).await? {
        let sessions = sessions_of.remove(&key(&name)).unwrap_or_default();
        if let Some((exercise, its_bests)) = listed(name, sessions) {
            exercises.push(exercise);
            bests.extend(its_bests);
        }
    }

    // Two exercises of one session: the one done more often first, as drawn.
    exercises.sort_by_key(|exercise| (Reverse(exercise.last_done), Reverse(exercise.sessions)));
    bests.sort_by_key(|best: &ListedBest| Reverse(best.start_time));
    bests.truncate(NEW_BESTS);
    Ok(ExerciseList {
        exercises,
        new_bests: bests,
    })
}

/// The exercise `name` and its new bests, from its sessions, oldest first.
/// `None` when it never got a set in a session that counts.
fn listed(
    name: String,
    mut sessions: Vec<LoggedSession>,
) -> Option<(ListedExercise, Vec<ListedBest>)> {
    sessions.retain(|session| !session.logged.sets.is_empty());
    let last_done = sessions.last()?.start_time;
    let (starts, logged): (Vec<DateTime<Utc>>, Vec<ExerciseSession>) = sessions
        .into_iter()
        .map(|session| (session.start_time, session.logged))
        .unzip();
    let figures = figures(&logged);
    let tracked = figures.tracked?;

    let bests = new_bests(&logged, tracked)
        .into_iter()
        .map(|best| ListedBest {
            name: name.clone(),
            start_time: starts[best.session],
            tracked,
            set: best.set.clone(),
            previous: best.previous.clone(),
        })
        .collect();
    let exercise = ListedExercise {
        name,
        last_done,
        sessions: figures.sessions,
        compared: figures.compared,
        tracked,
        latest: figures.latest?,
        trend: figures.trend,
        line: line(&logged, tracked),
    };
    Some((exercise, bests))
}
