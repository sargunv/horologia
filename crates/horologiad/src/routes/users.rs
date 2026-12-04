use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use horologia_core::User;
use horologia_store::{NewUser, UpdateUser};
use serde::Deserialize;

use crate::auth::{AuthUser, hash_password, pick_accent_color};
use crate::error::{AppError, AppResult};
use crate::routes::AppJson;
use crate::state::AppState;
use crate::validation::validate_non_empty;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserCreateRequest {
    pub username: String,
    pub display_name: String,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub accent_color: Option<String>,
    #[serde(default)]
    pub is_admin: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserUpdateRequest {
    #[serde(default)]
    pub display_name: Option<String>,
    #[serde(default)]
    pub accent_color: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
}

pub async fn list(_auth: AuthUser, State(state): State<AppState>) -> AppResult<Json<Vec<User>>> {
    let users = state.store.list_users().await?;
    Ok(Json(users))
}

pub async fn create(
    _auth: AuthUser,
    State(state): State<AppState>,
    AppJson(req): AppJson<UserCreateRequest>,
) -> AppResult<(StatusCode, Json<User>)> {
    let username = req.username.trim().to_string();
    let display_name = req.display_name.trim().to_string();
    validate_non_empty("username", &username)?;
    validate_non_empty("displayName", &display_name)?;

    let password_hash = match req.password {
        Some(pw) => {
            validate_non_empty("password", &pw)?;
            let hashed = tokio::task::spawn_blocking(move || hash_password(&pw))
                .await
                .map_err(|e| AppError::internal(format!("Password hashing task failed: {e}")))??;
            Some(hashed)
        }
        None => None,
    };

    let accent_color = match req.accent_color {
        Some(color) => {
            validate_non_empty("accentColor", &color)?;
            color.trim().to_string()
        }
        None => {
            let count = state.store.count_users().await?;
            pick_accent_color(count as usize)
        }
    };

    let user = state
        .store
        .create_user(NewUser {
            username,
            display_name,
            password_hash,
            oidc_sub: None,
            accent_color,
            is_admin: req.is_admin.unwrap_or(false),
        })
        .await?;

    Ok((StatusCode::CREATED, Json(user)))
}

pub async fn update(
    _auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    AppJson(req): AppJson<UserUpdateRequest>,
) -> AppResult<Json<User>> {
    if let Some(ref name) = req.display_name {
        validate_non_empty("displayName", name)?;
    }
    if let Some(ref color) = req.accent_color {
        validate_non_empty("accentColor", color)?;
    }

    let password_hash = match req.password {
        Some(pw) => {
            validate_non_empty("password", &pw)?;
            let hashed = tokio::task::spawn_blocking(move || hash_password(&pw))
                .await
                .map_err(|e| AppError::internal(format!("Password hashing task failed: {e}")))??;
            Some(Some(hashed))
        }
        None => None,
    };

    let updated = state
        .store
        .update_user(
            &id,
            UpdateUser {
                display_name: req.display_name.map(|s| s.trim().to_string()),
                accent_color: req.accent_color.map(|s| s.trim().to_string()),
                password_hash,
                oidc_sub: None,
                is_admin: None,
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
    if state.store.get_user(&id).await?.is_none() {
        return Err(AppError::not_found(format!("user {id}")));
    }

    let count = state.store.count_users().await?;
    if count <= 1 {
        return Err(AppError::bad_request(
            "cannot_delete_last_user",
            "Cannot delete the last remaining household user",
        ));
    }

    state.store.delete_user(&id).await?;
    Ok(StatusCode::NO_CONTENT)
}
