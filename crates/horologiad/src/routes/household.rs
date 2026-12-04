use axum::Json;
use axum::extract::State;
use horologia_core::HouseholdSettings;
use serde::Deserialize;

use crate::auth::AuthUser;
use crate::error::AppResult;
use crate::routes::AppJson;
use crate::state::AppState;
use crate::validation::{validate_non_empty, validate_timezone};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HouseholdSettingsUpdateRequest {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub timezone: Option<String>,
}

pub async fn get(
    _auth: AuthUser,
    State(state): State<AppState>,
) -> AppResult<Json<HouseholdSettings>> {
    let settings = state.store.get_household_settings().await?;
    Ok(Json(settings))
}

pub async fn update(
    _auth: AuthUser,
    State(state): State<AppState>,
    AppJson(req): AppJson<HouseholdSettingsUpdateRequest>,
) -> AppResult<Json<HouseholdSettings>> {
    if let Some(ref name) = req.name {
        validate_non_empty("name", name)?;
    }
    if let Some(ref tz) = req.timezone {
        validate_timezone(tz)?;
    }

    let updated = state
        .store
        .update_household_settings(
            req.name.as_deref().map(str::trim),
            req.timezone.as_deref().map(str::trim),
        )
        .await?;
    Ok(Json(updated))
}
