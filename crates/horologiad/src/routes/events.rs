use axum::Json;
use axum::extract::{Query, State};
use horologia_core::TaskEvent;
use horologia_store::TaskEventFilter;
use serde::Deserialize;

use crate::auth::AuthUser;
use crate::error::AppResult;
use crate::state::AppState;

const DEFAULT_EVENTS_LIMIT: i64 = 100;
const MAX_EVENTS_LIMIT: i64 = 500;

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventsListQuery {
    #[serde(default)]
    pub task_id: Option<String>,
    #[serde(default)]
    pub user_id: Option<String>,
    #[serde(default)]
    pub limit: Option<i32>,
}

pub async fn list(
    _auth: AuthUser,
    State(state): State<AppState>,
    Query(query): Query<EventsListQuery>,
) -> AppResult<Json<Vec<TaskEvent>>> {
    let limit = query
        .limit
        .map(|l| i64::from(l).clamp(1, MAX_EVENTS_LIMIT))
        .unwrap_or(DEFAULT_EVENTS_LIMIT);

    let events = state
        .store
        .list_task_events(TaskEventFilter {
            task_id: query.task_id,
            user_id: query.user_id,
            include_undone: false,
            limit: Some(limit),
        })
        .await?;

    Ok(Json(events))
}
