use chrono::{DateTime, NaiveDate, Utc};
use horologia_core::{Ownership, RuleMode, Schedule, TaskEventKind, TaskModifiers, User};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Full stored user row including auth credentials (never exposed directly over the API).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserRecord {
    pub user: User,
    pub password_hash: Option<String>,
    pub oidc_sub: Option<String>,
}

/// Stored browser/cookie session record.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionRecord {
    pub id: String,
    pub user_id: String,
    pub token_hash: String,
    pub expires_at: DateTime<Utc>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone)]
pub struct NewUser {
    pub username: String,
    pub display_name: String,
    pub email: Option<String>,
    pub password_hash: Option<String>,
    pub oidc_sub: Option<String>,
    pub accent_color: String,
    pub is_admin: bool,
}

#[derive(Debug, Clone, Default)]
pub struct UpdateUser {
    pub username: Option<String>,
    pub display_name: Option<String>,
    pub email: Option<Option<String>>,
    pub accent_color: Option<String>,
    pub password_hash: Option<Option<String>>,
    pub oidc_sub: Option<Option<String>>,
    pub is_admin: Option<bool>,
    pub disabled: Option<bool>,
}

#[derive(Debug, Clone)]
pub struct NewArea {
    pub slug: Option<String>,
    pub name: String,
    pub icon: String,
    pub color: String,
    pub sort_order: i32,
}

#[derive(Debug, Clone, Default)]
pub struct UpdateArea {
    pub slug: Option<String>,
    pub name: Option<String>,
    pub icon: Option<String>,
    pub color: Option<String>,
    pub sort_order: Option<i32>,
}

#[derive(Debug, Clone)]
pub struct NewTask {
    pub slug: Option<String>,
    pub title: String,
    pub notes: String,
    pub area_id: Option<String>,
    pub ownership: Ownership,
    pub schedule: Schedule,
    pub modifiers: TaskModifiers,
    pub paused: bool,
    pub due_override_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Default)]
pub struct UpdateTask {
    pub slug: Option<String>,
    pub title: Option<String>,
    pub notes: Option<String>,
    pub area_id: Option<Option<String>>,
    pub ownership: Option<Ownership>,
    pub schedule: Option<Schedule>,
    pub modifiers: Option<TaskModifiers>,
    pub paused: Option<bool>,
    pub snoozed_until: Option<Option<DateTime<Utc>>>,
    pub due_override_at: Option<Option<DateTime<Utc>>>,
    pub archived_at: Option<Option<DateTime<Utc>>>,
}

#[derive(Debug, Clone)]
pub struct NewTaskEvent {
    pub task_id: String,
    pub task_title: String,
    pub kind: TaskEventKind,
    pub actor_user_id: Option<String>,
    pub occurred_at: DateTime<Utc>,
    pub for_occurrence_date: Option<NaiveDate>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct TaskEventFilter {
    pub task_id: Option<String>,
    pub user_id: Option<String>,
    pub include_undone: bool,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, Default)]
pub struct UpdateAwayPeriod {
    pub label: Option<String>,
    pub start_date: Option<NaiveDate>,
    pub end_date: Option<NaiveDate>,
}

#[derive(Debug, Clone)]
pub struct NewRuleScript {
    pub slug: Option<String>,
    pub name: String,
    pub description: String,
    pub mode: RuleMode,
    pub source: String,
    pub summary: String,
    pub author_user_id: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct UpdateRuleScript {
    pub name: Option<String>,
    pub description: Option<String>,
    pub mode: Option<RuleMode>,
    pub source: Option<String>,
    pub summary: Option<String>,
    pub author_user_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct NewRuleExecution {
    pub rule_id: String,
    pub rule_name: String,
    pub hook: String,
    pub shadow: bool,
    pub actions_json: String,
    pub error: Option<String>,
    pub idempotency_key: Option<String>,
    pub occurred_at: DateTime<Utc>,
}

#[derive(Debug, Clone)]
pub struct PendingRuleRun {
    pub idempotency_key: String,
    pub rule_id: String,
    pub rule_name: String,
    pub hook: String,
    pub trigger_ref: String,
    pub actions_json: String,
    pub cascade_guard_json: String,
    pub occurred_at: DateTime<Utc>,
}

// -----------------------------------------------------------------------------
// Embedded AI Steward Types
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolPartStatus {
    Running,
    Ok,
    Error,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentToolCallRecord {
    pub tool: String,
    pub arguments: Value,
    pub result: String,
    pub ok: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AgentMessagePart {
    Reasoning {
        text: String,
    },
    Text {
        text: String,
    },
    ToolCall {
        id: String,
        tool: String,
        arguments: Value,
        status: ToolPartStatus,
        #[serde(skip_serializing_if = "Option::is_none")]
        result: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentMessageRecord {
    pub id: String,
    pub session_id: String,
    pub role: String,
    pub content: String,
    pub thinking: String,
    pub tool_calls: Vec<AgentToolCallRecord>,
    pub parts: Vec<AgentMessagePart>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AgentProposalStatus {
    Pending,
    Applied,
    Dismissed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentProposalRecord {
    pub id: String,
    pub session_id: String,
    pub status: AgentProposalStatus,
    pub kind: String,
    pub title: String,
    pub summary: String,
    pub action: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result_summary: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub applied_by_user_id: Option<String>,
    pub created_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resolved_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone)]
pub struct NewAgentProposal {
    pub session_id: String,
    pub status: AgentProposalStatus,
    pub kind: String,
    pub title: String,
    pub summary: String,
    pub action: Value,
    pub preview: Option<Value>,
    pub result_summary: Option<String>,
    pub applied_by_user_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentSessionSummaryRecord {
    pub id: String,
    pub title: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub message_count: i32,
    pub pending_proposal_count: i32,
}

#[derive(Debug, Clone, PartialEq)]
pub struct AgentSessionRecord {
    pub id: String,
    pub title: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub messages: Vec<AgentMessageRecord>,
    pub proposals: Vec<AgentProposalRecord>,
}
