use crate::text_length::characters;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::{Argon2, Params};
use rand::rngs::OsRng;
use std::sync::OnceLock;

pub const MIN_PASSWORD_LEN: usize = 12;
const MAX_PASSWORD_LEN: usize = 1024;

fn argon2() -> Argon2<'static> {
    // Balanced defaults for a small self-hosted server.
    // - Memory: 19 MiB
    // - Iterations: 2
    // - Parallelism: 1
    // Adjust later if needed.
    let params = Params::new(19 * 1024, 2, 1, None).expect("argon2 params");
    Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params)
}

pub fn validate_new_password(password: &str) -> Result<(), String> {
    if characters(password) < MIN_PASSWORD_LEN {
        return Err(format!(
            "password must be at least {MIN_PASSWORD_LEN} characters"
        ));
    }
    if characters(password) > MAX_PASSWORD_LEN {
        return Err(format!(
            "password must be at most {MAX_PASSWORD_LEN} characters"
        ));
    }
    Ok(())
}

pub fn hash_password(password: &str) -> Result<String, String> {
    validate_new_password(password)?;
    let salt = SaltString::generate(&mut OsRng);
    let hash = argon2()
        .hash_password(password.as_bytes(), &salt)
        .map_err(|_| "Failed to hash password".to_string())?
        .to_string();
    Ok(hash)
}

pub fn verify_password(password_hash: &str, password: &str) -> Result<bool, String> {
    let parsed =
        PasswordHash::new(password_hash).map_err(|_| "Invalid password hash".to_string())?;
    Ok(argon2()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok())
}

pub fn verify_dummy_password(candidate: &str) {
    static DUMMY_HASH: OnceLock<String> = OnceLock::new();
    let hash = DUMMY_HASH.get_or_init(|| {
        hash_password("swolemate-dummy-password").expect("dummy hash should build")
    });
    let _ = verify_password(hash, candidate);
}
