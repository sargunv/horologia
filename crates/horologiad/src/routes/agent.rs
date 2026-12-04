use std::convert::Infallible;
use std::sync::Arc;
use std::time::Duration;

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::sse::{Event, KeepAlive, Sse};
use chrono::{DateTime, Utc};
use futures_util::stream::{self, Stream, StreamExt};
use horologia_agent::{
    ActiveAgentRun, AgentAutonomy, AgentRunOptions, AgentStreamEvent, ProposalAction,
    generate_session_title,
};
use horologia_store::{
    AgentMessageRecord, AgentProposalRecord, AgentSessionRecord, AgentSessionSummaryRecord,
};
use serde::{Deserialize, Serialize};
use tokio::sync::broadcast::error::RecvError;
use tracing::warn;

use crate::auth::AuthUser;
use crate::error::{AppError, AppResult};
use crate::routes::{AppJson, OptionalJson};
use crate::state::AppState;
use crate::steward::apply_proposal_action;
use crate::validation::validate_non_empty;

const DEFAULT_SESSION_TITLE: &str = "New conversation";
const MAX_SESSIONS_LIST: i64 = 100;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStatusResponse {
    pub enabled: bool,
    pub model: Option<String>,
    pub autonomy: AgentAutonomy,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentModelsResponse {
    pub default_model: Option<String>,
    pub models: Vec<String>,
    pub effort_levels: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSessionSummaryResponse {
    pub id: String,
    pub title: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub message_count: i32,
    pub pending_proposal_count: i32,
    pub running: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSessionDetailResponse {
    pub id: String,
    pub title: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub messages: Vec<AgentMessageRecord>,
    pub proposals: Vec<AgentProposalRecord>,
    pub running: bool,
    pub active_run: Option<ActiveAgentRun>,
    pub last_error: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSessionCreateRequest {
    #[serde(default)]
    pub title: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSessionRenameRequest {
    pub title: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSendMessageRequest {
    pub content: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub reasoning_effort: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSendMessageResponse {
    pub session_id: String,
    pub running: bool,
    pub user_message: AgentMessageRecord,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentCancelResponse {
    pub cancelled: bool,
}

fn summary_with_running(
    state: &AppState,
    rec: AgentSessionSummaryRecord,
) -> AgentSessionSummaryResponse {
    let running = state.agent_runs.is_running(&rec.id);
    AgentSessionSummaryResponse {
        id: rec.id,
        title: rec.title,
        created_at: rec.created_at,
        updated_at: rec.updated_at,
        message_count: rec.message_count,
        pending_proposal_count: rec.pending_proposal_count,
        running,
    }
}

fn detail_with_run(state: &AppState, rec: AgentSessionRecord) -> AgentSessionDetailResponse {
    let (running, active_run, last_error) = state.agent_runs.snapshot(&rec.id);
    AgentSessionDetailResponse {
        id: rec.id,
        title: rec.title,
        created_at: rec.created_at,
        updated_at: rec.updated_at,
        messages: rec.messages,
        proposals: rec.proposals,
        running,
        active_run,
        last_error,
    }
}

pub async fn status(
    _auth: AuthUser,
    State(state): State<AppState>,
) -> AppResult<Json<AgentStatusResponse>> {
    Ok(Json(match state.agent_config {
        Some(ref cfg) => AgentStatusResponse {
            enabled: true,
            model: Some(cfg.model.clone()),
            autonomy: cfg.autonomy,
        },
        None => AgentStatusResponse {
            enabled: false,
            model: None,
            autonomy: AgentAutonomy::Propose,
        },
    }))
}

#[derive(Debug, Deserialize)]
struct OpenAiModelsPayload {
    #[serde(default)]
    data: Vec<OpenAiModelEntry>,
}

#[derive(Debug, Deserialize)]
struct OpenAiModelEntry {
    id: String,
}

pub async fn models(
    _auth: AuthUser,
    State(state): State<AppState>,
) -> AppResult<Json<AgentModelsResponse>> {
    let effort_levels = vec!["low".to_string(), "medium".to_string(), "high".to_string()];
    let Some(ref cfg) = state.agent_config else {
        return Ok(Json(AgentModelsResponse {
            default_model: None,
            models: Vec::new(),
            effort_levels,
        }));
    };

    let url = format!("{}/models", cfg.base_url.trim_end_matches('/'));
    let mut list: Vec<String> = Vec::new();
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(4))
        .redirect(reqwest::redirect::Policy::none())
        .build();
    if let Ok(client) = client
        && let Ok(resp) = client.get(&url).bearer_auth(&cfg.api_key).send().await
        && resp.status().is_success()
        && let Ok(payload) = resp.json::<OpenAiModelsPayload>().await
    {
        list = payload
            .data
            .into_iter()
            .map(|m| m.id)
            .filter(|id| !id.trim().is_empty())
            .collect();
        list.sort();
        list.dedup();
    }

    if !list.iter().any(|m| m == &cfg.model) {
        list.insert(0, cfg.model.clone());
    }

    Ok(Json(AgentModelsResponse {
        default_model: Some(cfg.model.clone()),
        models: list,
        effort_levels,
    }))
}

pub async fn list_sessions(
    _auth: AuthUser,
    State(state): State<AppState>,
) -> AppResult<Json<Vec<AgentSessionSummaryResponse>>> {
    let rows = state.store.list_agent_sessions(MAX_SESSIONS_LIST).await?;
    let out = rows
        .into_iter()
        .map(|r| summary_with_running(&state, r))
        .collect();
    Ok(Json(out))
}

pub async fn create_session(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    OptionalJson(req): OptionalJson<AgentSessionCreateRequest>,
) -> AppResult<(StatusCode, Json<AgentSessionDetailResponse>)> {
    let title = req
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_SESSION_TITLE);
    let session = state
        .store
        .create_agent_session(title, Some(&user.id))
        .await?;
    Ok((StatusCode::CREATED, Json(detail_with_run(&state, session))))
}

pub async fn get_session(
    _auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<Json<AgentSessionDetailResponse>> {
    let session = state
        .store
        .get_agent_session(&id)
        .await?
        .ok_or_else(|| AppError::not_found(format!("agent_session {id}")))?;
    Ok(Json(detail_with_run(&state, session)))
}

pub async fn rename_session(
    _auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    AppJson(req): AppJson<AgentSessionRenameRequest>,
) -> AppResult<Json<AgentSessionSummaryResponse>> {
    let title = req.title.trim();
    validate_non_empty("title", title)?;
    let updated = state
        .store
        .rename_agent_session(&id, title)
        .await?
        .ok_or_else(|| AppError::not_found(format!("agent_session {id}")))?;
    Ok(Json(summary_with_running(&state, updated)))
}

pub async fn delete_session(
    _auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<StatusCode> {
    let lock = state.agent_runs.session_lock(&id);
    let _guard = lock.lock().await;
    state.agent_runs.abort_for_delete_locked(&id);
    let deleted = state.store.delete_agent_session(&id).await?;
    if !deleted {
        return Err(AppError::not_found(format!("agent_session {id}")));
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn send_message(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    AppJson(req): AppJson<AgentSendMessageRequest>,
) -> AppResult<(StatusCode, Json<AgentSendMessageResponse>)> {
    let cfg = state.agent_config.clone().ok_or_else(|| {
        AppError::bad_request(
            "agent_disabled",
            "Embedded AI Steward is not configured (set HOROLOGIA_AGENT_BASE_URL, HOROLOGIA_AGENT_API_KEY, and HOROLOGIA_AGENT_MODEL)",
        )
    })?;
    let prompt = req.content.trim().to_string();
    validate_non_empty("content", &prompt)?;

    let lock = state.agent_runs.session_lock(&id);
    let _guard = lock.lock().await;

    let session = state
        .store
        .get_agent_session(&id)
        .await?
        .ok_or_else(|| AppError::not_found(format!("agent_session {id}")))?;
    if state.agent_runs.is_running(&id) {
        return Err(AppError::conflict(
            "run_in_progress",
            "Steward is already responding in this conversation",
        ));
    }

    let prior_messages = session.messages;
    let should_auto_title = prior_messages.is_empty() && session.title == DEFAULT_SESSION_TITLE;

    let user_message = state
        .store
        .append_agent_message(&id, "user", &prompt, "", &[], &[])
        .await?;

    let options = AgentRunOptions {
        model: req.model,
        reasoning_effort: req.reasoning_effort,
    };

    if !state.agent_runs.start_run_locked(
        id.clone(),
        user.id,
        cfg.clone(),
        state.store.clone(),
        Arc::new(state.clone()),
        prior_messages,
        prompt.clone(),
        options,
    ) {
        return Err(AppError::conflict(
            "run_in_progress",
            "Steward is already responding in this conversation",
        ));
    }

    if should_auto_title {
        let store_title = state.store.clone();
        let sid = id.clone();
        tokio::spawn(async move {
            match generate_session_title(&cfg, &prompt).await {
                Ok(title) => {
                    let _ = store_title
                        .rename_agent_session_if_title(&sid, DEFAULT_SESSION_TITLE, &title)
                        .await;
                }
                Err(e) => {
                    warn!(session_id = %sid, error = %e, "failed to auto-title steward session");
                }
            }
        });
    }

    Ok((
        StatusCode::ACCEPTED,
        Json(AgentSendMessageResponse {
            session_id: id,
            running: true,
            user_message,
        }),
    ))
}

pub async fn cancel_run(
    _auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<Json<AgentCancelResponse>> {
    if state.store.get_agent_session(&id).await?.is_none() {
        return Err(AppError::not_found(format!("agent_session {id}")));
    }
    let cancelled = state.agent_runs.cancel_run(&id);
    Ok(Json(AgentCancelResponse { cancelled }))
}

pub async fn stream_session(
    _auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<Sse<impl Stream<Item = Result<Event, Infallible>>>> {
    if state.store.get_agent_session(&id).await?.is_none() {
        return Err(AppError::not_found(format!("agent_session {id}")));
    }

    let (snapshot, rx) = state.agent_runs.subscribe(&id);
    let initial = stream::once(async move { Ok(encode_sse_event(&snapshot)) });
    let live = stream::unfold((rx, state, id), |(mut rx, state, sid)| async move {
        match rx.recv().await {
            Ok(ev) => Some((Ok(encode_sse_event(&ev)), (rx, state, sid))),
            Err(RecvError::Lagged(_)) => {
                let (running, active_run, last_error) = state.agent_runs.snapshot(&sid);
                let snap = AgentStreamEvent::Snapshot {
                    running,
                    active_run,
                    last_error,
                };
                Some((Ok(encode_sse_event(&snap)), (rx, state, sid)))
            }
            Err(RecvError::Closed) => None,
        }
    });

    Ok(Sse::new(initial.chain(live)).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(15))
            .text("ping"),
    ))
}

pub async fn approve_proposal(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<Json<AgentProposalRecord>> {
    let claimed = state.store.claim_pending_agent_proposal(&id).await?;
    let action: ProposalAction = serde_json::from_value(claimed.action.clone()).map_err(|e| {
        AppError::bad_request(
            "invalid_proposal",
            format!("Stored proposal action is malformed: {e}"),
        )
    })?;

    match apply_proposal_action(&state, &user.id, &action).await {
        Ok(result_summary) => {
            let finalized = state
                .store
                .finalize_agent_proposal(&id, &user.id, &result_summary)
                .await?;
            Ok(Json(finalized))
        }
        Err(err) => {
            let _ = state.store.release_applying_agent_proposal(&id).await;
            Err(err)
        }
    }
}

pub async fn dismiss_proposal(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<Json<AgentProposalRecord>> {
    let dismissed = state.store.dismiss_agent_proposal(&id, &user.id).await?;
    Ok(Json(dismissed))
}

fn encode_sse_event(ev: &AgentStreamEvent) -> Event {
    let data = serde_json::to_string(ev).unwrap_or_else(|_| "{}".to_string());
    Event::default().data(data)
}
