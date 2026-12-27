//! Which rows are one exercise.
//!
//! `exercise_names` says when two names are the same exercise. No row of what
//! was logged stores it; rest times and old names are kept under the key
//! (`rest_times`). A query that wants the rows of one exercise asks here for
//! the spellings the account has logged it under, and reads those:
//!
//! ```sql
//! AND exercise_type IN (SELECT value FROM json_each(?))
//! ```
//!
//! No query compares names by itself, with `LOWER()` or otherwise.

use super::Database;
use crate::{errors::AppError, exercise_names};
use chrono::{DateTime, Utc};
use log::error;

/// Logs a query that failed, and hands the error on.
pub(super) fn failed(what: &'static str) -> impl FnOnce(sqlx::Error) -> AppError {
    move |e| {
        error!(target: "database", "Failed to {}: {}", what, e);
        AppError::DatabaseError(e)
    }
}

impl Database {
    /// The spellings this account has logged the exercise `name` under, as the
    /// JSON array a query hands to `json_each`. Empty when it never logged it.
    pub(crate) async fn spellings_of(&self, user_id: i64, name: &str) -> Result<String, AppError> {
        let pool = self.pool().await;
        Self::spellings_on(&mut *pool.acquire().await?, user_id, name).await
    }

    pub(super) async fn spellings_on(
        connection: &mut sqlx::SqliteConnection,
        user_id: i64,
        name: &str,
    ) -> Result<String, AppError> {
        let logged: Vec<String> =
            sqlx::query_scalar("SELECT DISTINCT exercise_type FROM exercises WHERE user_id = ?")
                .bind(user_id)
                .fetch_all(connection)
                .await
                .map_err(failed("read the names of the exercises"))?;
        let spellings: Vec<String> = logged
            .into_iter()
            .filter(|spelling| exercise_names::same(spelling, name))
            .collect();
        serde_json::to_string(&spellings)
            .map_err(|e| AppError::InternalError(format!("the spellings of an exercise: {e}")))
    }

    /// Every exercise this account has logged, once each, under the spelling
    /// used most recently.
    pub async fn exercise_names(&self, user_id: i64) -> Result<Vec<String>, AppError> {
        let pool = self.pool().await;
        let used: Vec<(String, DateTime<Utc>)> =
            sqlx::query_as("SELECT exercise_type, start_time FROM exercises WHERE user_id = ?")
                .bind(user_id)
                .fetch_all(&pool)
                .await
                .map_err(failed("read the names of the exercises"))?;
        Ok(exercise_names::shown(
            used.iter().map(|(spelling, at)| (spelling.as_str(), *at)),
        ))
    }
}
