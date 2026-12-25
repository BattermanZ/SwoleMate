//! How long a person rests after each exercise.
//!
//! One row per account and exercise, and only once the person has chosen: an
//! exercise without a row rests the client's default. The exercise is kept as
//! `exercise_names::key`, so that every spelling of its name shares one row.

use super::{exercise_names::failed, Database};
use crate::{
    errors::AppError,
    exercise_names,
    models::{RestTime, RestTimeRequest},
};
use chrono::Utc;

impl Database {
    /// The rest times this account has chosen.
    pub async fn rest_times(&self, user_id: i64) -> Result<Vec<RestTime>, AppError> {
        let pool = self.pool().await;
        sqlx::query_as(
            r#"
            SELECT exercise_key, rest_seconds
            FROM exercise_rest_times
            WHERE user_id = ?
            ORDER BY exercise_key
            "#,
        )
        .bind(user_id)
        .fetch_all(&pool)
        .await
        .map_err(failed("read the rest times"))
    }

    /// Keeps a rest time, unless a choice made later is already there, and
    /// gives back the one that stands. A choice waits on the device while
    /// there is no connection, so it can arrive after a newer one.
    pub async fn choose_rest_time(
        &self,
        user_id: i64,
        request: &RestTimeRequest,
    ) -> Result<RestTime, AppError> {
        // A device whose clock runs ahead made its choice now at the latest.
        // Otherwise no other device could replace it for as long.
        let chosen_at = request.chosen_at.min(Utc::now());
        let pool = self.pool().await;
        sqlx::query_as(
            r#"
            INSERT INTO exercise_rest_times (user_id, exercise_key, rest_seconds, chosen_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT (user_id, exercise_key) DO UPDATE SET
                rest_seconds = CASE WHEN excluded.chosen_at >= chosen_at
                    THEN excluded.rest_seconds ELSE rest_seconds END,
                chosen_at = MAX(excluded.chosen_at, chosen_at)
            RETURNING exercise_key, rest_seconds
            "#,
        )
        .bind(user_id)
        .bind(exercise_names::key(&request.exercise_type))
        .bind(request.rest_seconds)
        .bind(chosen_at)
        .fetch_one(&pool)
        .await
        .map_err(failed("keep a rest time"))
    }
}
