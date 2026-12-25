//! Reads the sessions of one exercise, for `exercise_standing`.

use super::{exercise_names::failed, Database};
use crate::{
    best_set::{ExerciseSession, LoggedSet, Measures},
    errors::AppError,
    models::TRACKING_FIELDS_SETTING_KEY,
};
use sqlx::Row;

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
    ) -> Result<Vec<ExerciseSession>, AppError> {
        let spellings = self.spellings_of(user_id, name).await?;
        let pool = self.pool().await;
        let rows = sqlx::query(
            r#"
            SELECT e.id, e.workout_id, e.per_side_weight, e.split_weight
            FROM exercises e
            JOIN workouts w ON w.id = e.workout_id
            JOIN workout_facts f ON f.workout_id = w.id
            WHERE e.user_id = ?
              AND w.user_id = ?
              AND f.counts = 1
              AND e.exercise_type IN (SELECT value FROM json_each(?))
              AND (? IS NULL OR e.workout_id != ?)
            ORDER BY w.start_time ASC, w.id ASC, e.start_time ASC, e.id ASC
            "#,
        )
        .bind(user_id)
        .bind(user_id)
        .bind(&spellings)
        .bind(exclude_workout_id)
        .bind(exclude_workout_id)
        .fetch_all(&pool)
        .await
        .map_err(failed("read the sessions of an exercise"))?;

        let ids: Vec<i64> = rows.iter().map(|row| row.get("id")).collect();
        let mut sets_of = self.get_sets_for_exercises(user_id, &ids).await?;
        let mut settings_of = self.get_settings_for_exercises(user_id, &ids).await?;

        // One entry per session, and what the exercise tracked in it: what the
        // last of its turns that got a set says.
        let mut sessions: Vec<(i64, Option<Measures>, Vec<LoggedSet>)> = Vec::new();
        for row in rows {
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

            if sessions.last().map(|session| session.0) != Some(workout_id) {
                sessions.push((workout_id, None, Vec::new()));
            }
            let Some(session) = sessions.last_mut() else {
                continue;
            };
            if !sets.is_empty() {
                session.1 = Some(said.unwrap_or_else(|| Measures::seen_in(&sets)));
            }
            session.2.extend(sets);
        }

        Ok(sessions
            .into_iter()
            .map(|(_, measures, sets)| ExerciseSession {
                measures: measures.unwrap_or(Measures::REPS_AND_WEIGHT),
                sets,
            })
            .collect())
    }
}
