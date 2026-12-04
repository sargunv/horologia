use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use chrono::NaiveDate;
use horologia_core::AwayPeriod;
use horologia_store::UpdateAwayPeriod;
use serde::Deserialize;

use crate::auth::AuthUser;
use crate::error::{AppError, AppResult};
use crate::routes::AppJson;
use crate::state::AppState;
use crate::validation::{validate_away_dates, validate_non_empty};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AwayPeriodCreateRequest {
    pub label: String,
    pub start_date: NaiveDate,
    pub end_date: NaiveDate,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AwayPeriodUpdateRequest {
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub start_date: Option<NaiveDate>,
    #[serde(default)]
    pub end_date: Option<NaiveDate>,
}

pub async fn list(
    _auth: AuthUser,
    State(state): State<AppState>,
) -> AppResult<Json<Vec<AwayPeriod>>> {
    let periods = state.store.list_away_periods().await?;
    Ok(Json(periods))
}

pub async fn create(
    _auth: AuthUser,
    State(state): State<AppState>,
    AppJson(req): AppJson<AwayPeriodCreateRequest>,
) -> AppResult<(StatusCode, Json<AwayPeriod>)> {
    let label = req.label.trim();
    validate_non_empty("label", label)?;
    validate_away_dates(req.start_date, req.end_date)?;

    let period = state
        .store
        .create_away_period(label, req.start_date, req.end_date)
        .await?;
    Ok((StatusCode::CREATED, Json(period)))
}

pub async fn update(
    _auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    AppJson(req): AppJson<AwayPeriodUpdateRequest>,
) -> AppResult<Json<AwayPeriod>> {
    if let Some(ref label) = req.label {
        validate_non_empty("label", label)?;
    }

    let updated = state
        .store
        .update_away_period(
            &id,
            UpdateAwayPeriod {
                label: req.label.map(|s| s.trim().to_string()),
                start_date: req.start_date,
                end_date: req.end_date,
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
    let deleted = state.store.delete_away_period(&id).await?;
    if !deleted {
        return Err(AppError::not_found(format!("away_period {id}")));
    }
    Ok(StatusCode::NO_CONTENT)
}
