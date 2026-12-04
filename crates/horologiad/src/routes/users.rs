use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use horologia_core::User;
use horologia_store::{NewUser, StoreError, UpdateUser};
use serde::Deserialize;

use crate::auth::{AuthUser, hash_password, pick_accent_color};
use crate::error::{AppError, AppResult};
use crate::routes::{AppJson, deserialize_double_option};
use crate::state::AppState;
use crate::validation::validate_non_empty;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserCreateRequest {
    pub username: String,
    pub display_name: String,
    #[serde(default)]
    pub email: Option<String>,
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
    pub username: Option<String>,
    #[serde(default)]
    pub display_name: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub email: Option<Option<String>>,
    #[serde(default)]
    pub accent_color: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub disabled: Option<bool>,
}

pub async fn list(_auth: AuthUser, State(state): State<AppState>) -> AppResult<Json<Vec<User>>> {
    let users = state.store.list_users().await?;
    Ok(Json(users))
}

pub async fn create(
    AuthUser(actor): AuthUser,
    State(state): State<AppState>,
    AppJson(req): AppJson<UserCreateRequest>,
) -> AppResult<(StatusCode, Json<User>)> {
    if !actor.is_admin {
        return Err(AppError::forbidden(
            "admin_required",
            "Only household admins can add members",
        ));
    }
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

    let email = req
        .email
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty());

    let user = state
        .store
        .create_user(NewUser {
            username,
            display_name,
            email,
            password_hash,
            oidc_sub: None,
            accent_color,
            is_admin: req.is_admin.unwrap_or(false),
        })
        .await?;

    Ok((StatusCode::CREATED, Json(user)))
}

pub async fn update(
    AuthUser(actor): AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    AppJson(req): AppJson<UserUpdateRequest>,
) -> AppResult<Json<User>> {
    let is_self = id == actor.id;
    let wants_disabled_change = req
        .disabled
        .is_some_and(|flag| !is_self || flag != actor.disabled);
    if (!is_self || wants_disabled_change) && !actor.is_admin {
        return Err(AppError::forbidden(
            "admin_required",
            "Only household admins can manage other members",
        ));
    }
    if let Some(ref username) = req.username {
        validate_non_empty("username", username)?;
    }
    if let Some(ref name) = req.display_name {
        validate_non_empty("displayName", name)?;
    }
    if let Some(ref color) = req.accent_color {
        validate_non_empty("accentColor", color)?;
    }
    if req.disabled == Some(true) && is_self {
        return Err(AppError::bad_request(
            "cannot_disable_self",
            "You cannot disable your own account",
        ));
    }
    let disabled_update = if actor.is_admin { req.disabled } else { None };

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

    let email = req.email.map(|opt| {
        opt.map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty())
    });

    let updated = state
        .store
        .update_user_guarded(
            &id,
            UpdateUser {
                username: req.username.map(|s| s.trim().to_string()),
                display_name: req.display_name.map(|s| s.trim().to_string()),
                email,
                accent_color: req.accent_color.map(|s| s.trim().to_string()),
                password_hash,
                oidc_sub: None,
                is_admin: None,
                disabled: disabled_update,
            },
        )
        .await
        .map_err(|err| match err {
            StoreError::InvalidInput(ref msg) if msg == "cannot_disable_last_admin" => {
                AppError::bad_request(
                    "cannot_disable_last_admin",
                    "Cannot disable the last active household admin",
                )
            }
            other => AppError::from(other),
        })?;

    Ok(Json(updated))
}

pub async fn delete(
    AuthUser(actor): AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<StatusCode> {
    if !actor.is_admin {
        return Err(AppError::forbidden(
            "admin_required",
            "Only household admins can remove members",
        ));
    }
    if id == actor.id {
        return Err(AppError::bad_request(
            "cannot_delete_self",
            "You cannot delete your own account",
        ));
    }

    state
        .store
        .delete_user_guarded(&id)
        .await
        .map_err(|err| match err {
            StoreError::InvalidInput(ref msg) if msg == "cannot_delete_last_user" => {
                AppError::bad_request(
                    "cannot_delete_last_user",
                    "Cannot delete the last remaining household user",
                )
            }
            StoreError::InvalidInput(ref msg) if msg == "cannot_delete_last_admin" => {
                AppError::bad_request(
                    "cannot_delete_last_admin",
                    "Cannot delete the last active household admin",
                )
            }
            other => AppError::from(other),
        })?;
    Ok(StatusCode::NO_CONTENT)
}
