use crate::{
    db::{Database, WhenOneRuns},
    errors::AppError,
    models::{
        CreateWorkoutRequest, Exercise, ListedSession, SessionPlan, Set, UpdateWorkoutRequest,
        UpdateWorkoutTimesRequest, Workout,
    },
    session_activity::HandEnd,
};
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct WorkoutWithSets {
    pub exercise: Exercise,
    pub sets: Vec<Set>,
}

#[derive(Debug, Serialize)]
pub struct WorkoutDetail {
    pub workout: Workout,
    pub exercises: Vec<WorkoutWithSets>,
    /// The plan the session was started from. Left out for a session that was
    /// not started from one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plan: Option<SessionPlan>,
}

/// Creates a session once for a key: `create` runs unless the key already made
/// a session that still exists. A start sent again with the same key, after its
/// answer was lost, gives back the session the first one made instead of a
/// second one (F-HIGH-3). Without a key `create` just runs.
pub(crate) async fn create_workout_once<F, Fut>(
    db: &Database,
    user_id: i64,
    idempotency_key: Option<&str>,
    create: F,
) -> Result<i64, AppError>
where
    F: FnOnce() -> Fut,
    Fut: std::future::Future<Output = Result<i64, AppError>>,
{
    use crate::db::idempotency::KIND_WORKOUT;

    let Some(key) = idempotency_key else {
        return create().await;
    };
    if let Some(existing) = db.lookup_idempotent_workout(user_id, key).await? {
        return Ok(existing);
    }

    let id = create().await?;

    let authoritative = db.record_idempotent(user_id, KIND_WORKOUT, key, id).await?;
    if authoritative != id {
        // A concurrent request with the same key won the race — drop our
        // duplicate and return the winner.
        let _ = db.delete_workout(user_id, id).await;
    }
    Ok(authoritative)
}

/// Starts a session. One that comes with a plan, as a session started with no
/// connection does, keeps that plan (`db/session_plans.rs`).
pub async fn create_workout(
    db: &Database,
    user_id: i64,
    request: &CreateWorkoutRequest,
    idempotency_key: Option<&str>,
) -> Result<i64, AppError> {
    create_workout_once(db, user_id, idempotency_key, || async {
        match request.plan.as_ref() {
            Some(plan) => {
                db.create_workout_from_plan(user_id, request, plan, WhenOneRuns::StartAnyway)
                    .await
            }
            None => db.create_workout(user_id, request).await,
        }
    })
    .await
}

pub async fn end_workout(
    db: &Database,
    user_id: i64,
    workout_id: i64,
    request: &UpdateWorkoutRequest,
) -> Result<HandEnd, AppError> {
    db.update_workout_end_time(
        user_id,
        workout_id,
        request.end_time,
        request.notes.clone(),
        request.feedback.clone(),
    )
    .await
}

pub async fn update_workout_times(
    db: &Database,
    user_id: i64,
    workout_id: i64,
    request: &UpdateWorkoutTimesRequest,
) -> Result<(), AppError> {
    db.update_workout_times(
        user_id,
        workout_id,
        request.start_time,
        request.end_time,
        request.notes.clone(),
        request.feedback.clone(),
    )
    .await
}

pub async fn get_workout_detail(
    db: &Database,
    user_id: i64,
    workout_id: i64,
) -> Result<WorkoutDetail, AppError> {
    let workout = db.get_workout(user_id, workout_id).await?;
    let exercises = db.get_exercises_for_workout(user_id, workout_id).await?;

    let mut exercise_details = Vec::with_capacity(exercises.len());
    for exercise in exercises {
        let exercise_id = exercise
            .id
            .ok_or_else(|| AppError::InternalError("Exercise missing id".to_string()))?;
        let sets = db.get_sets_for_exercise(user_id, exercise_id).await?;
        exercise_details.push(WorkoutWithSets { exercise, sets });
    }

    let plan = db.get_session_plan(user_id, workout_id).await?;

    Ok(WorkoutDetail {
        workout,
        exercises: exercise_details,
        plan,
    })
}

pub async fn list_workouts(db: &Database, user_id: i64) -> Result<Vec<Workout>, AppError> {
    db.get_workouts(user_id).await
}

/// Every session with what was done in it. The agent door lists the sessions
/// alone (`list_workouts`).
pub async fn list_sessions(db: &Database, user_id: i64) -> Result<Vec<ListedSession>, AppError> {
    let workouts = db.get_workouts(user_id).await?;
    let mut contents = db.session_contents(user_id).await?;
    Ok(workouts
        .into_iter()
        .map(|workout| ListedSession {
            contents: workout
                .id
                .and_then(|id| contents.remove(&id))
                .unwrap_or_default(),
            workout,
        })
        .collect())
}

pub async fn delete_workout(db: &Database, user_id: i64, workout_id: i64) -> Result<(), AppError> {
    db.delete_workout(user_id, workout_id).await
}
