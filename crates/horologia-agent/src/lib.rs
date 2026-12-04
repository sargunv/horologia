//! Embedded AI Steward harness for Horologia using `rig-agent` / `rig-core`.

use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use anyhow::Result;
use chrono::{DateTime, NaiveDate, Utc};
use futures_util::StreamExt;
use horologia_core::{
    Ownership, RuleMode, Schedule, SchedulePreviewRequest, SchedulePreviewResponse,
    SimulateTriggerKind, TaskModifiers,
};
use horologia_store::{
    AgentMessagePart, AgentMessageRecord, AgentProposalRecord, AgentToolCallRecord, ToolPartStatus,
};
use rig_agent::AgentBuilder;
use rig_agent::agent::MultiTurnStreamItem;
use rig_core::message::Message;
use rig_core::providers::openai::OpenAIConfig;
use rig_core::streaming::{Item, StreamEvent};
use rig_core::tool::{Tool, ToolContext, ToolExecutionError};
use schemars::{JsonSchema, schema_for};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use tokio::sync::Mutex;

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum AgentAutonomy {
    /// Validate, simulate, and create a reviewable proposal card; wait for user approval before mutating.
    #[default]
    Propose,
    /// Validate, simulate, and apply immediately, recording an applied receipt card.
    Direct,
}

#[derive(Debug, Clone)]
pub struct AgentConfig {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub title_model: Option<String>,
    pub autonomy: AgentAutonomy,
    pub max_turns: usize,
}

#[derive(Debug, Clone, Default)]
pub struct AgentRunOptions {
    pub model: Option<String>,
    pub reasoning_effort: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActiveToolStatus {
    Running,
    Ok,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveToolCall {
    pub id: String,
    pub tool: String,
    pub arguments: Value,
    pub status: ActiveToolStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveAgentRun {
    pub session_id: String,
    pub started_at: DateTime<Utc>,
    pub thinking: String,
    pub text: String,
    pub tool_calls: Vec<ActiveToolCall>,
    pub parts: Vec<AgentMessagePart>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AgentStreamEvent {
    #[serde(rename_all = "camelCase")]
    Snapshot {
        running: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        active_run: Option<ActiveAgentRun>,
        #[serde(skip_serializing_if = "Option::is_none")]
        last_error: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    RunStarted {
        session_id: String,
        started_at: DateTime<Utc>,
    },
    ThinkingDelta {
        text: String,
    },
    ToolCallStarted {
        id: String,
        tool: String,
        arguments: Value,
    },
    ToolCallFinished {
        id: String,
        tool: String,
        ok: bool,
        result: String,
    },
    ProposalCreated {
        proposal: AgentProposalRecord,
    },
    TextDelta {
        text: String,
    },
    RunCompleted {
        message: AgentMessageRecord,
    },
    RunFailed {
        error: String,
    },
    RunCancelled,
}

#[derive(Debug, Clone)]
pub struct AgentTurnOutput {
    pub reply: String,
    pub thinking: String,
    pub tool_calls: Vec<AgentToolCallRecord>,
    pub parts: Vec<AgentMessagePart>,
}

/// Strongly typed household mutation proposed (or directly applied) by the Steward.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ProposalAction {
    #[serde(rename_all = "camelCase")]
    CreateTask {
        title: String,
        #[serde(default)]
        notes: String,
        #[serde(default)]
        area_id: Option<String>,
        #[serde(default)]
        ownership: Ownership,
        schedule: Schedule,
        #[serde(default)]
        modifiers: TaskModifiers,
        #[serde(default)]
        paused: bool,
    },
    #[serde(rename_all = "camelCase")]
    BulkUpdateTasks { patches: Vec<TaskPatchItem> },
    #[serde(rename_all = "camelCase")]
    CreateAwayPeriod {
        label: String,
        start_date: NaiveDate,
        end_date: NaiveDate,
    },
    #[serde(rename_all = "camelCase")]
    CreateRule {
        name: String,
        #[serde(default)]
        description: String,
        mode: RuleMode,
        source: String,
    },
    #[serde(rename_all = "camelCase")]
    UpdateRule {
        rule_id: String,
        rule_name: String,
        #[serde(default)]
        description: Option<String>,
        #[serde(default)]
        mode: Option<RuleMode>,
        #[serde(default)]
        source: Option<String>,
        summary: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskPatchItem {
    pub task_id: String,
    pub task_title: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub area_id: Option<Option<String>>,
    #[serde(default)]
    pub ownership: Option<Ownership>,
    #[serde(default)]
    pub schedule: Option<Schedule>,
    #[serde(default)]
    pub modifiers: Option<TaskModifiers>,
    #[serde(default)]
    pub paused: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
pub struct ListTasksArgs {
    /// Optional area name, slug, or ID filter.
    pub area: Option<String>,
    /// Optional bucket filter (e.g. "overdue", "due_today", "upcoming", "scheduled", "anytime", "fresh", "snoozed", "paused", "dormant_season").
    pub bucket: Option<String>,
    /// Optional case-insensitive title/notes substring filter.
    pub search: Option<String>,
    /// Include archived tasks (default false).
    pub include_archived: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
pub struct ListEventsArgs {
    /// Optional task slug, ID, or title substring filter.
    pub task: Option<String>,
    /// Maximum number of events to return (default 25, max 100).
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
pub struct SimulateRuleArgs {
    /// Full Starlark rule source code to validate and simulate.
    pub source: String,
    /// Number of days to simulate (default 60, max 90).
    pub days: Option<i32>,
    /// Optional initial synthetic trigger ("completed", "skipped", "overdue", or "day_tick").
    pub trigger_kind: Option<String>,
    /// Optional task slug or ID for the initial synthetic trigger.
    pub trigger_task: Option<String>,
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
pub struct ProposeCreateTaskArgs {
    /// Human-readable task title.
    pub title: String,
    /// Optional task notes.
    pub notes: Option<String>,
    /// Optional area name, slug, or ID.
    pub area: Option<String>,
    /// Optional Ownership object (e.g. {"kind":"unassigned"}, {"kind":"fixed","userId":"..."}, {"kind":"rotating","userIds":[...],"nextIndex":0}).
    #[schemars(with = "Option<Ownership>")]
    pub ownership: Option<Value>,
    /// Schedule object matching Horologia's Schedule schema.
    #[schemars(with = "Schedule")]
    pub schedule: Value,
    /// Optional TaskModifiers object (preferredDays, season, leadDays, leadDueness, awayBehavior).
    #[schemars(with = "Option<TaskModifiers>")]
    pub modifiers: Option<Value>,
    /// Optional paused flag (default false).
    pub paused: Option<bool>,
    /// Concise human-readable summary of why this task is being created.
    pub summary: Option<String>,
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
pub struct TaskUpdateSpec {
    /// Target task slug or ID.
    pub task: String,
    /// Optional new title.
    pub title: Option<String>,
    /// Optional new notes.
    pub notes: Option<String>,
    /// Optional new area name, slug, ID, or empty string to clear area.
    pub area: Option<String>,
    /// Optional new Ownership object.
    #[schemars(with = "Option<Ownership>")]
    pub ownership: Option<Value>,
    /// Optional new Schedule object.
    #[schemars(with = "Option<Schedule>")]
    pub schedule: Option<Value>,
    /// Optional new TaskModifiers object (replaces task modifiers; omit to leave unchanged).
    #[schemars(with = "Option<TaskModifiers>")]
    pub modifiers: Option<Value>,
    /// Optional paused flag.
    pub paused: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
pub struct ProposeUpdateTasksArgs {
    /// Short title for this change (e.g. "Set Apr–Oct season on 4 yard tasks").
    pub title: String,
    /// Concise summary explaining what changes and why.
    pub summary: String,
    /// One or more task updates to apply together.
    pub updates: Vec<TaskUpdateSpec>,
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
pub struct ProposeAwayPeriodArgs {
    /// Descriptive label (e.g. "Holiday trip").
    pub label: String,
    /// Inclusive start date in YYYY-MM-DD.
    pub start_date: String,
    /// Inclusive end date in YYYY-MM-DD.
    pub end_date: String,
    /// Optional concise explanation.
    pub summary: Option<String>,
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
pub struct ProposeRuleArgs {
    /// Existing rule ID or slug when editing an existing rule; omit to create a new rule.
    pub rule_id: Option<String>,
    /// Human-readable rule name.
    pub name: String,
    /// Optional short description of the rule.
    pub description: Option<String>,
    /// Desired rule mode ("enabled", "shadow", or "disabled"; default "enabled").
    pub mode: Option<String>,
    /// Full Starlark source code.
    pub source: String,
    /// Concise summary of what the rule does (also used as revision summary).
    pub summary: String,
    /// Optional initial synthetic trigger kind for the 60-day simulation ("completed", "skipped", "overdue", or "day_tick").
    pub simulate_trigger_kind: Option<String>,
    /// Optional task slug/ID for the initial synthetic trigger in the 60-day simulation.
    pub simulate_trigger_task: Option<String>,
}

#[derive(Debug, Deserialize, JsonSchema)]
struct EmptyArgs {}

#[derive(Debug, Deserialize, JsonSchema)]
struct PreviewScheduleArgs {
    /// Schedule object matching Horologia's Schedule schema.
    #[schemars(with = "Schedule")]
    schedule: Value,
    /// Optional TaskModifiers object.
    #[schemars(with = "Option<TaskModifiers>")]
    modifiers: Option<Value>,
    /// Number of upcoming occurrences to preview (default 5, max 20).
    count: Option<i32>,
    /// Optional start date in YYYY-MM-DD.
    start_date: Option<String>,
}

/// Parses a structured JSON argument that may arrive either as a JSON object or
/// as a JSON-encoded string from an LLM tool call.
pub fn parse_json_or_string<T: DeserializeOwned>(value: Value) -> std::result::Result<T, String> {
    match value {
        Value::String(s) => serde_json::from_str::<T>(s.trim()).map_err(|e| e.to_string()),
        other => serde_json::from_value::<T>(other).map_err(|e| e.to_string()),
    }
}

/// Parses an optional structured JSON argument, treating `None`, `null`, or empty string as `None`.
pub fn parse_optional_json_or_string<T: DeserializeOwned>(
    value: Option<Value>,
) -> std::result::Result<Option<T>, String> {
    match value {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if s.trim().is_empty() => Ok(None),
        Some(other) => parse_json_or_string(other).map(Some),
    }
}

/// In-process Horologia backend operations exposed to the embedded `rig-agent` tools.
pub trait StewardBackend: Send + Sync + 'static {
    fn get_household_overview(&self) -> BoxFuture<'_, Result<Value>>;
    fn list_tasks(&self, args: ListTasksArgs) -> BoxFuture<'_, Result<Value>>;
    fn list_task_events(&self, args: ListEventsArgs) -> BoxFuture<'_, Result<Value>>;
    fn list_rules(&self) -> BoxFuture<'_, Result<Value>>;
    fn preview_schedule(
        &self,
        req: SchedulePreviewRequest,
    ) -> BoxFuture<'_, Result<SchedulePreviewResponse>>;
    fn simulate_rule(
        &self,
        source: String,
        days: i32,
        trigger_kind: Option<SimulateTriggerKind>,
        trigger_task: Option<String>,
    ) -> BoxFuture<'_, Result<Value>>;

    fn propose_create_task(
        &self,
        session_id: String,
        actor_user_id: String,
        autonomy: AgentAutonomy,
        args: ProposeCreateTaskArgs,
    ) -> BoxFuture<'_, Result<AgentProposalRecord>>;

    fn propose_update_tasks(
        &self,
        session_id: String,
        actor_user_id: String,
        autonomy: AgentAutonomy,
        args: ProposeUpdateTasksArgs,
    ) -> BoxFuture<'_, Result<AgentProposalRecord>>;

    fn propose_away_period(
        &self,
        session_id: String,
        actor_user_id: String,
        autonomy: AgentAutonomy,
        args: ProposeAwayPeriodArgs,
    ) -> BoxFuture<'_, Result<AgentProposalRecord>>;

    fn propose_rule(
        &self,
        session_id: String,
        actor_user_id: String,
        autonomy: AgentAutonomy,
        args: ProposeRuleArgs,
    ) -> BoxFuture<'_, Result<AgentProposalRecord>>;
}

fn tool_err_invalid(msg: impl Into<String>) -> ToolExecutionError {
    ToolExecutionError::invalid_args(msg)
}

fn tool_err_other(msg: impl Into<String>) -> ToolExecutionError {
    ToolExecutionError::other(msg)
}

fn truncate_str(s: &str, max_bytes: usize) -> String {
    if s.len() <= max_bytes {
        return s.to_string();
    }
    let mut end = max_bytes;
    while !s.is_char_boundary(end) && end > 0 {
        end -= 1;
    }
    format!("{}...(truncated)", &s[..end])
}

fn schema_json<T: JsonSchema>() -> Value {
    serde_json::to_value(schema_for!(T)).unwrap_or_else(|_| json!({}))
}

type ProposalHook = Arc<dyn Fn(AgentProposalRecord) + Send + Sync>;

#[derive(Clone)]
struct ToolRecorder {
    calls: Arc<Mutex<Vec<AgentToolCallRecord>>>,
    on_proposal: ProposalHook,
}

impl ToolRecorder {
    fn new(on_proposal: ProposalHook) -> Self {
        Self {
            calls: Arc::new(Mutex::new(Vec::new())),
            on_proposal,
        }
    }

    async fn record(
        &self,
        tool: &str,
        arguments: Value,
        result: &std::result::Result<String, ToolExecutionError>,
    ) {
        let (ok, text) = match result {
            Ok(s) => (true, truncate_str(s, 3000)),
            Err(e) => (false, truncate_str(&e.to_string(), 1200)),
        };
        self.calls.lock().await.push(AgentToolCallRecord {
            tool: tool.to_string(),
            arguments,
            result: text,
            ok,
        });
    }

    fn emit_proposal(&self, proposal: AgentProposalRecord) {
        (self.on_proposal)(proposal);
    }

    async fn take(&self) -> Vec<AgentToolCallRecord> {
        self.calls.lock().await.clone()
    }
}

// ---------------------------------------------------------------------------
// Read Tools
// ---------------------------------------------------------------------------

struct GetHouseholdOverviewTool {
    backend: Arc<dyn StewardBackend>,
    rec: ToolRecorder,
}

impl Tool for GetHouseholdOverviewTool {
    const NAME: &'static str = "get_household_overview";
    type Args = EmptyArgs;
    type Output = String;
    type Error = ToolExecutionError;

    fn description(&self) -> String {
        "Read household name, timezone, current local date/time, members (ids, usernames, names), areas with task counts, and away periods."
            .to_string()
    }
    fn parameters(&self) -> Value {
        schema_json::<Self::Args>()
    }
    async fn call(
        &self,
        _ctx: &mut ToolContext,
        _args: Self::Args,
    ) -> Result<String, ToolExecutionError> {
        let out = self
            .backend
            .get_household_overview()
            .await
            .and_then(|v| Ok(serde_json::to_string_pretty(&v)?))
            .map_err(|e| ToolExecutionError::invalid_args(e.to_string()));
        self.rec.record(Self::NAME, json!({}), &out).await;
        out
    }
}

struct ListTasksTool {
    backend: Arc<dyn StewardBackend>,
    rec: ToolRecorder,
}

impl Tool for ListTasksTool {
    const NAME: &'static str = "list_tasks";
    type Args = ListTasksArgs;
    type Output = String;
    type Error = ToolExecutionError;

    fn description(&self) -> String {
        "List tasks with live schedule projections (slug, area, schedule, modifiers, bucket, dueness, nextDueDate, effectiveAssigneeId, lastCompletedAt)."
            .to_string()
    }
    fn parameters(&self) -> Value {
        schema_json::<Self::Args>()
    }
    async fn call(
        &self,
        _ctx: &mut ToolContext,
        args: Self::Args,
    ) -> Result<String, ToolExecutionError> {
        let arg_val = json!({
            "area": args.area,
            "bucket": args.bucket,
            "search": args.search,
            "include_archived": args.include_archived,
        });
        let out = self
            .backend
            .list_tasks(args)
            .await
            .and_then(|v| Ok(serde_json::to_string_pretty(&v)?))
            .map_err(|e| ToolExecutionError::invalid_args(e.to_string()));
        self.rec.record(Self::NAME, arg_val, &out).await;
        out
    }
}

struct ListTaskEventsTool {
    backend: Arc<dyn StewardBackend>,
    rec: ToolRecorder,
}

impl Tool for ListTaskEventsTool {
    const NAME: &'static str = "list_task_events";
    type Args = ListEventsArgs;
    type Output = String;
    type Error = ToolExecutionError;

    fn description(&self) -> String {
        "List recent task completion, skip, snooze, and rule events (optionally filtered to one task) to answer 'when did we last...?' questions."
            .to_string()
    }
    fn parameters(&self) -> Value {
        schema_json::<Self::Args>()
    }
    async fn call(
        &self,
        _ctx: &mut ToolContext,
        args: Self::Args,
    ) -> Result<String, ToolExecutionError> {
        let arg_val = json!({
            "task": args.task,
            "limit": args.limit,
        });
        let out = self
            .backend
            .list_task_events(args)
            .await
            .and_then(|v| Ok(serde_json::to_string_pretty(&v)?))
            .map_err(|e| ToolExecutionError::invalid_args(e.to_string()));
        self.rec.record(Self::NAME, arg_val, &out).await;
        out
    }
}

struct ListRulesTool {
    backend: Arc<dyn StewardBackend>,
    rec: ToolRecorder,
}

impl Tool for ListRulesTool {
    const NAME: &'static str = "list_rules";
    type Args = EmptyArgs;
    type Output = String;
    type Error = ToolExecutionError;

    fn description(&self) -> String {
        "List all Starlark automation rules with their id, slug, name, mode, source code, and recent execution records."
            .to_string()
    }
    fn parameters(&self) -> Value {
        schema_json::<Self::Args>()
    }
    async fn call(
        &self,
        _ctx: &mut ToolContext,
        _args: Self::Args,
    ) -> Result<String, ToolExecutionError> {
        let out = self
            .backend
            .list_rules()
            .await
            .and_then(|v| Ok(serde_json::to_string_pretty(&v)?))
            .map_err(|e| ToolExecutionError::invalid_args(e.to_string()));
        self.rec.record(Self::NAME, json!({}), &out).await;
        out
    }
}

struct PreviewScheduleTool {
    backend: Arc<dyn StewardBackend>,
    rec: ToolRecorder,
}

impl Tool for PreviewScheduleTool {
    const NAME: &'static str = "preview_schedule";
    type Args = PreviewScheduleArgs;
    type Output = String;
    type Error = ToolExecutionError;

    fn description(&self) -> String {
        "Preview upcoming dates and late/missed behavior for a candidate Schedule + TaskModifiers using Horologia's pure Rust recurrence kernel."
            .to_string()
    }
    fn parameters(&self) -> Value {
        schema_json::<Self::Args>()
    }
    async fn call(
        &self,
        _ctx: &mut ToolContext,
        args: Self::Args,
    ) -> std::result::Result<String, ToolExecutionError> {
        let arg_val = json!({
            "schedule": args.schedule,
            "modifiers": args.modifiers,
            "count": args.count,
            "start_date": args.start_date,
        });
        let out = async {
            let schedule: Schedule = parse_json_or_string(args.schedule)
                .map_err(|e| tool_err_invalid(format!("invalid schedule JSON: {e}")))?;
            let modifiers: TaskModifiers = parse_optional_json_or_string(args.modifiers)
                .map_err(|e| tool_err_invalid(format!("invalid modifiers JSON: {e}")))?
                .unwrap_or_default();
            let start_date = match args.start_date.as_deref().map(str::trim) {
                Some(raw) if !raw.is_empty() => {
                    Some(NaiveDate::parse_from_str(raw, "%Y-%m-%d").map_err(|e| {
                        tool_err_invalid(format!("invalid start_date `{raw}`: {e}"))
                    })?)
                }
                _ => None,
            };
            let req = SchedulePreviewRequest {
                schedule,
                modifiers,
                count: Some(args.count.unwrap_or(5).clamp(1, 20)),
                start_date,
                anchor_fallback_date: None,
                simulate_late_days: Some(3),
                simulate_miss_count: Some(2),
                include_active_away_periods: Some(true),
            };
            let resp = self
                .backend
                .preview_schedule(req)
                .await
                .map_err(|e| tool_err_invalid(e.to_string()))?;
            serde_json::to_string_pretty(&resp).map_err(|e| tool_err_other(e.to_string()))
        }
        .await;
        self.rec.record(Self::NAME, arg_val, &out).await;
        out
    }
}

struct SimulateRuleTool {
    backend: Arc<dyn StewardBackend>,
    rec: ToolRecorder,
}

impl Tool for SimulateRuleTool {
    const NAME: &'static str = "simulate_rule";
    type Args = SimulateRuleArgs;
    type Output = String;
    type Error = ToolExecutionError;

    fn description(&self) -> String {
        "Validate and dry-run a Starlark rule against live household state for up to 90 days without mutating any data."
            .to_string()
    }
    fn parameters(&self) -> Value {
        schema_json::<Self::Args>()
    }
    async fn call(
        &self,
        _ctx: &mut ToolContext,
        args: Self::Args,
    ) -> Result<String, ToolExecutionError> {
        let arg_val = json!({
            "days": args.days,
            "trigger_kind": args.trigger_kind,
            "trigger_task": args.trigger_task,
            "source_bytes": args.source.len(),
        });
        let out = async {
            let trigger_kind = match args.trigger_kind.as_deref() {
                None | Some("") => None,
                Some("completed") => Some(SimulateTriggerKind::Completed),
                Some("skipped") => Some(SimulateTriggerKind::Skipped),
                Some("overdue") => Some(SimulateTriggerKind::Overdue),
                Some("day_tick") => Some(SimulateTriggerKind::DayTick),
                Some(other) => {
                    return Err(ToolExecutionError::invalid_args(format!(
                        "invalid trigger_kind `{other}` (expected completed, skipped, overdue, or day_tick)"
                    )));
                }
            };
            let days = args.days.unwrap_or(60).clamp(1, 90);
            let val = self
                .backend
                .simulate_rule(args.source, days, trigger_kind, args.trigger_task)
                .await
                .map_err(|e| ToolExecutionError::invalid_args(e.to_string()))?;
            serde_json::to_string_pretty(&val).map_err(|e| ToolExecutionError::invalid_args(e.to_string()))
        }
        .await;
        self.rec.record(Self::NAME, arg_val, &out).await;
        out
    }
}

// ---------------------------------------------------------------------------
// Proposal / Write Tools
// ---------------------------------------------------------------------------

struct ProposeCreateTaskTool {
    backend: Arc<dyn StewardBackend>,
    session_id: String,
    actor_user_id: String,
    autonomy: AgentAutonomy,
    rec: ToolRecorder,
}

impl Tool for ProposeCreateTaskTool {
    const NAME: &'static str = "propose_create_task";
    type Args = ProposeCreateTaskArgs;
    type Output = String;
    type Error = ToolExecutionError;

    fn description(&self) -> String {
        "Validate and propose creating a new household task (applies immediately in direct mode, or presents an approval card in propose mode)."
            .to_string()
    }
    fn parameters(&self) -> Value {
        schema_json::<Self::Args>()
    }
    async fn call(
        &self,
        _ctx: &mut ToolContext,
        args: Self::Args,
    ) -> Result<String, ToolExecutionError> {
        let arg_val = json!({
            "title": args.title,
            "area": args.area,
            "schedule": args.schedule,
        });
        let out = match self
            .backend
            .propose_create_task(
                self.session_id.clone(),
                self.actor_user_id.clone(),
                self.autonomy,
                args,
            )
            .await
        {
            Ok(proposal) => {
                self.rec.emit_proposal(proposal.clone());
                serde_json::to_string_pretty(&proposal)
                    .map_err(|e| ToolExecutionError::invalid_args(e.to_string()))
            }
            Err(e) => Err(ToolExecutionError::invalid_args(e.to_string())),
        };
        self.rec.record(Self::NAME, arg_val, &out).await;
        out
    }
}

struct ProposeUpdateTasksTool {
    backend: Arc<dyn StewardBackend>,
    session_id: String,
    actor_user_id: String,
    autonomy: AgentAutonomy,
    rec: ToolRecorder,
}

impl Tool for ProposeUpdateTasksTool {
    const NAME: &'static str = "propose_update_tasks";
    type Args = ProposeUpdateTasksArgs;
    type Output = String;
    type Error = ToolExecutionError;

    fn description(&self) -> String {
        "Validate and propose updating one or more existing tasks (schedules, seasons, modifiers, areas, ownership, notes, or pause state)."
            .to_string()
    }
    fn parameters(&self) -> Value {
        schema_json::<Self::Args>()
    }
    async fn call(
        &self,
        _ctx: &mut ToolContext,
        args: Self::Args,
    ) -> Result<String, ToolExecutionError> {
        let arg_val = json!({
            "title": args.title,
            "count": args.updates.len(),
        });
        let out = match self
            .backend
            .propose_update_tasks(
                self.session_id.clone(),
                self.actor_user_id.clone(),
                self.autonomy,
                args,
            )
            .await
        {
            Ok(proposal) => {
                self.rec.emit_proposal(proposal.clone());
                serde_json::to_string_pretty(&proposal)
                    .map_err(|e| ToolExecutionError::invalid_args(e.to_string()))
            }
            Err(e) => Err(ToolExecutionError::invalid_args(e.to_string())),
        };
        self.rec.record(Self::NAME, arg_val, &out).await;
        out
    }
}

struct ProposeAwayPeriodTool {
    backend: Arc<dyn StewardBackend>,
    session_id: String,
    actor_user_id: String,
    autonomy: AgentAutonomy,
    rec: ToolRecorder,
}

impl Tool for ProposeAwayPeriodTool {
    const NAME: &'static str = "propose_away_period";
    type Args = ProposeAwayPeriodArgs;
    type Output = String;
    type Error = ToolExecutionError;

    fn description(&self) -> String {
        "Validate and propose creating a household away period (freezing after-completion clocks and pausing away-paused routines)."
            .to_string()
    }
    fn parameters(&self) -> Value {
        schema_json::<Self::Args>()
    }
    async fn call(
        &self,
        _ctx: &mut ToolContext,
        args: Self::Args,
    ) -> Result<String, ToolExecutionError> {
        let arg_val = json!({
            "label": args.label,
            "start_date": args.start_date,
            "end_date": args.end_date,
        });
        let out = match self
            .backend
            .propose_away_period(
                self.session_id.clone(),
                self.actor_user_id.clone(),
                self.autonomy,
                args,
            )
            .await
        {
            Ok(proposal) => {
                self.rec.emit_proposal(proposal.clone());
                serde_json::to_string_pretty(&proposal)
                    .map_err(|e| ToolExecutionError::invalid_args(e.to_string()))
            }
            Err(e) => Err(ToolExecutionError::invalid_args(e.to_string())),
        };
        self.rec.record(Self::NAME, arg_val, &out).await;
        out
    }
}

struct ProposeRuleTool {
    backend: Arc<dyn StewardBackend>,
    session_id: String,
    actor_user_id: String,
    autonomy: AgentAutonomy,
    rec: ToolRecorder,
}

impl Tool for ProposeRuleTool {
    const NAME: &'static str = "propose_rule";
    type Args = ProposeRuleArgs;
    type Output = String;
    type Error = ToolExecutionError;

    fn description(&self) -> String {
        "Validate, run a 60-day dry-run simulation, and propose creating or updating a Starlark automation rule."
            .to_string()
    }
    fn parameters(&self) -> Value {
        schema_json::<Self::Args>()
    }
    async fn call(
        &self,
        _ctx: &mut ToolContext,
        args: Self::Args,
    ) -> Result<String, ToolExecutionError> {
        let arg_val = json!({
            "rule_id": args.rule_id,
            "name": args.name,
            "mode": args.mode,
        });
        let out = match self
            .backend
            .propose_rule(
                self.session_id.clone(),
                self.actor_user_id.clone(),
                self.autonomy,
                args,
            )
            .await
        {
            Ok(proposal) => {
                self.rec.emit_proposal(proposal.clone());
                serde_json::to_string_pretty(&proposal)
                    .map_err(|e| ToolExecutionError::invalid_args(e.to_string()))
            }
            Err(e) => Err(ToolExecutionError::invalid_args(e.to_string())),
        };
        self.rec.record(Self::NAME, arg_val, &out).await;
        out
    }
}

// ---------------------------------------------------------------------------
// System Prompt & Runner
// ---------------------------------------------------------------------------

const STARLARK_GUIDE: &str = r#"Horologia Starlark Rule API:
Hooks (define one or more pure functions returning a list of actions):
- `def on_complete(ctx, event):` — fires when a task is completed.
- `def on_skip(ctx, event):` — fires when a task is skipped.
- `def on_overdue(ctx, event):` — fires once per overdue task occurrence.
- `def on_day_tick(ctx, date):` — fires once per household local day (`date` is `YYYY-MM-DD`).

Event object (`event`):
- `event.kind` ("completed" | "skipped" | "overdue")
- `event.task.slug`, `event.task.title`, `event.task.id`, `event.task.area_id`
- `event.actor_user_id`
- `event.occurred_at_local`: `.date` ("YYYY-MM-DD"), `.hour` (0-23), `.minute` (0-59), `.weekday` ("mon".."sun"), `.add_hours(n)` (returns RFC3339 string)

Context object (`ctx`):
- `ctx.today()` -> "YYYY-MM-DD", `ctx.now()` -> RFC3339
- `ctx.next_morning(date_str, hour=9, minute=0)` -> RFC3339 for next local day at hour:minute
- `ctx.add_days(date_str, n)` -> "YYYY-MM-DD"
- `ctx.is_away(date_str=None)` -> bool
- `ctx.task(slug)` -> task or None
- `ctx.completion_count(slug)` -> int (includes current completion inside `on_complete`)
- `ctx.users()`, `ctx.areas()`, `ctx.tasks()`

Action builders (return a list of these):
- `schedule_task(task="<slug>", due_at="<YYYY-MM-DD or RFC3339>", assignee=None, reason="")`
- `spawn_task(title="...", area=None, due_at=None, assignee=None, notes="")`
- `snooze_task(task="<slug>", until="<YYYY-MM-DD or RFC3339>", reason="")`
- `reassign_task(task="<slug>", user="<username>", reason="")`
- `complete_task(task="<slug>", reason="")`"#;

const SCHEDULE_SCHEMA_GUIDE: &str = r#"Horologia Schedule & Modifiers JSON (camelCase):
- One-off: `{"kind":"once","due":"2026-12-20"}` or `{"kind":"once","due":null}` (Anytime)
- After completion: `{"kind":"after_completion","interval":{"count":14,"unit":"days"}}` (`unit`: "days"|"weeks"|"months"|"years")
- Calendar: `{"kind":"calendar","pattern":...,"missPolicy":...}`
  - Patterns:
    - `{"kind":"daily","everyNDays":1,"anchorDate":null}`
    - `{"kind":"weekly","everyNWeeks":1,"weekdays":["tue"],"anchorDate":null}` (`weekdays`: "mon".."sun")
    - `{"kind":"monthly_day","everyNMonths":1,"day":{"kind":"day","day":1}}` or `{"kind":"last"}`
    - `{"kind":"monthly_weekday","everyNMonths":1,"nth":"first","weekday":"sun"}` (`nth`: "first"|"second"|"third"|"fourth"|"last")
    - `{"kind":"yearly","dates":[{"month":4,"day":1},{"month":11,"day":1}]}`
  - Miss policies: `{"kind":"accumulate"}` | `{"kind":"sticky"}` | `{"kind":"expire","graceHours":12}`
- Modifiers (all optional):
  - `preferredDays`: `{"weekdays":["sat"],"mode":"next"}` (`mode`: "next"|"nearest"; for after_completion)
  - `season`: `{"start":{"month":4,"day":1},"end":{"month":10,"day":31}}`
  - `leadDays`: integer (calendar/once)
  - `leadDueness`: float 0.0..=1.0 (after_completion)
  - `awayBehavior`: "pause_while_away" | "keep_active""#;

fn build_preamble(autonomy: AgentAutonomy) -> String {
    let mode_note = match autonomy {
        AgentAutonomy::Propose => {
            "Approval mode: All `propose_*` tools validate and simulate changes and create a reviewable proposal card for the user to approve before anything is mutated. Never claim a change is already saved when its proposal status is `pending`—invite the user to click Approve."
        }
        AgentAutonomy::Direct => {
            "Direct mode: `propose_*` tools validate, simulate, and apply immediately, recording an applied receipt."
        }
    };
    format!(
        "You are the calm, concise embedded Steward for Horologia, a household task and automation manager.\n\
         Always ground answers in live tool calls—never guess task slugs, area IDs, dates, or completion history.\n\
         When authoring or editing a Starlark rule, first inspect live tasks/rules so you use real task slugs, then use `propose_rule` (which validates and runs a 60-day simulation automatically) and explain what the simulation showed.\n\
         When adjusting schedules across multiple tasks (e.g. setting an active season on all yard tasks), inspect the existing tasks first and preserve their existing modifiers unless changing them.\n\
         {STARLARK_GUIDE}\n\n\
         {SCHEDULE_SCHEMA_GUIDE}\n\n\
         {mode_note}\n\
         Keep responses brief, warm, concrete, and formatted in clean Markdown."
    )
}

const MAX_LLM_HISTORY_MESSAGES: usize = 24;

/// Generate a concise 3-6 word thread title from the user's opening prompt.
pub async fn generate_session_title(cfg: &AgentConfig, first_prompt: &str) -> Result<String> {
    let model_name = cfg
        .title_model
        .as_deref()
        .filter(|m| !m.trim().is_empty())
        .unwrap_or(&cfg.model);
    let client = OpenAIConfig::new(cfg.api_key.clone())
        .with_base_url(cfg.base_url.clone())
        .client();
    let agent = AgentBuilder::new(client.chat(model_name.to_string()))
        .max_tokens(512)
        .preamble(
            "Generate a concise 3 to 6 word title for this household task assistant conversation. \
             Output plain text only: no quotes, no markdown, no prefixes, no trailing punctuation.",
        )
        .build();
    let raw = agent
        .prompt(truncate_str(first_prompt, 600))
        .await?
        .output()
        .to_string();
    let cleaned = raw
        .lines()
        .find(|l| !l.trim().is_empty())
        .unwrap_or("")
        .trim()
        .trim_matches(|c| matches!(c, '"' | '\'' | '`' | '.' | '#'))
        .trim();
    if cleaned.is_empty() {
        anyhow::bail!("empty generated title");
    }
    Ok(truncate_str(cleaned, 80))
}

#[allow(clippy::too_many_arguments)]
pub async fn run_agent_turn_stream<F>(
    cfg: &AgentConfig,
    backend: Arc<dyn StewardBackend>,
    session_id: &str,
    actor_user_id: &str,
    prior_messages: &[AgentMessageRecord],
    user_prompt: &str,
    options: &AgentRunOptions,
    on_event: F,
) -> Result<AgentTurnOutput>
where
    F: Fn(AgentStreamEvent) + Send + Sync + 'static,
{
    let active_model = options
        .model
        .as_deref()
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .unwrap_or(&cfg.model);
    let client = OpenAIConfig::new(cfg.api_key.clone())
        .with_base_url(cfg.base_url.clone())
        .client();
    let model = client.chat(active_model.to_string());

    let event_cb = Arc::new(on_event);
    let proposal_cb = event_cb.clone();
    let rec = ToolRecorder::new(Arc::new(move |proposal| {
        (proposal_cb)(AgentStreamEvent::ProposalCreated { proposal });
    }));

    let mut builder = AgentBuilder::new(model)
        .preamble(build_preamble(cfg.autonomy))
        .tool(GetHouseholdOverviewTool {
            backend: backend.clone(),
            rec: rec.clone(),
        })
        .tool(ListTasksTool {
            backend: backend.clone(),
            rec: rec.clone(),
        })
        .tool(ListTaskEventsTool {
            backend: backend.clone(),
            rec: rec.clone(),
        })
        .tool(ListRulesTool {
            backend: backend.clone(),
            rec: rec.clone(),
        })
        .tool(PreviewScheduleTool {
            backend: backend.clone(),
            rec: rec.clone(),
        })
        .tool(SimulateRuleTool {
            backend: backend.clone(),
            rec: rec.clone(),
        })
        .tool(ProposeCreateTaskTool {
            backend: backend.clone(),
            session_id: session_id.to_string(),
            actor_user_id: actor_user_id.to_string(),
            autonomy: cfg.autonomy,
            rec: rec.clone(),
        })
        .tool(ProposeUpdateTasksTool {
            backend: backend.clone(),
            session_id: session_id.to_string(),
            actor_user_id: actor_user_id.to_string(),
            autonomy: cfg.autonomy,
            rec: rec.clone(),
        })
        .tool(ProposeAwayPeriodTool {
            backend: backend.clone(),
            session_id: session_id.to_string(),
            actor_user_id: actor_user_id.to_string(),
            autonomy: cfg.autonomy,
            rec: rec.clone(),
        })
        .tool(ProposeRuleTool {
            backend,
            session_id: session_id.to_string(),
            actor_user_id: actor_user_id.to_string(),
            autonomy: cfg.autonomy,
            rec: rec.clone(),
        });

    if let Some(effort) = options
        .reasoning_effort
        .as_deref()
        .map(str::trim)
        .filter(|e| matches!(*e, "low" | "medium" | "high"))
    {
        builder = builder.additional_params(json!({ "reasoning_effort": effort }));
    }

    let agent = builder.build();

    let start = prior_messages
        .len()
        .saturating_sub(MAX_LLM_HISTORY_MESSAGES);
    let history: Vec<Message> = prior_messages[start..]
        .iter()
        .map(|m| {
            if m.role == "assistant" {
                Message::assistant(m.content.clone())
            } else {
                Message::user(m.content.clone())
            }
        })
        .collect();

    let mut stream = agent
        .prompt(Message::user(user_prompt.to_string()))
        .history(history)
        .max_turns(cfg.max_turns)
        .stream();

    let mut thinking = String::new();
    let mut reply = String::new();
    let mut parts: Vec<AgentMessagePart> = Vec::new();
    let mut need_thinking_sep = false;

    while let Some(item) = stream.next().await {
        match item? {
            MultiTurnStreamItem::StreamAssistantItem(Item::Event(StreamEvent::Reasoning {
                text,
                ..
            })) => {
                if !text.is_empty() {
                    if need_thinking_sep && !thinking.is_empty() {
                        thinking.push_str("\n\n");
                    }
                    need_thinking_sep = false;
                    thinking.push_str(&text);
                    if let Some(AgentMessagePart::Reasoning { text: buf }) = parts.last_mut() {
                        buf.push_str(&text);
                    } else {
                        parts.push(AgentMessagePart::Reasoning { text: text.clone() });
                    }
                    (event_cb)(AgentStreamEvent::ThinkingDelta { text });
                }
            }
            MultiTurnStreamItem::StreamAssistantItem(Item::Event(StreamEvent::Text {
                text,
                ..
            })) => {
                if !text.is_empty() {
                    reply.push_str(&text);
                    if let Some(AgentMessagePart::Text { text: buf }) = parts.last_mut() {
                        buf.push_str(&text);
                    } else {
                        parts.push(AgentMessagePart::Text { text: text.clone() });
                    }
                    (event_cb)(AgentStreamEvent::TextDelta { text });
                }
            }
            MultiTurnStreamItem::ToolExecutionStarted { tool_call } => {
                if !thinking.is_empty() {
                    need_thinking_sep = true;
                }
                let id = tool_call.id.to_string();
                let tool = tool_call.function.name.to_string();
                let arguments = Value::Object(tool_call.function.arguments.clone());
                parts.push(AgentMessagePart::ToolCall {
                    id: id.clone(),
                    tool: tool.clone(),
                    arguments: arguments.clone(),
                    status: ToolPartStatus::Running,
                    result: None,
                });
                (event_cb)(AgentStreamEvent::ToolCallStarted {
                    id,
                    tool,
                    arguments,
                });
            }
            MultiTurnStreamItem::ToolResultItem { tool_result, .. } => {
                let text = tool_result
                    .content
                    .iter()
                    .map(|c| c.to_text("[attachment]"))
                    .collect::<Vec<_>>()
                    .join("\n");
                let preview = truncate_str(&text, 4000);
                let id = tool_result.call.to_string();
                let tool = tool_result.name.to_string();
                let ok = !tool_result.is_error;
                if let Some(AgentMessagePart::ToolCall { status, result, .. }) = parts
                    .iter_mut()
                    .rev()
                    .find(|p| matches!(p, AgentMessagePart::ToolCall { id: pid, .. } if *pid == id))
                {
                    *status = if ok {
                        ToolPartStatus::Ok
                    } else {
                        ToolPartStatus::Error
                    };
                    *result = Some(preview.clone());
                } else {
                    parts.push(AgentMessagePart::ToolCall {
                        id: id.clone(),
                        tool: tool.clone(),
                        arguments: json!({}),
                        status: if ok {
                            ToolPartStatus::Ok
                        } else {
                            ToolPartStatus::Error
                        },
                        result: Some(preview.clone()),
                    });
                }
                (event_cb)(AgentStreamEvent::ToolCallFinished {
                    id,
                    tool,
                    ok,
                    result: preview,
                });
            }
            MultiTurnStreamItem::FinalResponse(resp) => {
                let final_text = resp.output().to_string();
                if !final_text.is_empty() {
                    if reply.is_empty() {
                        parts.push(AgentMessagePart::Text {
                            text: final_text.clone(),
                        });
                        (event_cb)(AgentStreamEvent::TextDelta {
                            text: final_text.clone(),
                        });
                    }
                    reply = final_text;
                }
            }
            _ => {}
        }
    }

    let tool_calls = rec.take().await;
    Ok(AgentTurnOutput {
        reply,
        thinking,
        tool_calls,
        parts,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_schedule_schema_emits_typed_schedule_and_modifiers() {
        let schema = schema_json::<PreviewScheduleArgs>();
        let props = schema
            .get("properties")
            .and_then(Value::as_object)
            .expect("properties object");
        assert!(
            props.get("schedule").is_some_and(Value::is_object),
            "schedule schema must be an object/ref, not boolean true: {schema}"
        );
        assert!(
            props.get("modifiers").is_some_and(Value::is_object),
            "modifiers schema must be an object/ref, not boolean true: {schema}"
        );
    }

    #[test]
    fn parse_json_or_string_accepts_objects_and_stringified_json() {
        // Exact payloads DeepSeek emitted as JSON-encoded strings
        let once: Schedule =
            parse_json_or_string(json!(r#"{"kind": "once", "due": "2026-12-20"}"#)).unwrap();
        assert!(matches!(once, Schedule::Once { due: Some(_) }));

        let weekly: Schedule = parse_json_or_string(json!(
            r#"{"kind": "calendar", "pattern": {"kind": "weekly", "everyNWeeks": 1, "weekdays": ["sat"], "anchorDate": null}, "missPolicy": {"kind": "sticky"}}"#
        ))
        .unwrap();
        assert!(matches!(weekly, Schedule::Calendar { .. }));

        let mods: Option<TaskModifiers> = parse_optional_json_or_string(Some(json!(
            r#"{"season": {"start": {"month": 4, "day": 1}, "end": {"month": 10, "day": 31}}, "leadDays": 2}"#
        )))
        .unwrap();
        assert!(mods.unwrap().season.is_some());

        // Native JSON objects also work directly
        let obj_once: Schedule =
            parse_json_or_string(json!({"kind": "once", "due": "2026-12-20"})).unwrap();
        assert_eq!(once, obj_once);

        // Null and empty string modifiers normalize to None
        assert!(
            parse_optional_json_or_string::<TaskModifiers>(Some(Value::Null))
                .unwrap()
                .is_none()
        );
        assert!(
            parse_optional_json_or_string::<TaskModifiers>(Some(json!("")))
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn tool_execution_error_preserves_model_visible_message() {
        let err = tool_err_invalid("invalid schedule JSON: missing field `kind`");
        assert_eq!(
            err.model_output().as_text(),
            Some("invalid schedule JSON: missing field `kind`")
        );
    }
}
