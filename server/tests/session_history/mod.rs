//! What History shows: `GET /api/workouts` with what its search looks in, and
//! what follows when a session's times are changed.
//!
//! A module of `tests/exercise_standing.rs`, whose scaffold it uses.

use super::*;

fn session(list: &Value, id: i64) -> &Value {
    list.as_array()
        .expect("sessions")
        .iter()
        .find(|session| session["id"] == id)
        .unwrap_or_else(|| panic!("session {id} is not listed: {list}"))
}

/// A session of the list names its exercises, their notes and the plan it
/// recorded, all of the account that asks.
#[actix_web::test]
async fn the_list_carries_what_a_search_looks_in() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let noted = json!({ "notes": "Seat at 4" });
    let free = log_session!(
        app,
        cookie,
        9,
        vec![
            ("Leg press", noted, vec![lift(80.0, 10)]),
            ("Plank", tracking("time"), vec![hold(60)]),
            ("Leg press", json!({}), vec![])
        ]
    );
    let empty = log_session!(app, cookie, 8, vec![]);

    let (status, plan) = call!(
        app,
        cookie,
        post,
        "/api/templates",
        json!({ "name": "Full body A", "exercises": [{ "exercise_type": "Squat", "settings": [] }] })
    );
    assert_eq!(status, 201, "{plan}");
    let start = days_ago(2);
    let (status, started) = call!(
        app,
        cookie,
        post,
        format!(
            "/api/templates/{}/start",
            plan["template"]["id"].as_i64().expect("plan id")
        ),
        json!({ "date": start, "start_time": start })
    );
    assert!(status < 300, "start from the plan: {started}");
    let planned = started["id"].as_i64().expect("session id");
    end_session!(app, cookie, planned, start + Duration::minutes(20));

    let list = read!(app, cookie, "/api/workouts");
    let free = session(&list, free);
    assert_eq!(
        free["exercise_names"],
        json!(["Leg press", "Plank", "Leg press"])
    );
    assert_eq!(free["exercise_notes"], json!(["Seat at 4"]));
    assert_eq!(free["plan_name"], Value::Null);
    assert_eq!(
        (&free["exercise_count"], &free["set_count"]),
        (&json!(3), &json!(2))
    );

    let empty = session(&list, empty);
    assert_eq!(
        (&empty["exercise_names"], &empty["exercise_notes"]),
        (&json!([]), &json!([]))
    );

    // The exercises of the plan that nobody got to are not in the session.
    let planned = session(&list, planned);
    assert_eq!(planned["plan_name"], "Full body A");
    assert_eq!(planned["exercise_names"], json!([]));

    // Another account sees none of it.
    let second = second_account!(app, cookie);
    let own = log_session!(app, second, 3, vec![("Row", json!({}), vec![reps(8)])]);
    let list = read!(app, second, "/api/workouts");
    assert_eq!(list.as_array().map(Vec::len), Some(1));
    assert_eq!(session(&list, own)["exercise_names"], json!(["Row"]));

    // The agent door's list of sessions answers as it did.
    let listed = door_answer!(app, cookie, "list_workouts", json!({}));
    assert!(listed.to_string().contains("set_count"), "{listed}");
    for added in ["exercise_names", "exercise_notes", "plan_name"] {
        assert!(!listed.to_string().contains(added), "{added}: {listed}");
    }
}

/// Changed times move the session in the list and in everything said about its
/// exercises: the length, the order, the latest set and "Last time".
#[actix_web::test]
async fn changed_times_move_a_session_everywhere() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let older = log_session!(
        app,
        cookie,
        9,
        vec![("Leg press", json!({}), vec![lift(82.5, 10)])]
    );
    let newer = log_session!(
        app,
        cookie,
        5,
        vec![("Leg press", json!({}), vec![lift(90.0, 10)])]
    );
    let last_weight = |answer: Value| answer["sets"][0]["weight"].clone();
    assert_eq!(
        last_weight(read!(app, cookie, "/api/exercises/last/Leg%20press")),
        90.0
    );

    // The older session was in truth the day before yesterday, and 45 minutes.
    let start = days_ago(2);
    let end = start + Duration::minutes(45);
    let (status, body) = call!(
        app,
        cookie,
        put,
        format!("/api/workouts/{older}/times"),
        json!({ "start_time": start, "end_time": end })
    );
    assert_eq!(status, 200, "{body}");

    let list = read!(app, cookie, "/api/workouts");
    assert_eq!(list[0]["id"], older, "the latest session comes first");
    assert_eq!(list[1]["id"], newer);
    assert_eq!(list[0]["duration_minutes"], 45);
    assert_eq!(list[0]["counts"], true);

    let page = read!(app, cookie, "/api/exercises/page?name=Leg%20press");
    assert_eq!(page["history"][0]["workout_id"], older);
    assert_eq!(page["latest"]["weight"], 82.5);
    let standing = standing!(app, cookie, "Leg press");
    assert_eq!(standing["best"]["weight"], 82.5, "{standing}");
    let last = read!(app, cookie, "/api/exercises/last/Leg%20press");
    assert_eq!(
        last["sets"][0]["weight"], 82.5,
        "the latest session: {last}"
    );
    assert_eq!(
        last["session_start"].as_str().map(at),
        Some(start),
        "its date is the session's, not the one the exercise was logged at"
    );

    // The older figures of the agent door read the same time.
    let name = json!({ "exercise_type": "Leg press" });
    let progress = door_answer!(app, cookie, "get_exercise_progress", name.clone());
    let entries: Vec<_> = progress
        .as_array()
        .expect("entries")
        .iter()
        .map(|entry| (entry["sets"][0]["weight"].as_f64(), &entry["session_start"]))
        .collect();
    assert_eq!(entries.len(), 2, "{progress}");
    assert_eq!((entries[0].0, entries[1].0), (Some(90.0), Some(82.5)));
    assert_eq!(entries[1].1.as_str().map(at), Some(start), "{progress}");

    let (long_ago, end) = (days_ago(400), days_ago(400) + Duration::minutes(45));
    let (status, _) = call!(
        app,
        cookie,
        put,
        format!("/api/workouts/{older}/times"),
        json!({ "start_time": long_ago, "end_time": end })
    );
    assert_eq!(status, 200);
    let volume = door_answer!(app, cookie, "get_volume_stats", name);
    for (stretch, period) in [("weekly_volume", "%Y-%W"), ("monthly_volume", "%Y-%m")] {
        let first = &volume[stretch][0];
        assert!(
            first
                .to_string()
                .contains(&long_ago.format(period).to_string()),
            "{volume}"
        );
        assert_eq!(first["max_weight"], 82.5, "{volume}");
        assert_eq!(first["total_volume"], 825.0, "{volume}");
    }
}

fn at(text: &str) -> DateTime<Utc> {
    text.parse().expect("a time")
}
