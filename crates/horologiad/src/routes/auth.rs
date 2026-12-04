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
use crate::oidc::OidcIdentity;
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
            email: None,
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

    if record.user.disabled {
        return Err(AppError::forbidden(
            "account_disabled",
            "Your account has been disabled by a household admin.",
        ));
    }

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
    let user = resolve_oidc_user(&state, identity).await?;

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

/// Resolves or provisions a Horologia [`User`] from a verified [`OidcIdentity`].
///
/// Order of resolution:
/// 1. Existing user bound to `identity.subject` (reject if disabled; heal `oidc-*` placeholder username,
///    matching display_name, and null email).
/// 2. Pre-created user with `oidc_sub IS NULL` matched by email (case-insensitive) or username
///    (reject if disabled; bind `oidc_sub` and sync profile).
/// 3. First user bootstrap (`count_users() == 0`) as household admin.
/// 4. Auto-register new member when `state.oidc_auto_register` is true, else 403.
pub async fn resolve_oidc_user(state: &AppState, identity: OidcIdentity) -> AppResult<User> {
    let normalized_email = identity
        .email
        .as_deref()
        .map(|e| e.trim().to_ascii_lowercase())
        .filter(|e| !e.is_empty());

    let candidate_username =
        candidate_username_from_identity(&identity, normalized_email.as_deref());
    let candidate_display_name = identity
        .display_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    // 1. Lookup by oidc_sub
    if let Some(existing) = state.store.get_user_by_oidc_sub(&identity.subject).await? {
        if existing.user.disabled {
            return Err(AppError::forbidden(
                "account_disabled",
                "Your account has been disabled by a household admin.",
            ));
        }

        let healed_username = if is_placeholder_oidc_username(&existing.user.username) {
            match candidate_username.as_deref() {
                Some(base) => Some(unique_username(state, base).await?),
                None => None,
            }
        } else {
            None
        };

        let healed_display_name = if existing.user.display_name == existing.user.username {
            candidate_display_name
                .clone()
                .or_else(|| healed_username.clone())
                .filter(|dn| dn != &existing.user.display_name)
        } else {
            None
        };

        let backfilled_email = if existing.user.email.is_none() {
            match normalized_email.as_deref() {
                Some(em) if state.store.get_user_by_email(em).await?.is_none() => {
                    Some(em.to_string())
                }
                _ => None,
            }
        } else {
            None
        };

        if healed_username.is_some() || healed_display_name.is_some() || backfilled_email.is_some()
        {
            let linked = state
                .store
                .link_oidc_profile(
                    &existing.user.id,
                    &identity.subject,
                    healed_username.as_deref(),
                    healed_display_name.as_deref(),
                    backfilled_email.as_deref(),
                )
                .await?;
            return Ok(linked);
        }

        return Ok(existing.user);
    }

    // 2. Lookup pre-created user (oidc_sub IS NULL, passwordless) by verified email or username
    let mut precreated = None;
    if identity.email_verified
        && let Some(ref em) = normalized_email
        && let Some(rec) = state.store.get_user_by_email(em).await?
        && rec.oidc_sub.is_none()
        && rec.password_hash.is_none()
    {
        precreated = Some(rec);
    }
    if precreated.is_none() {
        let mut username_probes: Vec<String> = Vec::new();
        if let Some(raw) = identity
            .preferred_username
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            username_probes.push(raw.to_string());
        }
        if let Some(ref slugged) = candidate_username
            && !username_probes.iter().any(|u| u == slugged)
        {
            username_probes.push(slugged.clone());
        }
        for probe in username_probes {
            if let Some(rec) = state.store.get_user_by_username(&probe).await?
                && rec.oidc_sub.is_none()
                && rec.password_hash.is_none()
            {
                precreated = Some(rec);
                break;
            }
        }
    }

    if let Some(rec) = precreated {
        if rec.user.disabled {
            return Err(AppError::forbidden(
                "account_disabled",
                "Your account has been disabled by a household admin.",
            ));
        }

        let healed_display_name = if rec.user.display_name == rec.user.username {
            candidate_display_name
                .clone()
                .filter(|dn| dn != &rec.user.display_name)
        } else {
            None
        };

        let backfilled_email = if rec.user.email.is_none() {
            match normalized_email.as_deref() {
                Some(em) if state.store.get_user_by_email(em).await?.is_none() => {
                    Some(em.to_string())
                }
                _ => None,
            }
        } else {
            None
        };

        let linked = state
            .store
            .link_oidc_profile(
                &rec.user.id,
                &identity.subject,
                None,
                healed_display_name.as_deref(),
                backfilled_email.as_deref(),
            )
            .await?;
        return Ok(linked);
    }

    // 3. First user bootstrap as admin, or 4. auto-register if enabled
    let count = state.store.count_users().await?;
    let is_admin = count == 0;
    if !is_admin && !state.oidc_auto_register {
        return Err(AppError::forbidden(
            "oidc_registration_disabled",
            "Account not enabled in Horologia; ask a household admin to add you.",
        ));
    }

    let base_username = candidate_username
        .unwrap_or_else(|| format!("oidc-{}", &sha256_hex(&identity.subject)[..8]));
    let username = unique_username(state, &base_username).await?;
    let display_name = candidate_display_name.unwrap_or_else(|| username.clone());
    let email = match normalized_email.as_deref() {
        Some(em) if state.store.get_user_by_email(em).await?.is_none() => Some(em.to_string()),
        _ => None,
    };

    let created = state
        .store
        .create_user(NewUser {
            username,
            display_name,
            email,
            password_hash: None,
            oidc_sub: Some(identity.subject),
            accent_color: pick_accent_color(count as usize),
            is_admin,
        })
        .await?;

    Ok(created)
}

fn is_placeholder_oidc_username(username: &str) -> bool {
    let Some(suffix) = username.strip_prefix("oidc-") else {
        return false;
    };
    suffix.len() == 8
        && suffix
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn candidate_username_from_identity(
    identity: &OidcIdentity,
    normalized_email: Option<&str>,
) -> Option<String> {
    identity
        .preferred_username
        .as_deref()
        .or_else(|| normalized_email.and_then(|e| e.split('@').next()))
        .map(slugify)
        .filter(|s| !s.is_empty() && s != "item")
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
