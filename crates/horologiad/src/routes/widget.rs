use std::collections::HashMap;

use axum::Json;
use axum::extract::{Query, State};
use chrono::Utc;
use horologia_core::{
    TaskEvent, TaskStatusBucket, TaskWithProjection, WidgetScope, WidgetSummary, WidgetTaskItem,
    WidgetView, project_task, sort_projected_tasks,
};
use serde::Deserialize;

use crate::auth::AuthUser;
use crate::error::AppResult;
use crate::state::AppState;

const DEFAULT_WIDGET_LIMIT: usize = 6;
const MAX_WIDGET_LIMIT: usize = 50;

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetQuery {
    #[serde(default)]
    pub scope: Option<WidgetScope>,
    #[serde(default)]
    pub view: Option<WidgetView>,
    #[serde(default)]
    pub area_id: Option<String>,
    #[serde(default)]
    pub limit: Option<i32>,
}

/// Returns a compact, pre-ranked Home Screen widget summary.
///
/// Scope semantics (matching the app's Mine / Everyone filter):
/// - `mine`: tasks whose effective assignee is the authenticated user.
/// - `household` (default when omitted): all non-archived household tasks.
///
/// View semantics (matching the app's lists; paused tasks never appear):
/// - `today` (default): overdue, due today, then coming up soon.
/// - `scheduled`: every task with a next due date, overdue first, then soonest due.
/// - `anytime`: unscheduled tasks (recurring tasks between cycles are in `scheduled`).
pub async fn summary(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    Query(query): Query<WidgetQuery>,
) -> AppResult<Json<WidgetSummary>> {
    let (_, tz) = state.household_with_tz().await?;
    let scope = query.scope.unwrap_or(WidgetScope::Household);
    let limit = query
        .limit
        .map(|l| (l.max(1) as usize).min(MAX_WIDGET_LIMIT))
        .unwrap_or(DEFAULT_WIDGET_LIMIT);

    let tasks = state.store.list_tasks(false).await?;
    let events = state.store.list_all_active_events().await?;
    let away = state.store.list_away_periods().await?;
    let areas = state.store.list_areas().await?;
    let users = state.store.list_users().await?;
    let now = Utc::now();

    let area_names: HashMap<String, String> = areas.into_iter().map(|a| (a.id, a.name)).collect();
    let user_names: HashMap<String, String> =
        users.into_iter().map(|u| (u.id, u.display_name)).collect();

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

            if scope == WidgetScope::Mine
                && projection.effective_assignee_id.as_deref() != Some(user.id.as_str())
            {
                return None;
            }

            task.ownership = horologia_core::effective_ownership(&task, task_events);
            Some(TaskWithProjection { task, projection })
        })
        .collect();

    let overdue_count = projected
        .iter()
        .filter(|t| t.projection.bucket == TaskStatusBucket::Overdue)
        .count() as i32;
    let due_today_count = projected
        .iter()
        .filter(|t| t.projection.bucket == TaskStatusBucket::DueToday)
        .count() as i32;

    let view = query.view.unwrap_or_default();
    // Paused tasks project to the `Paused` bucket with no due date, so no view matches them.
    projected.retain(|t| in_view(view, t));
    sort_projected_tasks(&mut projected);
    if view == WidgetView::Scheduled {
        // Overdue first, then by date, keeping the dueness order within each day.
        projected.sort_by_key(|t| {
            (
                t.projection.bucket != TaskStatusBucket::Overdue,
                t.projection.next_due_date,
            )
        });
    }
    let total_count = projected.len() as i32;

    let items: Vec<WidgetTaskItem> = projected
        .into_iter()
        .take(limit)
        .map(|t| {
            let area_name = t
                .task
                .area_id
                .as_deref()
                .and_then(|aid| area_names.get(aid).cloned());
            let assignee_name = t
                .projection
                .effective_assignee_id
                .as_deref()
                .and_then(|uid| user_names.get(uid).cloned());
            WidgetTaskItem {
                id: t.task.id,
                title: t.task.title,
                area_name,
                bucket: t.projection.bucket,
                dueness: t.projection.dueness,
                next_due_date: t.projection.next_due_date,
                assignee_name,
                reason: t.projection.reason,
            }
        })
        .collect();

    Ok(Json(WidgetSummary {
        generated_at: now,
        overdue_count,
        due_today_count,
        total_count,
        items,
    }))
}

fn in_view(view: WidgetView, t: &TaskWithProjection) -> bool {
    let bucket = t.projection.bucket;
    match view {
        WidgetView::Today => matches!(
            bucket,
            TaskStatusBucket::Overdue | TaskStatusBucket::DueToday | TaskStatusBucket::Upcoming
        ),
        WidgetView::Scheduled => {
            t.projection.next_due_date.is_some() && bucket != TaskStatusBucket::Completed
        }
        WidgetView::Anytime => bucket == TaskStatusBucket::Anytime,
    }
}
