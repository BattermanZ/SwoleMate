//! Keep old names usable by devices that have not seen a change yet.
use super::{activity, Database};
use crate::{
    errors::AppError,
    exercise_names::{key, without_end_spaces},
    models::MAX_EXERCISE_TYPE_LEN,
    text_length::characters,
};
use chrono::{DateTime, Utc};
use sqlx::{Sqlite, Transaction};
use std::collections::{BTreeMap, HashSet};

pub(super) async fn current(
    tx: &mut Transaction<'_, Sqlite>,
    user: i64,
    name: &str,
) -> Result<String, AppError> {
    Ok(
        sqlx::query_scalar("SELECT target FROM exercise_aliases WHERE user_id=? AND old_key=?")
            .bind(user)
            .bind(key(name))
            .fetch_optional(&mut **tx)
            .await?
            .unwrap_or_else(|| name.to_owned()),
    )
}

#[derive(serde::Serialize, Default)]
pub struct Entry {
    pub(crate) name: String,
    sessions: usize,
    plans: usize,
    last: Option<DateTime<Utc>>,
    #[serde(skip)]
    workouts: HashSet<i64>,
    #[serde(skip)]
    templates: HashSet<i64>,
    tracking: Vec<crate::best_set::Measures>,
}
impl Entry {
    fn track(&mut self, setting: Option<String>) {
        if let Some(measures) = setting
            .as_deref()
            .and_then(crate::best_set::Measures::of_setting)
        {
            if !self.tracking.contains(&measures) {
                self.tracking.push(measures);
            }
        }
    }
}
type Directory = BTreeMap<String, Entry>;

async fn directory(tx: &mut Transaction<'_, Sqlite>, user: i64) -> Result<Directory, AppError> {
    let mut list = Directory::new();
    type Usage = (String, i64, DateTime<Utc>, DateTime<Utc>, Option<String>);
    let rows: Vec<Usage> = sqlx::query_as(
        "SELECT e.exercise_type,e.workout_id,e.start_time,w.start_time,s.setting_value
         FROM exercises e JOIN workouts w ON w.id=e.workout_id
         LEFT JOIN exercise_settings s ON s.exercise_id=e.id AND s.user_id=e.user_id AND s.setting_key=?
         WHERE e.user_id=? AND w.user_id=?")
        .bind(crate::models::TRACKING_FIELDS_SETTING_KEY).bind(user).bind(user).fetch_all(&mut **tx).await?;
    for name in crate::exercise_names::shown(rows.iter().map(|r| (r.0.as_str(), r.2))) {
        let k = key(&name);
        list.entry(k).or_default().name = name;
    }
    for (name, id, _, start, tracking) in rows {
        let item = list.entry(key(&name)).or_default();
        item.track(tracking);
        item.last = item.last.max(Some(start));
        item.workouts.insert(id);
        item.sessions = item.workouts.len();
    }
    let rows: Vec<(String,i64,Option<String>)> = sqlx::query_as(
        "SELECT e.exercise_type,e.template_id,s.setting_value FROM workout_template_exercises e
         LEFT JOIN workout_template_exercise_settings s ON s.template_exercise_id=e.id AND s.setting_key=?
         WHERE e.user_id=?",
    ).bind(crate::models::TRACKING_FIELDS_SETTING_KEY)
    .bind(user)
    .fetch_all(&mut **tx)
    .await?;
    for (name, id, tracking) in rows {
        let item = list.entry(key(&name)).or_default();
        if item.name.is_empty() {
            item.name = without_end_spaces(&name).to_owned();
        }
        item.track(tracking);
        item.templates.insert(id);
        item.plans = item.templates.len();
    }
    Ok(list)
}

#[derive(serde::Deserialize)]
pub struct Change {
    from: String,
    to: String,
    sessions: Option<usize>,
    plans: Option<usize>,
    joining: Option<usize>,
}

impl Database {
    pub async fn directory(&self, user: i64) -> Result<Vec<Entry>, AppError> {
        let mut tx = self.pool().await.begin().await?;
        Ok(directory(&mut tx, user).await?.into_values().collect())
    }

    pub async fn change_name(
        &self,
        user: i64,
        request: &Change,
        merge: bool,
    ) -> Result<Entry, AppError> {
        let from = without_end_spaces(&request.from);
        let to = without_end_spaces(&request.to);
        for name in [from, to] {
            if name.is_empty() || characters(name) > MAX_EXERCISE_TYPE_LEN {
                return Err(AppError::BadRequest(format!(
                    "Use 1 to {MAX_EXERCISE_TYPE_LEN} characters."
                )));
            }
        }
        let old = key(from);
        let new = key(to);
        let mut tx = self.pool().await.begin_with(activity::WRITING).await?;
        let mut list = directory(&mut tx, user).await?;
        let missing = || AppError::NotFound("Exercise not found".into());
        let source = list.remove(&old).ok_or_else(missing)?;
        let target = list.get(&new);
        let name = if merge {
            target.ok_or_else(missing)?.name.as_str()
        } else {
            if target.is_some() {
                return Err(AppError::Conflict("This exercise already exists.".into()));
            }
            to
        };
        if request.sessions.is_some_and(|n| n != source.sessions)
            || request.plans.is_some_and(|n| n != source.plans)
            || request
                .joining
                .is_some_and(|n| Some(n) != target.map(|t| t.sessions))
        {
            return Err(AppError::Conflict(
                "The exercises changed. Reload and check the totals.".into(),
            ));
        }
        let reserved: Option<String> = sqlx::query_scalar(
            "SELECT target_key FROM exercise_aliases WHERE user_id=? AND old_key=?",
        )
        .bind(user)
        .bind(&new)
        .fetch_optional(&mut *tx)
        .await?;
        if reserved.is_some_and(|k| k != old && k != new) {
            return Err(AppError::Conflict(
                "Another exercise still uses this old name for offline updates.".into(),
            ));
        }
        super::plan_save::rename_lines(&mut tx, user, &source.templates, &old, name).await?;
        let source_names = Self::spellings_on(&mut tx, user, from).await?;
        let kept_names = Self::spellings_on(&mut tx, user, name).await?;
        sqlx::query(
            "UPDATE exercises SET exercise_type=? WHERE user_id=? AND exercise_type IN
            (SELECT value FROM json_each(?) UNION SELECT value FROM json_each(?))",
        )
        .bind(name)
        .bind(user)
        .bind(source_names)
        .bind(kept_names)
        .execute(&mut *tx)
        .await?;
        let names: Vec<String> = sqlx::query_scalar(
            "SELECT DISTINCT exercise_type FROM workout_plan_exercises WHERE user_id=?",
        )
        .bind(user)
        .fetch_all(&mut *tx)
        .await?;
        for spelling in names {
            if key(&spelling) == old {
                sqlx::query("UPDATE workout_plan_exercises SET exercise_type=? WHERE user_id=? AND exercise_type=?")
                    .bind(name).bind(user).bind(spelling).execute(&mut *tx).await?;
            }
        }
        if old != new {
            if merge {
                sqlx::query("DELETE FROM exercise_rest_times WHERE user_id=? AND exercise_key=?")
                    .bind(user)
                    .bind(&old)
                    .execute(&mut *tx)
                    .await?;
            } else {
                sqlx::query("UPDATE OR REPLACE exercise_rest_times SET exercise_key=? WHERE user_id=? AND exercise_key=?").bind(&new).bind(user).bind(&old).execute(&mut *tx).await?;
            }
        }
        sqlx::query("UPDATE exercise_aliases SET target_key=?,target=?,merged=merged OR ? WHERE user_id=? AND target_key=?").bind(&new).bind(name).bind(merge).bind(user).bind(&old).execute(&mut *tx).await?;
        for alias in [&old, &new] {
            sqlx::query("INSERT OR REPLACE INTO exercise_aliases(user_id,old_key,target_key,target,merged) VALUES(?,?,?,?,?)").bind(user).bind(alias).bind(&new).bind(name).bind(merge && alias==&old).execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(source)
    }
}
