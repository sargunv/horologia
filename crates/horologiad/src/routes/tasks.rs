use std::collections::HashMap;

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use horologia_core::{
    Ownership, RuleExecutionRecord, Schedule, SimulateTriggerKind, Task, TaskEvent, TaskEventKind,
    TaskModifiers, TaskStatusBucket, TaskWithProjection, advance_ownership, project_task,
    sort_projected_tasks,
};
use horologia_starlark::{CascadeGuard, RuleHook, RuleTriggerEvent};
use horologia_store::{NewTask, NewTaskEvent, UpdateTask};
use serde::{Deserialize, Serialize};

use crate::auth::AuthUser;
use crate::error::{AppError, AppResult};
use crate::routes::{AppJson, OptionalJson, deserialize_double_option};
use crate::rules::execute_hook_for_all_rules;
use crate::state::AppState;
use crate::validation::{
    validate_modifiers, validate_non_empty, validate_ownership, validate_schedule,
};

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskListQuery {
    #[serde(default)]
    pub area_id: Option<String>,
    #[serde(default)]
    pub assignee_id: Option<String>,
    #[serde(default)]
    pub include_archived: Option<bool>,
    #[serde(default)]
    pub include_paused: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskCreateRequest {
    pub title: String,
    #[serde(default)]
    pub slug: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub area_id: Option<String>,
    #[serde(default)]
    pub ownership: Option<Ownership>,
    pub schedule: Schedule,
    #[serde(default)]
    pub modifiers: Option<TaskModifiers>,
    #[serde(default)]
    pub paused: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskUpdateRequest {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub slug: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub area_id: Option<Option<String>>,
    #[serde(default)]
    pub ownership: Option<Ownership>,
    #[serde(default)]
    pub schedule: Option<Schedule>,
    #[serde(default)]
    pub modifiers: Option<TaskModifiers>,
    #[serde(default)]
    pub paused: Option<bool>,
    #[serde(default)]
    pub archived: Option<bool>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompleteTaskRequest {
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub completed_at: Option<DateTime<Utc>>,
    #[serde(default)]
    pub actor_user_id: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkipTaskRequest {
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnoozeTaskRequest {
    pub until: DateTime<Utc>,
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UndoTaskEventRequest {
    pub event_id: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskActionResponse {
    pub task: TaskWithProjection,
    pub event: TaskEvent,
    pub triggered_rules: Vec<RuleExecutionRecord>,
}

async fn project_single_task(
    state: &AppState,
    task: Task,
    now: DateTime<Utc>,
) -> AppResult<TaskWithProjection> {
    let (_, tz) = state.household_with_tz().await?;
    let events = state.store.list_events_for_task(&task.id).await?;
    let away = state.store.list_away_periods().await?;
    let projection = project_task(&task, &events, &away, now, tz);
    Ok(TaskWithProjection { task, projection })
}

pub async fn list(
    _auth: AuthUser,
    State(state): State<AppState>,
    Query(query): Query<TaskListQuery>,
) -> AppResult<Json<Vec<TaskWithProjection>>> {
    let (_, tz) = state.household_with_tz().await?;
    let include_archived = query.include_archived.unwrap_or(false);
    let include_paused = query.include_paused.unwrap_or(true);

    let tasks = state.store.list_tasks(include_archived).await?;
    let events = state.store.list_all_active_events().await?;
    let away = state.store.list_away_periods().await?;
    let now = Utc::now();

    let mut events_by_task: HashMap<String, Vec<TaskEvent>> = HashMap::new();
    for ev in events {
        events_by_task
            .entry(ev.task_id.clone())
            .or_default()
            .push(ev);
    }

    let mut projected: Vec<TaskWithProjection> = tasks
        .into_iter()
        .filter_map(|task| {
            if !include_paused && task.paused {
                return None;
            }
            if let Some(ref area_id) = query.area_id
                && task.area_id.as_deref() != Some(area_id.as_str())
            {
                return None;
            }
            let task_events = events_by_task
                .get(&task.id)
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            let projection = project_task(&task, task_events, &away, now, tz);
            if !include_archived
                && projection.bucket == TaskStatusBucket::Completed
                && matches!(task.schedule, Schedule::Once { .. })
            {
                return None;
            }
            if let Some(ref assignee_id) = query.assignee_id
                && projection.effective_assignee_id.as_deref() != Some(assignee_id.as_str())
            {
                return None;
            }
            Some(TaskWithProjection { task, projection })
        })
        .collect();

    sort_projected_tasks(&mut projected);
    Ok(Json(projected))
}

pub async fn create(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    AppJson(req): AppJson<TaskCreateRequest>,
) -> AppResult<(StatusCode, Json<TaskWithProjection>)> {
    let title = req.title.trim().to_string();
    validate_non_empty("title", &title)?;
    validate_schedule(&req.schedule)?;

    let modifiers = req.modifiers.unwrap_or_default();
    validate_modifiers(&modifiers)?;

    let ownership = req.ownership.unwrap_or_default();
    validate_ownership(&ownership)?;

    let slug = req
        .slug
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let task = state
        .store
        .create_task(NewTask {
            slug,
            title,
            notes: req.notes.unwrap_or_default(),
            area_id: req.area_id,
            ownership,
            schedule: req.schedule,
            modifiers,
            paused: req.paused.unwrap_or(false),
            due_override_at: None,
        })
        .await?;

    state
        .store
        .append_task_event(NewTaskEvent {
            task_id: task.id.clone(),
            task_title: task.title.clone(),
            kind: TaskEventKind::Created,
            actor_user_id: Some(user.id),
            occurred_at: task.created_at,
            for_occurrence_date: None,
            note: None,
        })
        .await?;

    let projected = project_single_task(&state, task, Utc::now()).await?;
    Ok((StatusCode::CREATED, Json(projected)))
}

pub async fn get(
    _auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<Json<TaskWithProjection>> {
    let task = state
        .store
        .get_task(&id)
        .await?
        .ok_or_else(|| AppError::not_found(format!("task {id}")))?;
    let projected = project_single_task(&state, task, Utc::now()).await?;
    Ok(Json(projected))
}

pub async fn update(
    _auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    AppJson(req): AppJson<TaskUpdateRequest>,
) -> AppResult<Json<TaskWithProjection>> {
    let existing = state
        .store
        .get_task(&id)
        .await?
        .ok_or_else(|| AppError::not_found(format!("task {id}")))?;

    if let Some(ref title) = req.title {
        validate_non_empty("title", title)?;
    }
    if let Some(ref slug) = req.slug {
        validate_non_empty("slug", slug)?;
    }
    if let Some(ref schedule) = req.schedule {
        validate_schedule(schedule)?;
    }
    if let Some(ref modifiers) = req.modifiers {
        validate_modifiers(modifiers)?;
    }
    if let Some(ref ownership) = req.ownership {
        validate_ownership(ownership)?;
    }

    let archived_at = match req.archived {
        Some(true) => Some(Some(existing.archived_at.unwrap_or_else(Utc::now))),
        Some(false) => Some(None),
        None => None,
    };

    let updated = state
        .store
        .update_task(
            &id,
            UpdateTask {
                slug: req.slug.map(|s| s.trim().to_string()),
                title: req.title.map(|s| s.trim().to_string()),
                notes: req.notes,
                area_id: req.area_id,
                ownership: req.ownership,
                schedule: req.schedule,
                modifiers: req.modifiers,
                paused: req.paused,
                snoozed_until: None,
                due_override_at: None,
                archived_at,
            },
        )
        .await?;

    let projected = project_single_task(&state, updated, Utc::now()).await?;
    Ok(Json(projected))
}

pub async fn delete(
    _auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<StatusCode> {
    let deleted = state.store.delete_task(&id).await?;
    if !deleted {
        return Err(AppError::not_found(format!("task {id}")));
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn complete(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    OptionalJson(req): OptionalJson<CompleteTaskRequest>,
) -> AppResult<Json<TaskActionResponse>> {
    let task = state
        .store
        .get_task(&id)
        .await?
        .ok_or_else(|| AppError::not_found(format!("task {id}")))?;

    let (_, tz) = state.household_with_tz().await?;
    let completed_at = req.completed_at.unwrap_or_else(Utc::now);
    let actor_id = match req.actor_user_id {
        Some(aid) => {
            if state.store.get_user(&aid).await?.is_none() {
                return Err(AppError::bad_request(
                    "invalid_actor",
                    format!("actorUserId `{aid}` not found"),
                ));
            }
            aid
        }
        None => user.id,
    };

    let events = state.store.list_events_for_task(&task.id).await?;
    let away = state.store.list_away_periods().await?;
    let current_proj = project_task(&task, &events, &away, completed_at, tz);

    if matches!(task.schedule, Schedule::Once { .. })
        && current_proj.bucket == TaskStatusBucket::Completed
    {
        return Err(AppError::conflict(
            "already_completed",
            "Task is already completed",
        ));
    }

    let for_occurrence_date =
        if matches!(task.schedule, Schedule::Calendar { .. }) && task.due_override_at.is_none() {
            current_proj
                .open_occurrence_dates
                .first()
                .copied()
                .or(current_proj.next_due_date)
        } else {
            None
        };

    let event = state
        .store
        .append_task_event(NewTaskEvent {
            task_id: task.id.clone(),
            task_title: task.title.clone(),
            kind: TaskEventKind::Completed,
            actor_user_id: Some(actor_id.clone()),
            occurred_at: completed_at,
            for_occurrence_date,
            note: req.note,
        })
        .await?;

    let next_ownership = advance_ownership(&task.ownership, Some(&actor_id));
    let clear_override = if task.due_override_at.is_some_and(|ov| ov <= completed_at) {
        Some(None)
    } else {
        None
    };

    let updated = state
        .store
        .update_task(
            &task.id,
            UpdateTask {
                ownership: Some(next_ownership),
                snoozed_until: Some(None),
                due_override_at: clear_override,
                ..Default::default()
            },
        )
        .await?;

    let trigger = RuleTriggerEvent::from_task(
        SimulateTriggerKind::Completed,
        &updated,
        Some(actor_id),
        completed_at,
    );
    let triggered_rules = execute_hook_for_all_rules(
        &state,
        RuleHook::OnComplete,
        Some(trigger),
        &event.id,
        CascadeGuard::new(),
        completed_at,
    )
    .await?;

    // Reload task in case an enabled Starlark rule also mutated it.
    let final_task = state.store.get_task(&task.id).await?.unwrap_or(updated);
    let projected = project_single_task(&state, final_task, Utc::now()).await?;

    Ok(Json(TaskActionResponse {
        task: projected,
        event,
        triggered_rules,
    }))
}

pub async fn skip(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    OptionalJson(req): OptionalJson<SkipTaskRequest>,
) -> AppResult<Json<TaskActionResponse>> {
    let task = state
        .store
        .get_task(&id)
        .await?
        .ok_or_else(|| AppError::not_found(format!("task {id}")))?;

    let (_, tz) = state.household_with_tz().await?;
    let now = Utc::now();
    let events = state.store.list_events_for_task(&task.id).await?;
    let away = state.store.list_away_periods().await?;
    let current_proj = project_task(&task, &events, &away, now, tz);

    if matches!(task.schedule, Schedule::Once { .. })
        && current_proj.bucket == TaskStatusBucket::Completed
    {
        return Err(AppError::conflict(
            "already_completed",
            "Task is already completed",
        ));
    }

    let for_occurrence_date =
        if matches!(task.schedule, Schedule::Calendar { .. }) && task.due_override_at.is_none() {
            current_proj
                .open_occurrence_dates
                .first()
                .copied()
                .or(current_proj.next_due_date)
        } else {
            None
        };

    let event = state
        .store
        .append_task_event(NewTaskEvent {
            task_id: task.id.clone(),
            task_title: task.title.clone(),
            kind: TaskEventKind::Skipped,
            actor_user_id: Some(user.id.clone()),
            occurred_at: now,
            for_occurrence_date,
            note: req.note,
        })
        .await?;

    let clear_override = if task.due_override_at.is_some_and(|ov| ov <= now) {
        Some(None)
    } else {
        None
    };

    let updated = state
        .store
        .update_task(
            &task.id,
            UpdateTask {
                snoozed_until: Some(None),
                due_override_at: clear_override,
                ..Default::default()
            },
        )
        .await?;

    let trigger =
        RuleTriggerEvent::from_task(SimulateTriggerKind::Skipped, &updated, Some(user.id), now);
    let triggered_rules = execute_hook_for_all_rules(
        &state,
        RuleHook::OnSkip,
        Some(trigger),
        &event.id,
        CascadeGuard::new(),
        now,
    )
    .await?;

    let final_task = state.store.get_task(&task.id).await?.unwrap_or(updated);
    let projected = project_single_task(&state, final_task, Utc::now()).await?;

    Ok(Json(TaskActionResponse {
        task: projected,
        event,
        triggered_rules,
    }))
}

pub async fn snooze(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    AppJson(req): AppJson<SnoozeTaskRequest>,
) -> AppResult<Json<TaskActionResponse>> {
    let task = state
        .store
        .get_task(&id)
        .await?
        .ok_or_else(|| AppError::not_found(format!("task {id}")))?;

    let now = Utc::now();
    let updated = state
        .store
        .set_task_snooze(&task.id, Some(req.until))
        .await?;

    let event = state
        .store
        .append_task_event(NewTaskEvent {
            task_id: task.id.clone(),
            task_title: task.title.clone(),
            kind: TaskEventKind::Snoozed,
            actor_user_id: Some(user.id),
            occurred_at: now,
            for_occurrence_date: None,
            note: req.note,
        })
        .await?;

    let projected = project_single_task(&state, updated, Utc::now()).await?;
    Ok(Json(TaskActionResponse {
        task: projected,
        event,
        triggered_rules: Vec::new(),
    }))
}

pub async fn unsnooze(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<Json<TaskWithProjection>> {
    let task = state
        .store
        .get_task(&id)
        .await?
        .ok_or_else(|| AppError::not_found(format!("task {id}")))?;

    let now = Utc::now();
    let updated = state.store.set_task_snooze(&task.id, None).await?;

    state
        .store
        .append_task_event(NewTaskEvent {
            task_id: task.id.clone(),
            task_title: task.title.clone(),
            kind: TaskEventKind::Unsnoozed,
            actor_user_id: Some(user.id),
            occurred_at: now,
            for_occurrence_date: None,
            note: None,
        })
        .await?;

    let projected = project_single_task(&state, updated, Utc::now()).await?;
    Ok(Json(projected))
}

pub async fn undo(
    _auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    AppJson(req): AppJson<UndoTaskEventRequest>,
) -> AppResult<Json<TaskWithProjection>> {
    let mut task = state
        .store
        .get_task(&id)
        .await?
        .ok_or_else(|| AppError::not_found(format!("task {id}")))?;

    let event = state
        .store
        .get_task_event(&req.event_id)
        .await?
        .ok_or_else(|| AppError::not_found(format!("task_event {}", req.event_id)))?;

    if event.task_id != id {
        return Err(AppError::bad_request(
            "event_task_mismatch",
            "Event does not belong to the specified task",
        ));
    }

    state
        .store
        .undo_task_event(&req.event_id, Utc::now())
        .await?;

    if event.kind == TaskEventKind::Snoozed && task.snoozed_until.is_some() {
        task = state.store.set_task_snooze(&task.id, None).await?;
    }

    let projected = project_single_task(&state, task, Utc::now()).await?;
    Ok(Json(projected))
}
