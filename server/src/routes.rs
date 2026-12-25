use crate::backup::{self, BackupType};
use crate::middleware::{AdminUser, CurrentUser};
use crate::services::{exercise_page, exercises, progress, templates, workouts};
use crate::{best_set::Measures, db::Database, errors::AppError, models::*};
use actix_web::{delete, get, post, put, web, HttpRequest, HttpResponse};
use log::{debug, error, info, warn};
use serde::Deserialize;
use serde_json::json;

pub mod admin;
pub mod auth;
pub mod mcp_tokens;

#[derive(Debug, Deserialize)]
pub struct ExerciseTypeQuery {
    pub exercise_type: String,
    #[serde(default)]
    pub exclude_workout_id: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct ProgressOverviewQuery {
    #[serde(default)]
    pub timezone_offset_minutes: Option<i64>,
}

#[get("/api/health")]
pub async fn health_check() -> HttpResponse {
    HttpResponse::Ok().json(json!({
        "status": "healthy",
        "timestamp": chrono::Utc::now()
    }))
}

/// What a page loaded before plans had a version reads when it saves one.
const UPDATE_NEEDS_VERSION: &str =
    "This page is from an older version of SwoleMate. Reload it, then save the plan again.";

/// Read an optional client-supplied `Idempotency-Key` header, trimmed and length-
/// bounded so a hostile client cannot bloat the dedup table (F-HIGH-3).
fn idempotency_key(req: &HttpRequest) -> Option<String> {
    req.headers()
        .get("Idempotency-Key")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 200)
        .map(str::to_owned)
}

#[post("/api/workouts")]
pub async fn create_workout(
    http_req: HttpRequest,
    user: CurrentUser,
    db: web::Data<Database>,
    workout_req: web::Json<CreateWorkoutRequest>,
) -> Result<HttpResponse, AppError> {
    workout_req.validate().map_err(AppError::BadRequest)?;
    let key = idempotency_key(&http_req);
    let workout_id =
        workouts::create_workout(db.get_ref(), user.0.id, &workout_req.0, key.as_deref()).await?;
    Ok(HttpResponse::Created().json(json!({
        "id": workout_id,
        "message": "Workout created successfully"
    })))
}

#[put("/api/workouts/{id}/end")]
pub async fn end_workout(
    user: CurrentUser,
    db: web::Data<Database>,
    id: web::Path<i64>,
    end_req: web::Json<UpdateWorkoutRequest>,
) -> Result<HttpResponse, AppError> {
    end_req.validate().map_err(AppError::BadRequest)?;
    workouts::end_workout(db.get_ref(), user.0.id, *id, &end_req.0).await?;
    Ok(HttpResponse::Ok().json(json!({
        "message": "Workout ended successfully"
    })))
}

#[put("/api/workouts/{id}/times")]
pub async fn update_workout_times(
    user: CurrentUser,
    db: web::Data<Database>,
    id: web::Path<i64>,
    req: web::Json<UpdateWorkoutTimesRequest>,
) -> Result<HttpResponse, AppError> {
    req.validate().map_err(AppError::BadRequest)?;

    workouts::update_workout_times(db.get_ref(), user.0.id, *id, &req.0).await?;

    Ok(HttpResponse::Ok().json(json!({
        "message": "Workout times updated successfully"
    })))
}

#[get("/api/workouts/{id}")]
pub async fn get_workout(
    user: CurrentUser,
    db: web::Data<Database>,
    id: web::Path<i64>,
) -> Result<HttpResponse, AppError> {
    let detail = workouts::get_workout_detail(db.get_ref(), user.0.id, *id).await?;
    Ok(HttpResponse::Ok().json(detail))
}

#[get("/api/workouts")]
pub async fn get_workouts(
    user: CurrentUser,
    db: web::Data<Database>,
) -> Result<HttpResponse, AppError> {
    let workouts = workouts::list_workouts(db.get_ref(), user.0.id).await?;
    Ok(HttpResponse::Ok().json(workouts))
}

#[get("/api/templates")]
pub async fn get_templates(
    user: CurrentUser,
    db: web::Data<Database>,
) -> Result<HttpResponse, AppError> {
    let templates = templates::list_templates(db.get_ref(), user.0.id).await?;
    Ok(HttpResponse::Ok().json(templates))
}

/// Saves a new plan. With an `Idempotency-Key`, a save sent twice makes one
/// plan: the second answers with the plan the first one made.
#[post("/api/templates")]
pub async fn create_template(
    http_req: HttpRequest,
    user: CurrentUser,
    db: web::Data<Database>,
    req: web::Json<CreateWorkoutTemplateRequest>,
) -> Result<HttpResponse, AppError> {
    let key = idempotency_key(&http_req);
    let template =
        templates::create_template(db.get_ref(), user.0.id, &req.0, key.as_deref()).await?;
    Ok(HttpResponse::Created().json(template))
}

#[get("/api/templates/{id}")]
pub async fn get_template(
    user: CurrentUser,
    db: web::Data<Database>,
    id: web::Path<i64>,
) -> Result<HttpResponse, AppError> {
    let template = templates::get_template(db.get_ref(), user.0.id, *id).await?;
    Ok(HttpResponse::Ok().json(template))
}

#[put("/api/templates/{id}")]
pub async fn update_template(
    user: CurrentUser,
    db: web::Data<Database>,
    id: web::Path<i64>,
    req: web::Json<UpdateWorkoutTemplateRequest>,
) -> Result<HttpResponse, AppError> {
    // Without the version it started from, an update could be written over a
    // newer plan. Only a page loaded before plans had a version sends none.
    if req.version.is_none() {
        return Err(AppError::BadRequest(UPDATE_NEEDS_VERSION.to_string()));
    }
    let template = templates::update_template(db.get_ref(), user.0.id, *id, &req.0).await?;
    Ok(HttpResponse::Ok().json(template))
}

#[delete("/api/templates/{id}")]
pub async fn delete_template(
    user: CurrentUser,
    db: web::Data<Database>,
    id: web::Path<i64>,
) -> Result<HttpResponse, AppError> {
    templates::delete_template(db.get_ref(), user.0.id, *id).await?;
    Ok(HttpResponse::NoContent().finish())
}

#[post("/api/templates/{id}/duplicate")]
pub async fn duplicate_template(
    user: CurrentUser,
    db: web::Data<Database>,
    id: web::Path<i64>,
    req: web::Json<DuplicateWorkoutTemplateRequest>,
) -> Result<HttpResponse, AppError> {
    let template = templates::duplicate_template(db.get_ref(), user.0.id, *id, &req.0).await?;
    Ok(HttpResponse::Created().json(template))
}

#[post("/api/templates/{id}/start")]
pub async fn start_workout_from_template(
    http_req: HttpRequest,
    user: CurrentUser,
    db: web::Data<Database>,
    id: web::Path<i64>,
    req: web::Json<StartWorkoutFromTemplateRequest>,
) -> Result<HttpResponse, AppError> {
    req.validate().map_err(AppError::BadRequest)?;
    let key = idempotency_key(&http_req);
    let workout_id = templates::start_workout_from_template(
        db.get_ref(),
        user.0.id,
        *id,
        &req.0,
        key.as_deref(),
    )
    .await?;
    Ok(HttpResponse::Created().json(json!({
        "id": workout_id,
        "message": "Workout started from template"
    })))
}

#[post("/api/workouts/{workout_id}/exercises")]
pub async fn create_exercise(
    http_req: HttpRequest,
    user: CurrentUser,
    db: web::Data<Database>,
    workout_id: web::Path<i64>,
    exercise_req: web::Json<CreateExerciseRequest>,
) -> Result<HttpResponse, AppError> {
    exercise_req.validate().map_err(AppError::BadRequest)?;
    let key = idempotency_key(&http_req);
    let exercise_id = exercises::create_exercise(
        db.get_ref(),
        user.0.id,
        *workout_id,
        &exercise_req.0,
        key.as_deref(),
    )
    .await?;
    Ok(HttpResponse::Created().json(json!({
        "id": exercise_id,
        "message": "Exercise created successfully"
    })))
}

#[put("/api/exercises/{id}/end")]
pub async fn end_exercise(
    user: CurrentUser,
    db: web::Data<Database>,
    id: web::Path<i64>,
    end_req: web::Json<UpdateExerciseRequest>,
) -> Result<HttpResponse, AppError> {
    end_req.validate().map_err(AppError::BadRequest)?;
    exercises::end_exercise(db.get_ref(), user.0.id, *id, &end_req.0).await?;
    Ok(HttpResponse::Ok().json(json!({
        "message": "Exercise ended successfully"
    })))
}

#[post("/api/exercises/{exercise_id}/sets")]
pub async fn create_set(
    user: CurrentUser,
    db: web::Data<Database>,
    exercise_id: web::Path<i64>,
    set_req: web::Json<CreateSetRequest>,
) -> Result<HttpResponse, AppError> {
    set_req.validate().map_err(AppError::BadRequest)?;
    let set = exercises::create_set(db.get_ref(), user.0.id, *exercise_id, &set_req.0).await?;
    Ok(HttpResponse::Created().json(set))
}

#[put("/api/exercises/{exercise_id}/sets")]
pub async fn replace_sets(
    user: CurrentUser,
    db: web::Data<Database>,
    exercise_id: web::Path<i64>,
    sets_req: web::Json<Vec<CreateSetRequest>>,
) -> Result<HttpResponse, AppError> {
    for s in sets_req.iter() {
        s.validate().map_err(AppError::BadRequest)?;
    }
    let sets = exercises::replace_sets(db.get_ref(), user.0.id, *exercise_id, &sets_req.0).await?;
    Ok(HttpResponse::Ok().json(sets))
}

#[derive(Debug, Deserialize)]
struct ClientLogEntry {
    #[serde(default)]
    timestamp: Option<String>,
    #[serde(default)]
    level: Option<String>,
    #[serde(default)]
    target: Option<String>,
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    msg: Option<String>,
    #[serde(default)]
    metadata: Option<serde_json::Value>,
}

fn sanitize_log_field(value: &str, max_len: usize) -> String {
    let mut out = String::with_capacity(value.len().min(max_len));
    for c in value.chars() {
        if c.is_control() {
            out.push(' ');
        } else {
            out.push(c);
        }
        if out.len() >= max_len {
            break;
        }
    }
    out.trim().to_string()
}

#[post("/api/logs")]
pub async fn write_logs(_user: CurrentUser, logs: web::Json<Vec<ClientLogEntry>>) -> HttpResponse {
    const MAX_LOG_ENTRIES: usize = 1000;
    if logs.len() > MAX_LOG_ENTRIES {
        return HttpResponse::PayloadTooLarge().json(json!({
            "error": "Too many log entries"
        }));
    }

    for entry in logs.iter() {
        let level = entry
            .level
            .as_deref()
            .unwrap_or("info")
            .trim()
            .to_ascii_lowercase();
        let target = sanitize_log_field(entry.target.as_deref().unwrap_or("app"), 64);
        let target = if target.is_empty() {
            "app".to_string()
        } else {
            target
        };
        let message = entry
            .message
            .as_deref()
            .or(entry.msg.as_deref())
            .unwrap_or("<missing message>")
            .to_string();
        let message = sanitize_log_field(&message, 2000);

        let mut prefix = format!("component={}", target);
        if let Some(ts) = entry.timestamp.as_deref() {
            // Sanitize like the other free-text fields — appending the raw value let
            // an embedded newline forge additional log lines (B-LOW-5).
            let ts = sanitize_log_field(ts, 64);
            if !ts.is_empty() {
                prefix.push_str(&format!(" client_ts={}", ts));
            }
        }

        match level.as_str() {
            "debug" => {
                let metadata_str = entry.metadata.as_ref().and_then(|value| {
                    let s = serde_json::to_string(value).ok()?;
                    if s.len() <= 2048 {
                        Some(s)
                    } else {
                        // serde_json emits non-ASCII as raw UTF-8, so a fixed byte
                        // slice can land mid-character and panic (worker abort DoS).
                        // Floor to a char boundary before slicing (B-MED-6).
                        let mut end = 2048;
                        while end > 0 && !s.is_char_boundary(end) {
                            end -= 1;
                        }
                        Some(format!("{}…", &s[..end]))
                    }
                });
                if let Some(meta) = metadata_str {
                    debug!(target: "client", "{} {} | {}", prefix, message, meta);
                    continue;
                }
                debug!(target: "client", "{} {}", prefix, message);
            }
            "warn" | "warning" => {
                warn!(target: "client", "{} {}", prefix, message);
            }
            "error" => {
                error!(target: "client", "{} {}", prefix, message);
            }
            _ => {
                info!(target: "client", "{} {}", prefix, message);
            }
        }
    }

    HttpResponse::Ok().json(json!({ "status": "ok" }))
}

#[get("/api/exercises/types")]
pub async fn get_exercise_types(
    user: CurrentUser,
    db: web::Data<Database>,
) -> Result<HttpResponse, AppError> {
    let types = exercises::list_exercise_types(db.get_ref(), user.0.id).await?;
    Ok(HttpResponse::Ok().json(types))
}

/// The rest times the person has chosen, one per exercise.
#[get("/api/exercises/rest-times")]
pub async fn get_rest_times(
    user: CurrentUser,
    db: web::Data<Database>,
) -> Result<HttpResponse, AppError> {
    let rest_times = db.rest_times(user.0.id).await?;
    Ok(HttpResponse::Ok().json(rest_times))
}

/// Keeps the rest time of an exercise and answers with the one that stands,
/// which is another when a newer choice was already there.
#[put("/api/exercises/rest-times")]
pub async fn choose_rest_time(
    user: CurrentUser,
    db: web::Data<Database>,
    req: web::Json<RestTimeRequest>,
) -> Result<HttpResponse, AppError> {
    req.validate().map_err(AppError::BadRequest)?;
    let stands = db.choose_rest_time(user.0.id, &req.0).await?;
    Ok(HttpResponse::Ok().json(stands))
}

#[derive(serde::Deserialize)]
pub struct LastExerciseQuery {
    exclude_workout_id: Option<i64>,
}

#[get("/api/exercises/last/{exercise_type}")]
pub async fn get_last_exercise_data(
    user: CurrentUser,
    db: web::Data<Database>,
    exercise_type: web::Path<String>,
    query: web::Query<LastExerciseQuery>,
) -> Result<HttpResponse, AppError> {
    let decoded_type = urlencoding::decode(&exercise_type)
        .map_err(|e| AppError::BadRequest(format!("Invalid exercise type: {}", e)))?
        .into_owned();
    let data = exercises::get_last_exercise_data(
        db.get_ref(),
        user.0.id,
        &decoded_type,
        query.exclude_workout_id,
    )
    .await?;
    Ok(HttpResponse::Ok().json(data))
}

#[derive(serde::Deserialize)]
pub struct ExerciseStandingQuery {
    exclude_workout_id: Option<i64>,
    /// What the exercise tracks in the session now running, as its tracking
    /// setting reads: `reps,weight`, `time`.
    tracks: Option<String>,
}

#[get("/api/exercises/standing/{exercise_type}")]
pub async fn get_exercise_standing(
    user: CurrentUser,
    db: web::Data<Database>,
    exercise_type: web::Path<String>,
    query: web::Query<ExerciseStandingQuery>,
) -> Result<HttpResponse, AppError> {
    // The path arrives decoded. Decoding it again would misread a name that
    // holds a percent sign.
    let tracked_now = query
        .tracks
        .as_deref()
        .map(|tracks| {
            Measures::of_setting(tracks)
                .ok_or_else(|| AppError::BadRequest("tracks must name reps or time".to_string()))
        })
        .transpose()?;
    let standing = exercises::get_exercise_standing(
        db.get_ref(),
        user.0.id,
        &exercise_type,
        query.exclude_workout_id,
        tracked_now,
    )
    .await?;
    Ok(HttpResponse::Ok().json(standing))
}

#[derive(serde::Deserialize)]
pub struct ExercisePageQuery {
    name: String,
}

/// Everything about one exercise. The name is a parameter and not a part of
/// the path, because it can be any text: `.` would be taken out of a path.
#[get("/api/exercises/page")]
pub async fn get_exercise_page(
    user: CurrentUser,
    db: web::Data<Database>,
    query: web::Query<ExercisePageQuery>,
) -> Result<HttpResponse, AppError> {
    let page = exercise_page::get_exercise_page(db.get_ref(), user.0.id, &query.name).await?;
    Ok(HttpResponse::Ok().json(page))
}

#[delete("/api/exercises/{id}")]
pub async fn cancel_exercise(
    user: CurrentUser,
    db: web::Data<Database>,
    id: web::Path<i64>,
) -> Result<HttpResponse, AppError> {
    exercises::delete_exercise(db.get_ref(), user.0.id, *id).await?;
    Ok(HttpResponse::Ok().json(json!({
        "message": "Exercise canceled successfully"
    })))
}

#[delete("/api/workouts/{id}")]
pub async fn cancel_workout(
    user: CurrentUser,
    db: web::Data<Database>,
    id: web::Path<i64>,
) -> Result<HttpResponse, AppError> {
    workouts::delete_workout(db.get_ref(), user.0.id, *id).await?;
    Ok(HttpResponse::Ok().json(json!({
        "message": "Workout canceled successfully"
    })))
}

#[post("/api/workouts/{id}/template")]
pub async fn create_template_from_workout(
    user: CurrentUser,
    db: web::Data<Database>,
    id: web::Path<i64>,
    req: web::Json<CreateWorkoutTemplateFromWorkoutRequest>,
) -> Result<HttpResponse, AppError> {
    let template =
        templates::create_template_from_workout(db.get_ref(), user.0.id, *id, &req.0).await?;
    Ok(HttpResponse::Created().json(template))
}

#[get("/api/backups")]
pub async fn list_backups(_admin: AdminUser) -> Result<HttpResponse, AppError> {
    let backups = backup::list_backups().await.map_err(|e| {
        error!("Failed to list backups: {}", e);
        AppError::InternalError(e.to_string())
    })?;
    Ok(HttpResponse::Ok().json(backups))
}

#[post("/api/backups")]
pub async fn create_manual_backup(_admin: AdminUser) -> Result<HttpResponse, AppError> {
    let backup_info = backup::create_backup(BackupType::Manual)
        .await
        .map_err(|e| {
            error!("Failed to create backup: {}", e);
            AppError::InternalError(e.to_string())
        })?;
    Ok(HttpResponse::Created().json(backup_info))
}

#[post("/api/backups/{filename}/restore")]
pub async fn restore_backup(
    _admin: AdminUser,
    filename: web::Path<String>,
    db: web::Data<Database>,
) -> Result<HttpResponse, AppError> {
    if !is_safe_backup_filename(&filename) {
        return Err(AppError::BadRequest("Invalid backup filename".to_string()));
    }

    // Validate the archive BEFORE tearing down the live pool. A corrupt / truncated
    // / db-less archive is rejected here with the pool still intact, so a bad restore
    // request can no longer take the whole app down (B-MED-8).
    if let Err(e) = backup::validate_backup_archive(&filename) {
        error!(
            "Rejected restore of invalid backup {}: {}",
            filename.as_str(),
            e
        );
        return Err(AppError::BadRequest(format!(
            "Backup archive is invalid or unreadable: {e}"
        )));
    }

    let db_url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "sqlite:database/swolemate.db".to_string());

    // Close all existing connections in the pool.
    let current_pool = db.pool().await;
    current_pool.close().await;
    tokio::time::sleep(std::time::Duration::from_millis(500)).await;

    // Perform the restore, capturing (not propagating) the result so we ALWAYS
    // re-establish a working pool afterwards — even on failure. If the restore
    // failed, restore_backup leaves the original database file intact, so the
    // rebuilt pool serves the pre-restore data rather than a closed pool (B-MED-8).
    let restore_result = backup::restore_backup(&filename).await;
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;

    match rebuild_sqlite_pool(&db_url).await {
        Ok(new_pool) => {
            // A backup made by an older version lacks what the migrations since
            // then added, such as the `workout_facts` view every session query
            // reads. Bring it up to date now, not at the next restart. On a
            // database that is already current this changes nothing.
            let migrated = crate::schema::setup_schema(&new_pool).await;
            db.replace_pool(new_pool).await;
            if let Err(e) = migrated {
                error!("Failed to bring the restored database up to date: {}", e);
                return Err(AppError::InternalError(format!(
                    "The backup was restored, but bringing it up to the current version failed: {e}"
                )));
            }
        }
        Err(e) => {
            // Genuinely unrecoverable (the database file itself is gone/unopenable).
            error!(
                "Failed to re-establish DB pool after restore attempt: {}",
                e
            );
            return Err(AppError::DatabaseError(e));
        }
    }

    match restore_result {
        Ok(()) => Ok(HttpResponse::Ok().json(json!({
            "message": "Backup restored successfully"
        }))),
        Err(e) => {
            error!("Failed to restore backup: {}", e);
            Err(AppError::InternalError(e.to_string()))
        }
    }
}

/// Build a fresh SQLite pool (with the app's PRAGMAs) with a few retries. Returns
/// the pool so the caller can swap it in; used by restore so a failed restore
/// never leaves the shared pool closed.
async fn rebuild_sqlite_pool(db_url: &str) -> Result<sqlx::Pool<sqlx::Sqlite>, sqlx::Error> {
    let max_retries = 3;
    let mut retry_count = 0;
    let mut last_error = None;

    while retry_count < max_retries {
        match sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(5)
            .connect(db_url)
            .await
        {
            Ok(new_pool) => {
                if let Err(e) = sqlx::query("PRAGMA journal_mode = DELETE")
                    .execute(&new_pool)
                    .await
                {
                    error!("Failed to disable WAL mode: {}", e);
                    new_pool.close().await;
                    retry_count += 1;
                    tokio::time::sleep(std::time::Duration::from_millis(
                        100 * (retry_count as u64),
                    ))
                    .await;
                    continue;
                }

                let mut pragma_ok = true;
                for pragma in [
                    "PRAGMA journal_mode = WAL",
                    "PRAGMA synchronous = NORMAL",
                    "PRAGMA foreign_keys = ON",
                    "PRAGMA busy_timeout = 5000",
                ] {
                    if let Err(e) = sqlx::query(pragma).execute(&new_pool).await {
                        error!("Failed to set pragma {}: {}", pragma, e);
                        last_error = Some(e);
                        pragma_ok = false;
                        break;
                    }
                }

                if !pragma_ok {
                    new_pool.close().await;
                    retry_count += 1;
                    tokio::time::sleep(std::time::Duration::from_millis(
                        100 * (retry_count as u64),
                    ))
                    .await;
                    continue;
                }

                return Ok(new_pool);
            }
            Err(e) => {
                last_error = Some(e);
                retry_count += 1;
                tokio::time::sleep(std::time::Duration::from_millis(100 * (retry_count as u64)))
                    .await;
            }
        }
    }

    Err(last_error.unwrap_or_else(|| sqlx::Error::Protocol("restore retry failed".into())))
}

#[delete("/api/backups/{filename}")]
pub async fn delete_backup(
    _admin: AdminUser,
    filename: web::Path<String>,
) -> Result<HttpResponse, AppError> {
    if !is_safe_backup_filename(&filename) {
        return Err(AppError::BadRequest("Invalid backup filename".to_string()));
    }

    backup::delete_backup(&filename).await.map_err(|e| {
        error!("Failed to delete backup: {}", e);
        AppError::InternalError(e.to_string())
    })?;
    Ok(HttpResponse::Ok().json(json!({
        "message": "Backup deleted successfully"
    })))
}

#[get("/api/progress/exercise/{exercise_type}")]
pub async fn get_exercise_progress(
    user: CurrentUser,
    db: web::Data<Database>,
    exercise_type: web::Path<String>,
) -> Result<HttpResponse, AppError> {
    let decoded_type = urlencoding::decode(&exercise_type)
        .map_err(|e| AppError::BadRequest(format!("Invalid exercise type: {}", e)))?
        .into_owned();
    let progress = progress::get_exercise_progress(db.get_ref(), user.0.id, &decoded_type).await?;
    Ok(HttpResponse::Ok().json(progress))
}

#[get("/api/progress/workout-stats")]
pub async fn get_workout_stats(
    user: CurrentUser,
    db: web::Data<Database>,
) -> Result<HttpResponse, AppError> {
    let stats = progress::get_workout_stats(db.get_ref(), user.0.id).await?;
    Ok(HttpResponse::Ok().json(stats))
}

#[get("/api/progress/overview")]
pub async fn get_progress_overview(
    user: CurrentUser,
    db: web::Data<Database>,
    query: web::Query<ProgressOverviewQuery>,
) -> Result<HttpResponse, AppError> {
    let stats = progress::get_progress_overview(
        db.get_ref(),
        user.0.id,
        query.timezone_offset_minutes.unwrap_or(0),
    )
    .await?;
    Ok(HttpResponse::Ok().json(stats))
}

#[get("/api/progress/volume")]
pub async fn get_volume_stats(
    user: CurrentUser,
    db: web::Data<Database>,
    query: web::Query<ExerciseTypeQuery>,
) -> Result<HttpResponse, AppError> {
    let decoded_type = urlencoding::decode(&query.exercise_type)
        .map_err(|e| AppError::BadRequest(format!("Invalid exercise type: {}", e)))?
        .into_owned();
    let stats = progress::get_volume_stats(
        db.get_ref(),
        user.0.id,
        &decoded_type,
        query.exclude_workout_id,
    )
    .await?;
    Ok(HttpResponse::Ok().json(stats))
}

pub fn config(cfg: &mut web::ServiceConfig) {
    cfg.service(health_check)
        .service(auth::login)
        .service(auth::logout)
        .service(auth::change_password)
        .service(auth::me)
        .service(admin::list_users)
        .service(admin::create_user)
        .service(admin::disable_user)
        .service(admin::enable_user)
        .service(admin::reset_user_password)
        .service(admin::delete_user)
        .service(create_workout)
        .service(end_workout)
        .service(update_workout_times)
        .service(get_workout)
        .service(get_workouts)
        .service(get_templates)
        .service(create_template)
        .service(get_template)
        .service(update_template)
        .service(delete_template)
        .service(duplicate_template)
        .service(start_workout_from_template)
        .service(create_exercise)
        .service(end_exercise)
        .service(create_set)
        .service(replace_sets)
        .service(write_logs)
        .service(get_exercise_types)
        .service(get_rest_times)
        .service(choose_rest_time)
        .service(get_last_exercise_data)
        .service(get_exercise_standing)
        .service(get_exercise_page)
        .service(cancel_exercise)
        .service(cancel_workout)
        .service(create_template_from_workout)
        .service(list_backups)
        .service(create_manual_backup)
        .service(restore_backup)
        .service(delete_backup)
        .service(get_exercise_progress)
        .service(get_progress_overview)
        .service(get_workout_stats)
        .service(get_volume_stats)
        .service(mcp_tokens::list_mcp_tokens)
        .service(mcp_tokens::create_mcp_token)
        .service(mcp_tokens::revoke_mcp_token)
        .service(mcp_tokens::rotate_mcp_token);
}

fn is_safe_backup_filename(filename: &str) -> bool {
    if filename.is_empty() || filename.len() > 200 {
        return false;
    }
    if !filename.ends_with(".tar.gz") {
        return false;
    }
    if filename.contains('/') || filename.contains('\\') || filename.contains("..") {
        return false;
    }
    filename
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}
