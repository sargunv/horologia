use std::collections::HashMap;
use std::fmt;

use chrono::{DateTime, NaiveDate, Utc};
use chrono_tz::Tz;
use horologia_core::model::{
    Area, AwayPeriod, SimulateTriggerKind, Task, TaskEvent, TaskEventKind, User,
};
use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Errors returned by Starlark rule validation, evaluation, and cascade guards.
#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum StarlarkError {
    #[error("syntax error: {0}")]
    Syntax(String),

    #[error("runtime error: {0}")]
    Runtime(String),

    #[error("invalid hook return value: {0}")]
    InvalidReturn(String),

    #[error("invalid argument: {0}")]
    InvalidArgument(String),

    #[error("missing trigger event for hook `{0}`")]
    MissingEvent(RuleHook),

    #[error("cascade depth limit exceeded (max {max_depth})")]
    CascadeLimitExceeded { max_depth: usize },

    #[error("cascade cycle detected for rule `{rule_id}` on task `{task_slug}` hook `{hook}`")]
    CycleDetected {
        rule_id: String,
        task_slug: String,
        hook: RuleHook,
    },
}

/// Supported Starlark rule lifecycle hooks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RuleHook {
    OnComplete,
    OnSkip,
    OnOverdue,
    OnDayTick,
}

impl RuleHook {
    /// All supported hooks in canonical discovery order.
    pub const ALL: [Self; 4] = [
        Self::OnComplete,
        Self::OnSkip,
        Self::OnOverdue,
        Self::OnDayTick,
    ];

    /// Starlark function name for this hook.
    pub const fn fn_name(self) -> &'static str {
        match self {
            Self::OnComplete => "on_complete",
            Self::OnSkip => "on_skip",
            Self::OnOverdue => "on_overdue",
            Self::OnDayTick => "on_day_tick",
        }
    }

    /// Resolve a hook from its Starlark function name.
    pub fn from_fn_name(name: &str) -> Option<Self> {
        match name {
            "on_complete" => Some(Self::OnComplete),
            "on_skip" => Some(Self::OnSkip),
            "on_overdue" => Some(Self::OnOverdue),
            "on_day_tick" => Some(Self::OnDayTick),
            _ => None,
        }
    }
}

impl fmt::Display for RuleHook {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.fn_name())
    }
}

impl From<SimulateTriggerKind> for RuleHook {
    fn from(kind: SimulateTriggerKind) -> Self {
        match kind {
            SimulateTriggerKind::Completed => Self::OnComplete,
            SimulateTriggerKind::Skipped => Self::OnSkip,
            SimulateTriggerKind::Overdue => Self::OnOverdue,
            SimulateTriggerKind::DayTick => Self::OnDayTick,
        }
    }
}

/// Typed action returned by a Starlark rule hook.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum RuleAction {
    ScheduleTask {
        task: String,
        due_at: String,
        assignee: Option<String>,
        reason: String,
    },
    SpawnTask {
        title: String,
        area: Option<String>,
        due_at: Option<String>,
        assignee: Option<String>,
        notes: String,
    },
    SnoozeTask {
        task: String,
        until: String,
        reason: String,
    },
    ReassignTask {
        task: String,
        user: String,
        reason: String,
    },
    CompleteTask {
        task: String,
        reason: String,
    },
}

impl RuleAction {
    /// Machine-readable action kind identifier (`snake_case`).
    pub const fn action_kind(&self) -> &'static str {
        match self {
            Self::ScheduleTask { .. } => "schedule_task",
            Self::SpawnTask { .. } => "spawn_task",
            Self::SnoozeTask { .. } => "snooze_task",
            Self::ReassignTask { .. } => "reassign_task",
            Self::CompleteTask { .. } => "complete_task",
        }
    }

    /// Primary task slug or spawned task title targeted by this action.
    pub fn target_task(&self) -> &str {
        match self {
            Self::ScheduleTask { task, .. }
            | Self::SnoozeTask { task, .. }
            | Self::ReassignTask { task, .. }
            | Self::CompleteTask { task, .. } => task,
            Self::SpawnTask { title, .. } => title,
        }
    }

    /// Human-readable summary of this action for logs and simulation timelines.
    pub fn detail(&self) -> String {
        match self {
            Self::ScheduleTask {
                due_at,
                assignee,
                reason,
                ..
            } => {
                let mut parts = vec![format!("due {due_at}")];
                if let Some(a) = assignee {
                    parts.push(format!("assignee {a}"));
                }
                if !reason.is_empty() {
                    parts.push(reason.clone());
                }
                parts.join(" · ")
            }
            Self::SpawnTask {
                area,
                due_at,
                assignee,
                notes,
                ..
            } => {
                let mut parts = Vec::new();
                if let Some(d) = due_at {
                    parts.push(format!("due {d}"));
                }
                if let Some(a) = area {
                    parts.push(format!("area {a}"));
                }
                if let Some(u) = assignee {
                    parts.push(format!("assignee {u}"));
                }
                if !notes.is_empty() {
                    parts.push(notes.clone());
                }
                if parts.is_empty() {
                    "spawn one-off task".to_string()
                } else {
                    parts.join(" · ")
                }
            }
            Self::SnoozeTask { until, reason, .. } => {
                if reason.is_empty() {
                    format!("until {until}")
                } else {
                    format!("until {until} · {reason}")
                }
            }
            Self::ReassignTask { user, reason, .. } => {
                if reason.is_empty() {
                    format!("to {user}")
                } else {
                    format!("to {user} · {reason}")
                }
            }
            Self::CompleteTask { reason, .. } => {
                if reason.is_empty() {
                    "completed by rule".to_string()
                } else {
                    reason.clone()
                }
            }
        }
    }

    /// Validates action fields (non-empty targets and valid date/timestamp fields).
    pub(crate) fn validate(&self) -> Result<(), StarlarkError> {
        match self {
            Self::ScheduleTask { task, due_at, .. } => {
                if task.trim().is_empty() {
                    return Err(StarlarkError::InvalidReturn(
                        "schedule_task requires non-empty `task`".to_string(),
                    ));
                }
                validate_date_or_rfc3339("due_at", due_at)?;
            }
            Self::SpawnTask { title, due_at, .. } => {
                if title.trim().is_empty() {
                    return Err(StarlarkError::InvalidReturn(
                        "spawn_task requires non-empty `title`".to_string(),
                    ));
                }
                if let Some(due) = due_at {
                    validate_date_or_rfc3339("due_at", due)?;
                }
            }
            Self::SnoozeTask { task, until, .. } => {
                if task.trim().is_empty() {
                    return Err(StarlarkError::InvalidReturn(
                        "snooze_task requires non-empty `task`".to_string(),
                    ));
                }
                validate_date_or_rfc3339("until", until)?;
            }
            Self::ReassignTask { task, user, .. } => {
                if task.trim().is_empty() {
                    return Err(StarlarkError::InvalidReturn(
                        "reassign_task requires non-empty `task`".to_string(),
                    ));
                }
                if user.trim().is_empty() {
                    return Err(StarlarkError::InvalidReturn(
                        "reassign_task requires non-empty `user`".to_string(),
                    ));
                }
            }
            Self::CompleteTask { task, .. } => {
                if task.trim().is_empty() {
                    return Err(StarlarkError::InvalidReturn(
                        "complete_task requires non-empty `task`".to_string(),
                    ));
                }
            }
        }
        Ok(())
    }
}

/// Validates that `value` is either an RFC3339 timestamp or a `YYYY-MM-DD` civil date.
pub(crate) fn validate_date_or_rfc3339(field: &str, value: &str) -> Result<(), StarlarkError> {
    if NaiveDate::parse_from_str(value, "%Y-%m-%d").is_ok()
        || DateTime::parse_from_rfc3339(value).is_ok()
    {
        Ok(())
    } else {
        Err(StarlarkError::InvalidReturn(format!(
            "`{field}` must be an RFC3339 timestamp or YYYY-MM-DD date, got `{value}`"
        )))
    }
}

/// Event passed to `on_complete`, `on_skip`, and `on_overdue` hooks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RuleTriggerEvent {
    pub kind: SimulateTriggerKind,
    pub task_id: String,
    pub task_slug: String,
    pub task_title: String,
    pub actor_user_id: Option<String>,
    pub occurred_at: DateTime<Utc>,
}

impl RuleTriggerEvent {
    /// Creates a new trigger event from explicit fields.
    pub fn new(
        kind: SimulateTriggerKind,
        task_id: impl Into<String>,
        task_slug: impl Into<String>,
        task_title: impl Into<String>,
        actor_user_id: Option<String>,
        occurred_at: DateTime<Utc>,
    ) -> Self {
        Self {
            kind,
            task_id: task_id.into(),
            task_slug: task_slug.into(),
            task_title: task_title.into(),
            actor_user_id,
            occurred_at,
        }
    }

    /// Creates a trigger event from a domain [`Task`].
    pub fn from_task(
        kind: SimulateTriggerKind,
        task: &Task,
        actor_user_id: Option<String>,
        occurred_at: DateTime<Utc>,
    ) -> Self {
        Self {
            kind,
            task_id: task.id.clone(),
            task_slug: task.slug.clone(),
            task_title: task.title.clone(),
            actor_user_id,
            occurred_at,
        }
    }

    /// Machine-readable kind string exposed as `event.kind` in Starlark.
    pub const fn kind_str(&self) -> &'static str {
        match self.kind {
            SimulateTriggerKind::Completed => "completed",
            SimulateTriggerKind::Skipped => "skipped",
            SimulateTriggerKind::Overdue => "overdue",
            SimulateTriggerKind::DayTick => "day_tick",
        }
    }
}

/// Immutable household snapshot exposed to Starlark scripts as `ctx`.
#[derive(Debug, Clone)]
pub struct EvalContext {
    pub tasks: Vec<Task>,
    pub users: Vec<User>,
    pub areas: Vec<Area>,
    pub away_periods: Vec<AwayPeriod>,
    /// Completion counts keyed by task slug.
    pub completion_counts: HashMap<String, i64>,
    pub now: DateTime<Utc>,
    pub tz: Tz,
}

impl EvalContext {
    /// Creates an empty evaluation context at the given instant and household timezone.
    pub fn new(now: DateTime<Utc>, tz: Tz) -> Self {
        Self {
            tasks: Vec::new(),
            users: Vec::new(),
            areas: Vec::new(),
            away_periods: Vec::new(),
            completion_counts: HashMap::new(),
            now,
            tz,
        }
    }

    /// Builds an evaluation context from domain entities and task event history.
    ///
    /// Non-undone [`TaskEventKind::Completed`] events are aggregated into `completion_counts`
    /// keyed by task slug.
    pub fn from_events(
        tasks: Vec<Task>,
        users: Vec<User>,
        areas: Vec<Area>,
        away_periods: Vec<AwayPeriod>,
        events: &[TaskEvent],
        now: DateTime<Utc>,
        tz: Tz,
    ) -> Self {
        let mut tasks = tasks;
        for task in &mut tasks {
            task.ownership = horologia_core::effective_ownership(task, events);
        }

        let id_to_slug: HashMap<&str, &str> = tasks
            .iter()
            .map(|t| (t.id.as_str(), t.slug.as_str()))
            .collect();

        let mut completion_counts: HashMap<String, i64> = HashMap::new();
        for ev in events {
            if ev.kind == TaskEventKind::Completed
                && ev.undone_at.is_none()
                && let Some(&slug) = id_to_slug.get(ev.task_id.as_str())
            {
                *completion_counts.entry(slug.to_string()).or_insert(0) += 1;
            }
        }

        Self {
            tasks,
            users,
            areas,
            away_periods,
            completion_counts,
            now,
            tz,
        }
    }

    /// Replaces the task list.
    pub fn with_tasks(mut self, tasks: Vec<Task>) -> Self {
        self.tasks = tasks;
        self
    }

    /// Replaces the user list.
    pub fn with_users(mut self, users: Vec<User>) -> Self {
        self.users = users;
        self
    }

    /// Replaces the area list.
    pub fn with_areas(mut self, areas: Vec<Area>) -> Self {
        self.areas = areas;
        self
    }

    /// Replaces the away periods.
    pub fn with_away_periods(mut self, away_periods: Vec<AwayPeriod>) -> Self {
        self.away_periods = away_periods;
        self
    }

    /// Sets the completion count for a task slug.
    pub fn with_completion_count(mut self, task_slug: impl Into<String>, count: i64) -> Self {
        self.completion_counts.insert(task_slug.into(), count);
        self
    }

    /// Returns a cloned snapshot with `now` updated.
    pub fn with_now(&self, now: DateTime<Utc>) -> Self {
        let mut copy = self.clone();
        copy.now = now;
        copy
    }
}
