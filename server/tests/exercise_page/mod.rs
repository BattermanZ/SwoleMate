//! The page of one exercise: `GET /api/exercises/page?name=`, and the agent
//! door's `get_exercise_figures`, which gives the same figures.
//!
//! A module of `tests/exercise_standing.rs`, whose scaffold it uses.

use super::*;

macro_rules! page {
    ($app:expr, $cookie:expr, $name:expr) => {
        call!(
            $app,
            $cookie,
            get,
            format!("/api/exercises/page?name={}", urlencoding::encode($name)),
            json!(null)
        )
    };
}

macro_rules! second_account {
    ($app:expr, $admin:expr) => {{
        let first = ["second", "account", "first", "word"].join("-");
        let changed = ["second", "account", "changed", "word"].join("-");
        let (status, body) = call!(
            $app,
            $admin,
            post,
            "/api/admin/users",
            json!({ "username": "second", "password": first, "role": "user" })
        );
        assert_eq!(status, 201, "{body}");
        sign_in!($app, "second", first, changed)
    }};
}

/// Calls a tool of the agent door with a token that may read the figures.
macro_rules! door {
    ($app:expr, $cookie:expr, $method:expr, $params:expr) => {{
        let (status, created) = call!(
            $app,
            $cookie,
            post,
            "/api/mcp/tokens",
            json!({ "name": "Door", "scopes": ["workouts.read", "progress.read"], "expires_in_days": 30 })
        );
        assert_eq!(status, 201, "{created}");
        let resp = send!(
            $app,
            test::TestRequest::post()
                .uri("/mcp")
                .insert_header((
                    actix_web::http::header::AUTHORIZATION,
                    format!("Bearer {}", created["token"].as_str().expect("token")),
                ))
                .set_json(json!({ "jsonrpc": "2.0", "id": 1, "method": $method, "params": $params }))
        );
        assert_eq!(resp.status(), 200);
        serde_json::from_slice::<Value>(&test::read_body(resp).await).expect("json")
    }};
}

/// Seven sessions of one exercise under three spellings, one with the exercise
/// twice, and beside them everything that is no session of it.
#[actix_web::test]
async fn the_page_holds_every_session_of_the_exercise_and_its_figures() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    let mut logged = Vec::new();
    for (days, name, weight) in [
        (40, "leg press", 60.0),
        (35, "Leg Press ", 80.0),
        (30, "Leg press", 80.0),
        (25, "Leg press", 85.0),
        (20, "Leg press", 85.0),
    ] {
        logged.push(log_session!(
            app,
            cookie,
            days,
            vec![(name, json!({}), vec![lift(weight, 10), lift(weight, 8)])]
        ));
    }
    logged.push(log_session!(
        app,
        cookie,
        15,
        vec![
            (
                "Leg press",
                json!({ "notes": "Seat at 4." }),
                vec![lift(85.0, 9)]
            ),
            ("Plank", tracking("time"), vec![hold(60)]),
            (
                "Leg press",
                json!({ "notes": "Again, one leg." }),
                vec![lift(85.0, 10)]
            ),
        ]
    ));
    // The exercise added and nothing logged, another name, and the session
    // now running: none of them is a session of it.
    log_session!(app, cookie, 10, vec![("Leg press", json!({}), vec![])]);
    log_session!(
        app,
        cookie,
        8,
        vec![("Leg  press", json!({}), vec![lift(200.0, 1)])]
    );
    log_running_session!(
        app,
        cookie,
        0,
        vec![("Leg press", json!({}), vec![lift(190.0, 1)])]
    );
    for (name, exercises) in [
        ("Legs", vec!["Leg press", "Plank", "LEG PRESS"]),
        ("Full body", vec!["leg press "]),
        ("Core", vec!["Plank"]),
    ] {
        let entries: Vec<Value> = exercises
            .iter()
            .map(|name| json!({ "exercise_type": name, "settings": [] }))
            .collect();
        let (status, body) = call!(
            app,
            cookie,
            post,
            "/api/templates",
            json!({ "name": name, "exercises": entries })
        );
        assert_eq!(status, 201, "{body}");
    }

    for asked in ["Leg press", " LEG PRESS"] {
        let (status, page) = page!(app, cookie, asked);
        assert_eq!(status, 200, "{asked:?}: {page}");
        assert_eq!(page["name"], "Leg press");
        assert_eq!(page["plans"], 2, "a plan that holds it twice is one plan");
        assert_eq!(page["sessions"], 6);
        assert_eq!(page["best"]["weight"], 85.0);
        assert_eq!(page["best"]["reps"], 10);
        assert_eq!(page["streak"], 3);
        assert_eq!(page["latest"]["weight"], 85.0);
        assert_eq!(page["trend"]["direction"], "up");
        assert_eq!(page["trend"]["before"]["weight"], 80.0);
        assert_eq!(page["one_rep_max_kg"], 113);

        let history = page["history"].as_array().expect("history");
        let ids: Vec<i64> = history
            .iter()
            .map(|session| session["workout_id"].as_i64().expect("id"))
            .collect();
        let newest_first: Vec<i64> = logged.iter().rev().copied().collect();
        assert_eq!(ids, newest_first);
        assert_eq!(page["since"], history[5]["start_time"]);

        let twice = &history[0];
        assert_eq!(twice["best"]["reps"], 10);
        assert_eq!(twice["best"]["total_weight"], 85.0);
        let turns = twice["turns"].as_array().expect("turns");
        assert_eq!(turns.len(), 2);
        assert_eq!(turns[0]["notes"], "Seat at 4.");
        assert_eq!(turns[0]["sets"][0]["reps"], 9);
        assert_eq!(turns[1]["notes"], "Again, one leg.");
        assert_eq!(history[1]["turns"][0]["notes"], Value::Null);
        assert_eq!(
            history[1]["turns"][0]["sets"]
                .as_array()
                .expect("sets")
                .len(),
            2
        );
    }

    // The agent door gives the same figures, without the sessions.
    let (_, page) = page!(app, cookie, "Leg press");
    let call =
        json!({ "name": "get_exercise_figures", "arguments": { "exercise_type": "leg PRESS" } });
    let answer = door!(app, cookie, "tools/call", call);
    let mut expected = page.clone();
    expected
        .as_object_mut()
        .expect("page")
        .remove("history")
        .expect("history");
    assert_eq!(answer["result"]["structuredContent"], expected, "{answer}");
}

/// An exercise that changed what it tracks: every session is listed, and only
/// those that tracked what the latest one did have a best set to compare.
#[actix_web::test]
async fn a_session_that_tracked_something_else_is_listed_and_not_compared() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    log_session!(
        app,
        cookie,
        9,
        vec![("Dip", tracking("reps"), vec![reps(20)])]
    );
    let per_side = json!({
        "per_side_weight": true,
        "settings": [{ "key": "_tracking_fields", "value": "reps,weight" }]
    });
    log_session!(app, cookie, 5, vec![("Dip", per_side, vec![lift(5.0, 8)])]);

    let (status, page) = page!(app, cookie, "Dip");
    assert_eq!(status, 200, "{page}");
    assert_eq!(
        (&page["sessions"], &page["compared"]),
        (&json!(2), &json!(1))
    );
    assert_eq!(page["trend"], json!({ "direction": "new", "before": null }));
    assert_eq!(page["history"][0]["best"]["weight"], 5.0);
    assert_eq!(page["history"][0]["best"]["total_weight"], 10.0);
    assert_eq!(page["history"][1]["best"], Value::Null);
    assert_eq!(page["history"][1]["turns"][0]["sets"][0]["reps"], 20);
}

/// Every name the account has logged has a page, whatever is in it, also when
/// no session of it has ended. A name it never logged has none.
#[actix_web::test]
async fn every_logged_name_has_a_page_and_an_unknown_one_has_none() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let odd = [
        "Tempo 50%50",
        "Push/pull",
        "Row & curl + press?",
        ".",
        "Élévation",
    ];
    log_session!(
        app,
        cookie,
        3,
        odd.iter()
            .map(|name| (*name, json!({}), vec![lift(40.0, 5)]))
            .collect()
    );
    log_running_session!(
        app,
        cookie,
        0,
        vec![("Farmer carry", json!({}), vec![lift(30.0, 1)])]
    );

    for name in odd {
        let (status, page) = page!(app, cookie, name);
        assert_eq!(status, 200, "{name}: {page}");
        assert_eq!(page["name"], *name);
        assert_eq!(page["sessions"], 1, "{name}");
    }

    let (status, page) = page!(app, cookie, "Farmer carry");
    assert_eq!(status, 200, "{page}");
    assert_eq!(page["sessions"], 0);
    assert_eq!(page["best"], Value::Null);
    assert_eq!(page["since"], Value::Null);
    assert_eq!(page["history"], json!([]));

    for unknown in ["Tempo 50", "farmer  carry", ""] {
        let (status, body) = page!(app, cookie, unknown);
        assert_eq!(status, 404, "{unknown:?}: {body}");
    }
    let call =
        json!({ "name": "get_exercise_figures", "arguments": { "exercise_type": "Nothing" } });
    let answer = door!(app, cookie, "tools/call", call);
    assert_eq!(answer["error"]["code"], -32004, "{answer}");
}

/// Neither the page nor the agent door shows an account anything of another's:
/// not a session, not a plan, not that the name exists.
#[actix_web::test]
async fn one_account_never_sees_another_accounts_sessions() {
    let _env = ScratchEnv::new();
    let (_db, app, admin) = signed_in_app!();
    for days in [9, 7, 5, 3] {
        log_session!(
            app,
            admin,
            days,
            vec![
                ("Squat", json!({ "notes": "Mine" }), vec![lift(100.0, 5)]),
                ("Lunge", json!({}), vec![lift(20.0, 10)])
            ]
        );
    }
    let (status, body) = call!(
        app,
        admin,
        post,
        "/api/templates",
        json!({ "name": "Legs", "exercises": [{ "exercise_type": "Squat", "settings": [] }] })
    );
    assert_eq!(status, 201, "{body}");

    let other = second_account!(app, admin);
    let mine = log_session!(
        app,
        other,
        4,
        vec![("squat", json!({}), vec![lift(40.0, 5)])]
    );

    let (status, page) = page!(app, other, "Squat");
    assert_eq!(status, 200, "{page}");
    assert_eq!(page["name"], "squat");
    assert_eq!((&page["sessions"], &page["plans"]), (&json!(1), &json!(0)));
    assert_eq!(page["best"]["weight"], 40.0);
    assert_eq!(page["history"].as_array().expect("history").len(), 1);
    assert_eq!(page["history"][0]["workout_id"], mine);

    let (status, body) = page!(app, other, "Lunge");
    assert_eq!(status, 404, "{body}");
    let (_, never) = page!(app, other, "Never logged by anyone");
    assert_eq!(body, never, "the answer does not say the name exists");

    let call = json!({ "name": "get_exercise_figures", "arguments": { "exercise_type": "Squat" } });
    let answer = door!(app, other, "tools/call", call);
    assert_eq!(answer["result"]["structuredContent"]["sessions"], 1);

    let resp = send!(
        app,
        test::TestRequest::get().uri("/api/exercises/page?name=Squat")
    );
    assert_eq!(resp.status().as_u16(), 401, "signed out");
}

/// A token without the right to read progress gets no figures, and the tool
/// is listed after every tool the door had.
#[actix_web::test]
async fn the_agent_door_lists_the_figures_and_asks_for_the_scope() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    log_session!(
        app,
        cookie,
        2,
        vec![("Squat", json!({}), vec![lift(60.0, 5)])]
    );
    let listed = door!(app, cookie, "tools/list", json!({}));
    let names: Vec<&str> = listed["result"]["tools"]
        .as_array()
        .expect("tools")
        .iter()
        .map(|tool| tool["name"].as_str().expect("name"))
        .collect();
    assert_eq!(names.last(), Some(&"get_exercise_figures"), "{names:?}");

    let (status, created) = call!(
        app,
        cookie,
        post,
        "/api/mcp/tokens",
        json!({ "name": "Sessions only", "scopes": ["workouts.read"], "expires_in_days": 30 })
    );
    assert_eq!(status, 201, "{created}");
    let resp = send!(
        app,
        test::TestRequest::post()
            .uri("/mcp")
            .insert_header((
                actix_web::http::header::AUTHORIZATION,
                format!("Bearer {}", created["token"].as_str().expect("token")),
            ))
            .set_json(json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": { "name": "get_exercise_figures", "arguments": { "exercise_type": "Squat" } }
            }))
    );
    let answer: Value = serde_json::from_slice(&test::read_body(resp).await).expect("json");
    assert_eq!(answer["error"]["code"], -32001, "{answer}");
    assert_eq!(answer["error"]["data"]["code"], "missing_scope", "{answer}");
}
