use axum::Json;
use axum::extract::{Query, State};
use axum::http::header::{LOCATION, SET_COOKIE};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use horologia_core::{User, slugify};
use horologia_store::{NewUser, StoreError};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::auth::{
    OptionalAuthUser, build_oidc_state_cookie, clear_oidc_state_cookie, clear_session_cookie,
    create_session_for_user, extract_bearer_token, extract_oidc_state_cookie,
    extract_session_cookie, generate_api_token, hash_password, pick_accent_color, sha256_hex,
    verify_password, verify_trusted_origin,
};
use crate::error::{AppError, AppResult};
use crate::oidc::{MobileOidcHandoff, OidcIdentity};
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

#[derive(Debug, Default, Deserialize)]
pub struct OidcLoginQuery {
    pub redirect_uri: Option<String>,
    pub code_challenge: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct OidcCallbackQuery {
    pub code: Option<String>,
    pub state: Option<String>,
    pub error: Option<String>,
    pub error_description: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileOidcExchangeRequest {
    pub code: String,
    pub code_verifier: String,
    #[serde(default)]
    pub device_name: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileOidcExchangeResponse {
    pub token: String,
    pub token_id: String,
    pub user: User,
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
    if state.oidc.is_some() {
        return Err(AppError::forbidden(
            "oidc_bootstrap_required",
            "Initial setup must complete through OIDC on this server",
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
        .create_first_user(NewUser {
            username,
            display_name,
            email: None,
            password_hash: Some(password_hash),
            oidc_sub: None,
            accent_color: pick_accent_color(0),
            is_admin: true,
        })
        .await
        .map_err(|err| match err {
            StoreError::Conflict(ref msg) if msg == "setup_already_completed" => {
                AppError::conflict(
                    "setup_already_completed",
                    "Household setup has already been completed",
                )
            }
            other => AppError::from(other),
        })?;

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
    verify_trusted_origin(&state, &headers, false)?;
    if let Some(bearer) = extract_bearer_token(&headers) {
        let hash = sha256_hex(&bearer);
        if let Ok(Some((user, token))) = state.store.get_user_by_api_token_hash(&hash).await {
            let _ = state
                .store
                .delete_api_token(&token.id, Some(&user.id))
                .await;
        }
    }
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

fn oidc_binding_cookie_secure(state: &AppState, redirect_url: &str) -> bool {
    state.secure_cookies
        || redirect_url
            .trim()
            .to_ascii_lowercase()
            .starts_with("https://")
}

fn is_valid_pkce_param(raw: &str) -> bool {
    (43..=128).contains(&raw.len())
        && raw
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~'))
}

fn validate_mobile_redirect_uri(state: &AppState, raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    if trimmed == "horologia://auth/callback" {
        return Ok(trimmed.to_string());
    }
    if !state.secure_cookies
        && trimmed.starts_with("exp://")
        && trimmed.ends_with("/--/auth/callback")
        && !trimmed.contains(['?', '#', ' ', '\r', '\n'])
    {
        return Ok(trimmed.to_string());
    }
    Err(AppError::bad_request(
        "invalid_redirect_uri",
        "Unsupported mobile redirect_uri (expected horologia://auth/callback)",
    ))
}

pub async fn oidc_login(
    State(state): State<AppState>,
    Query(query): Query<OidcLoginQuery>,
) -> AppResult<Response> {
    let Some(oidc) = &state.oidc else {
        return Err(AppError::not_implemented(
            "oidc_not_configured",
            "OIDC login is not configured on this server",
        ));
    };

    let mobile_handoff = match (query.redirect_uri, query.code_challenge) {
        (None, None) => None,
        (Some(redirect_raw), Some(challenge_raw)) => {
            let redirect_uri = validate_mobile_redirect_uri(&state, &redirect_raw)?;
            let code_challenge = challenge_raw.trim().to_string();
            if !is_valid_pkce_param(&code_challenge) {
                return Err(AppError::bad_request(
                    "invalid_pkce",
                    "Invalid PKCE code_challenge",
                ));
            }
            Some(MobileOidcHandoff {
                redirect_uri,
                code_challenge,
            })
        }
        _ => {
            return Err(AppError::bad_request(
                "invalid_mobile_oidc",
                "Both redirect_uri and code_challenge are required for mobile OIDC login",
            ));
        }
    };

    let (auth_url, binding_token) = oidc.begin_login(mobile_handoff).await?;
    let location = HeaderValue::from_str(&auth_url)
        .map_err(|e| AppError::internal(format!("Invalid OIDC authorization URL: {e}")))?;
    let secure_binding = oidc_binding_cookie_secure(&state, oidc.redirect_url());
    let state_cookie = build_oidc_state_cookie(&binding_token, secure_binding)?;
    Ok((
        StatusCode::FOUND,
        [(LOCATION, location), (SET_COOKIE, state_cookie)],
    )
        .into_response())
}

pub async fn oidc_callback(
    State(state): State<AppState>,
    headers: HeaderMap,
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
    let secure_binding = oidc_binding_cookie_secure(&state, oidc.redirect_url());
    let Some(binding_token) = extract_oidc_state_cookie(&headers, secure_binding) else {
        return Err(AppError::bad_request(
            "invalid_oidc_state",
            "Missing OIDC login binding cookie; restart sign-in from this browser",
        ));
    };

    let (identity, mobile_handoff) = oidc
        .finish_callback(&code, &csrf_state, &binding_token)
        .await?;
    let user = resolve_oidc_user(&state, identity).await?;
    let clear_binding = clear_oidc_state_cookie(secure_binding);

    if let Some(handoff) = mobile_handoff {
        let mobile_code = state.issue_mobile_auth_code(user.id, handoff.code_challenge);
        let redirect_target = format!("{}?code={mobile_code}", handoff.redirect_uri);
        let location = HeaderValue::from_str(&redirect_target)
            .map_err(|e| AppError::internal(format!("Invalid mobile redirect URI: {e}")))?;
        let mut resp_headers = HeaderMap::new();
        resp_headers.append(SET_COOKIE, clear_binding);
        resp_headers.insert(LOCATION, location);
        return Ok((StatusCode::FOUND, resp_headers).into_response());
    }

    let session_cookie = create_session_for_user(&state, &user.id).await?;
    let mut resp_headers = HeaderMap::new();
    resp_headers.append(SET_COOKIE, session_cookie);
    resp_headers.append(SET_COOKIE, clear_binding);
    resp_headers.insert(LOCATION, HeaderValue::from_static("/"));
    Ok((StatusCode::FOUND, resp_headers).into_response())
}

pub async fn exchange_mobile_oidc(
    State(state): State<AppState>,
    AppJson(req): AppJson<MobileOidcExchangeRequest>,
) -> AppResult<Json<MobileOidcExchangeResponse>> {
    let code = req.code.trim();
    let verifier = req.code_verifier.trim();
    if code.is_empty() || !is_valid_pkce_param(verifier) {
        return Err(AppError::bad_request(
            "invalid_mobile_code",
            "Invalid authorization code or PKCE verifier",
        ));
    }

    let Some(pending) = state.take_mobile_auth_code(code) else {
        return Err(AppError::unauthorized(
            "invalid_mobile_code",
            "Authorization code is invalid or has expired",
        ));
    };

    let expected_challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    if expected_challenge != pending.code_challenge {
        return Err(AppError::unauthorized(
            "invalid_pkce",
            "PKCE verification failed",
        ));
    }

    let Some(user) = state.store.get_user(&pending.user_id).await? else {
        return Err(AppError::unauthorized(
            "user_not_found",
            "User account no longer exists",
        ));
    };
    if user.disabled {
        return Err(AppError::forbidden(
            "account_disabled",
            "Your account has been disabled by a household admin.",
        ));
    }

    let raw_name = req
        .device_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Mobile app");
    let token_name: String = raw_name.chars().take(64).collect();
    let (plaintext, prefix, token_hash) = generate_api_token();
    let token_record = state
        .store
        .create_api_token(&user.id, &token_name, &prefix, &token_hash)
        .await?;

    Ok(Json(MobileOidcExchangeResponse {
        token: plaintext,
        token_id: token_record.id,
        user,
    }))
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

    // 2. Lookup pre-created user (oidc_sub IS NULL, passwordless) by exact verified email,
    // atomically re-verifying eligibility and email equality during the binding UPDATE.
    if identity.email_verified
        && let Some(ref em) = normalized_email
        && let Some(rec) = state.store.get_user_by_email(em).await?
        && rec.oidc_sub.is_none()
        && rec.password_hash.is_none()
    {
        if rec.user.disabled {
            return Err(AppError::forbidden(
                "account_disabled",
                "Your account has been disabled by a household admin.",
            ));
        }

        if let Some(linked) = state
            .store
            .link_precreated_oidc_user(
                &rec.user.id,
                em,
                &identity.subject,
                candidate_display_name.as_deref(),
            )
            .await?
        {
            return Ok(linked);
        }
    }

    // 3. Atomic first-user bootstrap as admin, or 4. auto-register if enabled
    let count = state.store.count_users().await?;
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
        .create_oidc_user_atomic(
            NewUser {
                username,
                display_name,
                email,
                password_hash: None,
                oidc_sub: Some(identity.subject),
                accent_color: pick_accent_color(count as usize),
                is_admin: false,
            },
            state.oidc_auto_register,
        )
        .await?
        .ok_or_else(|| {
            AppError::forbidden(
                "oidc_registration_disabled",
                "Account not enabled in Horologia; ask a household admin to add you.",
            )
        })?;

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
