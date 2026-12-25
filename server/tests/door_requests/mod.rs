//! What one request to the agent door may hold: its size, how many calls, and
//! what a call leaves in the audit log.

use super::text_limits::largest_plan;
use super::*;

/// The most bytes the door reads, as `server/src/plan_body.rs` says for a plan.
const MOST_BYTES: usize = 2 * 1024 * 1024;

/// Makes a token for the agent door, for the signed-in person.
macro_rules! door_token {
    ($app:expr, $cookie:expr) => {{
        let token = json!({
            "name": "Door", "scopes": ["workouts.read", "workouts.write"], "expires_in_days": 30
        });
        let (status, created) = call!($app, $cookie, post, "/api/mcp/tokens", token);
        assert_eq!(status, 201, "{created}");
        created["token"].as_str().expect("token").to_string()
    }};
}

/// Sends a text to the door and gives back the status and the answer.
macro_rules! send_text {
    ($app:expr, $token:expr, $text:expr) => {{
        let resp = send!(
            $app,
            test::TestRequest::post()
                .uri("/mcp")
                .insert_header((
                    actix_web::http::header::AUTHORIZATION,
                    format!("Bearer {}", $token),
                ))
                .insert_header(actix_web::http::header::ContentType::json())
                .set_payload($text)
        );
        let status = resp.status().as_u16();
        let bytes = test::read_body(resp).await;
        let body: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        (status, body)
    }};
}

fn ping(id: usize) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "method": "ping" })
}

fn tool_call(name: &str, arguments: &Value) -> String {
    json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": { "name": name, "arguments": arguments }
    })
    .to_string()
}

#[actix_web::test]
async fn the_door_saves_the_largest_plan_and_saves_it_again() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let token = door_token!(app, cookie);
    let mut plan = largest_plan();

    let (status, body) = send_text!(app, token, tool_call("create_template", &plan));
    assert_eq!(status, 200, "{}", body["error"]);
    assert_eq!(body["error"], Value::Null);
    let id = body["result"]["structuredContent"]["template"]["id"].clone();
    assert!(id.is_i64(), "{id}");

    plan["id"] = id.clone();
    plan["version"] = json!(1);
    plan["exercises"][0]["notes"] = json!("Changed");
    let (status, body) = send_text!(app, token, tool_call("update_template", &plan));
    assert_eq!(status, 200, "{}", body["error"]);
    assert_eq!(body["error"], Value::Null);

    let saved = read!(app, cookie, format!("/api/templates/{id}"));
    let exercises = saved["exercises"].as_array().expect("exercises");
    assert_eq!(exercises.len(), 64);
    assert_eq!(exercises[0]["notes"], "Changed");
    assert_eq!(exercises[63]["notes"], plan["exercises"][63]["notes"]);
}

/// The door reads a request of exactly its limit, and says of one byte more
/// that it is too large.
#[actix_web::test]
async fn a_request_past_the_doors_limit_is_told_so() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let token = door_token!(app, cookie);
    let ping_of = |bytes: usize| {
        let ping = ping(1).to_string();
        let spaces = " ".repeat(bytes - ping.len());
        ping + &spaces
    };

    let (status, body) = send_text!(app, token, ping_of(MOST_BYTES));
    assert_eq!(status, 200, "{body}");
    assert_eq!(body["result"], json!({}));

    let (status, body) = send_text!(app, token, ping_of(MOST_BYTES + 1));
    assert_eq!(status, 413, "{body}");
    let answer = json!({
        "jsonrpc": "2.0",
        "id": null,
        "error": {
            "code": -32600,
            "message": "Request Too Large",
            "data": { "code": "request_too_large", "detail": "A request holds 2 MB at most." }
        }
    });
    assert_eq!(body, answer);

    // nginx stands before the server, stops at the same size and says the same.
    let nginx = include_str!("../../../client/nginx.conf");
    assert!(nginx.contains("client_max_body_size 2m;"));
    let (_, door) = nginx
        .split_once("location /mcp {")
        .expect("the door's location");
    let (door, _) = door.split_once('}').expect("its end");
    assert!(door.contains("error_page 413 @mcp_too_large;"), "{door}");
    let (_, rest) = nginx
        .split_once("location @mcp_too_large {")
        .expect("where the answer stands");
    let (kind, rest) = rest.split_once("return 413 '").expect("an answer");
    assert!(kind.contains("default_type application/json;"), "{kind}");
    let (text, _) = rest.split_once("';").expect("the answer's end");
    let said: Value = serde_json::from_str(text).expect("json");
    assert_eq!(said, answer);
}

/// Every message of a list counts, also one that is no valid call: the rate
/// limit does not count those.
#[actix_web::test]
async fn a_request_holds_60_calls_at_most_and_a_longer_one_runs_none() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let token = door_token!(app, cookie);

    let calls: Vec<Value> = (1..=60).map(ping).collect();
    let (status, body) = send_text!(app, token, json!(calls).to_string());
    assert_eq!(status, 200, "{body}");
    let answers = body.as_array().expect("answers");
    assert_eq!(answers.len(), 60);
    for answer in answers {
        assert_eq!(answer["result"], json!({}), "{answer}");
    }

    swolemate_server::mcp::rate_limit::reset_rate_limit_state();
    let save: Value =
        serde_json::from_str(&tool_call("create_template", &push_day())).expect("json");
    for rest in [ping(2), json!(1)] {
        let mut calls = vec![save.clone()];
        calls.resize(61, rest);
        let (status, body) = send_text!(app, token, json!(calls).to_string());
        assert_eq!(status, 400, "{body}");
        assert_eq!(body["id"], Value::Null);
        assert_eq!(body["error"]["code"], -32600);
        assert_eq!(body["error"]["message"], "Too Many Calls");
        assert_eq!(
            body["error"]["data"],
            json!({ "code": "too_many_calls", "detail": "A request holds 60 calls at most." })
        );
    }
    let plans = read!(app, cookie, "/api/templates");
    assert_eq!(plans, json!([]), "nothing of a refused request ran");
}

/// The audit log keeps the names of the fields a call sent, and the name of the
/// tool. Neither makes its row grow with the request.
#[actix_web::test]
async fn a_large_request_leaves_a_small_row_in_the_audit_log() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();
    let token = door_token!(app, cookie);
    let many: serde_json::Map<String, Value> =
        (0..50_000).map(|n| (format!("f{n}"), json!(""))).collect();

    let (status, body) = send_text!(app, token, tool_call(&"ж".repeat(500_000), &json!(many)));
    assert_eq!(status, 200);
    assert_eq!(body["error"]["message"], "Tool not found");
    let (status, _) = send_text!(app, token, tool_call("create_template", &largest_plan()));
    assert_eq!(status, 200);

    let rows: Vec<(String, String)> =
        sqlx::query_as("SELECT tool_name, input_summary_json FROM mcp_audit_log ORDER BY id")
            .fetch_all(&db.pool().await)
            .await
            .expect("audit rows");
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].0, "ж".repeat(64));
    let left_out: Value = serde_json::from_str(&rows[0].1).expect("json");
    assert_eq!(
        left_out,
        json!({ "left_out": "too long", "fields": 50_000 })
    );
    // The largest plan still has its summary.
    assert!(rows[1].1.len() < 2_000, "{}", rows[1].1);
    let plan: Value = serde_json::from_str(&rows[1].1).expect("json");
    assert_eq!(plan["exercises"]["count"], 64, "{plan}");
    assert_eq!(plan["name"]["length"], 120);
}

/// An exercise has one setting that says what it tracks, which is not counted
/// with the 24 a person sees. More of them are counted, so a large request
/// cannot store thousands.
#[actix_web::test]
async fn an_exercise_takes_24_settings_and_the_one_that_says_what_it_tracks() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let token = door_token!(app, cookie);
    let (status, session) = call!(app, cookie, post, "/api/workouts", start_body(ago(50)));
    assert_eq!(status, 201, "{session}");
    let tracking = json!({ "key": "_tracking_fields", "value": "reps" });

    let mut row = json!({
        "workout_id": session["id"], "exercise_type": "Row", "start_time": ago(40),
        "settings": vec![tracking.clone(); 25]
    });
    let (_, body) = send_text!(app, token, tool_call("add_exercise", &row));
    assert_eq!(body["error"], Value::Null, "{body}");
    let mut end = json!({
        "id": body["result"]["structuredContent"]["id"], "end_time": ago(30),
        "settings": vec![tracking.clone(); 26]
    });

    row["settings"] = end["settings"].clone();
    for (tool, arguments) in [("add_exercise", &row), ("end_exercise", &end)] {
        let (_, body) = send_text!(app, token, tool_call(tool, arguments));
        assert_eq!(
            body["error"]["data"]["detail"], "settings must have at most 24 items",
            "{tool}: {body}"
        );
    }

    let mut settings = vec![json!({ "key": "Bench", "value": "Flat" }); 24];
    settings.push(tracking);
    end["settings"] = json!(settings);
    let (_, body) = send_text!(app, token, tool_call("end_exercise", &end));
    assert_eq!(body["error"], Value::Null, "{body}");
}

/// The limit of a summary counts every name, at any depth, as the row writes it.
#[actix_web::test]
async fn no_row_of_the_audit_log_is_much_longer_than_its_limit() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();
    let token = door_token!(app, cookie);
    let fields = |count: usize| {
        let map: serde_json::Map<String, Value> =
            (0..count).map(|n| (format!("f{n}"), json!(""))).collect();
        json!({ "nested": map })
    };
    // Each of these letters is written with 6 bytes.
    let escaped = |count: usize| json!({ "\u{1}".repeat(count): 1 });

    for arguments in [fields(300), fields(600), escaped(2_000), escaped(3_000)] {
        send_text!(app, token, tool_call("no_such_tool", &arguments));
    }

    let rows: Vec<String> =
        sqlx::query_scalar("SELECT input_summary_json FROM mcp_audit_log ORDER BY id")
            .fetch_all(&db.pool().await)
            .await
            .expect("audit rows");
    let kept: Vec<bool> = rows.iter().map(|row| !row.contains("left_out")).collect();
    assert_eq!(kept, [true, false, true, false]);
    for row in rows {
        assert!(row.len() < 20 * 1024, "{} bytes", row.len());
    }
}

/// A plan stored before a plan's settings were counted this way still starts a
/// session, and so does a copy of it sent later.
#[actix_web::test]
async fn a_stored_plan_with_many_tracking_settings_still_starts_a_session() {
    let _env = ScratchEnv::new();
    let (db, app, cookie) = signed_in_app!();
    let plan = save_plan!(app, cookie, push_day());
    let added = sqlx::query(
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 30)
         INSERT INTO workout_template_exercise_settings (user_id, template_exercise_id, setting_key, setting_value)
         SELECT s.user_id, s.template_exercise_id, s.setting_key, s.setting_value
         FROM workout_template_exercise_settings s, n WHERE s.setting_key = '_tracking_fields'",
    )
    .execute(&db.pool().await)
    .await
    .expect("more tracking settings");
    assert_eq!(added.rows_affected(), 30);

    let started = start_from_plan!(app, cookie, plan, ago(5));

    let mut later = start_body(ago(60));
    later["plan"] = session!(app, cookie, started)["plan"].clone();
    let settings = later["plan"]["exercises"][0]["settings"].as_array();
    assert_eq!(settings.expect("settings").len(), 32);
    let (status, body) = call!(app, cookie, post, "/api/workouts", &later);
    assert_eq!(status, 201, "{body}");
}
