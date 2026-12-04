use axum::Json;
use axum::extract::{Query, State};
use axum::http::header::{LOCATION, SET_COOKIE};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use horologia_core::{User, slugify};
use horologia_store::NewUser;
use serde::{Deserialize, Serialize};

use crate::auth::{
    OptionalAuthUser, clear_session_cookie, create_session_for_user, extract_session_cookie,
    hash_password, pick_accent_color, sha256_hex, verify_password,
};
use crate::error::{AppError, AppResult};
use crate::routes::AppJson;
use crate::state::AppState;
use crate::validation::{validate_non_empty, validate_timezone};

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatusResponse {
    pub authenticated: bool,
    pub setup_required: bool,
    pub oidc_enabled: bool,
    pub oidc_auto_redirect: bool,
    pub oidc_label: String,
    pub password_auth_enabled: bool,
    pub user: Option<User>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupRequest {
    pub username: String,
    pub display_name: String,
    pub password: String,
    #[serde(default)]
    pub household_name: Option<String>,
    #[serde(default)]
    pub timezone: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginRequest {
    pub username: String,
    pub password: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthSessionResponse {
    pub user: User,
}

#[derive(Debug, Deserialize)]
pub struct OidcCallbackQuery {
    pub code: Option<String>,
    pub state: Option<String>,
    pub error: Option<String>,
    pub error_description: Option<String>,
}

pub async fn status(
    State(state): State<AppState>,
    OptionalAuthUser(user): OptionalAuthUser,
) -> AppResult<Json<AuthStatusResponse>> {
    let user_count = state.store.count_users().await?;
    let oidc_enabled = state.oidc.is_some();
    Ok(Json(AuthStatusResponse {
        authenticated: user.is_some(),
        setup_required: user_count == 0 && state.password_auth_enabled && !oidc_enabled,
        oidc_enabled,
        oidc_auto_redirect: oidc_enabled && state.oidc_auto_redirect,
        oidc_label: state.oidc_label.clone(),
        password_auth_enabled: state.password_auth_enabled,
        user,
    }))
}

pub async fn setup(
    State(state): State<AppState>,
    AppJson(req): AppJson<SetupRequest>,
) -> AppResult<Response> {
    if !state.password_auth_enabled {
        return Err(AppError::forbidden(
            "password_auth_disabled",
            "Local password authentication is disabled on this server",
        ));
    }
    if state.store.count_users().await? > 0 {
        return Err(AppError::conflict(
            "setup_already_completed",
            "Household setup has already been completed",
        ));
    }

    let username = req.username.trim().to_string();
    let display_name = req.display_name.trim().to_string();
    validate_non_empty("username", &username)?;
    validate_non_empty("displayName", &display_name)?;
    validate_non_empty("password", &req.password)?;

    if let Some(ref tz) = req.timezone {
        validate_timezone(tz)?;
    }
    if let Some(ref name) = req.household_name {
        validate_non_empty("householdName", name)?;
    }

    let password = req.password;
    let password_hash = tokio::task::spawn_blocking(move || hash_password(&password))
        .await
        .map_err(|e| AppError::internal(format!("Password hashing task failed: {e}")))??;

    let user = state
        .store
        .create_user(NewUser {
            username,
            display_name,
            password_hash: Some(password_hash),
            oidc_sub: None,
            accent_color: pick_accent_color(0),
            is_admin: true,
        })
        .await?;

    if req.household_name.is_some() || req.timezone.is_some() {
        state
            .store
            .update_household_settings(
                req.household_name.as_deref().map(str::trim),
                req.timezone.as_deref().map(str::trim),
            )
            .await?;
    }

    let cookie = create_session_for_user(&state, &user.id).await?;
    Ok((
        StatusCode::OK,
        [(SET_COOKIE, cookie)],
        Json(AuthSessionResponse { user }),
    )
        .into_response())
}

pub async fn login(
    State(state): State<AppState>,
    AppJson(req): AppJson<LoginRequest>,
) -> AppResult<Response> {
    if !state.password_auth_enabled {
        return Err(AppError::forbidden(
            "password_auth_disabled",
            "Local password authentication is disabled on this server",
        ));
    }
    let username = req.username.trim();
    if username.is_empty() || req.password.is_empty() {
        return Err(AppError::unauthorized(
            "invalid_credentials",
            "Invalid username or password",
        ));
    }

    let Some(record) = state.store.get_user_by_username(username).await? else {
        return Err(AppError::unauthorized(
            "invalid_credentials",
            "Invalid username or password",
        ));
    };

    let Some(stored_hash) = record.password_hash else {
        return Err(AppError::unauthorized(
            "invalid_credentials",
            "Password login is not enabled for this user",
        ));
    };

    let password = req.password;
    let valid = tokio::task::spawn_blocking(move || verify_password(&password, &stored_hash))
        .await
        .map_err(|e| AppError::internal(format!("Password verify task failed: {e}")))?;

    if !valid {
        return Err(AppError::unauthorized(
            "invalid_credentials",
            "Invalid username or password",
        ));
    }

    let cookie = create_session_for_user(&state, &record.user.id).await?;
    Ok((
        StatusCode::OK,
        [(SET_COOKIE, cookie)],
        Json(AuthSessionResponse { user: record.user }),
    )
        .into_response())
}

pub async fn logout(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Response> {
    if let Some(session_token) = extract_session_cookie(&headers) {
        let hash = sha256_hex(&session_token);
        let _ = state.store.delete_session_by_token_hash(&hash).await;
    }

    Ok((
        StatusCode::NO_CONTENT,
        [(SET_COOKIE, clear_session_cookie(state.secure_cookies))],
    )
        .into_response())
}

pub async fn oidc_login(State(state): State<AppState>) -> AppResult<Response> {
    let Some(oidc) = &state.oidc else {
        return Err(AppError::not_implemented(
            "oidc_not_configured",
            "OIDC login is not configured on this server",
        ));
    };

    let auth_url = oidc.begin_login().await?;
    let location = HeaderValue::from_str(&auth_url)
        .map_err(|e| AppError::internal(format!("Invalid OIDC authorization URL: {e}")))?;
    Ok((StatusCode::FOUND, [(LOCATION, location)]).into_response())
}

pub async fn oidc_callback(
    State(state): State<AppState>,
    Query(query): Query<OidcCallbackQuery>,
) -> AppResult<Response> {
    let Some(oidc) = &state.oidc else {
        return Err(AppError::not_implemented(
            "oidc_not_configured",
            "OIDC login is not configured on this server",
        ));
    };

    if let Some(err) = query.error {
        let detail = query
            .error_description
            .map(|d| format!("{err}: {d}"))
            .unwrap_or(err);
        return Err(AppError::bad_request("oidc_error", detail));
    }

    let Some(code) = query.code.filter(|s| !s.trim().is_empty()) else {
        return Err(AppError::bad_request(
            "invalid_oidc_callback",
            "Missing authorization code",
        ));
    };
    let Some(csrf_state) = query.state.filter(|s| !s.trim().is_empty()) else {
        return Err(AppError::bad_request(
            "invalid_oidc_callback",
            "Missing state parameter",
        ));
    };

    let identity = oidc.finish_callback(&code, &csrf_state).await?;

    let user = if let Some(existing) = state.store.get_user_by_oidc_sub(&identity.subject).await? {
        existing.user
    } else {
        let count = state.store.count_users().await?;
        let is_admin = count == 0;
        let base_username = identity
            .preferred_username
            .as_deref()
            .map(slugify)
            .filter(|s| !s.is_empty() && s != "item")
            .unwrap_or_else(|| format!("oidc-{}", &sha256_hex(&identity.subject)[..8]));
        let username = unique_username(&state, &base_username).await?;
        let display_name = identity
            .display_name
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| username.clone());

        state
            .store
            .create_user(NewUser {
                username,
                display_name,
                password_hash: None,
                oidc_sub: Some(identity.subject),
                accent_color: pick_accent_color(count as usize),
                is_admin,
            })
            .await?
    };

    let cookie = create_session_for_user(&state, &user.id).await?;
    Ok((
        StatusCode::FOUND,
        [
            (SET_COOKIE, cookie),
            (LOCATION, HeaderValue::from_static("/")),
        ],
    )
        .into_response())
}

async fn unique_username(state: &AppState, base: &str) -> AppResult<String> {
    let mut candidate = base.to_string();
    for suffix in 2..=1000 {
        if state
            .store
            .get_user_by_username(&candidate)
            .await?
            .is_none()
        {
            return Ok(candidate);
        }
        candidate = format!("{base}-{suffix}");
    }
    Ok(format!(
        "{base}-{}",
        &sha256_hex(&uuid::Uuid::now_v7().to_string())[..8]
    ))
}
