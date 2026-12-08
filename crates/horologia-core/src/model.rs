use chrono::{DateTime, NaiveDate, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HouseholdSettings {
    pub name: String,
    pub timezone: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub id: String,
    pub username: String,
    pub display_name: String,
    pub email: Option<String>,
    pub accent_color: String,
    pub is_admin: bool,
    pub disabled: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiToken {
    pub id: String,
    pub user_id: String,
    pub name: String,
    pub prefix: String,
    pub last_used_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Area {
    pub id: String,
    pub slug: String,
    pub name: String,
    pub icon: String,
    pub color: String,
    pub sort_order: i32,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AreaSummary {
    #[serde(flatten)]
    pub area: Area,
    pub task_count: i32,
    pub due_count: i32,
    pub overdue_count: i32,
    pub anytime_count: i32,
    pub scheduled_count: i32,
    pub max_dueness: Option<f64>,
}

#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, JsonSchema,
)]
#[serde(rename_all = "snake_case")]
pub enum Weekday {
    Mon,
    Tue,
    Wed,
    Thu,
    Fri,
    Sat,
    Sun,
}

impl Weekday {
    pub fn from_chrono(wd: chrono::Weekday) -> Self {
        match wd {
            chrono::Weekday::Mon => Self::Mon,
            chrono::Weekday::Tue => Self::Tue,
            chrono::Weekday::Wed => Self::Wed,
            chrono::Weekday::Thu => Self::Thu,
            chrono::Weekday::Fri => Self::Fri,
            chrono::Weekday::Sat => Self::Sat,
            chrono::Weekday::Sun => Self::Sun,
        }
    }

    pub fn to_chrono(self) -> chrono::Weekday {
        match self {
            Self::Mon => chrono::Weekday::Mon,
            Self::Tue => chrono::Weekday::Tue,
            Self::Wed => chrono::Weekday::Wed,
            Self::Thu => chrono::Weekday::Thu,
            Self::Fri => chrono::Weekday::Fri,
            Self::Sat => chrono::Weekday::Sat,
            Self::Sun => chrono::Weekday::Sun,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum DurationUnit {
    Days,
    Weeks,
    Months,
    Years,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CalendarDuration {
    pub count: i32,
    pub unit: DurationUnit,
}

#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, JsonSchema,
)]
#[serde(rename_all = "camelCase")]
pub struct MonthDay {
    pub month: u32,
    pub day: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DayOfMonth {
    Day { day: u32 },
    Last,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum NthWeekday {
    First,
    Second,
    Third,
    Fourth,
    Last,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CalendarPattern {
    #[serde(rename_all = "camelCase")]
    Daily {
        every_n_days: i32,
        #[serde(default)]
        anchor_date: Option<NaiveDate>,
    },
    #[serde(rename_all = "camelCase")]
    Weekly {
        every_n_weeks: i32,
        weekdays: Vec<Weekday>,
        #[serde(default)]
        anchor_date: Option<NaiveDate>,
    },
    #[serde(rename_all = "camelCase")]
    MonthlyDay {
        every_n_months: i32,
        day: DayOfMonth,
        #[serde(default)]
        anchor_date: Option<NaiveDate>,
    },
    #[serde(rename_all = "camelCase")]
    MonthlyWeekday {
        every_n_months: i32,
        nth: NthWeekday,
        weekday: Weekday,
        #[serde(default)]
        anchor_date: Option<NaiveDate>,
    },
    #[serde(rename_all = "camelCase")]
    Yearly { dates: Vec<MonthDay> },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MissPolicy {
    Accumulate,
    Sticky,
    #[serde(rename_all = "camelCase")]
    Expire {
        grace_hours: i32,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Schedule {
    #[serde(rename_all = "camelCase")]
    Once {
        #[serde(default)]
        due: Option<NaiveDate>,
    },
    #[serde(rename_all = "camelCase")]
    AfterCompletion { interval: CalendarDuration },
    #[serde(rename_all = "camelCase")]
    Calendar {
        pattern: CalendarPattern,
        miss_policy: MissPolicy,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum SnapMode {
    Next,
    Nearest,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct PreferredDays {
    pub weekdays: Vec<Weekday>,
    pub mode: SnapMode,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SeasonWindow {
    pub start: MonthDay,
    pub end: MonthDay,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum AwayBehavior {
    PauseWhileAway,
    KeepActive,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct TaskModifiers {
    #[serde(default)]
    pub preferred_days: Option<PreferredDays>,
    #[serde(default)]
    pub season: Option<SeasonWindow>,
    #[serde(default)]
    pub lead_days: Option<i32>,
    #[serde(default)]
    pub lead_dueness: Option<f64>,
    #[serde(default)]
    pub away_behavior: Option<AwayBehavior>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Ownership {
    #[default]
    Unassigned,
    #[serde(rename_all = "camelCase")]
    Fixed { user_id: String },
    #[serde(rename_all = "camelCase")]
    Rotating {
        user_ids: Vec<String>,
        #[serde(default)]
        next_index: usize,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskStatusBucket {
    Overdue,
    DueToday,
    Upcoming,
    Anytime,
    Scheduled,
    Fresh,
    Snoozed,
    Paused,
    DormantSeason,
    PausedAway,
    Completed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskProjection {
    pub bucket: TaskStatusBucket,
    pub dueness: Option<f64>,
    pub next_due_date: Option<NaiveDate>,
    pub next_due_at: Option<DateTime<Utc>>,
    pub open_occurrence_count: i32,
    pub open_occurrence_dates: Vec<NaiveDate>,
    pub effective_assignee_id: Option<String>,
    pub last_completed_at: Option<DateTime<Utc>>,
    pub last_completed_by: Option<String>,
    pub reason: String,
}

/// Typed due override distinguishing a timezone-independent civil date (`YYYY-MM-DD`)
/// from an exact timestamp (`RFC3339`, including explicit midnight).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DueOverride {
    Date { date: NaiveDate },
    At { at: DateTime<Utc> },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub slug: String,
    pub title: String,
    pub notes: String,
    pub area_id: Option<String>,
    pub ownership: Ownership,
    pub schedule: Schedule,
    pub modifiers: TaskModifiers,
    pub paused: bool,
    pub snoozed_until: Option<DateTime<Utc>>,
    pub due_override_at: Option<DateTime<Utc>>,
    /// Typed due override (takes precedence over legacy `due_override_at`).
    #[serde(default, skip_serializing)]
    pub due_override: Option<DueOverride>,
    /// Monotonic event ID boundary at which `ownership` was explicitly configured.
    /// Active `Completed` events with `id > ownership_anchor_event_id` fold forward onto `ownership`.
    #[serde(default, skip_serializing)]
    pub ownership_anchor_event_id: Option<String>,
    pub archived_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskWithProjection {
    #[serde(flatten)]
    pub task: Task,
    pub projection: TaskProjection,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskEventKind {
    Created,
    Completed,
    Skipped,
    Snoozed,
    Unsnoozed,
    RuleTriggered,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskEvent {
    pub id: String,
    pub task_id: String,
    pub task_title: String,
    pub kind: TaskEventKind,
    pub actor_user_id: Option<String>,
    pub occurred_at: DateTime<Utc>,
    pub for_occurrence_date: Option<NaiveDate>,
    pub note: Option<String>,
    pub undone_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AwayPeriod {
    pub id: String,
    pub label: String,
    pub start_date: NaiveDate,
    pub end_date: NaiveDate,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RuleMode {
    Enabled,
    Shadow,
    Disabled,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleScript {
    pub id: String,
    pub slug: String,
    pub name: String,
    pub description: String,
    pub mode: RuleMode,
    pub source: String,
    pub current_revision_id: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleRevision {
    pub id: String,
    pub rule_id: String,
    pub revision_number: i32,
    pub source: String,
    pub summary: String,
    pub author_user_id: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleExecutionRecord {
    pub id: String,
    pub rule_id: String,
    pub rule_name: String,
    pub hook: String,
    pub shadow: bool,
    pub actions_json: String,
    pub error: Option<String>,
    pub occurred_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SchedulePreviewRequest {
    pub schedule: Schedule,
    #[serde(default)]
    pub modifiers: TaskModifiers,
    #[serde(default)]
    pub start_date: Option<NaiveDate>,
    #[serde(default)]
    pub anchor_fallback_date: Option<NaiveDate>,
    #[serde(default)]
    pub count: Option<i32>,
    #[serde(default)]
    pub simulate_late_days: Option<i32>,
    #[serde(default)]
    pub simulate_miss_count: Option<i32>,
    #[serde(default)]
    pub include_active_away_periods: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewOccurrence {
    pub date: NaiveDate,
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewMissOutcome {
    pub summary: String,
    pub open_count: i32,
    pub next_due_date: Option<NaiveDate>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SchedulePreviewResponse {
    pub summary: String,
    pub upcoming: Vec<PreviewOccurrence>,
    pub if_completed_late: Vec<PreviewOccurrence>,
    pub if_missed: Option<PreviewMissOutcome>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SimulateTriggerKind {
    Completed,
    Skipped,
    Overdue,
    DayTick,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimulatedRuleAction {
    pub day_offset: i32,
    pub date: NaiveDate,
    pub hook: String,
    pub action_kind: String,
    pub target_task: String,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleSimulateResponse {
    pub valid: bool,
    pub error: Option<String>,
    pub timeline: Vec<SimulatedRuleAction>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WidgetScope {
    Mine,
    Household,
}

/// Which list a widget shows. Mirrors the mobile app's Today and Upcoming tabs.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WidgetView {
    /// Overdue, due today, then coming up soon.
    #[default]
    Today,
    /// Everything with a next due date, soonest first.
    Scheduled,
    /// Unscheduled tasks that can be done any time.
    Anytime,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetTaskItem {
    pub id: String,
    pub title: String,
    pub area_name: Option<String>,
    pub bucket: TaskStatusBucket,
    pub dueness: Option<f64>,
    pub next_due_date: Option<NaiveDate>,
    pub assignee_name: Option<String>,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetSummary {
    pub generated_at: DateTime<Utc>,
    pub overdue_count: i32,
    pub due_today_count: i32,
    /// Number of tasks matching the view before `limit` was applied.
    pub total_count: i32,
    pub items: Vec<WidgetTaskItem>,
}

/// Generates a URL/Starlark-friendly slug from a human title.
pub fn slugify(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut prev_dash = false;
    for ch in input.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() {
        "item".to_string()
    } else {
        out
    }
}
