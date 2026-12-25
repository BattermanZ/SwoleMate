use crate::db::Database;
use crate::errors::AppError;
use crate::mcp::rate_limit;
use crate::middleware::McpPrincipal;
use crate::models::{
    CreateExerciseRequest, CreateSetRequest, CreateWorkoutRequest,
    CreateWorkoutTemplateFromWorkoutRequest, CreateWorkoutTemplateRequest,
    DuplicateWorkoutTemplateRequest, StartWorkoutFromTemplateRequest, UpdateExerciseRequest,
    UpdateWorkoutRequest, UpdateWorkoutTemplateRequest, UpdateWorkoutTimesRequest,
};
use crate::services::{authz, exercise_page, exercises, progress, templates, workouts};
use crate::session_activity::HandEnd;
use actix_web::http::header;
use actix_web::{get, post, web, HttpRequest, HttpResponse};
use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};
use url::Url;

const PROTOCOL_VERSION: &str = "2025-11-25";
const FALLBACK_PROTOCOL_VERSION: &str = "2025-03-26";
const SERVER_INSTRUCTIONS: &str = "SwoleMate exposes one user's workout log. Start read workflows with list_workouts or list_templates, then call get_workout or get_template to find IDs for nested exercises. Use list_exercise_types before exercise-specific progress queries if you are unsure of an exercise's name. Use ISO 8601 date-time strings; UTC is safest. timezone_offset_minutes is the minutes from the user's local time to UTC, as JavaScript's getTimezoneOffset gives it, when known: -60 one hour ahead of UTC, 300 five hours behind. Weight values are kilograms. Timed sets use duration_seconds. For split implements, provide weight_left and weight_right together. replace_sets is destructive: it replaces every set on that exercise with exactly the provided array.";

#[derive(Debug, Deserialize)]
struct RpcRequest {
    jsonrpc: String,
    #[serde(default)]
    id: Option<Value>,
    method: String,
    #[serde(default)]
    params: Value,
}

#[derive(Debug, Deserialize)]
struct RpcResponse {
    jsonrpc: String,
    #[serde(default)]
    id: Option<Value>,
    #[serde(default)]
    result: Option<Value>,
    #[serde(default)]
    error: Option<Value>,
}

#[derive(Debug, Deserialize)]
struct CreateExerciseToolArgs {
    workout_id: i64,
    #[serde(flatten)]
    request: CreateExerciseRequest,
}

#[derive(Debug, Deserialize)]
struct ReplaceSetsToolArgs {
    exercise_id: i64,
    sets: Vec<CreateSetRequest>,
}

#[derive(Debug, Deserialize)]
struct EndExerciseToolArgs {
    id: i64,
    #[serde(flatten)]
    request: UpdateExerciseRequest,
}

#[derive(Debug, Deserialize)]
struct EndWorkoutToolArgs {
    id: i64,
    #[serde(flatten)]
    request: UpdateWorkoutRequest,
}

#[derive(Debug, Deserialize)]
struct UpdateWorkoutTimesToolArgs {
    id: i64,
    #[serde(flatten)]
    request: UpdateWorkoutTimesRequest,
}

#[derive(Debug, Deserialize)]
struct GetTemplateToolArgs {
    id: i64,
}

#[derive(Debug, Deserialize)]
struct UpdateTemplateToolArgs {
    id: i64,
    #[serde(flatten)]
    request: UpdateWorkoutTemplateRequest,
}

#[derive(Debug, Deserialize)]
struct DeleteTemplateToolArgs {
    id: i64,
}

#[derive(Debug, Deserialize)]
struct DuplicateTemplateToolArgs {
    id: i64,
    #[serde(flatten)]
    request: DuplicateWorkoutTemplateRequest,
}

#[derive(Debug, Deserialize)]
struct CreateTemplateFromWorkoutToolArgs {
    workout_id: i64,
    #[serde(flatten)]
    request: CreateWorkoutTemplateFromWorkoutRequest,
}

#[derive(Debug, Deserialize)]
struct StartWorkoutFromTemplateToolArgs {
    template_id: i64,
    #[serde(flatten)]
    request: StartWorkoutFromTemplateRequest,
}

fn rpc_result(id: Value, result: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": result
    })
}

fn rpc_error(id: Option<Value>, code: i64, message: &str) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id.unwrap_or(Value::Null),
        "error": {
            "code": code,
            "message": message
        }
    })
}

fn rpc_error_with_data(id: Option<Value>, code: i64, message: &str, data: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id.unwrap_or(Value::Null),
        "error": {
            "code": code,
            "message": message,
            "data": data
        }
    })
}

fn tool_definitions() -> Value {
    let mut defs = json!([
        {
            "name": "list_workouts",
            "description": "List the authenticated user's workouts. Use this first when you need workout IDs before fetching details or editing a workout. Each workout says whether it is still running (`running`), whether it counts in the statistics (`counts`: it has ended with a length above zero) and its length in whole minutes (`duration_minutes`, null unless it counts). A workout with `auto_closed_at` was closed by the app after inactivity and ends at its last activity.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        },
        {
            "name": "get_workout",
            "description": "Fetch one workout with nested exercises and sets. Use this to find exercise IDs before calling replace_sets or end_exercise. A workout started from a template also carries `plan`: the template's id, name and ordered exercises as they were at the start.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "integer", "description": "Workout ID from list_workouts or a create_workout response." }
                },
                "required": ["id"],
                "additionalProperties": false
            }
        },
        {
            "name": "list_exercise_types",
            "description": "List the exercises the authenticated user has logged, each once, under the spelling used most recently. Use this before exercise-specific progress tools when you are unsure of an exercise's name.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        },
        {
            "name": "get_last_exercise_data",
            "description": "Fetch the most recent logged exercise instance and sets for one exercise_type. session_start is when its workout started, as update_workout_times may have changed it; the exercise keeps the time it was logged at. Call list_exercise_types first if unsure of spelling.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "exercise_type": { "type": "string", "description": "Exercise name, for example from list_exercise_types. Capitals and spaces at the ends make no difference; any other difference is another exercise." }
                },
                "required": ["exercise_type"],
                "additionalProperties": false
            }
        },
        {
            "name": "get_exercise_progress",
            "description": "Fetch progress history for one exercise_type, in the order of session_start: when the workout of each entry started, as update_workout_times may have changed it. The exercise keeps the time it was logged at. Requires progress.read scope. Call list_exercise_types first if unsure of spelling.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "exercise_type": { "type": "string", "description": "Exercise name, for example from list_exercise_types. Capitals and spaces at the ends make no difference; any other difference is another exercise." }
                },
                "required": ["exercise_type"],
                "additionalProperties": false
            }
        },
        {
            "name": "get_workout_stats",
            "description": "Fetch aggregate workout statistics for the authenticated user. Only workouts that count enter them: ended, with a length above zero, the ones the app closed by itself included. average_duration_minutes is in whole minutes. total_workouts and average_duration_minutes are the figures of the Progress screen. sessions_per_month counts a workout in the month it started in by its own timezone_offset_minutes, or in UTC without one; the Progress screen counts by the clock of the device it is opened on, so the two can differ for a workout logged in another time zone. Requires progress.read scope.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        },
        {
            "name": "get_volume_stats",
            "description": "Fetch volume statistics for one exercise_type. Volume is the total kilos moved: reps times weight, added up over the sets, both sides together. No screen of the app shows it. Requires progress.read scope. Call list_exercise_types first if unsure of spelling.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "exercise_type": { "type": "string", "description": "Exercise name, for example from list_exercise_types. Capitals and spaces at the ends make no difference; any other difference is another exercise." }
                },
                "required": ["exercise_type"],
                "additionalProperties": false
            }
        },
        {
            "name": "list_templates",
            "description": "List workout templates for the authenticated user. Use this first when you need template IDs before fetching or starting from a template. Each carries `exercise_count`, and `times_used` with `last_used_at`: the sessions that count and recorded this template as their plan. Sessions from before plans were recorded are not counted.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        },
        {
            "name": "get_template",
            "description": "Fetch one workout template with ordered exercises and its `version`, which changes on every update. Use this to inspect template contents before update, duplicate, delete, or start_workout_from_template.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "integer" }
                },
                "required": ["id"],
                "additionalProperties": false
            }
        },
        {
            "name": "create_workout",
            "description": "Create a workout for the authenticated user. Use ISO 8601 date-time strings; UTC is safest. Requires workouts.write scope.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "date": { "type": "string", "format": "date-time", "description": "Workout date/time as ISO 8601." },
                    "start_time": { "type": "string", "format": "date-time", "description": "Workout start time as ISO 8601. A time in the future is refused." },
                    "notes": { "type": "string", "description": "Optional user-visible workout notes." },
                    "timezone_offset_minutes": { "type": "integer", "description": "Optional. The minutes from the user's local time to UTC, as JavaScript's getTimezoneOffset gives it: -60 one hour ahead of UTC, 300 five hours behind." }
                },
                "required": ["date", "start_time"],
                "additionalProperties": false
            }
        },
        {
            "name": "create_template",
            "description": "Create a workout template. Templates define planned exercises, not logged sets. A template needs a name and 1 to 64 exercises, each with a name. An exercise tracks reps or time, or both: the setting `_tracking_fields` says which (`reps,weight`, `time`, `reps`), and without it the exercise tracks reps and weight. per_side_weight needs weight tracked, and split_weight needs per_side_weight. A setting needs a key and a value. A template that breaks a rule is refused, and the answer names the rule and the exercise. The answer carries the template's `version`. Requires workouts.write scope.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string" },
                    "exercises": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "exercise_type": { "type": "string" },
                                "notes": { "type": "string" },
                                "per_side_weight": { "type": "boolean" },
                                "split_weight": { "type": "boolean" },
                                "settings": {
                                    "type": "array",
                                    "items": {
                                        "type": "object",
                                        "properties": {
                                            "key": { "type": "string" },
                                            "value": { "type": "string" }
                                        },
                                        "required": ["key", "value"],
                                        "additionalProperties": false
                                    }
                                }
                            },
                            "required": ["exercise_type"],
                            "additionalProperties": false
                        }
                    }
                },
                "required": ["name", "exercises"],
                "additionalProperties": false
            }
        },
        {
            "name": "update_template",
            "description": "Replace a workout template's name and full exercise list. Include every exercise that should remain. The rules of create_template apply. Every update gives the template a new `version`. Pass the `version` you read with get_template to have the update refused, with nothing saved, when the template was changed since. Without `version` the update replaces the template as it stands. Requires workouts.write scope.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "integer" },
                    "name": { "type": "string" },
                    "exercises": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "exercise_type": { "type": "string" },
                                "notes": { "type": "string" },
                                "per_side_weight": { "type": "boolean" },
                                "split_weight": { "type": "boolean" },
                                "settings": {
                                    "type": "array",
                                    "items": {
                                        "type": "object",
                                        "properties": {
                                            "key": { "type": "string" },
                                            "value": { "type": "string" }
                                        },
                                        "required": ["key", "value"],
                                        "additionalProperties": false
                                    }
                                }
                            },
                            "required": ["exercise_type"],
                            "additionalProperties": false
                        }
                    }
                },
                "required": ["id", "name", "exercises"],
                "additionalProperties": false
            }
        },
        {
            "name": "delete_template",
            "description": "Delete a workout template by ID. This does not delete workouts already created from the template. Requires workouts.write scope.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "integer" }
                },
                "required": ["id"],
                "additionalProperties": false
            }
        },
        {
            "name": "duplicate_template",
            "description": "Duplicate a workout template, optionally with a new name. Without one the copy takes the name of the original, cut short when it is too long, and \" Copy\". Requires workouts.write scope.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "integer" },
                    "name": { "type": "string" }
                },
                "required": ["id"],
                "additionalProperties": false
            }
        },
        {
            "name": "create_template_from_workout",
            "description": "Create a workout template from an existing workout's exercises. Logged sets are not copied into the template. Requires workouts.write scope.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "workout_id": { "type": "integer" },
                    "name": { "type": "string" }
                },
                "required": ["workout_id", "name"],
                "additionalProperties": false
            }
        },
        {
            "name": "start_workout_from_template",
            "description": "Start a new workout from a template. The workout keeps a copy of the template as it is now (its id, name and ordered exercises with their configuration), which get_workout returns as `plan`. It starts with no exercises: add each one with add_exercise when there is something to log for it, taking its name and configuration from `plan`. Requires workouts.write scope.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "template_id": { "type": "integer" },
                    "date": { "type": "string", "format": "date-time" },
                    "start_time": { "type": "string", "format": "date-time" },
                    "timezone_offset_minutes": { "type": "integer", "description": "Optional. The minutes from the user's local time to UTC, as JavaScript's getTimezoneOffset gives it: -60 one hour ahead of UTC, 300 five hours behind." }
                },
                "required": ["template_id", "date", "start_time"],
                "additionalProperties": false
            }
        },
        {
            "name": "add_exercise",
            "description": "Add an exercise to an existing workout. Use the workout_id from create_workout, list_workouts, or get_workout. Requires workouts.write scope.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "workout_id": { "type": "integer", "description": "Workout ID owned by the authenticated user." },
                    "exercise_type": { "type": "string", "description": "Exercise name, such as Squat or Bench Press." },
                    "start_time": { "type": "string", "format": "date-time", "description": "Exercise start time as ISO 8601: the time it was added during the workout, which counts as something logged in it. For a past workout give a time inside it, not the current time. A time in the future is refused." },
                    "notes": { "type": "string" },
                    "per_side_weight": { "type": "boolean" },
                    "split_weight": { "type": "boolean" },
                    "settings": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "key": { "type": "string" },
                                "value": { "type": "string" }
                            },
                            "required": ["key", "value"],
                            "additionalProperties": false
                        }
                    }
                },
                "required": ["workout_id", "exercise_type", "start_time"],
                "additionalProperties": false
            }
        },
        {
            "name": "replace_sets",
            "description": "Destructively replace all sets for an exercise with exactly the provided sets array. Existing sets not included here are deleted. Fetch the workout first to confirm the exercise_id. Each set has the time it was logged (`logged_at`). A set sent without one keeps the time of the set that stood in its place; a set in a new place gets the current time while the workout is being logged (it runs, or the app closed it less than two hours after the last thing logged), and none in an older workout or one that was ended by hand. A workout's end follows the time of what is logged in it, never the time of this call. Requires workouts.write scope.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "exercise_id": { "type": "integer", "description": "Exercise ID from get_workout." },
                    "sets": {
                        "type": "array",
                        "description": "Complete replacement list, maximum 100 sets.",
                        "maxItems": 100,
                        "items": {
                            "type": "object",
                            "properties": {
                                "reps": { "type": "integer", "description": "Repetition count, 0 to 500." },
                                "weight": { "type": "number", "description": "Weight in kilograms." },
                                "duration_seconds": { "type": "integer", "description": "Optional timed-set duration in seconds." },
                                "notes": { "type": "string", "description": "Optional set note." },
                                "weight_left": { "type": "number", "description": "Left-side weight in kilograms; provide together with weight_right." },
                                "weight_right": { "type": "number", "description": "Right-side weight in kilograms; provide together with weight_left." },
                                "logged_at": { "type": "string", "format": "date-time", "description": "Optional: when the set was logged, as ISO 8601. Give it when you log a past workout. A time in the future is refused." }
                            },
                            "required": ["reps", "weight"],
                            "additionalProperties": false
                        }
                    }
                },
                "required": ["exercise_id", "sets"],
                "additionalProperties": false
            }
        },
        {
            "name": "end_exercise",
            "description": "End an exercise and optionally update notes, split/per-side flags, and settings. Fetch the workout first to confirm the exercise ID. Requires workouts.write scope.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "integer" },
                    "end_time": { "type": "string", "format": "date-time" },
                    "notes": { "type": "string" },
                    "per_side_weight": { "type": "boolean" },
                    "split_weight": { "type": "boolean" },
                    "settings": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "key": { "type": "string" },
                                "value": { "type": "string" }
                            },
                            "required": ["key", "value"],
                            "additionalProperties": false
                        }
                    }
                },
                "required": ["id", "end_time"],
                "additionalProperties": false
            }
        },
        {
            "name": "end_workout",
            "description": "End a workout and optionally update notes and feedback. feedback must be one of 😊, 😐, or 😞. The end_time is kept when it is after the start and no more than the inactivity limit (30 minutes unless the server is set otherwise) after the last thing logged in the workout. Otherwise the workout ends at the last thing logged and is marked auto-closed, or keeps the end it already has; the answer says which, and the notes and the feedback are stored either way. An end_time more than five minutes in the future is replaced by the current time. To state the times of a past workout, use update_workout_times. Requires workouts.write scope.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "integer" },
                    "end_time": { "type": "string", "format": "date-time" },
                    "notes": { "type": "string" },
                    "feedback": { "type": "string" }
                },
                "required": ["id", "end_time"],
                "additionalProperties": false
            }
        }
    ]);
    if let Value::Array(entries) = &mut defs {
        // Added here and not above: the list is as long as one `json!` can be.
        if let Some(update) = entries
            .iter_mut()
            .find(|entry| entry["name"] == "update_template")
        {
            update["inputSchema"]["properties"]["version"] = json!({
                "type": "integer",
                "description": "Optional. The template's version as last read. The update is refused when the template has a newer one, and the answer then holds the template as it stands under `current`."
            });
        }
        entries.push(json!({
            "name": "get_progress_overview",
            "description": "Fetch an overall training progress summary for the authenticated user: last-7-day and last-30-day period summaries with comparisons against the preceding period, plus recent personal records (recent_prs) and recent best efforts (recent_bests). total_volume is the total kilos moved: reps times weight, added up over the sets, both sides together. workouts, total_training_minutes and sets of the last 30 days, with their deltas, are the figures of the Progress screen when timezone_offset_minutes is given. recent_prs and recent_bests also count estimated one-rep maxes, most weight at a number of reps and most kilos in one set; the new bests on the Progress screen follow the rule of get_exercise_figures instead. Requires progress.read scope.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "timezone_offset_minutes": { "type": "integer", "description": "The minutes from the user's local time to UTC, as JavaScript's getTimezoneOffset gives it: -60 one hour ahead of UTC, 300 five hours behind. Used to bucket activity by local day and time-of-day. Defaults to 0 (UTC) when omitted." }
                },
                "additionalProperties": false
            }
        }));
        entries.push(json!({
            "name": "update_workout_times",
            "description": "Edit an existing workout's start_time and end_time, with optional notes and feedback. Requires the workout id. Use ISO 8601 date-time strings; UTC is safest. end_time must be greater than or equal to start_time, and neither may lie in the future. The times given here are taken as stated. feedback must be one of 😊, 😐, or 😞. Requires workouts.write scope.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "integer", "description": "Workout ID from list_workouts or get_workout." },
                    "start_time": { "type": "string", "format": "date-time", "description": "New workout start time as ISO 8601." },
                    "end_time": { "type": "string", "format": "date-time", "description": "New workout end time as ISO 8601." },
                    "notes": { "type": ["string", "null"], "description": "Optional workout notes. Pass null to clear." },
                    "feedback": { "type": ["string", "null"], "description": "Optional workout feedback (😊, 😐, or 😞). Pass null to clear." }
                },
                "required": ["id", "start_time", "end_time"],
                "additionalProperties": false
            }
        }));
        entries.push(json!({
            "name": "get_exercise_figures",
            "description": "Fetch where one exercise stands, with the figures its page in the app shows. Only workouts that count are read: ended, with a length above zero, and with at least one set of the exercise. A set is better when it is heavier, then when it has more reps; without weight the most reps decide, and for a hold the longest time. A weight per side counts twice, left and right apart are added up. `best` is the best set ever and `latest` the best set of the latest workout, both as logged. `streak` is how many workouts in a row, counted back from the latest, ended on the same best set. `trend.direction` compares the best set of the last three workouts with the best of the three before (`trend.before`): up, holding, down, or new when there are fewer than four to compare. `one_rep_max_kg` is an estimate from `best` alone, null unless the exercise has weight and its best set is 20 kg or more; get_volume_stats gives another figure, the highest estimate over every set of up to 12 reps. `compared` is how many of `sessions` tracked what the latest one tracked (`tracked`); the figures read only those. `plans` is how many templates hold the exercise. Requires progress.read scope. Call list_exercise_types first if unsure of spelling.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "exercise_type": { "type": "string", "description": "Exercise name, for example from list_exercise_types. Capitals and spaces at the ends make no difference; any other difference is another exercise." }
                },
                "required": ["exercise_type"],
                "additionalProperties": false
            }
        }));
    }
    defs
}

fn tool_success(payload: Value) -> Value {
    let text = serde_json::to_string_pretty(&payload).unwrap_or_else(|_| payload.to_string());
    json!({
        "content": [
            {
                "type": "text",
                "text": text
            }
        ],
        "structuredContent": payload
    })
}

fn summarize_args(args: &Value) -> Value {
    match args {
        Value::Object(map) => Value::Object(
            map.iter()
                .map(|(key, value)| (key.clone(), summarize_audit_value(value)))
                .collect(),
        ),
        _ => json!({}),
    }
}

fn summarize_audit_value(value: &Value) -> Value {
    match value {
        Value::Object(map) => Value::Object(
            map.iter()
                .map(|(nested_key, nested_value)| {
                    (nested_key.clone(), summarize_audit_value(nested_value))
                })
                .collect(),
        ),
        Value::Array(items) => json!({
            "count": items.len(),
            "items": items.iter().take(3).map(summarize_audit_value).collect::<Vec<_>>(),
        }),
        Value::String(text) => json!({
            "type": "string",
            "length": text.chars().count(),
        }),
        Value::Number(_) | Value::Bool(_) | Value::Null => value.clone(),
    }
}

/// A tool call that failed: the error's number and name, its code, a line of
/// detail, and for a plan that was not saved what the web route answers with
/// too, under the same name.
struct ToolFailure {
    code: i64,
    message: &'static str,
    error_code: &'static str,
    detail: Option<String>,
    more: Option<(&'static str, Value)>,
}

impl From<(i64, &'static str, &'static str, Option<String>)> for ToolFailure {
    fn from(
        (code, message, error_code, detail): (i64, &'static str, &'static str, Option<String>),
    ) -> Self {
        ToolFailure {
            code,
            message,
            error_code,
            detail,
            more: None,
        }
    }
}

fn rpc_error_from_app_error(err: AppError) -> ToolFailure {
    let more = match &err {
        AppError::PlanRefused(refused) => Some(("refusals", json!(refused.0))),
        AppError::PlanChanged(current) => Some(("current", json!(current))),
        _ => None,
    };
    let failure: (i64, &'static str, &'static str, Option<String>) = match err {
        AppError::BadRequest(detail) => (-32602, "Invalid params", "invalid_params", Some(detail)),
        AppError::NotFound(detail) => (-32004, "Not found", "not_found", Some(detail)),
        AppError::Forbidden | AppError::Unauthorized => (-32001, "Forbidden", "forbidden", None),
        AppError::TooManyRequests(detail) => {
            (-32029, "Too Many Requests", "rate_limited", Some(detail))
        }
        AppError::Conflict(detail) => (-32009, "Conflict", "conflict", Some(detail)),
        AppError::PlanRefused(refused) => (
            -32602,
            "Invalid params",
            "invalid_params",
            Some(refused.summary()),
        ),
        AppError::PlanChanged(current) => (
            -32009,
            "Conflict",
            "conflict",
            Some(format!(
                "The template has changed: it is now at version {}. Nothing was saved. Read it again with get_template, then update from that version.",
                current.template.version
            )),
        ),
        AppError::DatabaseError(_) | AppError::InternalError(_) => {
            (-32000, "Internal error", "internal_error", None)
        }
    };
    ToolFailure {
        more,
        ..failure.into()
    }
}

fn parse_args<T>(args: &Value) -> Result<T, (i64, &'static str, &'static str, Option<String>)>
where
    T: serde::de::DeserializeOwned,
{
    serde_json::from_value(args.clone()).map_err(|err| {
        (
            -32602,
            "Invalid params",
            "invalid_params",
            Some(err.to_string()),
        )
    })
}

fn require_scope(
    principal: &McpPrincipal,
    scope: authz::McpScope,
) -> Result<(), (i64, &'static str, &'static str, Option<String>)> {
    if authz::has_scope(&principal.scopes, scope) {
        Ok(())
    } else {
        Err((
            -32001,
            "Forbidden",
            "missing_scope",
            Some(format!("Required scope: {}", scope.as_str())),
        ))
    }
}

fn invalid_params(detail: impl ToString) -> (i64, &'static str, &'static str, Option<String>) {
    (
        -32602,
        "Invalid params",
        "invalid_params",
        Some(detail.to_string()),
    )
}

fn valid_request_id(id: &Value) -> bool {
    match id {
        Value::String(_) => true,
        Value::Number(number) => number.as_i64().is_some() || number.as_u64().is_some(),
        _ => false,
    }
}

fn configured_origin(raw: Option<String>) -> Option<String> {
    raw.and_then(|value| {
        let trimmed = value.trim().trim_end_matches('/').to_string();
        if trimmed.is_empty() {
            return None;
        }
        if let Ok(url) = Url::parse(&trimmed) {
            if let Some(host) = url.host_str() {
                let mut origin = format!("{}://{}", url.scheme(), host);
                if let Some(port) = url.port() {
                    origin.push_str(&format!(":{port}"));
                }
                return Some(origin);
            }
        } else {
            return Some(trimmed);
        }
        None
    })
}

fn allowed_origin_values() -> Vec<String> {
    let mut origins = std::env::var("CORS_ALLOWED_ORIGINS")
        .ok()
        .map(|raw| {
            raw.split(',')
                .filter_map(|value| configured_origin(Some(value.to_string())))
                .collect::<Vec<_>>()
        })
        .filter(|values| !values.is_empty())
        .unwrap_or_else(|| {
            configured_origin(
                std::env::var("FRONTEND_URL")
                    .ok()
                    .or_else(|| Some("http://localhost:2470".to_string())),
            )
            .into_iter()
            .collect()
        });

    if let Some(origin) = configured_origin(std::env::var("MCP_PUBLIC_BASE_URL").ok()) {
        origins.push(origin);
    }
    if cfg!(debug_assertions) {
        origins.push("http://localhost:2470".to_string());
        origins.push("http://127.0.0.1:2470".to_string());
    }
    origins.sort();
    origins.dedup();
    origins
}

fn origin_is_allowed(req: &HttpRequest) -> bool {
    let Some(origin) = req
        .headers()
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| configured_origin(Some(value.to_string())))
    else {
        return true;
    };

    allowed_origin_values()
        .iter()
        .any(|allowed| allowed == &origin)
}

fn protocol_version_is_supported(req: &HttpRequest) -> bool {
    let Some(version) = req
        .headers()
        .get("MCP-Protocol-Version")
        .and_then(|value| value.to_str().ok())
    else {
        return true;
    };

    matches!(version, PROTOCOL_VERSION | FALLBACK_PROTOCOL_VERSION)
}

fn accepts_json_or_event_stream(req: &HttpRequest) -> bool {
    let Some(accept) = req
        .headers()
        .get(header::ACCEPT)
        .and_then(|value| value.to_str().ok())
    else {
        return true;
    };

    accept
        .split(',')
        .map(|item| item.split(';').next().unwrap_or("").trim())
        .any(|item| {
            matches!(
                item,
                "*/*" | "application/*" | "application/json" | "text/event-stream"
            )
        })
}

#[post("/mcp")]
pub async fn handle_mcp(
    req: HttpRequest,
    principal: McpPrincipal,
    db: web::Data<Database>,
    body: web::Bytes,
) -> HttpResponse {
    if !origin_is_allowed(&req) {
        return HttpResponse::Forbidden().json(rpc_error(None, -32001, "Forbidden"));
    }
    if !protocol_version_is_supported(&req) {
        return HttpResponse::BadRequest().json(rpc_error(None, -32600, "Invalid Request"));
    }
    if !accepts_json_or_event_stream(&req) {
        return HttpResponse::NotAcceptable().json(rpc_error(None, -32600, "Invalid Request"));
    }

    let payload: Value = match serde_json::from_slice(&body) {
        Ok(payload) => payload,
        Err(_) => {
            return HttpResponse::Ok().json(rpc_error(None, -32700, "Parse error"));
        }
    };

    match payload {
        Value::Array(items) => {
            if items.is_empty() {
                return HttpResponse::Ok().json(rpc_error(None, -32600, "Invalid Request"));
            }

            let mut responses = Vec::new();
            for item in items {
                if let Some(response) =
                    handle_mcp_message(&req, &principal, db.get_ref(), item).await
                {
                    responses.push(response);
                }
            }

            if responses.is_empty() {
                HttpResponse::Accepted().finish()
            } else {
                HttpResponse::Ok().json(responses)
            }
        }
        item => match handle_mcp_message(&req, &principal, db.get_ref(), item).await {
            Some(response) => HttpResponse::Ok().json(response),
            None => HttpResponse::Accepted().finish(),
        },
    }
}

async fn handle_mcp_message(
    req: &HttpRequest,
    principal: &McpPrincipal,
    db: &Database,
    payload: Value,
) -> Option<Value> {
    let explicit_null_id = payload
        .as_object()
        .and_then(|map| map.get("id"))
        .is_some_and(Value::is_null);
    if explicit_null_id {
        return Some(rpc_error(Some(Value::Null), -32600, "Invalid Request"));
    }

    if let Ok(response) = serde_json::from_value::<RpcResponse>(payload.clone()) {
        if response.jsonrpc == "2.0"
            && response.id.is_some()
            && (response.result.is_some() || response.error.is_some())
        {
            return None;
        }
    }

    let rpc: RpcRequest = match serde_json::from_value(payload) {
        Ok(rpc) => rpc,
        Err(_) => return Some(rpc_error(None, -32600, "Invalid Request")),
    };

    if rpc.jsonrpc != "2.0" {
        return Some(rpc_error(rpc.id, -32600, "Invalid Request"));
    }

    if rpc.id.is_none() {
        return None;
    } else {
        match rpc.id.as_ref() {
            Some(id) if valid_request_id(id) => {}
            _ => return Some(rpc_error(rpc.id, -32600, "Invalid Request")),
        }
    }

    let now = Utc::now();
    // Key the limiter on the user alone. Keying on client_id too let a single user
    // multiply their budget by minting extra personal MCP tokens (or OAuth clients),
    // each producing a distinct bucket — defeating the per-account throttle (B-MED-5).
    let rate_limit_key = format!("user:{}", principal.user_id);
    if !rate_limit::admit_request(&principal.limits, &rate_limit_key, now) {
        let name = if rpc.method == "tools/call" {
            rpc.params
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("tools/call")
        } else {
            rpc.method.as_str()
        };
        let args = if rpc.method == "tools/call" {
            rpc.params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}))
        } else {
            rpc.params.clone()
        };
        let audit_args = summarize_args(&args);
        let ip = req
            .connection_info()
            .realip_remote_addr()
            .map(str::to_string);
        let user_agent = req
            .headers()
            .get(actix_web::http::header::USER_AGENT)
            .and_then(|value| value.to_str().ok())
            .map(str::to_string);
        let _ = db
            .write_mcp_audit_log(
                Some(principal.user_id),
                Some(&principal.client_id),
                name,
                false,
                Some("rate_limited"),
                Some(&audit_args),
                ip.as_deref(),
                user_agent.as_deref(),
            )
            .await;
        return Some(rpc_error(rpc.id, -32029, "Too Many Requests"));
    }

    match rpc.method.as_str() {
        "initialize" => Some(rpc_result(
            rpc.id.expect("validated request id"),
            json!({
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {
                    "tools": {
                        "listChanged": false
                    }
                },
                "serverInfo": {
                    "name": "swolemate",
                    "version": env!("CARGO_PKG_VERSION")
                },
                "instructions": SERVER_INSTRUCTIONS
            }),
        )),
        "notifications/initialized" => None,
        "ping" => Some(rpc_result(rpc.id.expect("validated request id"), json!({}))),
        "tools/list" => Some(rpc_result(
            rpc.id.expect("validated request id"),
            json!({ "tools": tool_definitions() }),
        )),
        "resources/list" => Some(rpc_result(
            rpc.id.expect("validated request id"),
            json!({ "resources": [] }),
        )),
        "tools/call" => {
            let name = rpc
                .params
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let args = rpc
                .params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            let audit_args = summarize_args(&args);
            let ip = req
                .connection_info()
                .realip_remote_addr()
                .map(str::to_string);
            let user_agent = req
                .headers()
                .get(actix_web::http::header::USER_AGENT)
                .and_then(|value| value.to_str().ok())
                .map(str::to_string);

            let response = match call_tool(name, &args, principal, db).await {
                Ok(result) => {
                    let _ = db
                        .write_mcp_audit_log(
                            Some(principal.user_id),
                            Some(&principal.client_id),
                            name,
                            true,
                            None,
                            Some(&audit_args),
                            ip.as_deref(),
                            user_agent.as_deref(),
                        )
                        .await;
                    rpc_result(rpc.id.expect("validated request id"), result)
                }
                Err(ToolFailure {
                    code,
                    message,
                    error_code,
                    detail,
                    more,
                }) => {
                    let _ = db
                        .write_mcp_audit_log(
                            Some(principal.user_id),
                            Some(&principal.client_id),
                            name,
                            false,
                            Some(error_code),
                            Some(&audit_args),
                            ip.as_deref(),
                            user_agent.as_deref(),
                        )
                        .await;
                    let mut data = json!({ "code": error_code });
                    if let Some(detail) = detail {
                        data["detail"] = json!(detail);
                    }
                    if let Some((name, value)) = more {
                        data[name] = value;
                    }
                    rpc_error_with_data(rpc.id, code, message, data)
                }
            };
            Some(response)
        }
        _ => Some(rpc_error(rpc.id, -32601, "Method not found")),
    }
}

async fn call_tool(
    name: &str,
    args: &Value,
    principal: &McpPrincipal,
    db: &Database,
) -> Result<Value, ToolFailure> {
    match name {
        "list_workouts" => {
            require_scope(principal, authz::McpScope::WorkoutsRead)?;
            let workouts = workouts::list_workouts(db, principal.user_id)
                .await
                .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(json!(workouts)))
        }
        "get_workout" => {
            require_scope(principal, authz::McpScope::WorkoutsRead)?;
            let id = args
                .get("id")
                .and_then(Value::as_i64)
                .ok_or_else(|| invalid_params("id is required and must be an integer"))?;
            let workout = workouts::get_workout_detail(db, principal.user_id, id)
                .await
                .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(json!(workout)))
        }
        "list_exercise_types" => {
            require_scope(principal, authz::McpScope::WorkoutsRead)?;
            let types = exercises::list_exercise_types(db, principal.user_id)
                .await
                .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(json!(types)))
        }
        "list_templates" => {
            require_scope(principal, authz::McpScope::WorkoutsRead)?;
            let templates = templates::list_templates(db, principal.user_id)
                .await
                .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(json!(templates)))
        }
        "get_template" => {
            require_scope(principal, authz::McpScope::WorkoutsRead)?;
            let request: GetTemplateToolArgs = parse_args(args)?;
            let template = templates::get_template(db, principal.user_id, request.id)
                .await
                .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(json!(template)))
        }
        "get_last_exercise_data" => {
            require_scope(principal, authz::McpScope::WorkoutsRead)?;
            let exercise_type = args
                .get("exercise_type")
                .and_then(Value::as_str)
                .ok_or_else(|| invalid_params("exercise_type is required and must be a string"))?;
            let data =
                exercises::get_last_exercise_data(db, principal.user_id, exercise_type, None)
                    .await
                    .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(json!(data)))
        }
        "get_exercise_progress" => {
            require_scope(principal, authz::McpScope::ProgressRead)?;
            let exercise_type = args
                .get("exercise_type")
                .and_then(Value::as_str)
                .ok_or_else(|| invalid_params("exercise_type is required and must be a string"))?;
            let data = progress::get_exercise_progress(db, principal.user_id, exercise_type)
                .await
                .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(json!(data)))
        }
        "get_workout_stats" => {
            require_scope(principal, authz::McpScope::ProgressRead)?;
            let data = progress::get_workout_stats(db, principal.user_id)
                .await
                .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(data))
        }
        "get_progress_overview" => {
            require_scope(principal, authz::McpScope::ProgressRead)?;
            let timezone_offset_minutes = match args.get("timezone_offset_minutes") {
                None | Some(Value::Null) => 0,
                Some(value) => value
                    .as_i64()
                    .ok_or_else(|| invalid_params("timezone_offset_minutes must be an integer"))?,
            };
            let data =
                progress::get_progress_overview(db, principal.user_id, timezone_offset_minutes)
                    .await
                    .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(data))
        }
        "get_volume_stats" => {
            require_scope(principal, authz::McpScope::ProgressRead)?;
            let exercise_type = args
                .get("exercise_type")
                .and_then(Value::as_str)
                .ok_or_else(|| invalid_params("exercise_type is required and must be a string"))?;
            let data = progress::get_volume_stats(db, principal.user_id, exercise_type)
                .await
                .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(data))
        }
        "get_exercise_figures" => {
            require_scope(principal, authz::McpScope::ProgressRead)?;
            let exercise_type = args
                .get("exercise_type")
                .and_then(Value::as_str)
                .ok_or_else(|| invalid_params("exercise_type is required and must be a string"))?;
            let data = exercise_page::get_exercise_summary(db, principal.user_id, exercise_type)
                .await
                .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(json!(data)))
        }
        "create_workout" => {
            require_scope(principal, authz::McpScope::WorkoutsWrite)?;
            // The tool takes no plan: `start_workout_from_template` is the
            // door's way to start from one. Whatever stands under `plan` is
            // dropped before the arguments are read, as it was ignored before
            // the field existed.
            let mut args = args.clone();
            if let Some(fields) = args.as_object_mut() {
                fields.remove("plan");
            }
            let request: CreateWorkoutRequest = parse_args(&args)?;
            request.validate().map_err(invalid_params)?;
            let workout_id = workouts::create_workout(db, principal.user_id, &request, None)
                .await
                .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(json!({
                "id": workout_id,
                "message": "Workout created successfully"
            })))
        }
        "create_template" => {
            require_scope(principal, authz::McpScope::WorkoutsWrite)?;
            let request: CreateWorkoutTemplateRequest = parse_args(args)?;
            let template = templates::create_template(db, principal.user_id, &request, None)
                .await
                .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(json!(template)))
        }
        "update_template" => {
            require_scope(principal, authz::McpScope::WorkoutsWrite)?;
            let request: UpdateTemplateToolArgs = parse_args(args)?;
            let template =
                templates::update_template(db, principal.user_id, request.id, &request.request)
                    .await
                    .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(json!(template)))
        }
        "delete_template" => {
            require_scope(principal, authz::McpScope::WorkoutsWrite)?;
            let request: DeleteTemplateToolArgs = parse_args(args)?;
            templates::delete_template(db, principal.user_id, request.id)
                .await
                .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(json!({
                "message": "Template deleted successfully"
            })))
        }
        "duplicate_template" => {
            require_scope(principal, authz::McpScope::WorkoutsWrite)?;
            let request: DuplicateTemplateToolArgs = parse_args(args)?;
            let template =
                templates::duplicate_template(db, principal.user_id, request.id, &request.request)
                    .await
                    .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(json!(template)))
        }
        "create_template_from_workout" => {
            require_scope(principal, authz::McpScope::WorkoutsWrite)?;
            let request: CreateTemplateFromWorkoutToolArgs = parse_args(args)?;
            let template = templates::create_template_from_workout(
                db,
                principal.user_id,
                request.workout_id,
                &request.request,
            )
            .await
            .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(json!(template)))
        }
        "start_workout_from_template" => {
            require_scope(principal, authz::McpScope::WorkoutsWrite)?;
            let request: StartWorkoutFromTemplateToolArgs = parse_args(args)?;
            request.request.validate().map_err(invalid_params)?;
            let workout_id = templates::start_workout_from_template(
                db,
                principal.user_id,
                request.template_id,
                &request.request,
                None,
            )
            .await
            .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(json!({
                "id": workout_id,
                "message": "Workout started from template"
            })))
        }
        "add_exercise" => {
            require_scope(principal, authz::McpScope::WorkoutsWrite)?;
            let request: CreateExerciseToolArgs = parse_args(args)?;
            request.request.validate().map_err(invalid_params)?;
            let exercise_id = exercises::create_exercise(
                db,
                principal.user_id,
                request.workout_id,
                &request.request,
                None,
            )
            .await
            .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(json!({
                "id": exercise_id,
                "message": "Exercise created successfully"
            })))
        }
        "replace_sets" => {
            require_scope(principal, authz::McpScope::WorkoutsWrite)?;
            let request: ReplaceSetsToolArgs = parse_args(args)?;
            for set in &request.sets {
                set.validate().map_err(invalid_params)?;
            }
            let sets =
                exercises::replace_sets(db, principal.user_id, request.exercise_id, &request.sets)
                    .await
                    .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(json!(sets)))
        }
        "end_exercise" => {
            require_scope(principal, authz::McpScope::WorkoutsWrite)?;
            let request: EndExerciseToolArgs = parse_args(args)?;
            request.request.validate().map_err(invalid_params)?;
            exercises::end_exercise(db, principal.user_id, request.id, &request.request)
                .await
                .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(json!({
                "message": "Exercise ended successfully"
            })))
        }
        "end_workout" => {
            require_scope(principal, authz::McpScope::WorkoutsWrite)?;
            let request: EndWorkoutToolArgs = parse_args(args)?;
            request.request.validate().map_err(invalid_params)?;
            let ended = workouts::end_workout(db, principal.user_id, request.id, &request.request)
                .await
                .map_err(rpc_error_from_app_error)?;
            // An agent that states the end of a past workout has to learn that
            // it was not taken, and what to call in its place.
            let message = match ended {
                HandEnd::AtGiven => "Workout ended successfully",
                HandEnd::AtLastLogged => "Workout ended at the last thing logged in it, not at the end_time given: that time is not after the start, or comes too long after the last thing logged. To state its times, call update_workout_times.",
                HandEnd::Kept => "The workout keeps the end it already had: the end_time given is not after the start, or comes too long after the last thing logged. Notes and feedback were stored. To state its times, call update_workout_times.",
            };
            Ok(tool_success(json!({ "message": message })))
        }
        "update_workout_times" => {
            require_scope(principal, authz::McpScope::WorkoutsWrite)?;
            let request: UpdateWorkoutTimesToolArgs = parse_args(args)?;
            request.request.validate().map_err(invalid_params)?;
            workouts::update_workout_times(db, principal.user_id, request.id, &request.request)
                .await
                .map_err(rpc_error_from_app_error)?;
            Ok(tool_success(json!({
                "message": "Workout times updated successfully"
            })))
        }
        _ => Err((-32601, "Tool not found", "tool_not_found", None).into()),
    }
}

pub fn config(cfg: &mut web::ServiceConfig) {
    cfg.service(handle_mcp).service(handle_mcp_get);
}

#[get("/mcp")]
pub async fn handle_mcp_get(req: HttpRequest) -> HttpResponse {
    if !origin_is_allowed(&req) {
        return HttpResponse::Forbidden().finish();
    }
    if !protocol_version_is_supported(&req) {
        return HttpResponse::BadRequest().finish();
    }

    HttpResponse::MethodNotAllowed()
        .insert_header((header::ALLOW, "POST"))
        .finish()
}
