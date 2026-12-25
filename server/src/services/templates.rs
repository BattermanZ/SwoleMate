use crate::{
    db::Database,
    errors::AppError,
    models::{
        CreateWorkoutTemplateFromWorkoutRequest, CreateWorkoutTemplateRequest,
        DuplicateWorkoutTemplateRequest, StartWorkoutFromTemplateRequest,
        UpdateWorkoutTemplateRequest, WorkoutTemplate, WorkoutTemplateDetail,
        WorkoutTemplateExerciseRequest, MAX_TEMPLATE_NAME_LEN,
    },
    plan_rules,
    text_length::characters,
};

pub async fn list_templates(db: &Database, user_id: i64) -> Result<Vec<WorkoutTemplate>, AppError> {
    db.list_workout_templates(user_id).await
}

pub async fn get_template(
    db: &Database,
    user_id: i64,
    template_id: i64,
) -> Result<WorkoutTemplateDetail, AppError> {
    db.get_workout_template(user_id, template_id).await
}

/// Saves a new plan, for the web route and every tool of the agent door that
/// makes one: the rules for a plan are checked here, once, before anything is
/// written. With a key, a plan sent twice is saved once.
pub async fn create_template(
    db: &Database,
    user_id: i64,
    req: &CreateWorkoutTemplateRequest,
    idempotency_key: Option<&str>,
) -> Result<WorkoutTemplateDetail, AppError> {
    plan_rules::check(&req.name, &req.exercises).map_err(AppError::PlanRefused)?;
    db.save_new_plan(user_id, req, idempotency_key).await
}

/// Replaces a saved plan, under the same rules. An update that names the
/// version it started from is refused when the plan has moved on.
pub async fn update_template(
    db: &Database,
    user_id: i64,
    template_id: i64,
    req: &UpdateWorkoutTemplateRequest,
) -> Result<WorkoutTemplateDetail, AppError> {
    plan_rules::check(&req.name, &req.exercises).map_err(AppError::PlanRefused)?;
    db.save_plan_update(user_id, template_id, req).await
}

pub async fn delete_template(
    db: &Database,
    user_id: i64,
    template_id: i64,
) -> Result<(), AppError> {
    db.delete_workout_template(user_id, template_id).await
}

/// The name of a copy its caller did not name: the plan's name and " Copy". A
/// name with no room left for it is cut to the characters that fit.
fn copy_name(name: &str) -> String {
    const ENDING: &str = " Copy";
    let room = MAX_TEMPLATE_NAME_LEN - characters(ENDING);
    if characters(name) <= room {
        return format!("{name}{ENDING}");
    }
    let cut: String = name.chars().take(room).collect();
    format!("{}{ENDING}", cut.trim_end())
}

/// Copies a plan in one step, for the agent door. The app builds its copy as a
/// draft and saves it whole.
pub async fn duplicate_template(
    db: &Database,
    user_id: i64,
    template_id: i64,
    req: &DuplicateWorkoutTemplateRequest,
) -> Result<WorkoutTemplateDetail, AppError> {
    let original = db.get_workout_template(user_id, template_id).await?;
    let name = req
        .name
        .clone()
        .unwrap_or_else(|| copy_name(&original.template.name));

    let create_req = CreateWorkoutTemplateRequest {
        name,
        exercises: original
            .exercises
            .into_iter()
            .map(WorkoutTemplateExerciseRequest::from)
            .collect(),
    };

    create_template(db, user_id, &create_req, None).await
}

/// Makes a plan from a session in one step, for the agent door, as above.
pub async fn create_template_from_workout(
    db: &Database,
    user_id: i64,
    workout_id: i64,
    req: &CreateWorkoutTemplateFromWorkoutRequest,
) -> Result<WorkoutTemplateDetail, AppError> {
    let _workout = db.get_workout(user_id, workout_id).await?;
    let exercises = db.get_exercises_for_workout(user_id, workout_id).await?;

    let create_req = CreateWorkoutTemplateRequest {
        name: req.name.clone(),
        exercises: exercises
            .into_iter()
            .map(|exercise| WorkoutTemplateExerciseRequest {
                exercise_type: exercise.exercise_type,
                notes: exercise.notes,
                per_side_weight: Some(exercise.per_side_weight),
                split_weight: Some(exercise.split_weight),
                settings: Some(
                    exercise
                        .settings
                        .into_iter()
                        .map(|setting| crate::models::ExerciseSettingRequest {
                            key: setting.setting_key,
                            value: setting.setting_value,
                        })
                        .collect(),
                ),
            })
            .collect(),
    };

    create_template(db, user_id, &create_req, None).await
}

/// Starts a session from a plan, for Today's picker, the Plans page and the
/// agent door alike. The session keeps the plan as it is now and holds no
/// exercise yet.
pub async fn start_workout_from_template(
    db: &Database,
    user_id: i64,
    template_id: i64,
    req: &StartWorkoutFromTemplateRequest,
    idempotency_key: Option<&str>,
) -> Result<i64, AppError> {
    super::workouts::create_workout_once(db, user_id, idempotency_key, || {
        db.start_workout_from_template(user_id, template_id, req)
    })
    .await
}
