//! The admin account a new server starts with, from its settings.

use crate::auth::{normalize_username, password};

pub struct FirstAdmin {
    pub username: String,
    pub password_hash: String,
}

/// Reads the account from `BOOTSTRAP_ADMIN_USERNAME` and
/// `BOOTSTRAP_ADMIN_PASSWORD`. There is no password to fall back on, whatever
/// `APP_ENV` says: a refusal names the variable to set and the shortest length.
pub fn from_env() -> Result<FirstAdmin, String> {
    let setting = |name| {
        std::env::var(name)
            .ok()
            .filter(|value| !value.trim().is_empty())
    };

    let Some(password) = setting("BOOTSTRAP_ADMIN_PASSWORD") else {
        return Err(refusal("is missing or blank"));
    };
    let password_hash = password::hash_password(&password)
        .map_err(|why| refusal(&format!("was refused ({why})")))?;
    // Sign-in looks for the normalized name.
    let username = normalize_username(
        &setting("BOOTSTRAP_ADMIN_USERNAME").unwrap_or_else(|| "admin".to_string()),
    );

    Ok(FirstAdmin {
        username,
        password_hash,
    })
}

fn refusal(what: &str) -> String {
    format!(
        "BOOTSTRAP_ADMIN_PASSWORD {what}. The server needs it to make the first admin account: \
         set it in server.env to a password of at least {} characters, then start again",
        password::MIN_PASSWORD_LEN
    )
}
