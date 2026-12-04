use std::collections::HashMap;

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use chrono::Utc;
use horologia_core::{Area, AreaSummary, TaskEvent, TaskStatusBucket, project_task};
use horologia_store::{NewArea, UpdateArea};
use serde::Deserialize;

use crate::auth::AuthUser;
use crate::error::{AppError, AppResult};
use crate::routes::AppJson;
use crate::state::AppState;
use crate::validation::validate_non_empty;

const DEFAULT_AREA_ICON: &str = "home";
const DEFAULT_AREA_COLOR: &str = "#5C7C6B";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AreaCreateRequest {
    pub name: String,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub sort_order: Option<i32>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AreaUpdateRequest {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub sort_order: Option<i32>,
}

pub async fn list(
    _auth: AuthUser,
    State(state): State<AppState>,
) -> AppResult<Json<Vec<AreaSummary>>> {
    let (_, tz) = state.household_with_tz().await?;
    let areas = state.store.list_areas().await?;
    let tasks = state.store.list_tasks(false).await?;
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

    #[derive(Default)]
    struct AreaStats {
        task_count: i32,
        due_count: i32,
        overdue_count: i32,
        anytime_count: i32,
        scheduled_count: i32,
        max_dueness: Option<f64>,
    }

    let mut stats_by_area: HashMap<&str, AreaStats> = HashMap::new();
    for task in &tasks {
        let Some(ref area_id) = task.area_id else {
            continue;
        };
        let task_events = events_by_task
            .get(task.id.as_str())
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        let proj = project_task(task, task_events, &away, now, tz);

        if proj.bucket == TaskStatusBucket::Completed {
            continue;
        }

        let entry = stats_by_area.entry(area_id.as_str()).or_default();
        entry.task_count += 1;
        match proj.bucket {
            TaskStatusBucket::Overdue => {
                entry.overdue_count += 1;
                entry.due_count += 1;
                entry.scheduled_count += 1;
            }
            TaskStatusBucket::DueToday => {
                entry.due_count += 1;
                entry.scheduled_count += 1;
            }
            TaskStatusBucket::Anytime => {
                entry.anytime_count += 1;
            }
            _ => {
                entry.scheduled_count += 1;
            }
        }
        if let Some(d) = proj.dueness
            && d.is_finite()
        {
            entry.max_dueness = Some(entry.max_dueness.map_or(d, |cur| cur.max(d)));
        }
    }

    let summaries = areas
        .into_iter()
        .map(|area| {
            let stats = stats_by_area.remove(area.id.as_str()).unwrap_or_default();
            AreaSummary {
                area,
                task_count: stats.task_count,
                due_count: stats.due_count,
                overdue_count: stats.overdue_count,
                anytime_count: stats.anytime_count,
                scheduled_count: stats.scheduled_count,
                max_dueness: stats.max_dueness,
            }
        })
        .collect();

    Ok(Json(summaries))
}

pub async fn create(
    _auth: AuthUser,
    State(state): State<AppState>,
    AppJson(req): AppJson<AreaCreateRequest>,
) -> AppResult<(StatusCode, Json<Area>)> {
    let name = req.name.trim().to_string();
    validate_non_empty("name", &name)?;

    let area = state
        .store
        .create_area(NewArea {
            slug: None,
            name,
            icon: req
                .icon
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.trim().to_string())
                .unwrap_or_else(|| DEFAULT_AREA_ICON.to_string()),
            color: req
                .color
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.trim().to_string())
                .unwrap_or_else(|| DEFAULT_AREA_COLOR.to_string()),
            sort_order: req.sort_order.unwrap_or(0),
        })
        .await?;

    Ok((StatusCode::CREATED, Json(area)))
}

pub async fn update(
    _auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    AppJson(req): AppJson<AreaUpdateRequest>,
) -> AppResult<Json<Area>> {
    if let Some(ref name) = req.name {
        validate_non_empty("name", name)?;
    }

    let updated = state
        .store
        .update_area(
            &id,
            UpdateArea {
                slug: None,
                name: req.name.map(|s| s.trim().to_string()),
                icon: req.icon.map(|s| s.trim().to_string()),
                color: req.color.map(|s| s.trim().to_string()),
                sort_order: req.sort_order,
            },
        )
        .await?;

    Ok(Json(updated))
}

pub async fn delete(
    _auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<StatusCode> {
    let deleted = state.store.delete_area(&id).await?;
    if !deleted {
        return Err(AppError::not_found(format!("area {id}")));
    }
    Ok(StatusCode::NO_CONTENT)
}
