use std::collections::HashMap;

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use horologia_core::{
    Ownership, RuleExecutionRecord, Schedule, SimulateTriggerKind, Task, TaskEvent, TaskEventKind,
    TaskModifiers, TaskStatusBucket, TaskWithProjection, effective_ownership, project_task,
    sort_projected_tasks,
};
use horologia_starlark::{CascadeGuard, RuleHook, RuleTriggerEvent};
use horologia_store::{NewTask, NewTaskEvent, StoreError, UpdateTask};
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
    mut task: Task,
    now: DateTime<Utc>,
) -> AppResult<TaskWithProjection> {
    let (_, tz) = state.household_with_tz().await?;
    let events = state.store.list_events_for_task(&task.id).await?;
    let away = state.store.list_away_periods().await?;
    let projection = project_task(&task, &events, &away, now, tz);
    task.ownership = effective_ownership(&task, &events);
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
            let mut task = task;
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
            task.ownership = effective_ownership(&task, task_events);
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
    let (_, tz) = state.household_with_tz().await?;
    let now = Utc::now();
    let completed_at = req.completed_at.unwrap_or(now);
    // Backdating ("done yesterday") is fine; logging a completion that hasn't
    // happened yet would let a task look satisfied before anyone did it.
    if completed_at > now + chrono::Duration::minutes(5) {
        return Err(AppError::bad_request(
            "completed_at_in_future",
            "completedAt cannot be in the future",
        ));
    }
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

    let (updated, event) = state
        .store
        .complete_or_skip_task_atomic(
            &id,
            TaskEventKind::Completed,
            Some(actor_id.clone()),
            completed_at,
            req.note,
            tz,
            None,
        )
        .await
        .map_err(|err| match err {
            StoreError::Conflict(ref msg) if msg == "already_completed" => {
                AppError::conflict("already_completed", "Task is already completed")
            }
            other => AppError::from(other),
        })?
        .ok_or_else(|| AppError::internal("Action unexpectedly skipped without idempotency key"))?;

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
    let final_task = state.store.get_task(&id).await?.unwrap_or(updated);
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
    let (_, tz) = state.household_with_tz().await?;
    let now = Utc::now();

    let (updated, event) = state
        .store
        .complete_or_skip_task_atomic(
            &id,
            TaskEventKind::Skipped,
            Some(user.id.clone()),
            now,
            req.note,
            tz,
            None,
        )
        .await
        .map_err(|err| match err {
            StoreError::Conflict(ref msg) if msg == "already_completed" => {
                AppError::conflict("already_completed", "Task is already completed")
            }
            other => AppError::from(other),
        })?
        .ok_or_else(|| AppError::internal("Action unexpectedly skipped without idempotency key"))?;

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

    let final_task = state.store.get_task(&id).await?.unwrap_or(updated);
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
    let now = Utc::now();
    let (updated, event) = state
        .store
        .snooze_task_atomic(&id, Some(user.id), req.until, now, req.note, None)
        .await?
        .ok_or_else(|| AppError::internal("Snooze unexpectedly skipped without idempotency key"))?;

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
    let now = Utc::now();
    let updated = state
        .store
        .unsnooze_task_atomic(&id, Some(user.id), now)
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
    let (task, _event) = state
        .store
        .undo_task_event_atomic(&id, &req.event_id, Utc::now())
        .await
        .map_err(|err| match err {
            StoreError::InvalidInput(ref msg) if msg == "event_task_mismatch" => {
                AppError::bad_request(
                    "event_task_mismatch",
                    "Event does not belong to the specified task",
                )
            }
            other => AppError::from(other),
        })?;

    let projected = project_single_task(&state, task, Utc::now()).await?;
    Ok(Json(projected))
}
