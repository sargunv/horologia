use axum::Json;
use axum::extract::State;
use chrono::Utc;
use horologia_core::{SchedulePreviewRequest, SchedulePreviewResponse, preview_schedule};

use crate::auth::AuthUser;
use crate::error::AppResult;
use crate::routes::AppJson;
use crate::state::AppState;
use crate::validation::{validate_date_bounds, validate_modifiers, validate_schedule};

pub async fn preview(
    _auth: AuthUser,
    State(state): State<AppState>,
    AppJson(req): AppJson<SchedulePreviewRequest>,
) -> AppResult<Json<SchedulePreviewResponse>> {
    validate_schedule(&req.schedule)?;
    validate_modifiers(&req.modifiers)?;
    if let Some(start_date) = req.start_date {
        validate_date_bounds("startDate", start_date)?;
    }
    if let Some(anchor_fallback) = req.anchor_fallback_date {
        validate_date_bounds("anchorFallbackDate", anchor_fallback)?;
    }

    let (_, tz) = state.household_with_tz().await?;
    let away = if req.include_active_away_periods.unwrap_or(true) {
        state.store.list_away_periods().await?
    } else {
        Vec::new()
    };

    let response = preview_schedule(&req, &away, Utc::now(), tz);
    Ok(Json(response))
}
