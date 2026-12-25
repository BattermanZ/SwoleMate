//! What the audit log keeps of the arguments of a call: the names of the fields,
//! numbers and yes or no as they are, and of a text only its length.
//!
//! The names are the sender's own words, and there can be any number of them, so
//! a summary has a limit: a row does not grow with the request.

use serde_json::{json, Value};

/// How long a summary may be, about, in bytes. Far above that of any call a tool
/// takes, the largest plan included.
const SUMMARY_LIMIT_BYTES: usize = 16 * 1024;

/// What a value takes in a summary, about, whatever it is.
const VALUE_BYTES: usize = 32;

pub fn summarize_args(args: &Value) -> Value {
    let Value::Object(fields) = args else {
        return json!({});
    };
    let mut room = SUMMARY_LIMIT_BYTES;
    summarize(args, &mut room)
        .unwrap_or_else(|| json!({ "left_out": "too long", "fields": fields.len() }))
}

/// Stops with `None` once there is no room left, so that a summary too long to
/// keep is not put together first.
fn summarize(value: &Value, room: &mut usize) -> Option<Value> {
    *room = room.checked_sub(VALUE_BYTES)?;
    Some(match value {
        Value::Object(map) => {
            let mut fields = serde_json::Map::new();
            for (name, value) in map {
                *room = room.checked_sub(json!(name).to_string().len())?;
                fields.insert(name.clone(), summarize(value, room)?);
            }
            Value::Object(fields)
        }
        Value::Array(items) => {
            let first: Option<Vec<Value>> = items
                .iter()
                .take(3)
                .map(|item| summarize(item, room))
                .collect();
            json!({ "count": items.len(), "items": first? })
        }
        Value::String(text) => json!({
            "type": "string",
            "length": text.chars().count(),
        }),
        Value::Number(_) | Value::Bool(_) | Value::Null => value.clone(),
    })
}
