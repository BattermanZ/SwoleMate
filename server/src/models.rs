use crate::exercise_names::without_end_spaces;
use crate::session_activity::refuse_future;
use crate::text_length::characters;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;

pub(crate) const MAX_NOTES_LEN: usize = 2000;
const MAX_FEEDBACK_LEN: usize = 64;
pub(crate) const MAX_EXERCISE_TYPE_LEN: usize = 80;
pub(crate) const MAX_TEMPLATE_NAME_LEN: usize = 120;
pub(crate) const MAX_SETTING_KEY_LEN: usize = 64;
pub(crate) const MAX_SETTING_VALUE_LEN: usize = 128;
pub(crate) const MAX_SETTINGS_PER_EXERCISE: usize = 24;
/// The setting of an exercise that says what it tracks, as the client writes
/// it: `reps,weight`, `time`, `time,weight`.
pub const TRACKING_FIELDS_SETTING_KEY: &str = "_tracking_fields";
pub(crate) const MAX_TEMPLATE_EXERCISES: usize = 64;
const MAX_REPS: i64 = 500;
const MAX_WEIGHT_KG: f64 = 2000.0;
const MAX_DURATION_SECONDS: i64 = 24 * 60 * 60;
const MAX_REST_SECONDS: i64 = 60 * 60;
const MAX_TIMEZONE_OFFSET_MINUTES: i64 = 14 * 60;
const ALLOWED_FEEDBACK: [&str; 3] = ["😊", "😐", "😞"];

fn validate_opt_len(name: &str, value: &Option<String>, max: usize) -> Result<(), String> {
    let Some(value) = value.as_ref() else {
        return Ok(());
    };
    if characters(value) > max {
        return Err(format!("{name} must be at most {max} characters"));
    }
    Ok(())
}

fn validate_opt_opt_len(
    name: &str,
    value: &Option<Option<String>>,
    max: usize,
) -> Result<(), String> {
    let Some(value) = value.as_ref() else {
        return Ok(());
    };
    let Some(value) = value.as_ref() else {
        return Ok(());
    };
    if characters(value) > max {
        return Err(format!("{name} must be at most {max} characters"));
    }
    Ok(())
}

fn validate_feedback(value: &Option<String>) -> Result<(), String> {
    let Some(value) = value.as_ref() else {
        return Ok(());
    };
    if ALLOWED_FEEDBACK.iter().any(|allowed| allowed == value) {
        Ok(())
    } else {
        Err("feedback must be one of 😊, 😐, 😞".to_string())
    }
}

fn validate_opt_opt_feedback(value: &Option<Option<String>>) -> Result<(), String> {
    let Some(value) = value.as_ref() else {
        return Ok(());
    };
    validate_feedback(value)
}

fn validate_nonempty_len(name: &str, value: &str, max: usize) -> Result<(), String> {
    if value.trim().is_empty() {
        return Err(format!("{name} must not be empty"));
    }
    if characters(value) > max {
        return Err(format!("{name} must be at most {max} characters"));
    }
    Ok(())
}

fn validate_timezone_offset(offset: &Option<i64>) -> Result<(), String> {
    let Some(offset) = offset else {
        return Ok(());
    };
    if *offset < -MAX_TIMEZONE_OFFSET_MINUTES || *offset > MAX_TIMEZONE_OFFSET_MINUTES {
        return Err("timezone_offset_minutes is out of range".to_string());
    }
    Ok(())
}

fn validate_template_exercises(exercises: &[WorkoutTemplateExerciseRequest]) -> Result<(), String> {
    if exercises.len() > MAX_TEMPLATE_EXERCISES {
        return Err(format!(
            "exercises must have at most {MAX_TEMPLATE_EXERCISES} items"
        ));
    }

    for exercise in exercises {
        validate_template_exercise(exercise)?;
    }

    Ok(())
}

fn validate_template_exercise(exercise: &WorkoutTemplateExerciseRequest) -> Result<(), String> {
    validate_nonempty_len(
        "exercise_type",
        &exercise.exercise_type,
        MAX_EXERCISE_TYPE_LEN,
    )?;
    validate_opt_len("notes", &exercise.notes, MAX_NOTES_LEN)?;
    validate_exercise_settings(&exercise.settings)
}

/// The settings of an exercise logged in a session. One setting says what the
/// exercise tracks and is not counted. A second one is, or a request could hold
/// any number of them. A plan's copy stays under the count it had
/// (`validate_exercise_settings`), so that a plan stored before this still starts.
fn validate_logged_settings(settings: &Option<Vec<ExerciseSettingRequest>>) -> Result<(), String> {
    let given = settings.as_deref().unwrap_or_default();
    let tracks = given.iter().any(|s| s.key == TRACKING_FIELDS_SETTING_KEY);
    if given.len() - usize::from(tracks) > MAX_SETTINGS_PER_EXERCISE {
        return Err(format!(
            "settings must have at most {MAX_SETTINGS_PER_EXERCISE} items"
        ));
    }
    validate_exercise_settings(settings)
}

fn validate_exercise_settings(
    settings: &Option<Vec<ExerciseSettingRequest>>,
) -> Result<(), String> {
    let Some(settings) = settings.as_ref() else {
        return Ok(());
    };

    let visible_settings = settings
        .iter()
        .filter(|s| s.key != TRACKING_FIELDS_SETTING_KEY)
        .count();
    if visible_settings > MAX_SETTINGS_PER_EXERCISE {
        return Err(format!(
            "settings must have at most {MAX_SETTINGS_PER_EXERCISE} items"
        ));
    }
    for s in settings {
        validate_nonempty_len("settings.key", &s.key, MAX_SETTING_KEY_LEN)?;
        validate_nonempty_len("settings.value", &s.value, MAX_SETTING_VALUE_LEN)?;
    }
    Ok(())
}

fn validate_f64(name: &str, value: f64, min: f64, max: f64) -> Result<(), String> {
    if !value.is_finite() {
        return Err(format!("{name} must be a finite number"));
    }
    if value < min || value > max {
        return Err(format!("{name} is out of range"));
    }
    Ok(())
}

#[derive(Debug, Serialize, Deserialize, FromRow, Clone)]
pub struct Workout {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<i64>,
    pub date: DateTime<Utc>,
    pub start_time: DateTime<Utc>,
    pub end_time: DateTime<Utc>,
    pub notes: Option<String>,
    pub feedback: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exercise_count: Option<i64>,
    /// Every set logged in the session.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub set_count: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timezone_offset_minutes: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auto_closed_at: Option<DateTime<Utc>>,
    /// The three facts of `session_rules`, read from the view `workout_facts`.
    /// Not ended, and not closed by the app.
    #[serde(default)]
    pub running: bool,
    #[serde(default)]
    pub closed_by_app: bool,
    #[serde(default)]
    pub can_resume: bool,
    /// Ended with a length above zero: it enters session counts and averages.
    #[serde(default)]
    pub counts: bool,
    /// Whole minutes, and `null` unless the session counts.
    #[serde(default)]
    pub duration_minutes: Option<i64>,
}

#[derive(Debug, Serialize, Deserialize, FromRow, Clone)]
pub struct Exercise {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<i64>,
    pub workout_id: i64,
    pub exercise_type: String,
    pub start_time: DateTime<Utc>,
    pub end_time: DateTime<Utc>,
    pub notes: Option<String>,
    #[serde(default)]
    pub per_side_weight: bool,
    #[serde(default)]
    pub split_weight: bool,
    #[serde(default)]
    #[sqlx(skip)]
    pub settings: Vec<ExerciseSetting>,
}

#[derive(Debug, Serialize, Deserialize, FromRow, Clone)]
pub struct ExerciseSetting {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<i64>,
    pub exercise_id: i64,
    #[serde(rename = "key")]
    pub setting_key: String,
    #[serde(rename = "value")]
    pub setting_value: String,
}

/// Represents a set of an exercise
#[derive(Debug, Serialize, Deserialize, FromRow, Clone)]
pub struct Set {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<i64>,
    pub exercise_id: i64,
    pub reps: i64,
    /// Weight in kilograms
    pub weight: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weight_left: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weight_right: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_seconds: Option<i64>,
    pub notes: Option<String>,
    /// When the set was logged, on the clock of the device that logged it.
    /// Absent for a set logged before sets had a time, and for one added to an
    /// old session afterwards.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logged_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct WorkoutTemplate {
    pub id: i64,
    pub name: String,
    /// Changes on every save. An update names the one it started from.
    pub version: i64,
    pub exercise_count: i64,
    /// How many sessions that count recorded this plan. 0 for a plan no such
    /// session recorded: sessions started before the app kept the plan of a
    /// session are not in it.
    pub times_used: i64,
    /// The start of the latest of those sessions.
    pub last_used_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct WorkoutTemplateExerciseSetting {
    pub id: i64,
    pub template_exercise_id: i64,
    #[serde(rename = "key")]
    pub setting_key: String,
    #[serde(rename = "value")]
    pub setting_value: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct WorkoutTemplateExercise {
    pub id: i64,
    pub template_id: i64,
    pub position: i64,
    pub exercise_type: String,
    pub notes: Option<String>,
    #[serde(default)]
    pub per_side_weight: bool,
    #[serde(default)]
    pub split_weight: bool,
    #[serde(default)]
    pub settings: Vec<WorkoutTemplateExerciseSetting>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct WorkoutTemplateDetail {
    pub template: WorkoutTemplate,
    pub exercises: Vec<WorkoutTemplateExercise>,
}

/// What was done in a session, in words: what the search of History looks in
/// beside the session's own note and its date.
#[derive(Debug, Serialize, Clone, Default)]
pub struct SessionContents {
    /// Of the plan the session was started from, as it was at the start.
    pub plan_name: Option<String>,
    /// In the order of the session. An exercise done twice is named twice.
    pub exercise_names: Vec<String>,
    pub exercise_notes: Vec<String>,
}

/// A session as the list of sessions gives it.
#[derive(Debug, Serialize, Clone)]
pub struct ListedSession {
    #[serde(flatten)]
    pub workout: Workout,
    #[serde(flatten)]
    pub contents: SessionContents,
}

/// The plan a session was started from, as it was at the start. Nothing done
/// to the plan afterwards changes it.
#[derive(Debug, Serialize, Clone)]
pub struct SessionPlan {
    /// The plan's id, kept after the plan is deleted. `null` when the session
    /// came with a plan the server did not hold under this account.
    pub id: Option<i64>,
    pub name: String,
    pub exercises: Vec<SessionPlanExercise>,
}

#[derive(Debug, Serialize, Clone)]
pub struct SessionPlanExercise {
    pub position: i64,
    pub exercise_type: String,
    pub notes: Option<String>,
    pub per_side_weight: bool,
    pub split_weight: bool,
    pub settings: Vec<ExerciseSettingRequest>,
}

// Request DTOs
#[derive(Debug, Deserialize)]
pub struct CreateWorkoutRequest {
    pub date: DateTime<Utc>,
    pub start_time: DateTime<Utc>,
    pub notes: Option<String>,
    #[serde(default)]
    pub timezone_offset_minutes: Option<i64>,
    /// The plan the session was started from, as the device held it at the
    /// start. A session started with no connection brings it along.
    #[serde(default)]
    pub plan: Option<SessionPlanRequest>,
}

impl CreateWorkoutRequest {
    pub fn validate(&self) -> Result<(), String> {
        validate_opt_len("notes", &self.notes, MAX_NOTES_LEN)?;
        validate_timezone_offset(&self.timezone_offset_minutes)?;
        refuse_future("The start of this session", self.start_time, Utc::now())?;
        if let Some(plan) = self.plan.as_ref() {
            plan.validate()?;
        }
        Ok(())
    }
}

/// The copy of a plan a session keeps: the plan's id and name, and its ordered
/// exercises with their configuration. The exercises obey the rules of a
/// plan's own.
#[derive(Debug, Deserialize)]
pub struct SessionPlanRequest {
    #[serde(default)]
    pub id: Option<i64>,
    pub name: String,
    #[serde(default)]
    pub exercises: Vec<WorkoutTemplateExerciseRequest>,
}

impl SessionPlanRequest {
    pub fn validate(&self) -> Result<(), String> {
        validate_nonempty_len("plan.name", &self.name, MAX_TEMPLATE_NAME_LEN)?;
        validate_template_exercises(&self.exercises)?;
        Ok(())
    }

    /// What a start from the server's own plan checks, as it always did: each
    /// exercise is one the person can add. The name's length and the number of
    /// exercises are rules for saving a plan, and a plan saved before or beside
    /// them still starts a session.
    pub fn validate_each_exercise(&self) -> Result<(), String> {
        self.exercises
            .iter()
            .try_for_each(validate_template_exercise)
    }
}

#[derive(Debug, Deserialize)]
pub struct UpdateWorkoutRequest {
    pub end_time: DateTime<Utc>,
    pub notes: Option<String>,
    pub feedback: Option<String>,
}

#[derive(Deserialize)]
pub struct WorkoutNotes {
    pub notes: String,
}

impl WorkoutNotes {
    pub fn validate(&self) -> Result<(), String> {
        validate_opt_len("notes", &Some(self.notes.clone()), MAX_NOTES_LEN)
    }
}

impl UpdateWorkoutRequest {
    pub fn validate(&self) -> Result<(), String> {
        validate_opt_len("notes", &self.notes, MAX_NOTES_LEN)?;
        validate_opt_len("feedback", &self.feedback, MAX_FEEDBACK_LEN)?;
        validate_feedback(&self.feedback)?;
        Ok(())
    }
}

#[derive(Debug, Deserialize)]
pub struct UpdateWorkoutTimesRequest {
    pub start_time: DateTime<Utc>,
    pub end_time: DateTime<Utc>,
    #[serde(default)]
    pub notes: Option<Option<String>>,
    #[serde(default)]
    pub feedback: Option<Option<String>>,
}

impl UpdateWorkoutTimesRequest {
    pub fn validate(&self) -> Result<(), String> {
        validate_opt_opt_len("notes", &self.notes, MAX_NOTES_LEN)?;
        validate_opt_opt_len("feedback", &self.feedback, MAX_FEEDBACK_LEN)?;
        validate_opt_opt_feedback(&self.feedback)?;
        if self.end_time < self.start_time {
            return Err("end_time must be greater than or equal to start_time".to_string());
        }
        let now = Utc::now();
        refuse_future("start_time", self.start_time, now)?;
        refuse_future("end_time", self.end_time, now)?;
        Ok(())
    }
}

#[derive(Debug, Deserialize)]
pub struct CreateExerciseRequest {
    pub exercise_type: String,
    pub start_time: DateTime<Utc>,
    pub notes: Option<String>,
    #[serde(default)]
    pub per_side_weight: Option<bool>,
    #[serde(default)]
    pub split_weight: Option<bool>,
    #[serde(default)]
    pub settings: Option<Vec<ExerciseSettingRequest>>,
}

impl CreateExerciseRequest {
    pub fn validate(&self) -> Result<(), String> {
        validate_nonempty_len("exercise_type", &self.exercise_type, MAX_EXERCISE_TYPE_LEN)?;
        validate_opt_len("notes", &self.notes, MAX_NOTES_LEN)?;
        validate_logged_settings(&self.settings)?;
        refuse_future("The start of this exercise", self.start_time, Utc::now())?;
        Ok(())
    }
}

#[derive(Debug, Deserialize)]
pub struct UpdateExerciseRequest {
    pub end_time: DateTime<Utc>,
    pub notes: Option<String>,
    #[serde(default)]
    pub per_side_weight: Option<bool>,
    #[serde(default)]
    pub split_weight: Option<bool>,
    #[serde(default)]
    pub settings: Option<Vec<ExerciseSettingRequest>>,
}

impl UpdateExerciseRequest {
    pub fn validate(&self) -> Result<(), String> {
        validate_opt_len("notes", &self.notes, MAX_NOTES_LEN)?;
        validate_logged_settings(&self.settings)?;
        Ok(())
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ExerciseSettingRequest {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct WorkoutTemplateExerciseRequest {
    pub exercise_type: String,
    pub notes: Option<String>,
    #[serde(default)]
    pub per_side_weight: Option<bool>,
    #[serde(default)]
    pub split_weight: Option<bool>,
    #[serde(default)]
    pub settings: Option<Vec<ExerciseSettingRequest>>,
}

impl WorkoutTemplateExerciseRequest {
    /// Whether left and right are logged apart.
    pub fn split(&self) -> bool {
        self.split_weight.unwrap_or(false)
    }

    /// Whether the weight is per side. With no word on it, "left and right
    /// apart" says it: apart means per side.
    pub fn per_side(&self) -> bool {
        self.per_side_weight.unwrap_or_else(|| self.split())
    }
}

/// An exercise of a saved plan, as the request that would save it again: what
/// "Duplicate" and the copy a session takes of its plan both start from.
impl From<WorkoutTemplateExercise> for WorkoutTemplateExerciseRequest {
    fn from(exercise: WorkoutTemplateExercise) -> Self {
        Self {
            exercise_type: exercise.exercise_type,
            notes: exercise.notes,
            per_side_weight: Some(exercise.per_side_weight),
            split_weight: Some(exercise.split_weight),
            settings: Some(
                exercise
                    .settings
                    .into_iter()
                    .map(|setting| ExerciseSettingRequest {
                        key: setting.setting_key,
                        value: setting.setting_value,
                    })
                    .collect(),
            ),
        }
    }
}

/// A whole plan to save. `plan_rules::check` says whether it may be, and the
/// template service runs that check for every way a plan is saved.
#[derive(Debug, Deserialize)]
pub struct CreateWorkoutTemplateRequest {
    pub name: String,
    #[serde(default)]
    pub exercises: Vec<WorkoutTemplateExerciseRequest>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateWorkoutTemplateRequest {
    pub name: String,
    #[serde(default)]
    pub exercises: Vec<WorkoutTemplateExerciseRequest>,
    /// The version of the plan this update started from. The web route asks
    /// for it. The agent door may leave it out, and the update then goes
    /// through whatever the plan's version is.
    #[serde(default)]
    pub version: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct DuplicateWorkoutTemplateRequest {
    #[serde(default)]
    pub name: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreateWorkoutTemplateFromWorkoutRequest {
    pub name: String,
}

#[derive(Debug, Deserialize)]
pub struct StartWorkoutFromTemplateRequest {
    pub date: DateTime<Utc>,
    pub start_time: DateTime<Utc>,
    #[serde(default)]
    pub timezone_offset_minutes: Option<i64>,
}

impl StartWorkoutFromTemplateRequest {
    pub fn validate(&self) -> Result<(), String> {
        validate_timezone_offset(&self.timezone_offset_minutes)?;
        refuse_future("The start of this session", self.start_time, Utc::now())?;
        Ok(())
    }
}

#[derive(Debug, Deserialize)]
pub struct CreateSetRequest {
    pub reps: i64,
    pub weight: f64,
    #[serde(default)]
    pub duration_seconds: Option<i64>,
    pub notes: Option<String>,
    #[serde(default)]
    pub weight_left: Option<f64>,
    #[serde(default)]
    pub weight_right: Option<f64>,
    /// When the set was logged. A request may leave it out: `db/exercises.rs`
    /// says what time the set gets then.
    #[serde(default)]
    pub logged_at: Option<DateTime<Utc>>,
}

impl CreateSetRequest {
    pub fn validate(&self) -> Result<(), String> {
        if let Some(logged_at) = self.logged_at {
            refuse_future("The time of this set", logged_at, Utc::now())?;
        }
        if self.reps < 0 || self.reps > MAX_REPS {
            return Err(format!("reps must be between 0 and {MAX_REPS}"));
        }
        validate_f64("weight", self.weight, 0.0, MAX_WEIGHT_KG)?;
        if let Some(duration) = self.duration_seconds {
            if duration <= 0 || duration > MAX_DURATION_SECONDS {
                return Err(format!(
                    "duration_seconds must be between 1 and {MAX_DURATION_SECONDS}"
                ));
            }
        }
        if self.reps == 0 && self.duration_seconds.is_none() {
            return Err("sets must include reps or duration_seconds".to_string());
        }
        validate_opt_len("notes", &self.notes, MAX_NOTES_LEN)?;

        let left = self.weight_left;
        let right = self.weight_right;
        if left.is_some() ^ right.is_some() {
            return Err("weight_left and weight_right must be provided together".to_string());
        }
        if let Some(v) = left {
            validate_f64("weight_left", v, 0.0, MAX_WEIGHT_KG)?;
        }
        if let Some(v) = right {
            validate_f64("weight_right", v, 0.0, MAX_WEIGHT_KG)?;
        }
        Ok(())
    }
}

/// How long a person rests after an exercise, 0 for no rest timer. The
/// exercise is named by its key (`exercise_names::key`).
#[derive(Debug, Serialize, FromRow)]
pub struct RestTime {
    pub exercise_key: String,
    pub rest_seconds: i64,
}

#[derive(Debug, Deserialize)]
pub struct RestTimeRequest {
    pub exercise_type: String,
    pub rest_seconds: i64,
    /// When the person chose it, on the device's clock.
    pub chosen_at: DateTime<Utc>,
}

impl RestTimeRequest {
    pub fn validate(&self) -> Result<(), String> {
        validate_nonempty_len(
            "exercise_type",
            without_end_spaces(&self.exercise_type),
            MAX_EXERCISE_TYPE_LEN,
        )?;
        if !(0..=MAX_REST_SECONDS).contains(&self.rest_seconds) {
            return Err(format!(
                "rest_seconds must be between 0 and {MAX_REST_SECONDS}"
            ));
        }
        Ok(())
    }
}
