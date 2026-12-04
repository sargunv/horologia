use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use horologia_core::ApiToken;
use serde::{Deserialize, Serialize};

use crate::auth::{AuthUser, generate_api_token};
use crate::error::{AppError, AppResult};
use crate::routes::AppJson;
use crate::state::AppState;
use crate::validation::validate_non_empty;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiTokenCreateRequest {
    pub name: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatedApiTokenResponse {
    pub token: ApiToken,
    pub plaintext: String,
}

pub async fn list(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
) -> AppResult<Json<Vec<ApiToken>>> {
    let tokens = state.store.list_api_tokens(&user.id).await?;
    Ok(Json(tokens))
}

pub async fn create(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    AppJson(req): AppJson<ApiTokenCreateRequest>,
) -> AppResult<(StatusCode, Json<CreatedApiTokenResponse>)> {
    let name = req.name.trim();
    validate_non_empty("name", name)?;

    let (plaintext, prefix, token_hash) = generate_api_token();
    let token = state
        .store
        .create_api_token(&user.id, name, &prefix, &token_hash)
        .await?;

    Ok((
        StatusCode::CREATED,
        Json(CreatedApiTokenResponse { token, plaintext }),
    ))
}

pub async fn delete(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<StatusCode> {
    let deleted = state.store.delete_api_token(&id, Some(&user.id)).await?;
    if !deleted {
        return Err(AppError::not_found(format!("api_token {id}")));
    }
    Ok(StatusCode::NO_CONTENT)
}
