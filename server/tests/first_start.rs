//! The first start of a new server, run as a program in an empty folder. Each
//! start gets its settings as its own environment, so nothing here touches the
//! environment of the test process.

use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use swolemate_server::auth::password::verify_password;
use swolemate_server::db::Database;
use tempfile::TempDir;

const PASSWORD: &str = "BOOTSTRAP_ADMIN_PASSWORD";
const USERNAME: &str = "BOOTSTRAP_ADMIN_USERNAME";

fn good_password() -> String {
    ["only", "for", "this", "scratch", "database"].join("-")
}

/// Stops the program when a test ends, also when it fails.
struct Running(Child);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

struct NewServer {
    _temp_dir: TempDir,
    folder: PathBuf,
}

impl NewServer {
    fn new() -> Self {
        let temp_dir = tempfile::tempdir().expect("tempdir");
        // The server also looks for `server.env` in the two folders above.
        let folder = temp_dir.path().join("above").join("server");
        std::fs::create_dir_all(&folder).expect("scratch folder");
        Self {
            _temp_dir: temp_dir,
            folder,
        }
    }

    /// Starts the server and returns whether it set up the database, and what
    /// it wrote until then or until it ended.
    fn start(&self, settings: &[(&str, &str)]) -> (bool, String) {
        let mut program = Running(
            Command::new(env!("CARGO_BIN_EXE_swolemate-server"))
                .current_dir(&self.folder)
                .env_clear()
                .env("SERVER_PORT", "0")
                .envs(settings.iter().copied())
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .expect("start the server"),
        );
        let mut written = String::new();
        for line in BufReader::new(program.0.stdout.take().expect("stdout")).lines() {
            let line = line.expect("a line of the log");
            written.push_str(&line);
            written.push('\n');
            if line.contains("Database schema is up to date") {
                return (true, written);
            }
        }
        let status = program.0.wait().expect("the server's exit");
        assert!(!status.success(), "ended without a failure:\n{written}");
        (false, written)
    }

    fn assert_started(&self, settings: &[(&str, &str)]) {
        let (started, written) = self.start(settings);
        assert!(started, "{written}");
    }

    fn assert_refused(&self, settings: &[(&str, &str)]) {
        let (started, written) = self.start(settings);
        assert!(!started, "started with {settings:?}");
        let refusal = written
            .lines()
            .find(|line| line.contains("Failed to setup/update database schema"))
            .unwrap_or_else(|| panic!("no refusal with {settings:?}:\n{written}"));
        assert!(refusal.contains(PASSWORD), "{refusal}");
        assert!(refusal.contains("at least 12 characters"), "{refusal}");
    }

    /// Whether sign-in finds an account under this name with this password.
    async fn account_opens(&self, username: &str, password: &str) -> bool {
        let file = self.folder.join("database").join("swolemate.db");
        let pool = SqlitePoolOptions::new()
            .connect_with(SqliteConnectOptions::new().filename(file))
            .await
            .expect("open the database");
        let user = Database::new(pool.clone())
            .get_user_by_username(username)
            .await
            .expect("look the account up");
        pool.close().await;
        user.is_some_and(|user| {
            verify_password(&user.password_hash, password).expect("check the password")
        })
    }
}

#[test]
fn a_first_start_without_a_password_says_what_to_set() {
    let blank = " ".repeat(15);
    for app_env in [None, Some("development"), Some("test"), Some("production")] {
        for password in [None, Some(""), Some(blank.as_str())] {
            let settings: Vec<_> = app_env
                .map(|value| ("APP_ENV", value))
                .into_iter()
                .chain(password.map(|value| (PASSWORD, value)))
                .collect();
            NewServer::new().assert_refused(&settings);
        }
    }
}

#[test]
fn a_first_start_with_a_refused_password_says_what_to_set() {
    for app_env in ["development", "production"] {
        for length in [11, 1025] {
            let password = "é".repeat(length);
            NewServer::new().assert_refused(&[("APP_ENV", app_env), (PASSWORD, &password)]);
        }
    }
}

#[test]
fn the_example_settings_work_once_the_password_is_filled_in() {
    let blank = format!("# {PASSWORD}=\n");
    // Another server on this machine may hold the example's port.
    let example = include_str!("../../server.env.example").replace("SERVER_PORT=2469", "");
    assert!(example.contains(&blank), "the example shows no blank");
    let password = good_password();

    let server = NewServer::new();
    let file = server.folder.join("server.env");
    std::fs::write(&file, &example).expect("copy the example");
    server.assert_refused(&[]);

    let filled_in = example.replace(&blank, &format!("{PASSWORD}={password}\n"));
    std::fs::write(&file, filled_in).expect("fill the password in");
    server.assert_started(&[]);

    // The blank does not undo a password the environment gives.
    let server = NewServer::new();
    std::fs::write(server.folder.join("server.env"), &example).expect("copy the example");
    server.assert_started(&[(PASSWORD, &password)]);
}

#[tokio::test]
async fn a_start_after_a_refused_one_works_in_the_same_folder() {
    let server = NewServer::new();
    server.assert_refused(&[]);
    server.assert_refused(&[(PASSWORD, &"x".repeat(9))]);

    let password = good_password();
    server.assert_started(&[(PASSWORD, &password)]);
    assert!(server.account_opens("admin", &password).await);

    // The account is made: a later start needs no password.
    server.assert_started(&[]);
}

#[test]
fn a_start_removes_what_an_interrupted_restore_left() {
    let server = NewServer::new();
    let password = good_password();
    server.assert_started(&[(PASSWORD, &password)]);
    let database = server.folder.join("database");
    let left = database.join("restore-6f1c1f0e-3a52-4f0e-9d8a-0c7b5b1f2a3d");
    let not_ours = database.join("restore-notes");
    for folder in [&left, &not_ours] {
        std::fs::create_dir(folder).expect("create a folder");
        std::fs::write(folder.join("database.db"), "half a copy").expect("write a file");
    }

    server.assert_started(&[]);
    assert!(!left.exists());
    assert!(not_ours.exists());
}

#[tokio::test]
async fn the_first_account_opens_under_the_name_it_was_given() {
    let password = good_password();
    for (given, typed) in [
        ("ÉLODIE", "Élodie"),
        (" coach ", "coach"),
        ("Coach", "Coach"),
        ("  ", "admin"),
    ] {
        let server = NewServer::new();
        server.assert_started(&[(USERNAME, given), (PASSWORD, &password)]);
        assert!(
            server.account_opens(typed, &password).await,
            "{given:?} does not open as {typed:?}"
        );
    }
}
