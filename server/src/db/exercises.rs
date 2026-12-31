use super::{activity, Database};
use crate::{errors::AppError, models::*};
use chrono::{DateTime, Utc};
use log::{debug, error, info};
use std::collections::HashMap;

/// Ids as the JSON array a query hands to `json_each`. A list of `?` would stop
/// at the number of values one query can bind, and an account's exercises can
/// outgrow it.
fn json_ids(ids: &[i64]) -> String {
    serde_json::json!(ids).to_string()
}

impl Database {
    // A replay can return an earlier create, even after another rename.
    pub async fn saved_exercise_name(
        &self,
        user: i64,
        id: i64,
    ) -> Result<Option<String>, AppError> {
        let pool = self.pool().await;
        sqlx::query_scalar("SELECT exercise_type FROM exercises WHERE user_id = ? AND id = ?")
            .bind(user)
            .bind(id)
            .fetch_optional(&pool)
            .await
            .map_err(AppError::DatabaseError)
    }

    pub async fn create_exercise(
        &self,
        user_id: i64,
        workout_id: i64,
        req: &CreateExerciseRequest,
    ) -> Result<i64, AppError> {
        debug!(
            target: "database",
            "Creating exercise '{}' for workout #{}",
            req.exercise_type,
            workout_id
        );

        let pool = self.pool().await;
        let mut tx = pool
            .begin_with(super::WRITING)
            .await
            .map_err(AppError::DatabaseError)?;

        let session = activity::session(&mut tx, user_id, workout_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Workout #{} not found", workout_id)))?;

        let split_weight = req.split_weight.unwrap_or(false);
        let per_side_weight = req.per_side_weight.unwrap_or(false) || split_weight;

        let current_name = super::rename::current(&mut tx, user_id, &req.exercise_type).await?;
        let result = sqlx::query!(
            r#"
            INSERT INTO exercises (user_id, workout_id, exercise_type, start_time, end_time, notes, per_side_weight, split_weight)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            RETURNING id as "id!: i64"
            "#,
            user_id,
            workout_id,
            current_name,
            req.start_time,
            req.start_time, // Initially set end_time to start_time
            req.notes,
            per_side_weight,
            split_weight,
        )
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| {
            error!(target: "database", "Failed to create exercise: {}", e);
            AppError::DatabaseError(e)
        })?;

        let exercise_id = result.id;

        if let Some(settings) = &req.settings {
            for setting in settings {
                sqlx::query!(
                    r#"
                    INSERT INTO exercise_settings (user_id, exercise_id, setting_key, setting_value)
                    VALUES (?, ?, ?, ?)
                    "#,
                    user_id,
                    exercise_id,
                    setting.key,
                    setting.value
                )
                .execute(&mut *tx)
                .await
                .map_err(|e| {
                    error!(target: "database", "Failed to create exercise setting: {}", e);
                    AppError::DatabaseError(e)
                })?;
            }
        }

        // An exercise that is added is something logged, at the time the
        // device gave it.
        activity::something_logged(&mut tx, user_id, &session, Utc::now()).await?;

        tx.commit().await.map_err(AppError::DatabaseError)?;

        info!(target: "database", "Created exercise #{}", exercise_id);
        Ok(exercise_id)
    }

    pub async fn update_exercise(
        &self,
        user_id: i64,
        id: i64,
        req: &UpdateExerciseRequest,
    ) -> Result<(), AppError> {
        debug!(
            target: "database",
            "Updating exercise #{} end time to {}",
            id,
            req.end_time
        );

        let pool = self.pool().await;
        let mut tx = pool
            .begin_with(super::WRITING)
            .await
            .map_err(AppError::DatabaseError)?;

        let exists = sqlx::query_scalar!(
            r#"SELECT COUNT(*) as "count!: i64" FROM exercises WHERE id = ? AND user_id = ?"#,
            id,
            user_id
        )
        .fetch_one(&mut *tx)
        .await
        .map_err(AppError::DatabaseError)?;
        if exists == 0 {
            return Err(AppError::NotFound(format!("Exercise #{} not found", id)));
        }

        sqlx::query!(
            r#"
            UPDATE exercises
            SET end_time = ?, notes = ?
            WHERE id = ? AND user_id = ?
            "#,
            req.end_time,
            req.notes,
            id,
            user_id,
        )
        .execute(&mut *tx)
        .await
        .map_err(|e| {
            error!(target: "database", "Failed to update exercise: {}", e);
            AppError::DatabaseError(e)
        })?;

        let mut per_side_weight = req.per_side_weight;
        let mut split_weight = req.split_weight;

        // Enforce invariants:
        // - split_weight implies per_side_weight
        // - disabling per_side_weight also disables split_weight
        if per_side_weight == Some(false) {
            split_weight = Some(false);
        } else if split_weight == Some(true) {
            per_side_weight = Some(true);
        }

        if per_side_weight.is_some() || split_weight.is_some() {
            sqlx::query!(
                r#"
                UPDATE exercises
                SET per_side_weight = COALESCE(?, per_side_weight),
                    split_weight = COALESCE(?, split_weight)
                WHERE id = ? AND user_id = ?
                "#,
                per_side_weight,
                split_weight,
                id,
                user_id
            )
            .execute(&mut *tx)
            .await
            .map_err(|e| {
                error!(target: "database", "Failed to update exercise flags: {}", e);
                AppError::DatabaseError(e)
            })?;
        }

        if let Some(settings) = &req.settings {
            sqlx::query!(
                r#"
                DELETE FROM exercise_settings
                WHERE exercise_id = ? AND user_id = ?
                "#,
                id,
                user_id
            )
            .execute(&mut *tx)
            .await
            .map_err(|e| {
                error!(target: "database", "Failed to delete exercise settings: {}", e);
                AppError::DatabaseError(e)
            })?;

            for setting in settings {
                sqlx::query!(
                    r#"
                    INSERT INTO exercise_settings (user_id, exercise_id, setting_key, setting_value)
                    VALUES (?, ?, ?, ?)
                    "#,
                    user_id,
                    id,
                    setting.key,
                    setting.value
                )
                .execute(&mut *tx)
                .await
                .map_err(|e| {
                    error!(target: "database", "Failed to create exercise setting: {}", e);
                    AppError::DatabaseError(e)
                })?;
            }
        }

        // Ending an exercise, a note and a setting are not something logged:
        // the session's last activity stays (`session_activity.rs`).
        tx.commit().await.map_err(AppError::DatabaseError)?;

        info!(target: "database", "Updated exercise #{}", id);
        Ok(())
    }

    /// Stores one set with the time it was logged, and tells the session.
    pub async fn create_set(
        &self,
        user_id: i64,
        exercise_id: i64,
        req: &CreateSetRequest,
    ) -> Result<Set, AppError> {
        debug!(
            target: "database",
            "Creating set for exercise #{}: {}x{}kg duration={:?}",
            exercise_id,
            req.reps,
            req.weight,
            req.duration_seconds
        );

        let pool = self.pool().await;
        let mut tx = pool
            .begin_with(super::WRITING)
            .await
            .map_err(AppError::DatabaseError)?;
        let session = activity::session_of_exercise(&mut tx, user_id, exercise_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Exercise #{} not found", exercise_id)))?;

        let now = Utc::now();
        let logged_at = req
            .logged_at
            .or_else(|| session.times.time_of_a_set_sent_without(now));
        let set = insert_set(&mut tx, user_id, exercise_id, req, logged_at).await?;
        if logged_at.is_some() {
            activity::something_logged(&mut tx, user_id, &session, now).await?;
        }

        tx.commit().await.map_err(AppError::DatabaseError)?;

        debug!(target: "database", "Created set #{:?}", set.id);
        Ok(set)
    }

    /// Replaces every set of an exercise. A set keeps the time the request
    /// gives it. One the request gives no time keeps the time of the set that
    /// stood in its place, and a set in a new place gets the server's clock
    /// while the session is being logged, and none in an old session.
    pub async fn replace_sets_for_exercise(
        &self,
        user_id: i64,
        exercise_id: i64,
        sets: &[CreateSetRequest],
    ) -> Result<Vec<Set>, AppError> {
        debug!(
            target: "database",
            "Replacing {} sets for exercise #{}",
            sets.len(),
            exercise_id
        );

        let pool = self.pool().await;
        let mut tx = pool
            .begin_with(super::WRITING)
            .await
            .map_err(AppError::DatabaseError)?;
        let session = activity::session_of_exercise(&mut tx, user_id, exercise_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Exercise #{} not found", exercise_id)))?;

        let times_before: Vec<Option<DateTime<Utc>>> = sqlx::query_scalar(
            "SELECT logged_at FROM sets WHERE exercise_id = ? AND user_id = ? ORDER BY id",
        )
        .bind(exercise_id)
        .bind(user_id)
        .fetch_all(&mut *tx)
        .await
        .map_err(|e| {
            error!(target: "database", "Failed to read the times of the sets: {}", e);
            AppError::DatabaseError(e)
        })?;

        sqlx::query!(
            r#"
            DELETE FROM sets
            WHERE exercise_id = ? AND user_id = ?
            "#,
            exercise_id,
            user_id
        )
        .execute(&mut *tx)
        .await
        .map_err(|e| {
            error!(target: "database", "Failed to delete sets: {}", e);
            AppError::DatabaseError(e)
        })?;

        let now = Utc::now();
        let mut created = Vec::with_capacity(sets.len());
        for (place, req) in sets.iter().enumerate() {
            let logged_at = req.logged_at.or_else(|| match times_before.get(place) {
                Some(before) => *before,
                None => session.times.time_of_a_set_sent_without(now),
            });
            created.push(insert_set(&mut tx, user_id, exercise_id, req, logged_at).await?);
        }

        if created.iter().any(|set| set.logged_at.is_some()) {
            activity::something_logged(&mut tx, user_id, &session, now).await?;
        }

        tx.commit().await.map_err(AppError::DatabaseError)?;

        info!(
            target: "database",
            "Replaced sets for exercise #{}",
            exercise_id
        );
        Ok(created)
    }

    pub async fn get_exercises_for_workout(
        &self,
        user_id: i64,
        workout_id: i64,
    ) -> Result<Vec<Exercise>, AppError> {
        debug!(target: "database", "Fetching exercises for workout #{}", workout_id);

        let pool = self.pool().await;
        let rows = sqlx::query!(
            r#"
            SELECT 
                id as "id?",
                workout_id,
                exercise_type,
                start_time as "start_time: DateTime<Utc>",
                end_time as "end_time: DateTime<Utc>",
                notes,
                per_side_weight as "per_side_weight: bool",
                split_weight as "split_weight: bool"
            FROM exercises
            WHERE workout_id = ? AND user_id = ?
            "#,
            workout_id,
            user_id
        )
        .fetch_all(&pool)
        .await
        .map_err(|e| {
            error!(target: "database", "Failed to fetch exercises: {}", e);
            AppError::DatabaseError(e)
        })?;

        let exercise_ids: Vec<i64> = rows
            .iter()
            .map(|row| {
                row.id
                    .ok_or_else(|| AppError::InternalError("Exercise row missing id".to_string()))
            })
            .collect::<Result<_, _>>()?;
        let mut settings_by_exercise = self
            .get_settings_for_exercises(user_id, &exercise_ids)
            .await?;

        let mut exercises = Vec::with_capacity(rows.len());
        for (row, id) in rows.into_iter().zip(exercise_ids) {
            exercises.push(Exercise {
                id: Some(id),
                workout_id: row.workout_id,
                exercise_type: row.exercise_type,
                start_time: row.start_time,
                end_time: row.end_time,
                notes: row.notes,
                per_side_weight: row.per_side_weight,
                split_weight: row.split_weight,
                settings: settings_by_exercise.remove(&id).unwrap_or_default(),
            });
        }

        debug!(target: "database", "Found {} exercises for workout #{}", exercises.len(), workout_id);
        Ok(exercises)
    }

    pub async fn get_sets_for_exercise(
        &self,
        user_id: i64,
        exercise_id: i64,
    ) -> Result<Vec<Set>, AppError> {
        debug!(target: "database", "Fetching sets for exercise #{}", exercise_id);

        let pool = self.pool().await;
        let sets = sqlx::query_as!(
            Set,
            r#"
            SELECT id as "id?", exercise_id, reps, weight, weight_left, weight_right, duration_seconds, notes,
                   logged_at as "logged_at: DateTime<Utc>"
            FROM sets
            WHERE exercise_id = ? AND user_id = ?
            ORDER BY id
            "#,
            exercise_id,
            user_id
        )
        .fetch_all(&pool)
        .await
        .map_err(|e| {
            error!(target: "database", "Failed to fetch sets: {}", e);
            AppError::DatabaseError(e)
        })?;

        debug!(target: "database", "Found {} sets for exercise #{}", sets.len(), exercise_id);
        Ok(sets)
    }

    /// The exercise as it was in the latest session that counts and in which
    /// it got a set, with the start of that session and every set it got there. These are the sessions the
    /// standing counts (`db/exercise_standing.rs`).
    pub async fn get_last_exercise_data(
        &self,
        user_id: i64,
        exercise_type: &str,
        exclude_workout_id: Option<i64>,
    ) -> Result<Option<(DateTime<Utc>, Exercise, Vec<Set>)>, AppError> {
        debug!(target: "database", "Fetching last data for exercise type: {}", exercise_type);

        let spellings = self.spellings_of(user_id, exercise_type).await?;
        let pool = self.pool().await;
        let row = sqlx::query!(
            r#"
            SELECT
                e.id as "id?",
                e.workout_id,
                w.start_time as "session_start: DateTime<Utc>",
                e.exercise_type,
                e.start_time as "start_time: DateTime<Utc>",
                e.end_time as "end_time: DateTime<Utc>",
                e.notes,
                e.per_side_weight as "per_side_weight: bool",
                e.split_weight as "split_weight: bool"
            FROM exercises e
            JOIN workouts w ON w.id = e.workout_id
            WHERE e.user_id = ?
              AND e.exercise_type IN (SELECT value FROM json_each(?))
              AND (?3 IS NULL OR e.workout_id != ?3)
              AND e.workout_id IN (SELECT workout_id FROM workout_facts WHERE counts = 1)
              AND EXISTS (SELECT 1 FROM sets WHERE sets.exercise_id = e.id)
            -- The session's start says which is the latest, as in the standing:
            -- it can be changed afterwards, and the exercise keeps its own time.
            ORDER BY w.start_time DESC, w.id DESC, e.start_time DESC, e.id DESC
            LIMIT 1
            "#,
            user_id,
            spellings,
            exclude_workout_id
        )
        .fetch_optional(&pool)
        .await
        .map_err(|e| {
            error!(target: "database", "Failed to fetch last exercise data: {}", e);
            AppError::DatabaseError(e)
        })?;

        if let Some(row) = row {
            let exercise_id = row.id.ok_or_else(|| {
                AppError::InternalError("Exercise row missing id for sets lookup".to_string())
            })?;
            let sets = self
                .sets_of_every_turn(user_id, row.workout_id, &spellings)
                .await?;

            let mut exercise = Exercise {
                id: row.id,
                workout_id: row.workout_id,
                exercise_type: row.exercise_type,
                start_time: row.start_time,
                end_time: row.end_time,
                notes: row.notes,
                per_side_weight: row.per_side_weight,
                split_weight: row.split_weight,
                settings: Vec::new(),
            };

            exercise.settings = self.get_settings_for_exercise(user_id, exercise_id).await?;
            Ok(Some((row.session_start, exercise, sets)))
        } else {
            Ok(None)
        }
    }

    /// The sets of one exercise in one session, in the order they were
    /// logged: a session may hold the exercise more than once, and it is one
    /// exercise with all its sets. `spellings` is what `spellings_of` gave.
    async fn sets_of_every_turn(
        &self,
        user_id: i64,
        workout_id: i64,
        spellings: &str,
    ) -> Result<Vec<Set>, AppError> {
        let pool = self.pool().await;
        let turns: Vec<i64> = sqlx::query_scalar(
            r#"
            SELECT id FROM exercises
            WHERE user_id = ?
              AND workout_id = ?
              AND exercise_type IN (SELECT value FROM json_each(?))
            ORDER BY start_time ASC, id ASC
            "#,
        )
        .bind(user_id)
        .bind(workout_id)
        .bind(spellings)
        .fetch_all(&pool)
        .await
        .map_err(|e| {
            error!(target: "database", "Failed to fetch the turns of an exercise: {}", e);
            AppError::DatabaseError(e)
        })?;

        let mut sets_of = self.get_sets_for_exercises(user_id, &turns).await?;
        Ok(turns
            .iter()
            .flat_map(|turn| sets_of.remove(turn).unwrap_or_default())
            .collect())
    }

    pub async fn get_settings_for_exercise(
        &self,
        user_id: i64,
        exercise_id: i64,
    ) -> Result<Vec<ExerciseSetting>, AppError> {
        let pool = self.pool().await;
        let rows = sqlx::query_as!(
            ExerciseSetting,
            r#"
            SELECT id as "id?", exercise_id, setting_key, setting_value
            FROM exercise_settings
            WHERE exercise_id = ? AND user_id = ?
            ORDER BY id ASC
            "#,
            exercise_id,
            user_id
        )
        .fetch_all(&pool)
        .await
        .map_err(|e| {
            error!(target: "database", "Failed to fetch exercise settings: {}", e);
            AppError::DatabaseError(e)
        })?;

        Ok(rows)
    }

    /// Batch-fetch sets for many exercises in a single query, grouped by
    /// exercise_id. Avoids the N+1 fan-out of calling get_sets_for_exercise in a
    /// loop (B-MED-9). Exercises with no sets are simply absent from the map.
    pub async fn get_sets_for_exercises(
        &self,
        user_id: i64,
        exercise_ids: &[i64],
    ) -> Result<HashMap<i64, Vec<Set>>, AppError> {
        let mut grouped: HashMap<i64, Vec<Set>> = HashMap::new();
        if exercise_ids.is_empty() {
            return Ok(grouped);
        }

        let pool = self.pool().await;
        let sets = sqlx::query_as::<_, Set>(
            "SELECT id, exercise_id, reps, weight, weight_left, weight_right, duration_seconds, notes, logged_at \
             FROM sets \
             WHERE user_id = ? AND exercise_id IN (SELECT value FROM json_each(?)) \
             ORDER BY id ASC",
        )
        .bind(user_id)
        .bind(json_ids(exercise_ids))
        .fetch_all(&pool)
        .await
        .map_err(|e| {
            error!(target: "database", "Failed to batch-fetch sets: {}", e);
            AppError::DatabaseError(e)
        })?;

        for set in sets {
            grouped.entry(set.exercise_id).or_default().push(set);
        }
        Ok(grouped)
    }

    /// Batch-fetch settings for many exercises in a single query, grouped by
    /// exercise_id. Avoids the N+1 fan-out of calling get_settings_for_exercise
    /// in a loop (B-MED-9). Exercises with no settings are absent from the map.
    pub async fn get_settings_for_exercises(
        &self,
        user_id: i64,
        exercise_ids: &[i64],
    ) -> Result<HashMap<i64, Vec<ExerciseSetting>>, AppError> {
        let mut grouped: HashMap<i64, Vec<ExerciseSetting>> = HashMap::new();
        if exercise_ids.is_empty() {
            return Ok(grouped);
        }

        let pool = self.pool().await;
        let rows = sqlx::query_as::<_, ExerciseSetting>(
            "SELECT id, exercise_id, setting_key, setting_value \
             FROM exercise_settings \
             WHERE user_id = ? AND exercise_id IN (SELECT value FROM json_each(?)) \
             ORDER BY id ASC",
        )
        .bind(user_id)
        .bind(json_ids(exercise_ids))
        .fetch_all(&pool)
        .await
        .map_err(|e| {
            error!(target: "database", "Failed to batch-fetch exercise settings: {}", e);
            AppError::DatabaseError(e)
        })?;

        for setting in rows {
            grouped
                .entry(setting.exercise_id)
                .or_default()
                .push(setting);
        }
        Ok(grouped)
    }

    pub async fn delete_exercise(&self, user_id: i64, id: i64) -> Result<(), AppError> {
        debug!(target: "database", "Deleting exercise #{}", id);

        let pool = self.pool().await;
        // With CASCADE DELETE, we only need to delete the exercise
        // and all related sets will be automatically deleted
        let res = sqlx::query!(
            r#"
            DELETE FROM exercises
            WHERE id = ? AND user_id = ?
            "#,
            id,
            user_id,
        )
        .execute(&pool)
        .await
        .map_err(|e| {
            error!(target: "database", "Failed to delete exercise: {}", e);
            AppError::DatabaseError(e)
        })?;

        if res.rows_affected() == 0 {
            return Err(AppError::NotFound(format!("Exercise #{} not found", id)));
        }

        info!(target: "database", "Deleted exercise #{} and its sets", id);
        Ok(())
    }
}

/// Writes one set, on the caller's transaction.
async fn insert_set(
    conn: &mut sqlx::SqliteConnection,
    user_id: i64,
    exercise_id: i64,
    req: &CreateSetRequest,
    logged_at: Option<DateTime<Utc>>,
) -> Result<Set, AppError> {
    let id: i64 = sqlx::query_scalar(
        r#"
        INSERT INTO sets (user_id, exercise_id, reps, weight, weight_left, weight_right, duration_seconds, notes, logged_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        RETURNING id
        "#,
    )
    .bind(user_id)
    .bind(exercise_id)
    .bind(req.reps)
    .bind(req.weight)
    .bind(req.weight_left)
    .bind(req.weight_right)
    .bind(req.duration_seconds)
    .bind(&req.notes)
    .bind(logged_at)
    .fetch_one(conn)
    .await
    .map_err(|e| {
        error!(target: "database", "Failed to create set: {}", e);
        AppError::DatabaseError(e)
    })?;

    Ok(Set {
        id: Some(id),
        exercise_id,
        reps: req.reps,
        weight: req.weight,
        weight_left: req.weight_left,
        weight_right: req.weight_right,
        duration_seconds: req.duration_seconds,
        notes: req.notes.clone(),
        logged_at,
    })
}
