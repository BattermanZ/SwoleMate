//! Saving a whole plan in one step.
//!
//! A plan is written here and nowhere else: as a new plan, or as the whole of
//! a plan that replaces a saved one. Each is one transaction, so a plan is
//! never half saved. What may be saved is not decided here: `plan_rules` says
//! it, and the template service asks before it calls this module.
//!
//! - A plan has a version, which grows by one on every update. An update that
//!   names the version it started from is written only while the plan is still
//!   at that version.
//!   An update that asks for what the plan already holds writes nothing and
//!   answers with the plan: it is the same save sent a second time, its first
//!   answer lost.
//! - A new plan sent with a key is written with that key. A second one sent
//!   with the same key writes nothing and answers with the first.
//!
//! Each transaction opens with a write, so SQLite gives it the database before
//! it reads anything: two saves sent at once come one after the other. The
//! answer is read inside the transaction, so it is the plan this save left.
//!
//! Runtime-checked (non-macro) queries, so the column of migration 19 needs no
//! entry in the offline query data.

use super::exercise_names::failed;
use super::idempotency::claim_plan_key;
use super::templates::read_plan;
use super::Database;
use crate::{errors::AppError, models::*};
use chrono::Utc;
use log::info;
use sqlx::{Sqlite, Transaction};

async fn insert_exercises(
    user_id: i64,
    template_id: i64,
    exercises: &[WorkoutTemplateExerciseRequest],
    tx: &mut Transaction<'_, Sqlite>,
) -> Result<(), AppError> {
    for (position, exercise) in exercises.iter().enumerate() {
        let split_weight = exercise.split();
        let per_side_weight = exercise.per_side();

        let template_exercise_id: i64 = sqlx::query_scalar(
            r#"
            INSERT INTO workout_template_exercises (
                user_id, template_id, position, exercise_type, notes,
                per_side_weight, split_weight
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)
            RETURNING id
            "#,
        )
        .bind(user_id)
        .bind(template_id)
        .bind(position as i64)
        .bind(super::rename::current(tx, user_id, &exercise.exercise_type).await?)
        .bind(&exercise.notes)
        .bind(per_side_weight)
        .bind(split_weight)
        .fetch_one(&mut **tx)
        .await
        .map_err(failed("insert an exercise of a plan"))?;

        for setting in exercise.settings.iter().flatten() {
            sqlx::query(
                r#"
                INSERT INTO workout_template_exercise_settings (
                    user_id, template_exercise_id, setting_key, setting_value
                )
                VALUES (?, ?, ?, ?)
                "#,
            )
            .bind(user_id)
            .bind(template_exercise_id)
            .bind(&setting.key)
            .bind(&setting.value)
            .execute(&mut **tx)
            .await
            .map_err(failed("insert a setting of a plan"))?;
        }
    }
    Ok(())
}

/// Whether a stored plan already holds what an update asks for: the same name
/// and the same exercises in the same order, with the same notes, weight
/// options and settings.
fn holds(stored: &WorkoutTemplateDetail, req: &UpdateWorkoutTemplateRequest) -> bool {
    stored.template.name == req.name
        && stored.exercises.len() == req.exercises.len()
        && stored
            .exercises
            .iter()
            .zip(&req.exercises)
            .all(|(stored, asked)| {
                let asked_settings = asked.settings.as_deref().unwrap_or_default();
                stored.exercise_type == asked.exercise_type
                    && stored.notes == asked.notes
                    && stored.per_side_weight == asked.per_side()
                    && stored.split_weight == asked.split()
                    && stored.settings.len() == asked_settings.len()
                    && stored
                        .settings
                        .iter()
                        .zip(asked_settings)
                        .all(|(stored, asked)| {
                            stored.setting_key == asked.key && stored.setting_value == asked.value
                        })
            })
}

impl Database {
    /// Saves a new plan. With a key, the plan this account already made under
    /// that key is the answer and nothing is written, as long as that plan
    /// still exists.
    pub async fn save_new_plan(
        &self,
        user_id: i64,
        req: &CreateWorkoutTemplateRequest,
        idempotency_key: Option<&str>,
    ) -> Result<WorkoutTemplateDetail, AppError> {
        let pool = self.pool().await;
        let mut tx = pool.begin().await.map_err(AppError::DatabaseError)?;
        let now = Utc::now();

        let template_id: i64 = sqlx::query_scalar(
            r#"
            INSERT INTO workout_templates (user_id, name, created_at, updated_at)
            VALUES (?, ?, ?, ?)
            RETURNING id
            "#,
        )
        .bind(user_id)
        .bind(&req.name)
        .bind(now)
        .bind(now)
        .fetch_one(&mut *tx)
        .await
        .map_err(failed("create a plan"))?;

        if let Some(key) = idempotency_key {
            if let Some(first) = claim_plan_key(user_id, key, template_id, &mut tx).await? {
                // The transaction is left unfinished, which takes the new row
                // back.
                return read_plan(&mut tx, user_id, first).await;
            }
        }

        insert_exercises(user_id, template_id, &req.exercises, &mut tx).await?;
        let saved = read_plan(&mut tx, user_id, template_id).await?;
        tx.commit().await.map_err(AppError::DatabaseError)?;
        info!(target: "database", "Created template #{}", template_id);
        Ok(saved)
    }

    /// Replaces a saved plan with `req`, whole. When `req` names a version and
    /// the plan is no longer at it, nothing is written. The answer is then the
    /// plan itself when it already holds what `req` asks for, and
    /// `AppError::PlanChanged` with the plan as it stands otherwise.
    pub async fn save_plan_update(
        &self,
        user_id: i64,
        template_id: i64,
        req: &UpdateWorkoutTemplateRequest,
    ) -> Result<WorkoutTemplateDetail, AppError> {
        let pool = self.pool().await;
        let mut tx = pool.begin().await.map_err(AppError::DatabaseError)?;

        let written = sqlx::query(
            r#"
            UPDATE workout_templates
            SET name = ?, updated_at = ?, version = version + 1
            WHERE id = ? AND user_id = ? AND (? IS NULL OR version = ?)
            "#,
        )
        .bind(&req.name)
        .bind(Utc::now())
        .bind(template_id)
        .bind(user_id)
        .bind(req.version)
        .bind(req.version)
        .execute(&mut *tx)
        .await
        .map_err(failed("update a plan"))?;

        if written.rows_affected() == 0 {
            // No plan of this account under this id answers "not found", as a
            // read of it does. Otherwise the plan has moved on.
            let current = read_plan(&mut tx, user_id, template_id).await?;
            let mut normalized = UpdateWorkoutTemplateRequest {
                name: req.name.clone(),
                version: req.version,
                exercises: req.exercises.clone(),
            };
            for line in &mut normalized.exercises {
                line.exercise_type =
                    super::rename::current(&mut tx, user_id, &line.exercise_type).await?;
            }
            return if holds(&current, &normalized) {
                Ok(current)
            } else {
                Err(AppError::PlanChanged(Box::new(current)))
            };
        }

        sqlx::query("DELETE FROM workout_template_exercises WHERE template_id = ? AND user_id = ?")
            .bind(template_id)
            .bind(user_id)
            .execute(&mut *tx)
            .await
            .map_err(failed("replace the exercises of a plan"))?;
        insert_exercises(user_id, template_id, &req.exercises, &mut tx).await?;

        let saved = read_plan(&mut tx, user_id, template_id).await?;
        tx.commit().await.map_err(AppError::DatabaseError)?;
        info!(target: "database", "Updated template #{}", template_id);
        Ok(saved)
    }
}

pub(super) async fn rename_lines(
    tx: &mut Transaction<'_, Sqlite>,
    user: i64,
    plans: &std::collections::HashSet<i64>,
    old: &str,
    name: &str,
) -> Result<(), AppError> {
    let lines: Vec<(i64, String)> =
        sqlx::query_as("SELECT id,exercise_type FROM workout_template_exercises WHERE user_id=?")
            .bind(user)
            .fetch_all(&mut **tx)
            .await?;
    for (id, spelling) in lines {
        if crate::exercise_names::key(&spelling) == old {
            sqlx::query(
                "UPDATE workout_template_exercises SET exercise_type=? WHERE user_id=? AND id=?",
            )
            .bind(name)
            .bind(user)
            .bind(id)
            .execute(&mut **tx)
            .await?;
        }
    }
    for id in plans {
        sqlx::query(
            "UPDATE workout_templates SET version=version+1,updated_at=? WHERE user_id=? AND id=?",
        )
        .bind(Utc::now())
        .bind(user)
        .bind(id)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}
