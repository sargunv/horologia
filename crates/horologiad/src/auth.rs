use argon2::Argon2;
use argon2::password_hash::rand_core::OsRng;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use axum::extract::FromRequestParts;
use axum::http::header::{AUTHORIZATION, COOKIE};
use axum::http::request::Parts;
use axum::http::{HeaderMap, HeaderValue};
use chrono::{Duration, Utc};
use horologia_core::User;
use rand::RngExt;
use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult};
use crate::state::AppState;

pub const SESSION_COOKIE_NAME: &str = "horologia_session";
pub const SESSION_TTL_DAYS: i64 = 30;
const SESSION_MAX_AGE_SECS: i64 = SESSION_TTL_DAYS * 24 * 60 * 60;

/// Accent palette cycled for newly created users when no accent color is supplied.
const DEFAULT_ACCENT_COLORS: [&str; 6] = [
    "#2F6F4E", "#B85D3B", "#3B6B8C", "#7A5C99", "#A67C37", "#3D7A7A",
];

pub fn pick_accent_color(user_index: usize) -> String {
    DEFAULT_ACCENT_COLORS[user_index % DEFAULT_ACCENT_COLORS.len()].to_string()
}

/// Hashes a plaintext password with Argon2id and a fresh random salt.
pub fn hash_password(password: &str) -> AppResult<String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|err| AppError::internal(format!("Failed to hash password: {err}")))
}

/// Verifies a plaintext password against a stored PHC Argon2 hash string.
pub fn verify_password(password: &str, hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

/// Computes a lowercase SHA-256 hex digest.
pub fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hex::encode(hasher.finalize())
}

/// Generates `num_bytes` cryptographically random bytes encoded as lowercase hex.
pub fn generate_random_hex(num_bytes: usize) -> String {
    let mut bytes = vec![0u8; num_bytes];
    rand::rng().fill(&mut bytes[..]);
    hex::encode(bytes)
}

/// Generates a fresh `(plaintext_token, token_hash)` pair for a browser session.
pub fn generate_session_token() -> (String, String) {
    let token = generate_random_hex(32);
    let hash = sha256_hex(&token);
    (token, hash)
}

/// Generates a fresh `(plaintext, prefix, token_hash)` tuple for a personal bearer API token.
///
/// Format: `horo_<32 random hex chars>`, prefix `horo_<first 8>`.
pub fn generate_api_token() -> (String, String, String) {
    let secret_hex = generate_random_hex(16); // 16 bytes = 32 hex chars
    let plaintext = format!("horo_{secret_hex}");
    let prefix = format!("horo_{}", &secret_hex[..8]);
    let hash = sha256_hex(&plaintext);
    (plaintext, prefix, hash)
}

/// Creates a persisted session for `user_id` and returns the raw session cookie value.
pub async fn create_session_for_user(state: &AppState, user_id: &str) -> AppResult<HeaderValue> {
    let (token, hash) = generate_session_token();
    let expires_at = Utc::now() + Duration::days(SESSION_TTL_DAYS);
    state
        .store
        .create_session(user_id, &hash, expires_at)
        .await?;
    build_session_cookie(&token, state.secure_cookies)
}

pub fn build_session_cookie(token: &str, secure: bool) -> AppResult<HeaderValue> {
    let secure_attr = if secure { "; Secure" } else { "" };
    let raw = format!(
        "{SESSION_COOKIE_NAME}={token}; HttpOnly; SameSite=Lax; Path=/; Max-Age={SESSION_MAX_AGE_SECS}{secure_attr}"
    );
    HeaderValue::from_str(&raw)
        .map_err(|err| AppError::internal(format!("Failed to build Set-Cookie header: {err}")))
}

pub fn clear_session_cookie(secure: bool) -> HeaderValue {
    if secure {
        HeaderValue::from_static(
            "horologia_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure",
        )
    } else {
        HeaderValue::from_static("horologia_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0")
    }
}

/// Extracts the `horologia_session` cookie value from HTTP request headers.
pub fn extract_session_cookie(headers: &HeaderMap) -> Option<String> {
    for header in headers.get_all(COOKIE) {
        let Ok(raw) = header.to_str() else {
            continue;
        };
        for part in raw.split(';') {
            let trimmed = part.trim();
            if let Some((name, val)) = trimmed.split_once('=')
                && name.trim() == SESSION_COOKIE_NAME
            {
                let v = val.trim();
                if !v.is_empty() {
                    return Some(v.to_string());
                }
            }
        }
    }
    None
}

/// Extracts a bearer token from the `Authorization: Bearer <token>` header.
pub fn extract_bearer_token(headers: &HeaderMap) -> Option<String> {
    let header = headers.get(AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = header.trim().split_once(' ')?;
    if !scheme.eq_ignore_ascii_case("bearer") {
        return None;
    }
    let token = token.trim();
    if token.is_empty() {
        None
    } else {
        Some(token.to_string())
    }
}

/// Resolves the authenticated user from either a Bearer API token or a session cookie.
pub async fn resolve_user(state: &AppState, headers: &HeaderMap) -> AppResult<Option<User>> {
    if let Some(bearer) = extract_bearer_token(headers) {
        let hash = sha256_hex(&bearer);
        if let Some((user, token)) = state.store.get_user_by_api_token_hash(&hash).await? {
            // Best-effort update of last_used_at.
            let _ = state
                .store
                .touch_api_token_last_used(&token.id, Utc::now())
                .await;
            return Ok(Some(user));
        }
        return Ok(None);
    }

    if let Some(session_token) = extract_session_cookie(headers) {
        let hash = sha256_hex(&session_token);
        let user = state
            .store
            .get_user_by_session_token_hash(&hash, Utc::now())
            .await?;
        return Ok(user);
    }

    Ok(None)
}

/// Axum extractor requiring an authenticated household member (Bearer token or session cookie).
#[derive(Debug, Clone)]
pub struct AuthUser(pub User);

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        match resolve_user(state, &parts.headers).await? {
            Some(user) => Ok(AuthUser(user)),
            None => Err(AppError::unauthorized(
                "unauthorized",
                "Authentication required",
            )),
        }
    }
}

/// Axum extractor returning the authenticated user if present, without failing unauthenticated calls.
#[derive(Debug, Clone)]
pub struct OptionalAuthUser(pub Option<User>);

impl FromRequestParts<AppState> for OptionalAuthUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let user = resolve_user(state, &parts.headers).await?;
        Ok(OptionalAuthUser(user))
    }
}
