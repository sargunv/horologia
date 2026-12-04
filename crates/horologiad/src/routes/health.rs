use axum::Json;
use axum::extract::State;
use serde::{Deserialize, Serialize};

use crate::error::AppResult;
use crate::state::AppState;

/// Wire-contract version advertised by `/api/v1/health`.
///
/// NOTE (v0 epoch): Breaking API changes are fine during v0 to keep the design
/// clean — do not accumulate backwards-compatibility shims yet. This handshake
/// (`API_VERSION`, `MIN_CLIENT_VERSION`, and `capabilities`) is scaffolding to
/// prepare for a future v1.0 App Store / Play Store release where self-hosted
/// servers and mobile clients update independently.
pub const API_VERSION: u32 = 1;

/// Minimum supported client version, or `None` while unenforced during v0.
pub const MIN_CLIENT_VERSION: Option<&str> = None;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthResponse {
    pub status: String,
    pub version: String,
    pub api_version: u32,
    pub min_client_version: Option<String>,
    pub capabilities: Vec<String>,
    pub timezone: String,
}

fn server_capabilities(state: &AppState) -> Vec<String> {
    let mut caps = vec![
        "away_periods".to_string(),
        "rules".to_string(),
        "widget".to_string(),
    ];
    if state.oidc.is_some() {
        caps.push("oidc_mobile".to_string());
    }
    if state.agent_config.is_some() {
        caps.push("steward".to_string());
    }
    caps
}

pub async fn get_health(State(state): State<AppState>) -> AppResult<Json<HealthResponse>> {
    let settings = state.store.get_household_settings().await?;
    Ok(Json(HealthResponse {
        status: "ok".to_string(),
        version: state.version.clone(),
        api_version: API_VERSION,
        min_client_version: MIN_CLIENT_VERSION.map(str::to_string),
        capabilities: server_capabilities(&state),
        timezone: settings.timezone,
    }))
}
