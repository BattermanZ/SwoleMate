use super::{exercise_names::failed, Database};
use crate::errors::AppError;
use log::error;
use sqlx::{Row, Sqlite, Transaction};

/// Server-side idempotency for the two non-idempotent POST creates (workout /
/// exercise). The offline-sync client sends a stable `Idempotency-Key` per
/// offline entity; if a create's HTTP response is lost, the retry carries the
/// same key and we return the already-created resource instead of duplicating it
/// (F-HIGH-3).
///
/// A new plan takes a key too. `claim_plan_key` writes it inside the
/// transaction that writes the plan (`plan_save.rs`).
///
/// Runtime-checked (non-macro) queries so the change needs no sqlx offline-cache
/// regeneration.
impl Database {
    /// Return the resource id previously created for this (user, kind, key), if any.
    pub async fn lookup_idempotent(
        &self,
        user_id: i64,
        kind: &str,
        key: &str,
    ) -> Result<Option<i64>, AppError> {
        let pool = self.pool().await;
        let existing: Option<i64> = sqlx::query_scalar(
            r#"
            SELECT resource_id
            FROM idempotency_keys
            WHERE user_id = ? AND request_kind = ? AND idempotency_key = ?
            "#,
        )
        .bind(user_id)
        .bind(kind)
        .bind(key)
        .fetch_optional(&pool)
        .await
        .map_err(|e| {
            error!(target: "database", "Failed to look up idempotency key: {}", e);
            AppError::DatabaseError(e)
        })?;
        Ok(existing)
    }

    /// The session made for this key, when it still exists. A key whose session
    /// was cancelled since is forgotten: the next start under it makes a new
    /// session. Without this, a phone that sends its session later under the
    /// key of a start whose answer it never got would be given the id of a
    /// session that is gone, and could never send what was logged.
    pub async fn lookup_idempotent_workout(
        &self,
        user_id: i64,
        key: &str,
    ) -> Result<Option<i64>, AppError> {
        let Some(workout_id) = self.lookup_idempotent(user_id, KIND_WORKOUT, key).await? else {
            return Ok(None);
        };
        let pool = self.pool().await;
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM workouts WHERE id = ? AND user_id = ?)",
        )
        .bind(workout_id)
        .bind(user_id)
        .fetch_one(&pool)
        .await
        .map_err(|e| {
            error!(target: "database", "Failed to check the session of an idempotency key: {}", e);
            AppError::DatabaseError(e)
        })?;
        if exists {
            return Ok(Some(workout_id));
        }

        sqlx::query(
            r#"
            DELETE FROM idempotency_keys
            WHERE user_id = ? AND request_kind = ? AND idempotency_key = ? AND resource_id = ?
            "#,
        )
        .bind(user_id)
        .bind(KIND_WORKOUT)
        .bind(key)
        .bind(workout_id)
        .execute(&pool)
        .await
        .map_err(|e| {
            error!(target: "database", "Failed to forget an idempotency key: {}", e);
            AppError::DatabaseError(e)
        })?;
        Ok(None)
    }

    /// Record that `resource_id` was created for this (user, kind, key). Returns the
    /// authoritative resource id: `resource_id` when we won, or the id stored by a
    /// concurrent request that inserted first (so the caller can drop its duplicate).
    pub async fn record_idempotent(
        &self,
        user_id: i64,
        kind: &str,
        key: &str,
        resource_id: i64,
    ) -> Result<i64, AppError> {
        let pool = self.pool().await;
        let result = sqlx::query(
            r#"
            INSERT OR IGNORE INTO idempotency_keys (user_id, request_kind, idempotency_key, resource_id)
            VALUES (?, ?, ?, ?)
            "#,
        )
        .bind(user_id)
        .bind(kind)
        .bind(key)
        .bind(resource_id)
        .execute(&pool)
        .await
        .map_err(|e| {
            error!(target: "database", "Failed to record idempotency key: {}", e);
            AppError::DatabaseError(e)
        })?;

        if result.rows_affected() == 1 {
            return Ok(resource_id);
        }

        // A concurrent request won the race for this key — return its resource id.
        let existing: i64 = sqlx::query_scalar(
            r#"
            SELECT resource_id
            FROM idempotency_keys
            WHERE user_id = ? AND request_kind = ? AND idempotency_key = ?
            "#,
        )
        .bind(user_id)
        .bind(kind)
        .bind(key)
        .fetch_one(&pool)
        .await
        .map_err(|e| {
            error!(target: "database", "Failed to resolve idempotency race: {}", e);
            AppError::DatabaseError(e)
        })?;
        Ok(existing)
    }
}

pub const KIND_WORKOUT: &str = "workout";
pub const KIND_EXERCISE: &str = "exercise";
pub const KIND_PLAN: &str = "plan";

/// Puts the key on the plan just inserted in `tx`. Gives back the plan the key
/// already stands for, when this account still has it: the caller then drops
/// its own. A key whose plan was deleted since moves to the new plan.
pub(super) async fn claim_plan_key(
    user_id: i64,
    key: &str,
    template_id: i64,
    tx: &mut Transaction<'_, Sqlite>,
) -> Result<Option<i64>, AppError> {
    let claimed = sqlx::query(
        r#"
        INSERT OR IGNORE INTO idempotency_keys (user_id, request_kind, idempotency_key, resource_id)
        VALUES (?, ?, ?, ?)
        "#,
    )
    .bind(user_id)
    .bind(KIND_PLAN)
    .bind(key)
    .bind(template_id)
    .execute(&mut **tx)
    .await
    .map_err(failed("record the key of a plan"))?;
    if claimed.rows_affected() == 1 {
        return Ok(None);
    }

    let row = sqlx::query(
        r#"
        SELECT t.id AS plan_id
        FROM idempotency_keys k
        LEFT JOIN workout_templates t ON t.id = k.resource_id AND t.user_id = k.user_id
        WHERE k.user_id = ? AND k.request_kind = ? AND k.idempotency_key = ?
        "#,
    )
    .bind(user_id)
    .bind(KIND_PLAN)
    .bind(key)
    .fetch_one(&mut **tx)
    .await
    .map_err(failed("read the key of a plan"))?;
    if let Some(first) = row.get::<Option<i64>, _>("plan_id") {
        return Ok(Some(first));
    }

    sqlx::query(
        r#"
        UPDATE idempotency_keys SET resource_id = ?
        WHERE user_id = ? AND request_kind = ? AND idempotency_key = ?
        "#,
    )
    .bind(template_id)
    .bind(user_id)
    .bind(KIND_PLAN)
    .bind(key)
    .execute(&mut **tx)
    .await
    .map_err(failed("move the key of a plan"))?;
    Ok(None)
}
