//! The list Progress opens on: `GET /api/progress/exercises`, one row per
//! exercise with its trend, and the latest new bests. And the session figures
//! Progress works out from `GET /api/workouts`, which the agent door gives too.
//!
//! A module of `tests/exercise_standing.rs`, whose scaffold it uses.

use super::*;

macro_rules! list {
    ($app:expr, $cookie:expr) => {
        read!($app, $cookie, "/api/progress/exercises")
    };
}

fn names(rows: &Value) -> Vec<&str> {
    rows.as_array()
        .expect("rows")
        .iter()
        .map(|row| row["name"].as_str().expect("name"))
        .collect()
}

fn row<'a>(list: &'a Value, name: &str) -> &'a Value {
    list["exercises"]
        .as_array()
        .expect("exercises")
        .iter()
        .find(|row| row["name"] == name)
        .unwrap_or_else(|| panic!("{name} is not listed: {list}"))
}

/// One exercise for each thing a row can say, each last done on another day.
#[actix_web::test]
async fn each_exercise_has_a_row_with_its_trend_the_latest_done_first() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();

    for (i, weight) in [80.0, 80.0, 82.5, 85.0].into_iter().enumerate() {
        let sets = vec![lift(60.0, 10), lift(weight, 8)];
        log_session!(
            app,
            cookie,
            40 - i as i64,
            vec![("leg press ", json!({}), sets)]
        );
    }
    for days in [33, 32, 31, 30] {
        log_session!(
            app,
            cookie,
            days,
            vec![("Push-up", tracking("reps"), vec![reps(12)])]
        );
    }
    for (days, seconds) in [(23, 75), (22, 60), (21, 60), (20, 45)] {
        log_session!(
            app,
            cookie,
            days,
            vec![("Plank", tracking("time"), vec![hold(seconds)])]
        );
    }
    for (days, weight) in [(11, 10.0), (10, 12.0)] {
        log_session!(
            app,
            cookie,
            days,
            vec![("Goblet squat", json!({}), vec![lift(weight, 10)])]
        );
    }
    log_session!(
        app,
        cookie,
        5,
        vec![("Dip", json!({}), vec![lift(5.0, 10)])]
    );
    // The latest spelling names the row, also from a session that has no set
    // of it, which is no session of it.
    log_session!(app, cookie, 2, vec![("Leg press", json!({}), vec![])]);
    // A running session counts for nothing yet.
    log_running_session!(
        app,
        cookie,
        1,
        vec![
            ("Dip", json!({}), vec![lift(50.0, 10)]),
            ("Never finished", json!({}), vec![lift(50.0, 10)])
        ]
    );

    let list = list!(app, cookie);
    assert_eq!(
        names(&list["exercises"]),
        ["Dip", "Goblet squat", "Plank", "Push-up", "Leg press"]
    );

    let up = row(&list, "Leg press");
    assert_eq!(up["trend"]["direction"], "up");
    assert_eq!(up["trend"]["before"]["weight"], 80.0);
    assert_eq!(up["latest"]["weight"], 85.0);
    assert_eq!(up["latest"]["reps"], 8);
    assert_eq!(up["line"], json!([0, 0, 1, 2]));
    assert_eq!((&up["sessions"], &up["compared"]), (&json!(4), &json!(4)));

    let holding = row(&list, "Push-up");
    assert_eq!(holding["trend"]["direction"], "holding");
    assert_eq!(holding["tracked"]["weight"], false);
    assert_eq!(holding["line"], json!([0, 0, 0, 0]));

    let down = row(&list, "Plank");
    assert_eq!(down["trend"]["direction"], "down");
    assert_eq!(down["trend"]["before"]["duration_seconds"], 75);
    assert_eq!(down["latest"]["duration_seconds"], 45);
    assert_eq!(down["line"], json!([2, 1, 1, 0]));

    let two = row(&list, "Goblet squat");
    assert_eq!(two["trend"], json!({ "direction": "new", "before": null }));
    assert_eq!(
        (&two["sessions"], &two["line"]),
        (&json!(2), &json!([0, 1]))
    );

    let one = row(&list, "Dip");
    assert_eq!(one["trend"]["direction"], "new");
    assert_eq!((&one["sessions"], &one["line"]), (&json!(1), &json!([0])));

    // No row holds the estimated one-rep max, and each says what the page of
    // its exercise says.
    assert!(!list.to_string().contains("one_rep_max"), "{list}");
    for listed in list["exercises"].as_array().expect("exercises") {
        let name = urlencoding::encode(listed["name"].as_str().expect("name")).into_owned();
        let page = read!(app, cookie, format!("/api/exercises/page?name={name}"));
        for figure in ["name", "sessions", "compared", "tracked", "latest", "trend"] {
            assert_eq!(listed[figure], page[figure], "{figure} of {name}");
        }
        assert_eq!(listed["last_done"], page["history"][0]["start_time"]);
    }
}

#[actix_web::test]
async fn of_two_exercises_of_one_session_the_one_done_more_often_comes_first() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    log_session!(
        app,
        cookie,
        6,
        vec![("Squat", json!({}), vec![lift(60.0, 8)])]
    );
    log_session!(
        app,
        cookie,
        3,
        vec![
            ("Curl", json!({}), vec![lift(10.0, 8)]),
            ("Squat", json!({}), vec![lift(60.0, 8)]),
            ("Bench press", json!({}), vec![lift(40.0, 8)]),
        ]
    );

    assert_eq!(
        names(&list!(app, cookie)["exercises"]),
        ["Squat", "Bench press", "Curl"]
    );
}

#[actix_web::test]
async fn the_five_latest_new_bests_are_listed_the_latest_first() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    for (days, weight, seconds) in [
        (30, 60.0, 30),
        (25, 65.0, 40),
        (20, 65.0, 50),
        (15, 62.5, 45),
        (10, 70.0, 60),
        (5, 72.5, 55),
    ] {
        log_session!(
            app,
            cookie,
            days,
            vec![
                ("Leg press", json!({}), vec![lift(weight, 8)]),
                ("Plank", tracking("time"), vec![hold(seconds)]),
            ]
        );
    }

    let list = list!(app, cookie);
    let bests = &list["new_bests"];
    let seen: Vec<(&str, &Value, &Value)> = bests
        .as_array()
        .expect("new bests")
        .iter()
        .map(|best| {
            let name = best["name"].as_str().expect("name");
            let measure = if name == "Plank" {
                "duration_seconds"
            } else {
                "weight"
            };
            (name, &best["set"][measure], &best["previous"][measure])
        })
        .collect();
    // Six in all: the oldest, of 25 days ago, is cut. That day has two, and
    // the names decide which stays.
    assert_eq!(
        seen,
        [
            ("Leg press", &json!(72.5), &json!(70.0)),
            ("Leg press", &json!(70.0), &json!(65.0)),
            ("Plank", &json!(60), &json!(50)),
            ("Plank", &json!(50), &json!(40)),
            ("Leg press", &json!(65.0), &json!(60.0)),
        ]
    );
    assert_eq!(bests[0]["start_time"], row(&list, "Plank")["last_done"]);
    assert_eq!(bests[2]["tracked"]["time"], true);
}

#[actix_web::test]
async fn an_account_sees_its_own_exercises_and_a_new_one_none() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    for (days, weight) in [(9, 60.0), (5, 65.0)] {
        log_session!(
            app,
            cookie,
            days,
            vec![("Leg press", json!({}), vec![lift(weight, 8)])]
        );
    }
    let second = second_account!(app, cookie);
    let empty = json!({ "exercises": [], "new_bests": [] });
    assert_eq!(list!(app, second), empty);

    log_session!(
        app,
        second,
        3,
        vec![("leg press", json!({}), vec![lift(20.0, 5)])]
    );
    let theirs = list!(app, second);
    assert_eq!(names(&theirs["exercises"]), ["leg press"]);
    assert_eq!(theirs["exercises"][0]["sessions"], 1);
    assert_eq!(theirs["new_bests"], json!([]));
    assert_eq!(names(&list!(app, cookie)["exercises"]), ["Leg press"]);

    let nobody = send!(app, test::TestRequest::get().uri("/api/progress/exercises"));
    assert_eq!(nobody.status(), 401);
}

#[actix_web::test]
async fn a_listed_session_says_how_many_exercises_and_sets_it_holds() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    log_session!(app, cookie, 9, Vec::<Logged>::new());
    log_session!(app, cookie, 6, vec![("Squat", json!({}), vec![])]);
    let three = vec![lift(60.0, 8), lift(60.0, 8), lift(60.0, 7)];
    let sets = vec![
        ("Squat", json!({}), three),
        ("Curl", json!({}), vec![lift(10.0, 8)]),
    ];
    log_session!(app, cookie, 3, sets);
    let second = second_account!(app, cookie);
    log_session!(app, second, 2, vec![("Squat", json!({}), vec![reps(5)])]);

    let counts = |sessions: Value| -> Vec<(i64, i64)> {
        let sessions = sessions.as_array().expect("sessions").clone();
        let count = |session: &Value, of: &str| session[of].as_i64().expect("a count");
        sessions
            .iter()
            .map(|session| {
                (
                    count(session, "exercise_count"),
                    count(session, "set_count"),
                )
            })
            .collect()
    };
    let mine = counts(read!(app, cookie, "/api/workouts"));
    assert_eq!(mine, [(2, 4), (1, 0), (0, 0)]);
    assert_eq!(counts(read!(app, second, "/api/workouts")), [(1, 1)]);
}

/// Progress works its session figures out from the listed sessions, as History
/// does. The overview of the agent door adds up the same.
#[actix_web::test]
async fn the_overview_of_the_agent_door_adds_up_the_listed_sessions() {
    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let three_sets = || {
        vec![
            ("Squat", json!({}), vec![lift(60.0, 8), lift(60.0, 7)]),
            ("Plank", tracking("time"), vec![hold(60)]),
        ]
    };
    for days in [50, 45, 40, 20, 10] {
        log_session!(app, cookie, days, three_sets());
    }
    // Left out of the count and the time, and its sets are in.
    log_running_session!(app, cookie, 1, three_sets());

    let sessions = read!(app, cookie, "/api/workouts");
    let from = Utc::now().date_naive() - Duration::days(29);
    let sum = |last: bool, of: fn(&Value) -> i64| -> i64 {
        sessions
            .as_array()
            .expect("sessions")
            .iter()
            .filter(|session| {
                let start: DateTime<Utc> = session["start_time"]
                    .as_str()
                    .expect("start")
                    .parse()
                    .expect("a time");
                (start.date_naive() >= from) == last
            })
            .map(of)
            .sum()
    };
    let count = |session: &Value| i64::from(session["counts"] == true);
    let minutes = |session: &Value| session["duration_minutes"].as_i64().unwrap_or(0);
    let sets = |session: &Value| session["set_count"].as_i64().expect("set_count");
    assert_eq!((sum(true, count), sum(false, count)), (2, 3));
    assert_eq!((sum(true, sets), sum(false, sets)), (9, 9));
    let exercises = |session: &Value| session["exercise_count"].as_i64().expect("a count");
    assert_eq!((sum(true, exercises), sum(false, exercises)), (6, 6));

    let arguments = json!({ "timezone_offset_minutes": 0 });
    let overview = door_answer!(app, cookie, "get_progress_overview", arguments);
    let last = &overview["last_30_days"];
    for (figure, of) in [
        ("workouts", count as fn(&Value) -> i64),
        ("total_training_minutes", minutes),
        ("sets", sets),
    ] {
        assert_eq!(last[figure], sum(true, of), "{figure}");
        assert_eq!(
            last["comparison"][format!("{figure}_delta")],
            sum(true, of) - sum(false, of),
            "{figure} against the 30 days before"
        );
    }
}

/// Half past midnight on the first, for someone an hour ahead of UTC, is still
/// the month before in UTC. The screens count it on the first, and so does the
/// agent door.
#[actix_web::test]
async fn the_agent_door_counts_a_session_in_the_month_it_started_in_where_it_was_logged() {
    use chrono::{Datelike, Months, NaiveTime};

    let _env = ScratchEnv::new();
    let (_db, app, cookie) = signed_in_app!();
    let last_month = Utc::now()
        .date_naive()
        .with_day(1)
        .expect("the first")
        .checked_sub_months(Months::new(1))
        .expect("last month");
    let start = last_month.and_time(NaiveTime::MIN).and_utc() - Duration::minutes(30);
    let (status, body) = call!(
        app,
        cookie,
        post,
        "/api/workouts",
        json!({ "date": start, "start_time": start, "timezone_offset_minutes": -60 })
    );
    assert_eq!(status, 201, "{body}");
    let session = body["id"].as_i64().expect("id");
    end_session!(app, cookie, session, start + Duration::minutes(20));

    let stats = door_answer!(app, cookie, "get_workout_stats", json!({}));
    let months = stats["sessions_per_month"].as_array().expect("months");
    assert_eq!(months.len(), 12);
    let counted: Vec<&Value> = months.iter().filter(|month| month["count"] != 0).collect();
    let expected = json!({ "month": last_month.format("%Y-%m").to_string(), "count": 1 });
    assert_eq!(counted, [&expected]);
}
