use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use chrono::Utc;
use horologia_core::{
    RuleExecutionRecord, RuleMode, RuleRevision, RuleScript, RuleSimulateResponse,
    SimulateTriggerKind,
};
use horologia_starlark::{simulate_script, validate_script};
use horologia_store::{NewRuleScript, UpdateRuleScript};
use serde::Deserialize;

use crate::auth::AuthUser;
use crate::error::{AppError, AppResult};
use crate::routes::AppJson;
use crate::rules::build_eval_context;
use crate::state::AppState;
use crate::validation::validate_non_empty;

const DEFAULT_RULE_RUNS_LIMIT: i64 = 100;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleScriptCreateRequest {
    pub name: String,
    #[serde(default)]
    pub slug: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub mode: Option<RuleMode>,
    pub source: String,
    #[serde(default)]
    pub summary: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleScriptUpdateRequest {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub mode: Option<RuleMode>,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub summary: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleRollbackRequest {
    pub revision_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleSimulateRequest {
    pub source: String,
    #[serde(default)]
    pub days: Option<i32>,
    #[serde(default)]
    pub trigger_task_slug: Option<String>,
    #[serde(default)]
    pub trigger_kind: Option<SimulateTriggerKind>,
}

pub async fn list(
    _auth: AuthUser,
    State(state): State<AppState>,
) -> AppResult<Json<Vec<RuleScript>>> {
    let rules = state.store.list_rules().await?;
    Ok(Json(rules))
}

pub async fn create(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    AppJson(req): AppJson<RuleScriptCreateRequest>,
) -> AppResult<(StatusCode, Json<RuleScript>)> {
    let name = req.name.trim().to_string();
    validate_non_empty("name", &name)?;

    let source_to_check = req.source.clone();
    tokio::task::spawn_blocking(move || validate_script(&source_to_check))
        .await
        .map_err(|e| AppError::internal(format!("Rule validation task failed: {e}")))??;

    let slug = req
        .slug
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let (rule, _rev) = state
        .store
        .create_rule(NewRuleScript {
            slug,
            name,
            description: req.description.unwrap_or_default(),
            mode: req.mode.unwrap_or(RuleMode::Enabled),
            source: req.source,
            summary: req.summary.unwrap_or_default(),
            author_user_id: Some(user.id),
        })
        .await?;

    Ok((StatusCode::CREATED, Json(rule)))
}

pub async fn get(
    _auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<Json<RuleScript>> {
    let rule = state
        .store
        .get_rule(&id)
        .await?
        .ok_or_else(|| AppError::not_found(format!("rule_script {id}")))?;
    Ok(Json(rule))
}

pub async fn update(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    AppJson(req): AppJson<RuleScriptUpdateRequest>,
) -> AppResult<Json<RuleScript>> {
    if let Some(ref name) = req.name {
        validate_non_empty("name", name)?;
    }
    if let Some(ref source) = req.source {
        let source_to_check = source.clone();
        tokio::task::spawn_blocking(move || validate_script(&source_to_check))
            .await
            .map_err(|e| AppError::internal(format!("Rule validation task failed: {e}")))??;
    }

    let (rule, _rev) = state
        .store
        .update_rule(
            &id,
            UpdateRuleScript {
                name: req.name.map(|s| s.trim().to_string()),
                description: req.description,
                mode: req.mode,
                source: req.source,
                summary: req.summary,
                author_user_id: Some(user.id),
            },
        )
        .await?;

    Ok(Json(rule))
}

pub async fn delete(
    _auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<StatusCode> {
    let deleted = state.store.delete_rule(&id).await?;
    if !deleted {
        return Err(AppError::not_found(format!("rule_script {id}")));
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn revisions(
    _auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<Json<Vec<RuleRevision>>> {
    if state.store.get_rule(&id).await?.is_none() {
        return Err(AppError::not_found(format!("rule_script {id}")));
    }
    let revs = state.store.list_rule_revisions(&id).await?;
    Ok(Json(revs))
}

pub async fn rollback(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    AppJson(req): AppJson<RuleRollbackRequest>,
) -> AppResult<Json<RuleScript>> {
    validate_non_empty("revisionId", &req.revision_id)?;
    let (rule, _rev) = state
        .store
        .rollback_rule(&id, &req.revision_id, Some(user.id))
        .await?;
    Ok(Json(rule))
}

pub async fn runs(
    _auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<Json<Vec<RuleExecutionRecord>>> {
    if state.store.get_rule(&id).await?.is_none() {
        return Err(AppError::not_found(format!("rule_script {id}")));
    }
    let records = state
        .store
        .list_rule_executions(&id, DEFAULT_RULE_RUNS_LIMIT)
        .await?;
    Ok(Json(records))
}

pub async fn simulate(
    _auth: AuthUser,
    State(state): State<AppState>,
    AppJson(req): AppJson<RuleSimulateRequest>,
) -> AppResult<Json<RuleSimulateResponse>> {
    let (_, tz) = state.household_with_tz().await?;
    let now = Utc::now();
    let ctx = build_eval_context(&state.store, now, tz).await?;
    let days = req.days.unwrap_or(30);
    let source = req.source;
    let trigger_task_slug = req.trigger_task_slug;
    let trigger_kind = req.trigger_kind;

    let response = tokio::task::spawn_blocking(move || {
        simulate_script(
            &source,
            &ctx,
            days,
            trigger_task_slug.as_deref(),
            trigger_kind,
            tz,
        )
    })
    .await
    .map_err(|e| AppError::internal(format!("Simulation task failed: {e}")))?;

    Ok(Json(response))
}
