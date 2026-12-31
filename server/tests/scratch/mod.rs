use std::env;
use std::ffi::OsString;
use std::sync::{Mutex, MutexGuard};

mod check;

static ENV_LOCK: Mutex<()> = Mutex::new(());

pub const ADMIN: &str = "admin";

pub fn first_password() -> String {
    ["only", "for", "this", "scratch", "database"].join("-")
}

const KEYS: [&str; 6] = [
    "DATABASE_URL",
    "APP_ENV",
    "MCP_AUTH_RATE_LIMIT_PER_MINUTE",
    "AUTO_CLOSE_INACTIVITY_MINUTES",
    "BOOTSTRAP_ADMIN_USERNAME",
    "BOOTSTRAP_ADMIN_PASSWORD",
];

struct Settings([Option<OsString>; KEYS.len()]);

impl Settings {
    fn save() -> Self {
        Self(KEYS.map(env::var_os))
    }
}

impl Drop for Settings {
    fn drop(&mut self) {
        for (key, value) in KEYS.iter().zip(&self.0) {
            match value {
                Some(previous) => env::set_var(key, previous),
                None => env::remove_var(key),
            }
        }
    }
}

// Fields drop in declaration order. Restore the directory and settings and
// remove the scratch files before another test can acquire the lock.
pub struct ScratchEnv {
    _scratch: Scratch,
    _lock: MutexGuard<'static, ()>,
}

impl ScratchEnv {
    pub fn new() -> Self {
        let lock = ENV_LOCK.lock().unwrap_or_else(|p| p.into_inner());
        Self {
            _scratch: Scratch::new(&lock),
            _lock: lock,
        }
    }
}

struct Scratch {
    prev_dir: std::path::PathBuf,
    _settings: Settings,
    temp_dir: tempfile::TempDir,
}

impl Scratch {
    fn new(_lock: &MutexGuard<'_, ()>) -> Self {
        let scratch = Self {
            prev_dir: env::current_dir().unwrap(),
            _settings: Settings::save(),
            temp_dir: tempfile::tempdir().unwrap(),
        };
        let root = scratch.temp_dir.path();
        std::fs::create_dir(root.join("database")).unwrap();
        std::fs::File::create(root.join("database/swolemate.db")).unwrap();
        env::set_current_dir(root).unwrap();
        env::set_var("DATABASE_URL", "sqlite:database/swolemate.db");
        env::set_var("APP_ENV", super::APP_ENV);
        env::remove_var("AUTO_CLOSE_INACTIVITY_MINUTES");
        env::set_var("BOOTSTRAP_ADMIN_USERNAME", ADMIN);
        env::set_var("BOOTSTRAP_ADMIN_PASSWORD", first_password());
        if super::APP_ENV == "development" {
            std::fs::create_dir("backups").unwrap();
            env::set_var("MCP_AUTH_RATE_LIMIT_PER_MINUTE", "1000000");
            swolemate_server::mcp::rate_limit::reset_rate_limit_state();
        }
        scratch
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        env::set_current_dir(&self.prev_dir).expect("restore working directory");
    }
}
