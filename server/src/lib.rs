// The schema setup and what it calls. Nothing here holds a checked query or
// uses a module behind `app`: `setup_schema` in `schema.rs` says why.
pub mod auth;
pub mod backup;
pub mod first_admin;
pub mod plan_versions;
pub mod schema;
pub mod session_activity;
pub mod session_rules;
pub mod text_length;

// The rest of the server. A new module goes here, behind `app`, unless the
// schema setup calls it.
#[cfg(feature = "app")]
pub mod best_set;
#[cfg(feature = "app")]
pub mod db;
#[cfg(feature = "app")]
pub mod errors;
#[cfg(feature = "app")]
pub mod exercise_figures;
#[cfg(feature = "app")]
pub mod exercise_names;
#[cfg(feature = "app")]
pub mod exercise_standing;
#[cfg(feature = "app")]
pub mod exercise_trend;
#[cfg(feature = "app")]
pub mod mcp;
#[cfg(feature = "app")]
pub mod middleware;
#[cfg(feature = "app")]
pub mod models;
#[cfg(feature = "app")]
pub mod new_bests;
#[cfg(feature = "app")]
pub mod oauth;
#[cfg(feature = "app")]
pub mod plan_body;
#[cfg(feature = "app")]
pub mod plan_rules;
#[cfg(feature = "app")]
pub mod restore;
#[cfg(feature = "app")]
pub mod routes;
#[cfg(feature = "app")]
pub mod services;

// The checked queries read these variables while they compile, and cargo does
// not know it. Named here, a change of one compiles the queries again: without
// it, `just sqlx-refresh` and `just check-server` would be handed an earlier
// build and no query data.
const _: [Option<&str>; 3] = [
    option_env!("DATABASE_URL"),
    option_env!("SQLX_OFFLINE"),
    option_env!("SQLX_OFFLINE_DIR"),
];
