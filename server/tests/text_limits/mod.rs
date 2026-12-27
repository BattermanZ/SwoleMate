//! A length limit counts characters, as its message says, whatever the
//! alphabet: every limit takes a text of exactly that many two-byte letters and
//! refuses one more.

use super::*;

/// So many letters of two bytes each.
fn letters(count: usize) -> String {
    "ж".repeat(count)
}

/// A plan whose every text is `extra` characters past its limit, or right at
/// it with 0.
fn plan_at_the_limits(extra: usize) -> Value {
    json!({
        "name": letters(120 + extra),
        "exercises": [{
            "exercise_type": letters(80 + extra),
            "notes": letters(2000 + extra),
            "settings": [
                { "key": letters(64 + extra), "value": "On" },
                { "key": "Rack", "value": letters(128 + extra) },
                { "key": "_tracking_fields", "value": format!("reps,{}", letters(123 + extra)) }
            ]
        }]
    })
}

#[actix_web::test]
async fn a_plan_at_every_limit_is_saved_and_starts_a_session_with_and_without_a_connection() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let plan = plan_at_the_limits(0);

    let id = save_plan!(app, cookie, &plan);
    let started = start_from_plan!(app, cookie, id, ago(5));
    let kept = session!(app, cookie, started);
    assert_eq!(kept["plan"]["name"], plan["name"]);
    assert_eq!(kept["plan"]["exercises"][0]["notes"], letters(2000));

    // The start of a phone that had no connection: the session brings its copy.
    let mut later = start_body(ago(60));
    later["plan"] = plan.clone();
    later["plan"]["id"] = json!(id);
    let (status, body) = call!(app, cookie, post, "/api/workouts", &later);
    assert_eq!(status, 201, "{body}");

    // The person reaches the exercise, and the session takes it as planned.
    let mut exercise = plan["exercises"][0].clone();
    exercise["start_time"] = json!(ago(4));
    let uri = format!("/api/workouts/{started}/exercises");
    let (status, body) = call!(app, cookie, post, uri, &exercise);
    assert_eq!(status, 201, "{body}");
}

#[actix_web::test]
async fn a_plan_one_character_past_every_limit_is_refused_for_each() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let (status, body) = call!(app, cookie, post, "/api/templates", plan_at_the_limits(1));

    assert_eq!(status, 400, "{body}");
    let messages: Vec<&str> = body["refusals"]
        .as_array()
        .expect("refusals")
        .iter()
        .map(|refusal| refusal["message"].as_str().expect("message"))
        .collect();
    assert_eq!(
        messages,
        [
            "The plan's name is too long: 120 characters at most.",
            "Exercise 1: the name is too long, 80 characters at most.",
            "Exercise 1: the note is too long, 2000 characters at most.",
            "Exercise 1: what it tracks is too long, 128 characters at most.",
            "Exercise 1: the name of a setting is too long, 64 characters at most.",
            "Exercise 1: the value of a setting is too long, 128 characters at most.",
        ]
    );
}

/// The largest plan the rules accept, in characters of 4 bytes.
pub fn largest_plan() -> Value {
    let long = |count: usize| "💪".repeat(count);
    let tracking = format!("reps,{}", long(123));
    let mut settings = vec![json!({ "key": long(64), "value": long(128) }); 24];
    settings.push(json!({ "key": "_tracking_fields", "value": tracking }));
    let exercise = json!({
        "exercise_type": long(80), "notes": long(2000), "settings": settings
    });
    json!({ "name": long(120), "exercises": vec![exercise; 64] })
}

/// The largest plan is a request the server reads: to save it, to save it again,
/// and with a session started from it. `door_requests` sends it to the agent door.
#[actix_web::test]
async fn the_largest_plan_is_not_too_large_a_request() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let mut plan = largest_plan();

    let id = save_plan!(app, cookie, &plan);
    plan["version"] = json!(1);
    let (status, body) = call!(app, cookie, put, format!("/api/templates/{id}"), &plan);
    assert_eq!(status, 200, "{}", body["error"]);

    let mut later = start_body(ago(60));
    later["notes"] = json!("💪".repeat(2000));
    later["plan"] = plan;
    let (status, body) = call!(app, cookie, post, "/api/workouts", &later);
    assert_eq!(status, 201, "{body}");
}

/// Each text of a session, of an exercise and of a set in it, and of the copy
/// of a plan sent with it.
#[actix_web::test]
async fn the_texts_of_a_session_are_measured_in_characters() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let (status, session) = call!(app, cookie, post, "/api/workouts", start_body(ago(50)));
    assert_eq!(status, 201, "{session}");
    let session = session["id"].as_i64().expect("session id");
    let exercises = format!("/api/workouts/{session}/exercises");
    let row = json!({ "exercise_type": "Row", "start_time": ago(40) });
    let (status, body) = call!(app, cookie, post, exercises, row);
    assert_eq!(status, 201, "{body}");
    let exercise = body["id"].as_i64().expect("exercise id");
    let sets = format!("/api/exercises/{exercise}/sets");
    let settings = |key: String, value: String| json!([{ "key": key, "value": value }]);

    // One character past a limit, then right at it.
    for (extra, taken) in [(1, false), (0, true)] {
        let check = |what: &str, limit: usize, status: u16, body: Value| {
            assert_eq!(status < 300, taken, "{what} of {limit} + {extra}: {body}");
            if !taken {
                let refusal = format!("{what} must be at most {limit} characters");
                assert_eq!(body["error"], json!(refusal));
            }
        };

        let mut start = start_body(ago(30));
        start["notes"] = json!(letters(2000 + extra));
        let (status, body) = call!(app, cookie, post, "/api/workouts", &start);
        check("notes", 2000, status, body);

        let squat = json!([{ "exercise_type": "Squat" }]);
        let mut start = start_body(ago(30));
        start["plan"] = json!({ "name": letters(120 + extra), "exercises": squat });
        let (status, body) = call!(app, cookie, post, "/api/workouts", &start);
        check("plan.name", 120, status, body);

        for (what, limit, field, text) in [
            (
                "exercise_type",
                80,
                "exercise_type",
                json!(letters(80 + extra)),
            ),
            ("notes", 2000, "notes", json!(letters(2000 + extra))),
            (
                "settings.key",
                64,
                "settings",
                settings(letters(64 + extra), "On".into()),
            ),
            (
                "settings.value",
                128,
                "settings",
                settings("Rack".into(), letters(128 + extra)),
            ),
        ] {
            // As an exercise added to the session, and in a plan's copy.
            let mut curl = json!({ "exercise_type": "Curl", "start_time": ago(40) });
            curl[field] = text;
            let (status, body) = call!(app, cookie, post, exercises, &curl);
            check(what, limit, status, body);

            let mut start = start_body(ago(30));
            start["plan"] = json!({ "name": "Arms", "exercises": [curl] });
            let (status, body) = call!(app, cookie, post, "/api/workouts", &start);
            check(what, limit, status, body);
        }

        let set = json!({ "reps": 8, "weight": 40.0, "notes": letters(2000 + extra) });
        let (status, body) = call!(app, cookie, post, sets, set);
        check("notes", 2000, status, body);

        let end = json!({ "end_time": ago(20), "notes": letters(2000 + extra) });
        let uri = format!("/api/exercises/{exercise}/end");
        let (status, body) = call!(app, cookie, put, uri, &end);
        check("notes", 2000, status, body);
        let uri = format!("/api/workouts/{session}/end");
        let (status, body) = call!(app, cookie, put, uri, &end);
        check("notes", 2000, status, body);

        let times = json!({
            "start_time": ago(50), "end_time": ago(20), "notes": letters(2000 + extra)
        });
        let uri = format!("/api/workouts/{session}/times");
        let (status, body) = call!(app, cookie, put, uri, times);
        check("notes", 2000, status, body);

        // Only three marks are taken, so the longest text gets past the limit
        // and is refused for what it says.
        let feedback = json!({
            "start_time": ago(50), "end_time": ago(20), "feedback": letters(64 + extra)
        });
        let refusal = if taken {
            "feedback must be one of 😊, 😐, 😞"
        } else {
            "feedback must be at most 64 characters"
        };
        for what in ["end", "times"] {
            let uri = format!("/api/workouts/{session}/{what}");
            let (_, body) = call!(app, cookie, put, uri, &feedback);
            assert_eq!(body["error"], refusal, "{what}");
        }

        let rest = json!({
            "exercise_type": letters(80 + extra), "rest_seconds": 60, "chosen_at": ago(1)
        });
        let (status, body) = call!(app, cookie, put, "/api/exercises/rest-times", rest);
        check("exercise_type", 80, status, body);
    }
}

/// The name of an account and of an agent's token, and a password, whose
/// limit has two ends.
#[actix_web::test]
async fn the_texts_of_an_account_are_measured_in_characters() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let account = |name: usize, password: usize| json!({ "username": letters(name), "password": letters(password), "role": "user" });

    for (body, refusal) in [
        (
            account(65, 12),
            "username must be between 1 and 64 characters",
        ),
        (account(10, 11), "password must be at least 12 characters"),
        (
            account(10, 1025),
            "password must be at most 1024 characters",
        ),
    ] {
        let (status, answer) = call!(app, cookie, post, "/api/admin/users", body);
        assert_eq!(status, 400, "{refusal}: {answer}");
        assert_eq!(answer["error"], refusal);
    }
    for body in [account(64, 12), account(63, 1024)] {
        let (status, answer) = call!(app, cookie, post, "/api/admin/users", body);
        assert_eq!(status, 201, "{answer}");
    }

    for (length, expected) in [(100, 201), (101, 400)] {
        let token = json!({
            "name": letters(length), "scopes": ["workouts.read"], "expires_in_days": 30
        });
        let (status, answer) = call!(app, cookie, post, "/api/mcp/tokens", token);
        assert_eq!(status, expected, "a token's name of {length}: {answer}");
    }
}

#[actix_web::test]
async fn change_exercise_name_counts_letters() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let plan = plan_at_the_limits(0);
    let _id = save_plan!(app, cookie, &plan);
    for (n, status) in [(81, 400), (80, 200)] {
        let body = json!({"from":letters(80),"to":"ю".repeat(n)});
        assert_eq!(
            call!(app, cookie, post, "/api/exercises/rename", body).0,
            status
        );
    }
}
