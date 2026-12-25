//! Makes a database at the current schema that holds nobody's data, for
//! `just sqlx-refresh` and `just check-server` to check the queries against:
//!
//! `cargo run --no-default-features --example swolemate_server_empty_database -- <new file>`

use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use std::error::Error;
use swolemate_server::schema;
use uuid::Uuid;

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn Error>> {
    let file = std::env::args_os()
        .nth(1)
        .ok_or("name the file to make the database in")?;
    // Fails when the file is there, so that no database is ever changed.
    std::fs::File::create_new(&file)?;

    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(SqliteConnectOptions::new().filename(&file))
        .await?;
    // The setup adds the first admin account, and wants a password for it. The
    // account goes again at once.
    std::env::set_var("BOOTSTRAP_ADMIN_PASSWORD", Uuid::new_v4().to_string());
    schema::setup_schema(&pool).await?;
    sqlx::query("DELETE FROM users").execute(&pool).await?;
    pool.close().await;
    Ok(())
}
