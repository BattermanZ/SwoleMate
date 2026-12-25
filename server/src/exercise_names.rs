//! When two names are the same exercise.
//!
//! One rule, and this is the only place of the server that states it: two
//! names are the same exercise when they differ only by capitals or by spaces
//! at the ends. Names that differ by more stay apart until someone merges them.
//! The client states the same rule in `client/src/lib/exercises/names.ts`, and
//! `exercise_names.cases.json` holds both to the same answers.
//!
//! Nothing is stored about it in what was logged. A query that needs the rows
//! of one exercise first asks which spellings the account holds for it
//! (`db/exercise_names.rs`). What belongs to the exercise itself is stored
//! under its [`key`]: its rest time (`db/rest_times.rs`).

use chrono::{DateTime, Utc};
use std::collections::HashMap;

/// What two names of the same exercise have in common. Compare keys, or call
/// [`same`]; never compare names another way.
pub fn key(name: &str) -> String {
    without_end_spaces(name).to_lowercase()
}

/// A name without the spaces at its ends. A space is what Unicode calls
/// white space, and the byte order mark that pasted text can start with: the
/// same characters as the client takes off.
pub fn without_end_spaces(name: &str) -> &str {
    name.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// Whether two names are the same exercise.
pub fn same(a: &str, b: &str) -> bool {
    key(a) == key(b)
}

/// The name an exercise shows under: of the spellings used for it, the one
/// used most recently, without the spaces at its ends. Each spelling comes
/// with the last time it was used.
pub fn shown<'a, I>(spellings: I) -> Vec<String>
where
    I: IntoIterator<Item = (&'a str, DateTime<Utc>)>,
{
    let mut latest: HashMap<String, (&str, DateTime<Utc>)> = HashMap::new();
    for (spelling, used) in spellings {
        let newest = latest.entry(key(spelling)).or_insert((spelling, used));
        if used > newest.1 {
            *newest = (spelling, used);
        }
    }
    let mut names: Vec<(String, String)> = latest
        .into_iter()
        .map(|(key, (spelling, _))| (key, without_end_spaces(spelling).to_string()))
        .collect();
    names.sort();
    names.into_iter().map(|(_, name)| name).collect()
}

/// The name each exercise shows under, for a reader that meets the spellings
/// in the order they were used: the last one met is the latest.
#[derive(Default)]
pub struct LatestSpellings(HashMap<String, String>);

impl LatestSpellings {
    /// `name` was used, after every name met so far.
    pub fn met(&mut self, name: &str) {
        self.0
            .insert(key(name), without_end_spaces(name).to_string());
    }

    /// The name `name` shows under. A name never met shows as itself.
    pub fn of(&self, name: &str) -> String {
        match self.0.get(&key(name)) {
            Some(latest) => latest.clone(),
            None => without_end_spaces(name).to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[test]
    fn the_last_spelling_met_is_the_one_shown() {
        let mut names = LatestSpellings::default();
        names.met("Bench Press");
        names.met(" bench press ");
        names.met("Plank");

        assert_eq!(names.of("BENCH PRESS"), "bench press");
        assert_eq!(names.of("Bench Press"), "bench press");
        assert_eq!(names.of("Plank"), "Plank");
        assert_eq!(names.of(" Dip "), "Dip");
    }

    #[derive(Deserialize)]
    struct Case {
        why: String,
        a: String,
        b: String,
        same: bool,
    }

    /// The cases the client's function is held to as well.
    fn cases() -> Vec<Case> {
        serde_json::from_str(include_str!("exercise_names.cases.json")).expect("the cases parse")
    }

    #[test]
    fn two_names_are_the_same_exercise_as_the_shared_cases_say() {
        let cases = cases();
        assert!(cases.iter().any(|case| case.same) && cases.iter().any(|case| !case.same));
        for case in cases {
            assert_eq!(same(&case.a, &case.b), case.same, "{}", case.why);
            assert_eq!(
                same(&case.b, &case.a),
                case.same,
                "{}, turned round",
                case.why
            );
        }
    }

    #[test]
    fn an_exercise_shows_under_the_spelling_used_most_recently() {
        let at = |day: u32| -> DateTime<Utc> {
            format!("2026-03-{day:02}T10:00:00Z")
                .parse()
                .expect("a date")
        };
        let names = shown([
            ("seated row", at(1)),
            ("Seated Row ", at(9)),
            ("SEATED ROW", at(4)),
            ("Plank", at(2)),
        ]);
        assert_eq!(names, vec!["Plank".to_string(), "Seated Row".to_string()]);
    }
}
