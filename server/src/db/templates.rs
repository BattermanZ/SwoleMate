use super::session_plans::{WhenOneRuns, ONE_SESSION_AT_A_TIME};
use super::{exercise_names::failed, Database};
use crate::{errors::AppError, models::*};
use log::{debug, error, info};
use sqlx::{Row, SqliteConnection};

/// A plan with its exercises and their settings, read on one connection: a
/// caller inside a transaction gets the plan as that transaction left it.
pub(super) async fn read_plan(
    conn: &mut SqliteConnection,
    user_id: i64,
    template_id: i64,
) -> Result<WorkoutTemplateDetail, AppError> {
    let row = sqlx::query(
        r#"
        SELECT
            t.id,
            t.name,
            t.version,
            t.created_at,
            t.updated_at,
            COUNT(e.id) AS exercise_count
        FROM workout_templates t
        LEFT JOIN workout_template_exercises e
            ON e.template_id = t.id AND e.user_id = t.user_id
        WHERE t.id = ? AND t.user_id = ?
        GROUP BY t.id, t.name, t.version, t.created_at, t.updated_at
        "#,
    )
    .bind(template_id)
    .bind(user_id)
    .fetch_optional(&mut *conn)
    .await
    .map_err(failed("fetch a plan"))?
    .ok_or_else(|| AppError::NotFound(format!("Template #{} not found", template_id)))?;

    let template = WorkoutTemplate {
        id: row.get("id"),
        name: row.get("name"),
        version: row.get("version"),
        exercise_count: row.get("exercise_count"),
        created_at: row.get("created_at"),
        updated_at: row.get("updated_at"),
    };

    let rows = sqlx::query(
        r#"
        SELECT id, template_id, position, exercise_type, notes, per_side_weight, split_weight
        FROM workout_template_exercises
        WHERE template_id = ? AND user_id = ?
        ORDER BY position ASC, id ASC
        "#,
    )
    .bind(template_id)
    .bind(user_id)
    .fetch_all(&mut *conn)
    .await
    .map_err(failed("fetch the exercises of a plan"))?;

    let mut exercises = Vec::with_capacity(rows.len());
    for row in rows {
        let id: i64 = row.get("id");
        let settings = sqlx::query(
            r#"
            SELECT id, template_exercise_id, setting_key, setting_value
            FROM workout_template_exercise_settings
            WHERE template_exercise_id = ? AND user_id = ?
            ORDER BY id ASC
            "#,
        )
        .bind(id)
        .bind(user_id)
        .fetch_all(&mut *conn)
        .await
        .map_err(failed("fetch the settings of a plan"))?
        .into_iter()
        .map(|row| WorkoutTemplateExerciseSetting {
            id: row.get("id"),
            template_exercise_id: row.get("template_exercise_id"),
            setting_key: row.get("setting_key"),
            setting_value: row.get("setting_value"),
        })
        .collect();
        exercises.push(WorkoutTemplateExercise {
            id,
            template_id: row.get("template_id"),
            position: row.get("position"),
            exercise_type: row.get("exercise_type"),
            notes: row.get("notes"),
            per_side_weight: row.get::<i64, _>("per_side_weight") != 0,
            split_weight: row.get::<i64, _>("split_weight") != 0,
            settings,
        });
    }

    Ok(WorkoutTemplateDetail {
        template,
        exercises,
    })
}

impl Database {
    pub async fn list_workout_templates(
        &self,
        user_id: i64,
    ) -> Result<Vec<WorkoutTemplate>, AppError> {
        debug!(target: "database", "Listing workout templates");

        let pool = self.pool().await;
        let rows = sqlx::query(
            r#"
            SELECT
                t.id,
                t.name,
                t.version,
                t.created_at,
                t.updated_at,
                COUNT(e.id) AS exercise_count
            FROM workout_templates t
            LEFT JOIN workout_template_exercises e
                ON e.template_id = t.id AND e.user_id = t.user_id
            WHERE t.user_id = ?
            GROUP BY t.id, t.name, t.version, t.created_at, t.updated_at
            ORDER BY t.updated_at DESC, t.id DESC
            "#,
        )
        .bind(user_id)
        .fetch_all(&pool)
        .await
        .map_err(|e| {
            error!(target: "database", "Failed to list templates: {}", e);
            AppError::DatabaseError(e)
        })?;

        Ok(rows
            .into_iter()
            .map(|row| WorkoutTemplate {
                id: row.get("id"),
                name: row.get("name"),
                version: row.get("version"),
                exercise_count: row.get("exercise_count"),
                created_at: row.get("created_at"),
                updated_at: row.get("updated_at"),
            })
            .collect())
    }

    pub async fn get_workout_template(
        &self,
        user_id: i64,
        template_id: i64,
    ) -> Result<WorkoutTemplateDetail, AppError> {
        debug!(target: "database", "Fetching workout template #{}", template_id);

        // One transaction, so the plan, its exercises and their settings are
        // read as of the same moment.
        let pool = self.pool().await;
        let mut tx = pool.begin().await.map_err(AppError::DatabaseError)?;
        read_plan(&mut tx, user_id, template_id).await
    }

    pub async fn delete_workout_template(
        &self,
        user_id: i64,
        template_id: i64,
    ) -> Result<(), AppError> {
        debug!(target: "database", "Deleting workout template #{}", template_id);

        let pool = self.pool().await;
        let result = sqlx::query(
            r#"
            DELETE FROM workout_templates
            WHERE id = ? AND user_id = ?
            "#,
        )
        .bind(template_id)
        .bind(user_id)
        .execute(&pool)
        .await
        .map_err(|e| {
            error!(target: "database", "Failed to delete template: {}", e);
            AppError::DatabaseError(e)
        })?;

        if result.rows_affected() == 0 {
            return Err(AppError::NotFound(format!(
                "Template #{} not found",
                template_id
            )));
        }

        info!(target: "database", "Deleted template #{}", template_id);
        Ok(())
    }

    pub async fn start_workout_from_template(
        &self,
        user_id: i64,
        template_id: i64,
        req: &StartWorkoutFromTemplateRequest,
    ) -> Result<i64, AppError> {
        debug!(
            target: "database",
            "Starting workout from template #{}",
            template_id
        );

        let pool = self.pool().await;

        let active_count = sqlx::query_scalar!(
            r#"SELECT COUNT(*) as "count!: i64" FROM workout_facts WHERE user_id = ? AND running = 1"#,
            user_id
        )
        .fetch_one(&pool)
        .await
        .map_err(|e| {
            error!(target: "database", "Failed to check for active workouts: {}", e);
            AppError::DatabaseError(e)
        })?;

        if active_count > 0 {
            return Err(AppError::Conflict(ONE_SESSION_AT_A_TIME.to_string()));
        }

        let template = self.get_workout_template(user_id, template_id).await?;

        // The session holds the plan as it is now, exercises and all. It creates
        // none of them: each is created when the person gets to it. The plan is
        // the server's own, so it is not held to the rules for saving one: a
        // plan stored before a rule existed still starts a session. An exercise
        // nobody could add starts nothing.
        let plan = SessionPlanRequest {
            id: Some(template.template.id),
            name: template.template.name,
            exercises: template
                .exercises
                .into_iter()
                .map(WorkoutTemplateExerciseRequest::from)
                .collect(),
        };
        plan.validate_each_exercise()
            .map_err(AppError::BadRequest)?;
        let workout = CreateWorkoutRequest {
            date: req.date,
            start_time: req.start_time,
            notes: None,
            timezone_offset_minutes: req.timezone_offset_minutes,
            plan: None,
        };
        workout.validate().map_err(AppError::BadRequest)?;

        // The count above gives the friendly answer first. This insert holds the
        // check again, as part of the write, so two starts sent at once cannot
        // both pass it (B-LOW-13).
        let workout_id = self
            .create_workout_from_plan(user_id, &workout, &plan, WhenOneRuns::Refuse)
            .await?;
        info!(
            target: "database",
            "Started workout #{} from template #{}",
            workout_id,
            template_id
        );
        Ok(workout_id)
    }
}
