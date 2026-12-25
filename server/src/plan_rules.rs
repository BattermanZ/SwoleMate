//! The rules a plan must meet to be saved.
//!
//! `check` is the only code that decides whether a plan may be saved, for a
//! new plan and an update, through the web routes and the agent door alike. It
//! answers with every broken rule at once, each naming its rule, the exercise
//! and the field, so that an editor can mark them all.
//!
//! Two things are not held to these rules, because they record what a plan
//! was and save none: the copy of its plan a device sends with a session, and
//! a start from a stored plan (`SessionPlanRequest` in `models.rs`). A plan
//! these rules accept passes those two as well.

use crate::best_set::Measures;
use crate::models::{
    ExerciseSettingRequest, WorkoutTemplateExerciseRequest, MAX_EXERCISE_TYPE_LEN, MAX_NOTES_LEN,
    MAX_SETTINGS_PER_EXERCISE, MAX_SETTING_KEY_LEN, MAX_SETTING_VALUE_LEN, MAX_TEMPLATE_EXERCISES,
    MAX_TEMPLATE_NAME_LEN, TRACKING_FIELDS_SETTING_KEY,
};
use crate::text_length::characters;
use serde::Serialize;

/// How many messages `PlanRefused::summary` and `PlanRefused::rules` spell
/// out before they count the rest.
const SPELLED_OUT: usize = 8;

/// A rule for saving a plan. Its name and the field it is about are what a
/// client reads, and stay as they are when the wording changes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Rule {
    PlanName,
    ExerciseCount,
    ExerciseName,
    NoteLength,
    TracksRepsOrTime,
    TrackingLength,
    PerSideNeedsWeight,
    SplitNeedsPerSide,
    SettingIncomplete,
    SettingLength,
    SettingCount,
}

impl Rule {
    /// The name of the rule and the field of the request it is about.
    /// `tracking` stands for the setting that says what the exercise tracks.
    fn name_and_field(self) -> (&'static str, &'static str) {
        match self {
            Rule::PlanName => ("plan_name", "name"),
            Rule::ExerciseCount => ("exercise_count", "exercises"),
            Rule::ExerciseName => ("exercise_name", "exercise_type"),
            Rule::NoteLength => ("note_length", "notes"),
            Rule::TracksRepsOrTime => ("tracks_reps_or_time", "tracking"),
            Rule::TrackingLength => ("setting_length", "tracking"),
            Rule::PerSideNeedsWeight => ("per_side_needs_weight", "per_side_weight"),
            Rule::SplitNeedsPerSide => ("split_needs_per_side", "split_weight"),
            Rule::SettingIncomplete => ("setting_incomplete", "settings"),
            Rule::SettingLength => ("setting_length", "settings"),
            Rule::SettingCount => ("setting_count", "settings"),
        }
    }

    fn broken(self, exercise: Option<usize>, setting: Option<usize>, message: String) -> Refusal {
        let (rule, field) = self.name_and_field();
        Refusal {
            rule,
            field,
            exercise,
            setting,
            message,
        }
    }
}

/// One broken rule.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Refusal {
    /// The rule, by a name that does not change with the wording.
    pub rule: &'static str,
    /// The field of the request the rule is about.
    pub field: &'static str,
    /// The place of the exercise in the list, from 0. `null` for a rule about
    /// the plan as a whole.
    pub exercise: Option<usize>,
    /// The place of the setting in the exercise's list, from 0, for a rule
    /// about one setting.
    pub setting: Option<usize>,
    /// The rule in words, for the person.
    pub message: String,
}

/// A plan that was not saved, with every rule it breaks.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlanRefused(pub Vec<Refusal>);

impl PlanRefused {
    /// The first messages on one line, for a client that shows a single one,
    /// and how many more there are.
    pub fn summary(&self) -> String {
        self.spelled_out(
            |refusal| refusal.message.clone(),
            " ",
            |more| format!("And {more} more."),
        )
    }

    /// The first broken rules by name and place, without a word the person
    /// typed: what the server's log keeps of a refusal.
    pub fn rules(&self) -> String {
        self.spelled_out(
            |refusal| match refusal.exercise {
                Some(position) => format!("{} (exercise {})", refusal.rule, position + 1),
                None => refusal.rule.to_string(),
            },
            ", ",
            |more| format!("and {more} more"),
        )
    }

    fn spelled_out(
        &self,
        one: impl Fn(&Refusal) -> String,
        between: &str,
        rest: impl Fn(usize) -> String,
    ) -> String {
        let mut parts: Vec<String> = self.0.iter().take(SPELLED_OUT).map(one).collect();
        if self.0.len() > SPELLED_OUT {
            parts.push(rest(self.0.len() - SPELLED_OUT));
        }
        parts.join(between)
    }
}

/// Checks a plan about to be saved: the plan's name, the number of exercises,
/// then each exercise in the order of the plan.
pub fn check(name: &str, exercises: &[WorkoutTemplateExerciseRequest]) -> Result<(), PlanRefused> {
    let mut refusals = Vec::new();

    if name.trim().is_empty() {
        refusals.push(Rule::PlanName.broken(None, None, "Give the plan a name.".to_string()));
    } else if characters(name) > MAX_TEMPLATE_NAME_LEN {
        refusals.push(Rule::PlanName.broken(
            None,
            None,
            format!("The plan's name is too long: {MAX_TEMPLATE_NAME_LEN} characters at most."),
        ));
    }

    if exercises.is_empty() {
        refusals.push(Rule::ExerciseCount.broken(
            None,
            None,
            "Add at least one exercise.".to_string(),
        ));
    } else if exercises.len() > MAX_TEMPLATE_EXERCISES {
        refusals.push(Rule::ExerciseCount.broken(
            None,
            None,
            format!(
                "A plan holds {MAX_TEMPLATE_EXERCISES} exercises at most. Remove {}.",
                exercises.len() - MAX_TEMPLATE_EXERCISES
            ),
        ));
    }

    // A plan over the limit is refused already. The exercises past the limit
    // are not read, which bounds the answer: at most as many refusals as 64
    // exercises with 24 settings each can earn.
    for (position, exercise) in exercises.iter().enumerate().take(MAX_TEMPLATE_EXERCISES) {
        check_exercise(position, exercise, &mut refusals);
    }

    if refusals.is_empty() {
        Ok(())
    } else {
        Err(PlanRefused(refusals))
    }
}

fn check_exercise(
    position: usize,
    exercise: &WorkoutTemplateExerciseRequest,
    refusals: &mut Vec<Refusal>,
) {
    let numbered = format!("Exercise {}", position + 1);
    let name = exercise.exercise_type.trim();
    let name_fits = characters(&exercise.exercise_type) <= MAX_EXERCISE_TYPE_LEN;
    // How the messages call the exercise: by its name when it has one that a
    // plan may hold, by its place otherwise.
    let called = if name.is_empty() || !name_fits {
        numbered.as_str()
    } else {
        name
    };
    let mut refuse = |rule: Rule, setting, message: String| {
        refusals.push(rule.broken(Some(position), setting, message))
    };

    if name.is_empty() {
        refuse(
            Rule::ExerciseName,
            None,
            format!("{numbered} needs a name."),
        );
    } else if !name_fits {
        refuse(
            Rule::ExerciseName,
            None,
            format!(
                "{numbered}: the name is too long, {MAX_EXERCISE_TYPE_LEN} characters at most."
            ),
        );
    }

    if exercise
        .notes
        .as_ref()
        .is_some_and(|notes| characters(notes) > MAX_NOTES_LEN)
    {
        refuse(
            Rule::NoteLength,
            None,
            format!("{called}: the note is too long, {MAX_NOTES_LEN} characters at most."),
        );
    }

    let settings: &[ExerciseSettingRequest] = exercise.settings.as_deref().unwrap_or_default();
    // The first tracking setting is the one the app reads. An exercise without
    // one tracks reps and weight.
    let tracking = settings
        .iter()
        .position(|setting| setting.key == TRACKING_FIELDS_SETTING_KEY);
    let tracked = tracking.map(|at| settings[at].value.as_str());
    let named = tracked.map_or(Measures::REPS_AND_WEIGHT, Measures::named_in);
    if !named.reps && !named.time {
        refuse(
            Rule::TracksRepsOrTime,
            tracking,
            format!("{called}: track reps or time, or both."),
        );
    }
    if tracked.is_some_and(|tracked| characters(tracked) > MAX_SETTING_VALUE_LEN) {
        refuse(
            Rule::TrackingLength,
            tracking,
            format!(
                "{called}: what it tracks is too long, {MAX_SETTING_VALUE_LEN} characters at most."
            ),
        );
    }

    // "Left and right apart" with no word on "per side" means both. Only "per
    // side" said to be off contradicts it.
    let split = exercise.split();
    let per_side = exercise.per_side();
    if per_side && !named.weight {
        refuse(
            Rule::PerSideNeedsWeight,
            None,
            format!("{called}: \"Per side\" needs weight."),
        );
    }
    if split && !per_side {
        refuse(
            Rule::SplitNeedsPerSide,
            None,
            format!("{called}: \"Left and right apart\" needs \"Per side\"."),
        );
    }

    // The settings the person sees: all but the one that says what is tracked.
    let shown = settings
        .iter()
        .enumerate()
        .filter(|(at, _)| Some(*at) != tracking);
    let count = shown.clone().count();
    // Past the limit the settings are not read one by one, as for the
    // exercises.
    for (at, setting) in shown.take(MAX_SETTINGS_PER_EXERCISE) {
        if setting.key.trim().is_empty() || setting.value.trim().is_empty() {
            refuse(
                Rule::SettingIncomplete,
                Some(at),
                format!("{called}: a setting needs a name and a value. Fill it in or remove it."),
            );
        } else if characters(&setting.key) > MAX_SETTING_KEY_LEN {
            refuse(
                Rule::SettingLength,
                Some(at),
                format!(
                    "{called}: the name of a setting is too long, {MAX_SETTING_KEY_LEN} characters at most."
                ),
            );
        } else if characters(&setting.value) > MAX_SETTING_VALUE_LEN {
            refuse(
                Rule::SettingLength,
                Some(at),
                format!(
                    "{called}: the value of a setting is too long, {MAX_SETTING_VALUE_LEN} characters at most."
                ),
            );
        }
    }
    if count > MAX_SETTINGS_PER_EXERCISE {
        refuse(
            Rule::SettingCount,
            None,
            format!(
                "{called}: an exercise holds {MAX_SETTINGS_PER_EXERCISE} settings at most. Remove {}.",
                count - MAX_SETTINGS_PER_EXERCISE
            ),
        );
    }
}
