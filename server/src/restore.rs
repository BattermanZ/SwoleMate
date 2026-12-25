//! Puts a backup in the place of the live database.
//!
//! The backup is unpacked, checked and brought up to the current version in a
//! folder of its own, while the app goes on with the data it has. Only a
//! database the app can use replaces the live one, so a refusal leaves
//! everything as it was.

use crate::backup;
use crate::db::Database;
use crate::errors::AppError;
use crate::schema;
use flate2::read::GzDecoder;
use log::{error, info};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use sqlx::{Connection, Pool, Sqlite, SqliteConnection};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use tar::Archive;

/// The start of the name of the folder a restore works in.
const SCRATCH_PREFIX: &str = "restore-";

/// Restores the archive `filename` of the backups folder. The caller has
/// checked that this is a plain file name.
pub async fn restore(filename: &str, db: &Database) -> Result<(), AppError> {
    let refused = |why: String| {
        error!("Refused to restore {filename}: {why}");
        // Not an `InternalError`, whose text a release build keeps to itself:
        // the admin needs the reason.
        AppError::BadRequest(format!(
            "Nothing was restored, and your data is as it was. {why}"
        ))
    };
    let prepared = prepare(filename).await.map_err(refused)?;

    // A task of its own: the request is dropped when its connection breaks, and
    // the app would be left with the closed pool.
    let db = db.clone();
    tokio::spawn(async move { swap(prepared, &db).await })
        .await
        .map_err(|e| AppError::InternalError(e.to_string()))??
        .map_err(|e| refused(format!("The backup could not take its place: {e}")))?;
    info!("Successfully restored backup: {filename}");
    Ok(())
}

/// Puts the prepared database in place and opens it. The inner error is that
/// of a swap that left the live database where it was, and in use.
async fn swap(prepared: Prepared, db: &Database) -> Result<io::Result<()>, AppError> {
    // One at a time: of two at once, the app could be left on the file the other
    // one replaced.
    static TURN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _turn = TURN.lock().await;

    db.pool().await.close().await;
    tokio::time::sleep(std::time::Duration::from_millis(500)).await;

    // Kept, not returned at once: the app needs a new pool either way.
    let replaced = match prepared.fold_live_log().await {
        Ok(()) => prepared.replace_live(),
        Err(e) => Err(e),
    };

    let new_pool = rebuild_sqlite_pool(&backup::get_database_url())
        .await
        .map_err(|e| {
            error!("Failed to re-establish DB pool after restore attempt: {e}");
            AppError::DatabaseError(e)
        })?;
    db.replace_pool(new_pool).await;
    Ok(replaced)
}

/// Removes what a restore left when the server was stopped in the middle of it.
/// For the start of the server, when no restore runs.
pub fn clear_leftovers() -> io::Result<()> {
    let live = backup::get_database_path()?;
    let Some(folder) = live.parent() else {
        return Ok(());
    };
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let of_a_restore = entry
            .file_name()
            .to_string_lossy()
            .strip_prefix(SCRATCH_PREFIX)
            .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok());
        if of_a_restore && entry.file_type()?.is_dir() {
            fs::remove_dir_all(entry.path())?;
            info!("Removed what an interrupted restore left");
        }
    }
    Ok(())
}

/// A backup at the current version, in one file, ready to replace the live
/// database. Its folder goes when this does.
struct Prepared {
    folder: Scratch,
    live: PathBuf,
}

async fn prepare(filename: &str) -> Result<Prepared, String> {
    let live = backup::get_database_path().map_err(|e| e.to_string())?;
    let folder =
        Scratch::beside(&live).map_err(|e| format!("The backup could not be unpacked: {e}"))?;
    unpack_database(filename, &folder.database())
        .map_err(|e| format!("Backup archive is invalid or unreadable: {e}"))?;

    // Without write-ahead logging everything is in the one file once closed,
    // what an archive's own log held included.
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            SqliteConnectOptions::new()
                .filename(folder.database())
                .journal_mode(SqliteJournalMode::Delete),
        )
        .await
        .map_err(|e| format!("The database in the backup cannot be opened: {e}"))?;
    let usable = make_usable(&pool).await;
    pool.close().await;
    usable?;

    Ok(Prepared { folder, live })
}

async fn make_usable(pool: &Pool<Sqlite>) -> Result<(), String> {
    let damaged = |what: String| format!("The database in the backup is damaged: {what}");
    let found: String = sqlx::query_scalar("PRAGMA quick_check(1)")
        .fetch_one(pool)
        .await
        .map_err(|e| damaged(e.to_string()))?;
    if found != "ok" {
        return Err(damaged(found));
    }

    // The schema setup would turn an empty database into a new app with no data.
    let sessions_tables: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'workouts'",
    )
    .fetch_one(pool)
    .await
    .map_err(|e| damaged(e.to_string()))?;
    if sessions_tables == 0 {
        return Err("The backup holds no SwoleMate data.".to_string());
    }

    schema::upgrade_restored_copy(pool).await.map_err(|e| {
        let why = match e {
            // A setting's refusal is a sentence of its own.
            sqlx::Error::Configuration(refusal) => refusal.to_string(),
            other => other.to_string(),
        };
        format!("The backup could not be brought up to the current version: {why}")
    })
}

impl Prepared {
    /// Writes a log that is left beside the live database into it, so that the
    /// database is whole in its one file whatever interrupts the swap. Closing
    /// the pool did it already, unless something else has the database open.
    async fn fold_live_log(&self) -> io::Result<()> {
        // Without the database itself there is nothing left to keep.
        if !self.live.exists() || !backup::beside_database(&self.live, "-wal").exists() {
            return Ok(());
        }
        let folded = async {
            let mut conn = SqliteConnection::connect(&backup::get_database_url()).await?;
            // A reader that holds the log is no error: the answer says so.
            let held: i64 = sqlx::query_scalar("PRAGMA wal_checkpoint(TRUNCATE)")
                .fetch_one(&mut conn)
                .await?;
            conn.close().await?;
            Ok::<_, sqlx::Error>(held != 0)
        };
        if folded.await.map_err(io::Error::other)? {
            return Err(io::Error::other(
                "something else is reading the database; try again in a moment",
            ));
        }
        Ok(())
    }

    /// The live pool is closed and its log folded in. After an error the live
    /// database is where it was.
    fn replace_live(&self) -> io::Result<()> {
        // An empty log now, which must not stand beside the new database.
        for ending in ["-wal", "-shm"] {
            let beside = backup::beside_database(&self.live, ending);
            if beside.exists() {
                fs::remove_file(beside)?;
            }
        }
        fs::rename(self.folder.database(), &self.live)
    }
}

/// A folder next to the live database, so that a file moves from one to the
/// other in one step. It is removed when dropped.
struct Scratch(PathBuf);

impl Scratch {
    fn beside(live: &Path) -> io::Result<Self> {
        let name = format!("{SCRATCH_PREFIX}{}", uuid::Uuid::new_v4());
        let folder = live.with_file_name(name);
        fs::create_dir(&folder)?;
        Ok(Self(folder))
    }

    fn database(&self) -> PathBuf {
        self.0.join("database.db")
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        if let Err(e) = fs::remove_dir_all(&self.0) {
            error!("Failed to remove {}: {e}", self.0.display());
        }
    }
}

/// Writes the database of an archive to `target`, with the write-ahead log an
/// archive may hold beside it. An archive that is missing, broken or without a
/// database is an error, and may leave a part of it at `target`.
fn unpack_database(filename: &str, target: &Path) -> Result<(), io::Error> {
    let invalid = |what: &str| io::Error::new(io::ErrorKind::InvalidData, what);
    let backup_path = backup::get_backup_dir()?.join(filename);
    if !backup_path.exists() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            "Backup file not found",
        ));
    }

    let mut archive = Archive::new(GzDecoder::new(fs::File::open(&backup_path)?));
    let mut has_database = false;
    for entry in archive.entries()? {
        let mut entry = entry?;
        let ending = match entry.path()?.to_string_lossy().as_ref() {
            "database.db" => "",
            "database.db-wal" => "-wal",
            // The index of the log, "-shm", is made again when it is missing.
            _ => continue,
        };
        // Only a regular file: a link would lead the app's writes elsewhere
        // (B-LOW-12).
        if !entry.header().entry_type().is_file() {
            return Err(invalid("a database entry is not a regular file"));
        }
        let mut file = fs::File::create(backup::beside_database(target, ending))?;
        io::copy(&mut entry, &mut file)?;
        file.sync_all()?;
        has_database |= ending.is_empty();
    }

    // The checksum stands after the last entry and is compared only when
    // everything is read: a changed byte in a note or a weight shows nowhere else.
    io::copy(&mut archive.into_inner(), &mut io::sink())?;

    if !has_database {
        return Err(invalid("Backup archive does not contain database.db"));
    }
    Ok(())
}

/// A pool with the app's settings, tried a few times so that a restore does not
/// leave the app without one.
async fn rebuild_sqlite_pool(db_url: &str) -> Result<Pool<Sqlite>, sqlx::Error> {
    let mut tries = 0;
    loop {
        match open_pool(db_url).await {
            Err(e) if tries < 2 => {
                error!("Failed to open the database, trying again: {e}");
                tries += 1;
                tokio::time::sleep(std::time::Duration::from_millis(100 * tries)).await;
            }
            last => return last,
        }
    }
}

async fn open_pool(db_url: &str) -> Result<Pool<Sqlite>, sqlx::Error> {
    let pool = SqlitePoolOptions::new()
        .max_connections(5)
        .connect(db_url)
        .await?;
    for pragma in [
        "PRAGMA journal_mode = WAL",
        "PRAGMA synchronous = NORMAL",
        "PRAGMA foreign_keys = ON",
        "PRAGMA busy_timeout = 5000",
    ] {
        if let Err(e) = sqlx::query(pragma).execute(&pool).await {
            pool.close().await;
            return Err(e);
        }
    }
    Ok(pool)
}
