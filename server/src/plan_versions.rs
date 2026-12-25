//! Schema version 19: the version every plan has. `db::plan_save` moves it on.
//!
//! The migration stands here and not there because the schema setup is also
//! built without `db` (the `app` feature in `Cargo.toml` says why).

use crate::backup;
use sqlx::{Pool, Sqlite};

/// A plan gets the column `version`, and every plan that
/// exists starts at 1. It backs the database up when there is something in
/// it, then writes in one transaction that records the version.
pub async fn migrate_plan_versions(pool: &Pool<Sqlite>) -> Result<(), sqlx::Error> {
    let session_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workouts")
        .fetch_one(pool)
        .await?;
    if session_count > 0 {
        backup::create_backup(backup::BackupType::Auto)
            .await
            .map_err(|e| sqlx::Error::Protocol(format!("Failed to create backup: {}", e)))?;
    }

    let mut tx = pool.begin().await?;
    let has_column: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM pragma_table_info('workout_templates') WHERE name = 'version'",
    )
    .fetch_one(&mut *tx)
    .await?;
    if has_column == 0 {
        sqlx::query("ALTER TABLE workout_templates ADD COLUMN version INTEGER NOT NULL DEFAULT 1")
            .execute(&mut *tx)
            .await?;
    }
    sqlx::query("INSERT INTO schema_version (version) VALUES (19)")
        .execute(&mut *tx)
        .await?;
    tx.commit().await
}
