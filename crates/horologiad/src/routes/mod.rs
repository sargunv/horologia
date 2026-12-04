pub mod agent;
pub mod areas;
pub mod auth;
pub mod away;
pub mod events;
pub mod health;
pub mod household;
pub mod rules;
pub mod schedules;
pub mod tasks;
pub mod tokens;
pub mod users;
pub mod widget;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{FromRequest, Request};
use axum::routing::{delete, get, patch, post};
use serde::Deserialize;
use serde::de::DeserializeOwned;

use crate::error::AppError;
use crate::state::AppState;

/// JSON extractor that converts parse/content-type rejections into standard [`AppError`] JSON.
pub struct AppJson<T>(pub T);

impl<S, T> FromRequest<S> for AppJson<T>
where
    T: DeserializeOwned,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request(req: Request, state: &S) -> Result<Self, Self::Rejection> {
        let bytes = Bytes::from_request(req, state)
            .await
            .map_err(|e| AppError::bad_request("invalid_body", e.to_string()))?;
        let value = serde_json::from_slice::<T>(&bytes).map_err(|e| {
            AppError::bad_request("invalid_json", format!("Invalid JSON body: {e}"))
        })?;
        Ok(Self(value))
    }
}

/// Optional JSON extractor: accepts an empty body as `T::default()`, while rejecting malformed JSON.
pub struct OptionalJson<T>(pub T);

impl<S, T> FromRequest<S> for OptionalJson<T>
where
    T: DeserializeOwned + Default,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request(req: Request, state: &S) -> Result<Self, Self::Rejection> {
        let bytes = Bytes::from_request(req, state)
            .await
            .map_err(|e| AppError::bad_request("invalid_body", e.to_string()))?;
        if bytes.iter().all(|b| b.is_ascii_whitespace()) {
            return Ok(Self(T::default()));
        }
        let value = serde_json::from_slice::<T>(&bytes).map_err(|e| {
            AppError::bad_request("invalid_json", format!("Invalid JSON body: {e}"))
        })?;
        Ok(Self(value))
    }
}

/// Deserializes a JSON PATCH field that distinguishes omitted (`None`), `null` (`Some(None)`),
/// and a concrete value (`Some(Some(T))`).
pub fn deserialize_double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

pub async fn api_not_found() -> AppError {
    AppError::not_found("API endpoint not found")
}

/// Constructs the `/api/v1` router containing all Horologia v1 endpoints.
pub fn v1_router() -> Router<AppState> {
    Router::new()
        // System
        .route("/health", get(health::get_health))
        // Auth (public)
        .route("/auth/status", get(auth::status))
        .route("/auth/setup", post(auth::setup))
        .route("/auth/login", post(auth::login))
        .route("/auth/logout", post(auth::logout))
        .route("/auth/oidc/login", get(auth::oidc_login))
        .route("/auth/oidc/callback", get(auth::oidc_callback))
        .route(
            "/auth/oidc/mobile/exchange",
            post(auth::exchange_mobile_oidc),
        )
        // Household
        .route("/household", get(household::get).patch(household::update))
        // Users
        .route("/users", get(users::list).post(users::create))
        .route("/users/{id}", patch(users::update).delete(users::delete))
        // API Tokens
        .route("/tokens", get(tokens::list).post(tokens::create))
        .route("/tokens/{id}", delete(tokens::delete))
        // Areas
        .route("/areas", get(areas::list).post(areas::create))
        .route("/areas/{id}", patch(areas::update).delete(areas::delete))
        // Tasks
        .route("/tasks", get(tasks::list).post(tasks::create))
        .route(
            "/tasks/{id}",
            get(tasks::get).patch(tasks::update).delete(tasks::delete),
        )
        .route("/tasks/{id}/complete", post(tasks::complete))
        .route("/tasks/{id}/skip", post(tasks::skip))
        .route("/tasks/{id}/snooze", post(tasks::snooze))
        .route("/tasks/{id}/unsnooze", post(tasks::unsnooze))
        .route("/tasks/{id}/undo", post(tasks::undo))
        // Schedule Preview
        .route("/schedules/preview", post(schedules::preview))
        // History / Events
        .route("/events", get(events::list))
        // Away Periods
        .route("/away-periods", get(away::list).post(away::create))
        .route(
            "/away-periods/{id}",
            patch(away::update).delete(away::delete),
        )
        // Starlark Rules
        .route("/rules", get(rules::list).post(rules::create))
        .route("/rules/lsp", get(crate::lsp::ws_handler))
        .route("/rules/simulate", post(rules::simulate))
        .route(
            "/rules/{id}",
            get(rules::get).patch(rules::update).delete(rules::delete),
        )
        .route("/rules/{id}/revisions", get(rules::revisions))
        .route("/rules/{id}/rollback", post(rules::rollback))
        .route("/rules/{id}/runs", get(rules::runs))
        // Widget Summary
        .route("/widget", get(widget::summary))
        // Embedded AI Steward
        .route("/agent/status", get(agent::status))
        .route("/agent/models", get(agent::models))
        .route(
            "/agent/sessions",
            get(agent::list_sessions).post(agent::create_session),
        )
        .route(
            "/agent/sessions/{id}",
            get(agent::get_session)
                .patch(agent::rename_session)
                .delete(agent::delete_session),
        )
        .route("/agent/sessions/{id}/messages", post(agent::send_message))
        .route("/agent/sessions/{id}/cancel", post(agent::cancel_run))
        .route("/agent/sessions/{id}/stream", get(agent::stream_session))
        .route(
            "/agent/proposals/{id}/approve",
            post(agent::approve_proposal),
        )
        .route(
            "/agent/proposals/{id}/dismiss",
            post(agent::dismiss_proposal),
        )
        .fallback(api_not_found)
}
