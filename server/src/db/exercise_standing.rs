//! Reads the sessions of one exercise, for `exercise_standing` and for its
//! page (`services/exercise_page.rs`), or of every exercise at once, for the
//! list of Progress (`services/exercise_list.rs`).

use super::{exercise_names::failed, Database};
use crate::{
    best_set::{ExerciseSession, LoggedSet, Measures},
    errors::AppError,
    exercise_names,
    models::TRACKING_FIELDS_SETTING_KEY,
};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::Row;
use std::collections::{HashMap, HashSet};

/// One session of an exercise, as its page lists it.
pub struct LoggedSession {
    pub workout_id: i64,
    pub start_time: DateTime<Utc>,
    /// Each time the exercise stands in the session: once, as a rule.
    pub turns: Vec<Turn>,
    /// Every set of every turn, for the figures.
    pub logged: ExerciseSession,
}

/// One time the exercise stands in a session.
#[derive(Debug, Serialize)]
pub struct Turn {
    pub notes: Option<String>,
    pub sets: Vec<LoggedSet>,
}

impl Database {
    /// The sessions of the exercise `name` that count, oldest first, without
    /// the session `exclude_workout_id`. A session still running, or ended
    /// with no length, is none of them: `workout_facts` says which count. A
    /// session that holds the exercise twice comes once, with every set of
    /// both. One where it got no set comes with none.
    pub async fn exercise_sessions(
        &self,
        user_id: i64,
        name: &str,
        exclude_workout_id: Option<i64>,
    ) -> Result<Vec<LoggedSession>, AppError> {
        let spellings = self.spellings_of(user_id, name).await?;
        let mut sessions = self
            .logged_sessions(user_id, Some(&spellings), exclude_workout_id)
            .await?;
        Ok(sessions
            .remove(&exercise_names::key(name))
            .unwrap_or_default())
    }

    /// The same for every exercise the account logged, under the key of its
    /// name (`exercise_names::key`).
    pub async fn sessions_of_every_exercise(
        &self,
        user_id: i64,
    ) -> Result<HashMap<String, Vec<LoggedSession>>, AppError> {
        self.logged_sessions(user_id, None, None).await
    }

    /// The sessions of the exercises logged under `spellings`, a JSON array,
    /// and of every exercise without it.
    async fn logged_sessions(
        &self,
        user_id: i64,
        spellings: Option<&str>,
        exclude_workout_id: Option<i64>,
    ) -> Result<HashMap<String, Vec<LoggedSession>>, AppError> {
        let pool = self.pool().await;
        let rows = sqlx::query(
            r#"
            SELECT e.id, e.workout_id, e.exercise_type, e.notes,
                   e.per_side_weight, e.split_weight, w.start_time
            FROM exercises e
            JOIN workouts w ON w.id = e.workout_id
            JOIN workout_facts f ON f.workout_id = w.id
            WHERE e.user_id = ?
              AND w.user_id = ?
              AND f.counts = 1
              AND (? IS NULL OR e.exercise_type IN (SELECT value FROM json_each(?)))
              AND (? IS NULL OR e.workout_id != ?)
            ORDER BY w.start_time ASC, w.id ASC, e.start_time ASC, e.id ASC
            "#,
        )
        .bind(user_id)
        .bind(user_id)
        .bind(spellings)
        .bind(spellings)
        .bind(exclude_workout_id)
        .bind(exclude_workout_id)
        .fetch_all(&pool)
        .await
        .map_err(failed("read the sessions of an exercise"))?;

        let ids: Vec<i64> = rows.iter().map(|row| row.get("id")).collect();
        let mut sets_of = self.get_sets_for_exercises(user_id, &ids).await?;
        let mut settings_of = self.get_settings_for_exercises(user_id, &ids).await?;

        let mut sessions_of: HashMap<String, Vec<LoggedSession>> = HashMap::new();
        for row in rows {
            let name: String = row.get("exercise_type");
            let sessions = sessions_of.entry(exercise_names::key(&name)).or_default();
            let id: i64 = row.get("id");
            let workout_id: i64 = row.get("workout_id");
            let per_side_weight: bool = row.get("per_side_weight");
            let split_weight: bool = row.get("split_weight");
            let sets: Vec<LoggedSet> = sets_of
                .remove(&id)
                .unwrap_or_default()
                .into_iter()
                .map(|set| LoggedSet {
                    reps: set.reps,
                    weight: set.weight,
                    weight_left: set.weight_left,
                    weight_right: set.weight_right,
                    duration_seconds: set.duration_seconds,
                    per_side_weight,
                    split_weight,
                })
                .collect();
            let said = settings_of
                .remove(&id)
                .unwrap_or_default()
                .into_iter()
                .find(|setting| setting.setting_key == TRACKING_FIELDS_SETTING_KEY)
                .map(|setting| {
                    Measures::of_setting(&setting.setting_value)
                        .unwrap_or(Measures::REPS_AND_WEIGHT)
                });

            if sessions.last().map(|session| session.workout_id) != Some(workout_id) {
                sessions.push(LoggedSession {
                    workout_id,
                    start_time: row.get("start_time"),
                    turns: Vec::new(),
                    logged: ExerciseSession {
                        measures: Measures::REPS_AND_WEIGHT,
                        sets: Vec::new(),
                    },
                });
            }
            let Some(session) = sessions.last_mut() else {
                continue;
            };
            // What the exercise tracked in the session is what the last of its
            // turns that got a set says.
            if !sets.is_empty() {
                session.logged.measures = said.unwrap_or_else(|| Measures::seen_in(&sets));
            }
            session.logged.sets.extend(sets.iter().cloned());
            session.turns.push(Turn {
                notes: row.get("notes"),
                sets,
            });
        }

        Ok(sessions_of)
    }

    /// How many plans of the account hold the exercise `name`. One that holds
    /// it twice is one plan.
    pub async fn plans_with_exercise(&self, user_id: i64, name: &str) -> Result<usize, AppError> {
        let pool = self.pool().await;
        let entries: Vec<(i64, String)> = sqlx::query_as(
            "SELECT DISTINCT template_id, exercise_type FROM workout_template_exercises WHERE user_id = ?",
        )
        .bind(user_id)
        .fetch_all(&pool)
        .await
        .map_err(failed("read the exercises of the plans"))?;
        let plans: HashSet<i64> = entries
            .into_iter()
            .filter(|(_, planned)| exercise_names::same(planned, name))
            .map(|(plan, _)| plan)
            .collect();
        Ok(plans.len())
    }
}
