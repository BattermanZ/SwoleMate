//! What the list of sessions says beside each session itself: the exercises
//! logged in it, their notes, and the plan it was started from. History shows
//! the plan and searches in all three.
//!
//! Runtime-checked (non-macro) queries, as in `session_plans.rs`.

use super::Database;
use crate::{errors::AppError, models::SessionContents};
use log::error;
use sqlx::Row;
use std::collections::HashMap;

fn failed(what: &'static str) -> impl FnOnce(sqlx::Error) -> AppError {
    move |e| {
        error!(target: "database", "Failed to {}: {}", what, e);
        AppError::DatabaseError(e)
    }
}

impl Database {
    /// The contents of every session of the account, under the session's id. A
    /// session with no exercise and no plan is not in it.
    pub async fn session_contents(
        &self,
        user_id: i64,
    ) -> Result<HashMap<i64, SessionContents>, AppError> {
        let pool = self.pool().await;
        let mut contents: HashMap<i64, SessionContents> = HashMap::new();

        let exercises = sqlx::query(
            r#"
            SELECT workout_id, exercise_type, notes
            FROM exercises
            WHERE user_id = ?
            ORDER BY start_time ASC, id ASC
            "#,
        )
        .bind(user_id)
        .fetch_all(&pool)
        .await
        .map_err(failed("read the exercises of the sessions"))?;
        for row in exercises {
            let session = contents.entry(row.get("workout_id")).or_default();
            session.exercise_names.push(row.get("exercise_type"));
            let notes: Option<String> = row.get("notes");
            session
                .exercise_notes
                .extend(notes.filter(|notes| !notes.trim().is_empty()));
        }

        let plans =
            sqlx::query("SELECT workout_id, plan_name FROM workout_plans WHERE user_id = ?")
                .bind(user_id)
                .fetch_all(&pool)
                .await
                .map_err(failed("read the plans of the sessions"))?;
        for row in plans {
            contents.entry(row.get("workout_id")).or_default().plan_name =
                Some(row.get("plan_name"));
        }
        Ok(contents)
    }
}
