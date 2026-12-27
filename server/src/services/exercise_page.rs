//! Everything about one exercise of an account: its figures, and every session
//! of it. The page of the exercise shows both, the agent door the figures.

use crate::{
    best_set::{comparable_best, ExerciseSession, LoggedSet},
    db::{Database, LoggedSession, Turn},
    errors::AppError,
    exercise_figures::{figures, ExerciseFigures},
    exercise_names::same,
};
use chrono::{DateTime, Utc};
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct ExerciseSummary {
    /// The spelling used most recently.
    pub name: String,
    /// How many plans hold the exercise.
    pub plans: usize,
    /// When its first session started.
    pub since: Option<DateTime<Utc>>,
    #[serde(flatten)]
    pub figures: ExerciseFigures,
}

#[derive(Debug, Serialize)]
pub struct ExercisePage {
    #[serde(flatten)]
    pub summary: ExerciseSummary,
    /// Every session in which the exercise got a set, newest first.
    pub history: Vec<PageSession>,
}

#[derive(Debug, Serialize)]
pub struct PageSession {
    pub workout_id: i64,
    pub start_time: DateTime<Utc>,
    /// Its best set. Absent when the session did not track what the exercise
    /// is judged by.
    pub best: Option<SessionBest>,
    pub turns: Vec<Turn>,
}

#[derive(Debug, Serialize)]
pub struct SessionBest {
    #[serde(flatten)]
    pub set: LoggedSet,
    /// The weight sets are compared by: both sides together.
    pub total_weight: f64,
}

pub async fn get_exercise_summary(
    db: &Database,
    user_id: i64,
    asked: &str,
) -> Result<ExerciseSummary, AppError> {
    Ok(get_exercise_page(db, user_id, asked).await?.summary)
}

/// The page of the exercise `asked`, under any of its spellings. An account
/// that never logged or planned it gets "not found", also when another account did.
pub async fn get_exercise_page(
    db: &Database,
    user_id: i64,
    asked: &str,
) -> Result<ExercisePage, AppError> {
    let name = db
        .directory(user_id)
        .await?
        .into_iter()
        .map(|entry| entry.name)
        .find(|name| same(name, asked))
        .ok_or_else(|| AppError::NotFound("No such exercise".to_string()))?;
    let plans = db.plans_with_exercise(user_id, &name).await?;
    let mut sessions = db.exercise_sessions(user_id, &name, None).await?;
    sessions.retain(|session| !session.logged.sets.is_empty());

    let since = sessions.first().map(|session| session.start_time);
    let logged: Vec<ExerciseSession> = sessions
        .iter()
        .map(|session| session.logged.clone())
        .collect();
    let figures = figures(&logged);
    let history = sessions
        .into_iter()
        .rev()
        .map(|session| page_session(session, &figures))
        .collect();

    Ok(ExercisePage {
        summary: ExerciseSummary {
            name,
            plans,
            since,
            figures,
        },
        history,
    })
}

fn page_session(session: LoggedSession, figures: &ExerciseFigures) -> PageSession {
    let best = figures
        .tracked
        .and_then(|by| comparable_best(&session.logged, by))
        .map(|set| SessionBest {
            total_weight: set.total_weight(),
            set: set.clone(),
        });
    PageSession {
        workout_id: session.workout_id,
        start_time: session.start_time,
        best,
        turns: session.turns,
    }
}
