//! The plan a session was started from.
//!
//! A session started from a plan keeps the plan's id, its name and a copy of
//! its ordered exercises with their configuration, taken at the start. This
//! module is the only code that writes or reads that copy. Starting creates no
//! exercise: one is created when the person gets to it.
//!
//! Runtime-checked (non-macro) queries, so the tables of migration 18 need no
//! entry in the offline query data.

use super::Database;
use crate::{errors::AppError, models::*};
use log::{error, info};
use sqlx::Row;

pub(crate) const ONE_SESSION_AT_A_TIME: &str =
    "You already have an active session. End or cancel it before starting a new one.";

/// What a start does when the person already has a running session.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WhenOneRuns {
    /// Today's picker, the Plans page and the agent door: the start is refused.
    Refuse,
    /// A session logged with no connection and sent later: it is never refused.
    StartAnyway,
}

fn failed(what: &'static str) -> impl FnOnce(sqlx::Error) -> AppError {
    move |e| {
        error!(target: "database", "Failed to {}: {}", what, e);
        AppError::DatabaseError(e)
    }
}

impl Database {
    /// Starts a session that holds `plan`, in one step: the session and the
    /// copy exist together or not at all.
    ///
    /// `req` gives the session's times and notes and `plan` the plan to copy:
    /// a plan inside `req` is not read. With `WhenOneRuns::Refuse` the check is
    /// part of the insert, so two starts sent at once cannot both pass it.
    pub async fn create_workout_from_plan(
        &self,
        user_id: i64,
        req: &CreateWorkoutRequest,
        plan: &SessionPlanRequest,
        when_one_runs: WhenOneRuns,
    ) -> Result<i64, AppError> {
        let pool = self.pool().await;
        let mut tx = pool.begin().await.map_err(AppError::DatabaseError)?;

        let created = sqlx::query(
            r#"
            INSERT INTO workouts (
                user_id, date, start_time, end_time, notes,
                timezone_offset_minutes, last_activity_time
            )
            SELECT ?, ?, ?, ?, ?, ?, ?
            WHERE NOT ? OR NOT EXISTS (
                SELECT 1 FROM workout_facts WHERE user_id = ? AND running = 1
            )
            RETURNING id
            "#,
        )
        .bind(user_id)
        .bind(req.date)
        .bind(req.start_time)
        .bind(req.start_time)
        .bind(&req.notes)
        .bind(req.timezone_offset_minutes)
        .bind(req.start_time)
        .bind(when_one_runs == WhenOneRuns::Refuse)
        .bind(user_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(failed("start a session from a plan"))?;

        // Refused: the transaction ends here and leaves nothing behind.
        let Some(created) = created else {
            return Err(AppError::Conflict(ONE_SESSION_AT_A_TIME.to_string()));
        };
        let workout_id: i64 = created.get("id");

        // The id is kept only for a plan this account holds now. A device can
        // send the copy of a plan that was deleted since, or an id made up.
        let plan_id: Option<i64> = match plan.id {
            Some(id) => {
                sqlx::query_scalar("SELECT id FROM workout_templates WHERE id = ? AND user_id = ?")
                    .bind(id)
                    .bind(user_id)
                    .fetch_optional(&mut *tx)
                    .await
                    .map_err(failed("look up the plan of a session"))?
            }
            None => None,
        };

        sqlx::query(
            "INSERT INTO workout_plans (workout_id, user_id, plan_id, plan_name) VALUES (?, ?, ?, ?)",
        )
        .bind(workout_id)
        .bind(user_id)
        .bind(plan_id)
        .bind(&plan.name)
        .execute(&mut *tx)
        .await
        .map_err(failed("store the plan of a session"))?;

        for (position, exercise) in plan.exercises.iter().enumerate() {
            let split_weight = exercise.split_weight.unwrap_or(false);
            let per_side_weight = exercise.per_side_weight.unwrap_or(false) || split_weight;
            let plan_exercise_id: i64 = sqlx::query_scalar(
                r#"
                INSERT INTO workout_plan_exercises (
                    user_id, workout_id, position, exercise_type, notes,
                    per_side_weight, split_weight
                )
                VALUES (?, ?, ?, ?, ?, ?, ?)
                RETURNING id
                "#,
            )
            .bind(user_id)
            .bind(workout_id)
            .bind(position as i64)
            .bind(super::rename::current(&mut tx, user_id, &exercise.exercise_type).await?)
            .bind(&exercise.notes)
            .bind(per_side_weight)
            .bind(split_weight)
            .fetch_one(&mut *tx)
            .await
            .map_err(failed("store an exercise of a session's plan"))?;

            for setting in exercise.settings.iter().flatten() {
                sqlx::query(
                    r#"
                    INSERT INTO workout_plan_exercise_settings (
                        user_id, plan_exercise_id, setting_key, setting_value
                    )
                    VALUES (?, ?, ?, ?)
                    "#,
                )
                .bind(user_id)
                .bind(plan_exercise_id)
                .bind(&setting.key)
                .bind(&setting.value)
                .execute(&mut *tx)
                .await
                .map_err(failed("store a setting of a session's plan"))?;
            }
        }

        tx.commit().await.map_err(AppError::DatabaseError)?;
        info!(target: "database", "Started workout #{} from a plan", workout_id);
        Ok(workout_id)
    }

    /// The plan a session was started from, or `None` for a session that was
    /// not started from one.
    pub async fn get_session_plan(
        &self,
        user_id: i64,
        workout_id: i64,
    ) -> Result<Option<SessionPlan>, AppError> {
        let pool = self.pool().await;
        let Some(plan) = sqlx::query(
            "SELECT plan_id, plan_name FROM workout_plans WHERE workout_id = ? AND user_id = ?",
        )
        .bind(workout_id)
        .bind(user_id)
        .fetch_optional(&pool)
        .await
        .map_err(failed("fetch the plan of a session"))?
        else {
            return Ok(None);
        };

        let rows = sqlx::query(
            r#"
            SELECT id, position, exercise_type, notes, per_side_weight, split_weight
            FROM workout_plan_exercises
            WHERE workout_id = ? AND user_id = ?
            ORDER BY position ASC, id ASC
            "#,
        )
        .bind(workout_id)
        .bind(user_id)
        .fetch_all(&pool)
        .await
        .map_err(failed("fetch the exercises of a session's plan"))?;

        let mut exercises = Vec::with_capacity(rows.len());
        for row in rows {
            let settings = sqlx::query(
                r#"
                SELECT setting_key, setting_value
                FROM workout_plan_exercise_settings
                WHERE plan_exercise_id = ? AND user_id = ?
                ORDER BY id ASC
                "#,
            )
            .bind(row.get::<i64, _>("id"))
            .bind(user_id)
            .fetch_all(&pool)
            .await
            .map_err(failed("fetch the settings of a session's plan"))?
            .into_iter()
            .map(|setting| ExerciseSettingRequest {
                key: setting.get("setting_key"),
                value: setting.get("setting_value"),
            })
            .collect();

            exercises.push(SessionPlanExercise {
                position: row.get("position"),
                exercise_type: row.get("exercise_type"),
                notes: row.get("notes"),
                per_side_weight: row.get::<i64, _>("per_side_weight") != 0,
                split_weight: row.get::<i64, _>("split_weight") != 0,
                settings,
            });
        }

        Ok(Some(SessionPlan {
            id: plan.get("plan_id"),
            name: plan.get("plan_name"),
            exercises,
        }))
    }
}
