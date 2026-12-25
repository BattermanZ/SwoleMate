use chrono::{DateTime, Datelike, Local, Utc};
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use log::{error, info};
use serde::{Deserialize, Serialize};
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{Connection, SqliteConnection};
use std::fmt;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::str::FromStr;
use tar::{Archive, Builder};
use tokio::fs as tokio_fs;

pub(crate) fn get_backup_dir() -> Result<PathBuf, std::io::Error> {
    let dir = std::env::current_dir()?.join("backups");

    // Ensure the directory exists
    if !dir.exists() {
        fs::create_dir_all(&dir)?;
        info!("Created backups directory at: {}", dir.display());
    }

    Ok(dir)
}

pub(crate) fn get_database_url() -> String {
    std::env::var("DATABASE_URL").unwrap_or_else(|_| "sqlite:database/swolemate.db".to_string())
}

/// The file the server opens for `DATABASE_URL`, read as the pool reads it:
/// without the options that may follow a "?".
pub(crate) fn get_database_path() -> Result<PathBuf, std::io::Error> {
    let options = SqliteConnectOptions::from_str(&get_database_url())
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidInput, e))?;
    Ok(std::env::current_dir()?.join(options.get_filename()))
}

/// A file SQLite keeps beside a database: its name with "-wal" or "-shm" after it.
pub(crate) fn beside_database(database: &Path, ending: &str) -> PathBuf {
    let mut whole = database.as_os_str().to_owned();
    whole.push(ending);
    whole.into()
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct BackupInfo {
    pub filename: String,
    pub created_at: DateTime<Utc>,
    pub backup_type: BackupType,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Copy)]
pub enum BackupType {
    Auto,
    Manual,
}

impl fmt::Display for BackupType {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            BackupType::Auto => write!(f, "auto"),
            BackupType::Manual => write!(f, "manual"),
        }
    }
}

/// What stands behind a migration when it goes wrong.
#[derive(Clone, Copy)]
pub enum Fallback {
    /// An automatic backup of the live database, made before the migration writes.
    NewBackup,
    /// The archive the database was unpacked from. An automatic backup would
    /// hold the live database, which this migration does not touch, and push an
    /// older one out.
    Archive,
}

impl Fallback {
    /// Makes the backup, or finds there is one already.
    pub async fn make_ready(self) -> Result<(), sqlx::Error> {
        match self {
            Fallback::NewBackup => create_backup(BackupType::Auto)
                .await
                .map(|_| ())
                .map_err(|e| sqlx::Error::Protocol(format!("Failed to create backup: {e}"))),
            Fallback::Archive => Ok(()),
        }
    }
}

pub async fn create_backup(backup_type: BackupType) -> Result<BackupInfo, std::io::Error> {
    let backup_dir = get_backup_dir()?;
    if !backup_dir.exists() {
        fs::create_dir_all(&backup_dir)?;
    }

    let now = Utc::now();
    let local = Local::now();
    let base_filename = format!(
        "swolemate_{}_{}_{}.tar.gz",
        local.format("%Y-%m-%d"),
        local.format("%H-%M"),
        backup_type
    );

    let mut filename = base_filename.clone();
    let mut backup_path = backup_dir.join(&filename);
    let mut suffix = 1u32;
    while backup_path.exists() {
        filename = base_filename.replace(".tar.gz", &format!("-{}.tar.gz", suffix));
        backup_path = backup_dir.join(&filename);
        suffix += 1;
    }

    let backup_info = BackupInfo {
        filename: filename.clone(),
        created_at: now,
        backup_type,
    };

    // Write to a temp file first and atomically rename into place only once the
    // archive is fully written and flushed, so a crash or error mid-write can never
    // leave a truncated/corrupt ".tar.gz" that list/restore would treat as valid
    // (B-LOW-11). The ".partial" suffix is ignored by list_backups' ".tar.gz"
    // filter, so a leftover temp is invisible to callers.
    let tmp_filename = format!("{filename}.partial");
    let tmp_path = backup_dir.join(&tmp_filename);
    let file = fs::File::create(&tmp_path)?;
    let encoder = GzEncoder::new(file, Compression::default());
    let mut archive = Builder::new(encoder);

    // Add database file (and WAL/SHM if needed) to archive
    let db_path = get_database_path()?;
    let snapshot_path = backup_dir.join(format!("swolemate_snapshot_{}.db", now.timestamp()));
    let wal_path = beside_database(&db_path, "-wal");
    let shm_path = beside_database(&db_path, "-shm");

    let (db_content, wal_content, shm_content) =
        match SqliteConnection::connect(&get_database_url()).await {
            Ok(mut conn) => {
                // Ensure any WAL content is merged before snapshotting so the backup reflects the latest writes.
                let _ = sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)")
                    .execute(&mut conn)
                    .await;

                let snapshot_path_sql = snapshot_path.to_string_lossy().replace('\'', "''");
                let vacuum_sql = format!("VACUUM INTO '{}'", snapshot_path_sql);

                match sqlx::query(&vacuum_sql).execute(&mut conn).await {
                    Ok(_) => {
                        let content = fs::read(&snapshot_path)?;
                        let _ = fs::remove_file(&snapshot_path);
                        (content, None, None)
                    }
                    Err(e) => {
                        error!(
                        "Failed to create consistent DB snapshot, falling back to direct copy: {}",
                        e
                    );
                        let _ = sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)")
                            .execute(&mut conn)
                            .await;

                        let main = fs::read(&db_path)?;
                        let wal = if wal_path.exists() {
                            Some(fs::read(&wal_path)?)
                        } else {
                            None
                        };
                        let shm = if shm_path.exists() {
                            Some(fs::read(&shm_path)?)
                        } else {
                            None
                        };
                        (main, wal, shm)
                    }
                }
            }
            Err(e) => {
                error!(
                    "Failed to open DB connection for snapshot, falling back to direct copy: {}",
                    e
                );
                let main = fs::read(&db_path)?;
                let wal = if wal_path.exists() {
                    Some(fs::read(&wal_path)?)
                } else {
                    None
                };
                let shm = if shm_path.exists() {
                    Some(fs::read(&shm_path)?)
                } else {
                    None
                };
                (main, wal, shm)
            }
        };

    let mut header = tar::Header::new_gnu();
    header.set_size(db_content.len() as u64);
    header.set_mode(0o644);
    header.set_cksum();
    archive.append_data(&mut header, "database.db", &db_content[..])?;

    if let Some(wal_content) = wal_content {
        let mut header = tar::Header::new_gnu();
        header.set_size(wal_content.len() as u64);
        header.set_mode(0o644);
        header.set_cksum();
        archive.append_data(&mut header, "database.db-wal", &wal_content[..])?;
    }

    if let Some(shm_content) = shm_content {
        let mut header = tar::Header::new_gnu();
        header.set_size(shm_content.len() as u64);
        header.set_mode(0o644);
        header.set_cksum();
        archive.append_data(&mut header, "database.db-shm", &shm_content[..])?;
    }

    // Add metadata to archive
    let metadata = serde_json::to_string_pretty(&backup_info)?;
    let mut header = tar::Header::new_gnu();
    header.set_size(metadata.len() as u64);
    header.set_mode(0o644);
    header.set_cksum();
    archive.append_data(&mut header, "metadata.json", metadata.as_bytes())?;

    // Finish the tar, flush the gzip trailer, and fsync the temp file before the
    // atomic rename so the published archive is always complete and durable. Any
    // failure removes the temp file rather than leaving it behind.
    let finalize = (|| -> Result<(), std::io::Error> {
        let encoder = archive.into_inner()?; // writes the tar end blocks
        let file = encoder.finish()?; // flushes the gzip stream
        file.sync_all()?;
        fs::rename(&tmp_path, &backup_path)?;
        Ok(())
    })();
    if let Err(e) = finalize {
        let _ = fs::remove_file(&tmp_path);
        return Err(e);
    }

    // Clean up old backups
    cleanup_old_backups().await?;

    info!("Created {} backup: {}", backup_type, backup_info.filename);
    Ok(backup_info)
}

pub async fn list_backups() -> Result<Vec<BackupInfo>, std::io::Error> {
    let backup_dir = get_backup_dir()?;
    if !backup_dir.exists() {
        fs::create_dir_all(&backup_dir)?;
        info!("Created backups directory at: {}", backup_dir.display());
        return Ok(Vec::new());
    }

    let mut backups: Vec<BackupInfo> = Vec::new();
    let mut entries = tokio_fs::read_dir(&backup_dir).await?;

    while let Some(entry) = entries.next_entry().await? {
        if let Some(filename) = entry.file_name().to_str() {
            if filename.ends_with(".tar.gz") {
                if let Ok(file) = fs::File::open(entry.path()) {
                    let decoder = GzDecoder::new(file);
                    let mut archive = Archive::new(decoder);
                    if let Ok(entries) = archive.entries() {
                        for mut entry in entries.flatten() {
                            if let Ok(path) = entry.path() {
                                if path.to_string_lossy() == "metadata.json" {
                                    let mut metadata_content = String::new();
                                    if entry.read_to_string(&mut metadata_content).is_ok() {
                                        if let Ok(backup_info) =
                                            serde_json::from_str(&metadata_content)
                                        {
                                            backups.push(backup_info);
                                        }
                                    }
                                    break;
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    backups.sort_by_key(|backup| std::cmp::Reverse(backup.created_at));
    Ok(backups)
}

fn month_keys_backwards(now: DateTime<Local>, count: usize) -> Vec<(i32, u32)> {
    let mut keys = Vec::with_capacity(count);
    let mut year = now.year();
    let mut month = now.month(); // 1..=12
    for _ in 0..count {
        keys.push((year, month));
        if month == 1 {
            year -= 1;
            month = 12;
        } else {
            month -= 1;
        }
    }
    keys
}

async fn cleanup_old_backups() -> Result<(), std::io::Error> {
    let mut backups = list_backups().await?;
    backups.sort_by_key(|backup| std::cmp::Reverse(backup.created_at));

    // Separate auto and manual backups
    let auto_backups: Vec<_> = backups
        .into_iter()
        .filter(|b| b.backup_type == BackupType::Auto)
        .collect();

    // Tiered retention (max 12 autos):
    // - Keep the most recent 6 weekly auto backups (fine-grained rollback).
    // - Keep 1 "monthly checkpoint" for each of the last 6 months (the earliest auto backup in the month).
    const KEEP_RECENT_WEEKLY: usize = 6;
    const KEEP_MONTHLY_MONTHS: usize = 6;
    const KEEP_MAX_AUTOS: usize = 12;

    use std::collections::HashSet;
    let mut keep: HashSet<String> = HashSet::new();

    for b in auto_backups.iter().take(KEEP_RECENT_WEEKLY) {
        keep.insert(b.filename.clone());
    }

    let month_keys = month_keys_backwards(Local::now(), KEEP_MONTHLY_MONTHS);
    for (year, month) in month_keys {
        if keep.len() >= KEEP_MAX_AUTOS {
            break;
        }

        let candidate = auto_backups
            .iter()
            .filter(|b| {
                let local = b.created_at.with_timezone(&Local);
                local.year() == year && local.month() == month
            })
            .min_by(|a, b| a.created_at.cmp(&b.created_at));

        if let Some(b) = candidate {
            keep.insert(b.filename.clone());
        }
    }

    for backup in auto_backups.iter() {
        if keep.contains(&backup.filename) {
            continue;
        }
        let path = get_backup_dir()?.join(&backup.filename);
        if path.exists() {
            tokio_fs::remove_file(path).await?;
            info!("Removed old backup: {}", backup.filename);
        }
    }

    Ok(())
}

pub async fn delete_backup(filename: &str) -> Result<(), std::io::Error> {
    let backup_path = get_backup_dir()?.join(filename);

    // Delete the backup file
    if backup_path.exists() {
        tokio_fs::remove_file(&backup_path).await?;
        info!("Deleted backup file: {}", filename);
    }

    Ok(())
}
