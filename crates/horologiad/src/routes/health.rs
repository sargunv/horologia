use axum::Json;
use axum::extract::State;
use serde::{Deserialize, Serialize};

use crate::error::AppResult;
use crate::state::AppState;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthResponse {
    pub status: String,
    pub version: String,
    pub timezone: String,
}

pub async fn get_health(State(state): State<AppState>) -> AppResult<Json<HealthResponse>> {
    let settings = state.store.get_household_settings().await?;
    Ok(Json(HealthResponse {
        status: "ok".to_string(),
        version: state.version.clone(),
        timezone: settings.timezone,
    }))
}
