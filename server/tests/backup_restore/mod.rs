//! A restore ends with the backup in use at the current version, or it changes
//! nothing and says why.

use super::*;
use flate2::{write::GzEncoder, Compression};
use sqlx::{Connection, SqliteConnection};

const FILENAME: &str = "swolemate_2026-01-02_03-04_manual.tar.gz";

/// Puts an archive that holds `database` among the backups.
fn write_backup(database: &[u8]) {
    write_archive(&[("database.db", database)]);
}

fn write_archive(entries: &[(&str, &[u8])]) {
    let file =
        std::fs::File::create(format!("backups/{FILENAME}")).expect("create the backup's archive");
    let mut archive = tar::Builder::new(GzEncoder::new(file, Compression::default()));
    for (name, content) in entries {
        let mut header = tar::Header::new_gnu();
        header.set_size(content.len() as u64);
        header.set_mode(0o644);
        header.set_cksum();
        archive
            .append_data(&mut header, name, *content)
            .expect("add an entry");
    }
    archive
        .into_inner()
        .expect("finish the archive")
        .finish()
        .expect("finish the compression");
}

/// The database a first start without a password leaves, which is one from
/// before accounts, with one invented session that started at `start`.
async fn database_from_before_accounts(start: &str) -> Vec<u8> {
    let file = "from_before_accounts.db";
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect(&format!("sqlite:{file}?mode=rwc"))
        .await
        .expect("create the old database");
    {
        let _no_password = EnvVarGuard::set("BOOTSTRAP_ADMIN_PASSWORD", "");
        schema::setup_schema(&pool)
            .await
            .expect_err("the setup stops before accounts");
    }
    sqlx::query(
        "INSERT INTO workouts (date, start_time, end_time, notes)
         VALUES (?1, ?1, '2020-01-02T11:00:00+00:00', 'from the backup')",
    )
    .bind(start)
    .execute(&pool)
    .await
    .expect("insert a session");
    pool.close().await;
    std::fs::read(file).expect("read the old database")
}

/// The live database, in one file.
async fn live_database() -> Vec<u8> {
    let mut conn = SqliteConnection::connect("sqlite:database/swolemate.db")
        .await
        .expect("open the live database");
    sqlx::query("VACUUM INTO 'copy_of_live.db'")
        .execute(&mut conn)
        .await
        .expect("copy the live database");
    std::fs::read("copy_of_live.db").expect("read the copy")
}

fn files_in(folder: &str) -> Vec<String> {
    let mut names: Vec<_> = std::fs::read_dir(folder)
        .expect("read the folder")
        .map(|entry| {
            let name = entry.expect("an entry").file_name();
            name.to_string_lossy().into_owned()
        })
        // SQLite keeps these two beside a database in use.
        .filter(|name| !name.ends_with("-wal") && !name.ends_with("-shm"))
        .collect();
    names.sort();
    names
}

macro_rules! restore {
    ($app:expr, $cookie:expr) => {{
        let req = with_cookie(test::TestRequest::post(), &$cookie)
            .uri(&format!("/api/backups/{FILENAME}/restore"))
            .to_request();
        let resp = test::call_service(&$app, req).await;
        (resp.status().as_u16(), json_body(resp).await)
    }};
}

macro_rules! add_session {
    ($app:expr, $cookie:expr, $notes:expr) => {{
        let now = chrono::Utc::now();
        let req = with_cookie(test::TestRequest::post(), &$cookie)
            .uri("/api/workouts")
            .set_json(json!({ "date": now, "start_time": now, "notes": $notes }))
            .to_request();
        assert_eq!(test::call_service(&$app, req).await.status(), 201);
    }};
}

/// The notes of every session the account sees.
macro_rules! notes {
    ($app:expr, $cookie:expr) => {{
        let req = with_cookie(test::TestRequest::get(), &$cookie)
            .uri("/api/workouts")
            .to_request();
        let resp = test::call_service(&$app, req).await;
        assert_eq!(resp.status(), 200);
        let sessions = json_body(resp).await;
        sessions
            .as_array()
            .expect("a list of sessions")
            .iter()
            .map(|session| session["notes"].as_str().unwrap_or_default().to_string())
            .collect::<Vec<_>>()
    }};
}

/// Restores `database`, which must be refused with a reason that holds
/// `reason`, and checks that the app goes on as it was.
async fn assert_refused(database: &[u8], reason: &str) {
    let (_db, cookie, app) = setup_test_app().await;
    add_session!(app, cookie, "before the restore");
    write_backup(database);

    let (status, answer) = restore!(app, cookie);
    // The text of a 400 reaches the admin whatever `APP_ENV` says. That of a
    // 500 does not in a release build.
    assert_eq!(status, 400, "{answer}");
    let error = answer["error"].as_str().expect("a reason");
    assert!(error.contains(reason), "{error}");
    assert!(error.contains("Nothing was restored"), "{error}");

    let cookie = login_cookie(&app, ADMIN_USERNAME, ADMIN_PASSWORD_CHANGED).await;
    assert_eq!(notes!(app, cookie), ["before the restore"]);
    add_session!(app, cookie, "after the restore");
    assert_eq!(files_in("backups"), [FILENAME]);
    assert_eq!(files_in("database"), ["swolemate.db"]);
}

#[actix_web::test]
async fn a_backup_from_before_accounts_is_refused_without_a_usable_password() {
    let short = "x".repeat(11);
    for password in ["", "   ", short.as_str()] {
        let _env = TestEnv::new();
        let old = database_from_before_accounts("2020-01-02T10:00:00+00:00").await;
        // The account exists, so the server runs without the setting.
        setup_test_database().await.pool().await.close().await;
        let _app_env = EnvVarGuard::set("APP_ENV", "production");
        let _password = EnvVarGuard::set("BOOTSTRAP_ADMIN_PASSWORD", password);
        assert_refused(&old, "BOOTSTRAP_ADMIN_PASSWORD").await;
    }
}

#[actix_web::test]
async fn a_backup_a_later_migration_refuses_changes_nothing() {
    let _env = TestEnv::new();
    let old = database_from_before_accounts("no time at all").await;
    assert_refused(&old, "cannot be read as a time").await;
}

#[actix_web::test]
async fn a_backup_that_holds_no_usable_database_changes_nothing() {
    {
        let _env = TestEnv::new();
        assert_refused(&b"not a database ".repeat(1000), "not a database").await;
    }
    {
        let _env = TestEnv::new();
        assert_refused(b"", "no SwoleMate data").await;
    }
    // SQLite notices the first when it opens the file, and the second only when
    // it is asked to check it.
    for (only_sets, reason) in [(false, "cannot be opened"), (true, "is damaged")] {
        let _env = TestEnv::new();
        setup_test_database().await.pool().await.close().await;
        let mut damaged = live_database().await;
        if only_sets {
            // The final page can hold schema text. Damage only the sets table so
            // the database still opens and the integrity check finds the fault.
            let mut copy = SqliteConnection::connect("sqlite:copy_of_live.db")
                .await
                .unwrap();
            let page: i64 =
                sqlx::query_scalar("SELECT rootpage FROM sqlite_master WHERE name = 'sets'")
                    .fetch_one(&mut copy)
                    .await
                    .unwrap();
            let size: i64 = sqlx::query_scalar("PRAGMA page_size")
                .fetch_one(&mut copy)
                .await
                .unwrap();
            damaged[((page - 1) * size) as usize] = 0x99;
        } else {
            damaged[3 * 4096..].fill(0x99);
        }
        assert_refused(&damaged, reason).await;
    }
}

#[actix_web::test]
async fn an_archive_that_does_not_match_its_checksum_is_refused() {
    let _env = TestEnv::new();
    let (_db, cookie, app) = setup_test_app().await;
    write_backup(&live_database().await);
    add_session!(app, cookie, "after the backup");
    let path = format!("backups/{FILENAME}");
    let whole = std::fs::read(&path).expect("read the archive");
    // The checksum and the length are the last 8 bytes.
    let content = whole.len() - 8;
    for archive in [
        [&whole[..content], &[0; 8]].concat(),
        whole[..content].to_vec(),
    ] {
        std::fs::write(&path, archive).expect("damage the archive");
        let (status, answer) = restore!(app, cookie);
        assert_eq!(status, 400, "{answer}");
        assert_eq!(notes!(app, cookie), ["after the backup"]);
    }
    std::fs::write(&path, whole).expect("put the archive back");
    assert_eq!(restore!(app, cookie).0, 200);
    assert!(notes!(app, cookie).is_empty());
}

#[actix_web::test]
async fn a_database_address_with_options_is_restored_too() {
    let _env = TestEnv::new();
    let _url = EnvVarGuard::set("DATABASE_URL", "sqlite:database/swolemate.db?mode=rwc");
    let (_db, cookie, app) = setup_test_app().await;
    write_backup(&live_database().await);
    add_session!(app, cookie, "after the backup");

    assert_eq!(restore!(app, cookie).0, 200);
    assert!(notes!(app, cookie).is_empty());
    assert_eq!(files_in("database"), ["swolemate.db"]);
}

#[actix_web::test]
async fn a_restore_whose_connection_breaks_is_finished() {
    let _env = TestEnv::new();
    let (db, cookie, app) = setup_test_app().await;
    write_backup(&live_database().await);
    add_session!(app, cookie, "after the backup");
    let old_pool = db.pool().await;

    {
        let req = with_cookie(test::TestRequest::post(), &cookie)
            .uri(&format!("/api/backups/{FILENAME}/restore"))
            .to_request();
        // The server drops the request at the moment its pool is closed.
        tokio::select! {
            answer = test::call_service(&app, req) => panic!("answered {}", answer.status()),
            () = old_pool.close_event() => {}
        }
    }

    tokio::time::timeout(std::time::Duration::from_secs(60), async {
        while db.pool().await.is_closed() {
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("the app has no database after the restore");
    assert!(notes!(app, cookie).is_empty());
}

#[actix_web::test]
async fn a_restore_while_something_reads_the_log_loses_nothing() {
    let _env = TestEnv::new();
    let (_db, cookie, app) = setup_test_app().await;
    write_backup(&live_database().await);
    // Something else reads the database, so what comes after stays in the log.
    let mut reader = SqliteConnection::connect("sqlite:database/swolemate.db")
        .await
        .expect("open the live database");
    for sql in ["BEGIN", "SELECT COUNT(*) FROM workouts"] {
        sqlx::query(sql).execute(&mut reader).await.expect(sql);
    }
    add_session!(app, cookie, "only in the log");

    let (status, answer) = restore!(app, cookie);
    assert_eq!(status, 400, "{answer}");
    let error = answer["error"].as_str().expect("a reason");
    assert!(error.contains("something else is reading"), "{error}");
    assert_eq!(notes!(app, cookie), ["only in the log"]);

    // It stays open, which is enough to leave a log when the app lets go.
    sqlx::query("COMMIT")
        .execute(&mut reader)
        .await
        .expect("COMMIT");
    assert_eq!(restore!(app, cookie).0, 200);
    assert!(notes!(app, cookie).is_empty());
}

#[actix_web::test]
async fn a_backup_restores_when_the_live_file_is_gone() {
    let _env = TestEnv::new();
    let (_db, cookie, app) = setup_test_app().await;
    write_backup(&live_database().await);
    add_session!(app, cookie, "after the backup");
    std::fs::remove_file("database/swolemate.db").expect("remove the live file");

    let (status, answer) = restore!(app, cookie);
    assert_eq!(status, 200, "{answer}");
    assert!(notes!(app, cookie).is_empty());
    assert_eq!(files_in("database"), ["swolemate.db"]);
}

#[actix_web::test]
async fn a_backup_from_before_accounts_restores_with_the_password() {
    let _env = TestEnv::new();
    let old = database_from_before_accounts("2020-01-02T10:00:00+00:00").await;
    let (_db, cookie, app) = setup_test_app().await;
    add_session!(app, cookie, "before the restore");
    write_backup(&old);

    let (status, answer) = restore!(app, cookie);
    assert_eq!(status, 200, "{answer}");

    let cookie = login_cookie_active(&app, ADMIN_USERNAME, ADMIN_PASSWORD).await;
    assert_eq!(notes!(app, cookie), ["from the backup"]);
    // The archive is the backup of what was migrated: an automatic one for each
    // migration would push the weekly ones out.
    assert_eq!(files_in("backups"), [FILENAME]);
    assert_eq!(files_in("database"), ["swolemate.db"]);
}

#[actix_web::test]
async fn a_backup_that_holds_a_log_beside_its_database_restores_both() {
    // `create_backup` makes such an archive when it cannot make a snapshot.
    let _env = TestEnv::new();
    let (_db, cookie, app) = setup_test_app().await;
    add_session!(app, cookie, "only in the log");
    let database = std::fs::read("database/swolemate.db").expect("read the database");
    let log = std::fs::read("database/swolemate.db-wal").expect("read the log");
    assert!(!log.is_empty(), "the session is not in the log");
    write_archive(&[("database.db", &database), ("database.db-wal", &log)]);
    add_session!(app, cookie, "after the backup");

    let (status, answer) = restore!(app, cookie);
    assert_eq!(status, 200, "{answer}");
    assert_eq!(notes!(app, cookie), ["only in the log"]);
}
