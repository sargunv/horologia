use crate::lsp::protocol::{CompletionItem, MarkupContent};

pub const COMPLETION_KIND_METHOD: u8 = 2;
pub const COMPLETION_KIND_FUNCTION: u8 = 3;
pub const COMPLETION_KIND_FIELD: u8 = 5;
pub const COMPLETION_KIND_VARIABLE: u8 = 6;
pub const COMPLETION_KIND_VALUE: u8 = 12;
pub const COMPLETION_KIND_SNIPPET: u8 = 15;

pub struct DocEntry {
    pub label: &'static str,
    pub kind: u8,
    pub detail: &'static str,
    pub docs: &'static str,
    pub insert_text: Option<&'static str>,
    pub is_snippet: bool,
}

impl DocEntry {
    pub fn to_completion_item(&self) -> CompletionItem {
        CompletionItem {
            label: self.label.to_string(),
            kind: self.kind,
            detail: Some(self.detail.to_string()),
            documentation: Some(MarkupContent::markdown(self.docs)),
            insert_text: self.insert_text.map(ToOwned::to_owned),
            insert_text_format: self
                .insert_text
                .map(|_| if self.is_snippet { 2 } else { 1 }),
            text_edit: None,
        }
    }

    pub fn hover_markdown(&self) -> String {
        format!("```python\n{}\n```\n\n{}", self.detail, self.docs)
    }
}

pub const HOOK_ENTRIES: &[DocEntry] = &[
    DocEntry {
        label: "on_complete",
        kind: COMPLETION_KIND_SNIPPET,
        detail: "def on_complete(ctx, event) -> list[Action]",
        docs: "Runs whenever a household task is marked completed. Inspect `event.task.slug` and return a list of actions (or `[]`).",
        insert_text: Some(
            "def on_complete(ctx, event):\n    if event.task.slug != \"${1:task-slug}\":\n        return []\n    return [$0]\n",
        ),
        is_snippet: true,
    },
    DocEntry {
        label: "on_skip",
        kind: COMPLETION_KIND_SNIPPET,
        detail: "def on_skip(ctx, event) -> list[Action]",
        docs: "Runs whenever a household task is skipped. Inspect `event.task.slug` and return a list of actions (or `[]`).",
        insert_text: Some(
            "def on_skip(ctx, event):\n    if event.task.slug != \"${1:task-slug}\":\n        return []\n    return [$0]\n",
        ),
        is_snippet: true,
    },
    DocEntry {
        label: "on_overdue",
        kind: COMPLETION_KIND_SNIPPET,
        detail: "def on_overdue(ctx, event) -> list[Action]",
        docs: "Runs when a task transitions into the overdue state. Return actions such as `reassign_task(...)` or `snooze_task(...)`.",
        insert_text: Some(
            "def on_overdue(ctx, event):\n    if event.task.slug != \"${1:task-slug}\":\n        return []\n    return [$0]\n",
        ),
        is_snippet: true,
    },
    DocEntry {
        label: "on_day_tick",
        kind: COMPLETION_KIND_SNIPPET,
        detail: "def on_day_tick(ctx, date) -> list[Action]",
        docs: "Runs once per household civil day (`date` is `YYYY-MM-DD` in the household timezone). Idempotent per rule per date.",
        insert_text: Some(
            "def on_day_tick(ctx, date):\n    if ctx.is_away(date):\n        return []\n    return [$0]\n",
        ),
        is_snippet: true,
    },
];

pub const ACTION_ENTRIES: &[DocEntry] = &[
    DocEntry {
        label: "schedule_task",
        kind: COMPLETION_KIND_FUNCTION,
        detail: "schedule_task(task, due_at, assignee=None, reason=\"\")",
        docs: "Sets a due-time override on an existing task (referenced by slug or ID). `due_at` accepts `YYYY-MM-DD` or an RFC3339 timestamp.",
        insert_text: Some(
            "schedule_task(task=\"${1:task-slug}\", due_at=${2:ctx.today()}, reason=\"${3:}\")",
        ),
        is_snippet: true,
    },
    DocEntry {
        label: "spawn_task",
        kind: COMPLETION_KIND_FUNCTION,
        detail: "spawn_task(title, area=None, due_at=None, assignee=None, notes=\"\")",
        docs: "Creates a new one-off task in the household. `area` accepts an area slug or ID; `assignee` accepts a username or user ID.",
        insert_text: Some(
            "spawn_task(title=\"${1:Task title}\", area=\"${2:area-slug}\", due_at=${3:ctx.today()})",
        ),
        is_snippet: true,
    },
    DocEntry {
        label: "snooze_task",
        kind: COMPLETION_KIND_FUNCTION,
        detail: "snooze_task(task, until, reason=\"\")",
        docs: "Defers an existing task until `until` (`YYYY-MM-DD` or RFC3339 timestamp).",
        insert_text: Some(
            "snooze_task(task=\"${1:task-slug}\", until=${2:ctx.add_days(ctx.today(), 1)}, reason=\"${3:}\")",
        ),
        is_snippet: true,
    },
    DocEntry {
        label: "reassign_task",
        kind: COMPLETION_KIND_FUNCTION,
        detail: "reassign_task(task, user, reason=\"\")",
        docs: "Assigns an existing task to `user` (username or user ID) with fixed ownership.",
        insert_text: Some(
            "reassign_task(task=\"${1:task-slug}\", user=\"${2:username}\", reason=\"${3:}\")",
        ),
        is_snippet: true,
    },
    DocEntry {
        label: "complete_task",
        kind: COMPLETION_KIND_FUNCTION,
        detail: "complete_task(task, reason=\"\")",
        docs: "Marks an existing task completed. Cascaded `on_complete` hooks are guarded against cycles and capped at depth 4.",
        insert_text: Some("complete_task(task=\"${1:task-slug}\", reason=\"${2:}\")"),
        is_snippet: true,
    },
];

pub const CTX_METHODS: &[DocEntry] = &[
    DocEntry {
        label: "task",
        kind: COMPLETION_KIND_METHOD,
        detail: "ctx.task(slug) -> dict | None",
        docs: "Looks up a task by slug or ID. Returns a read-only copy dict with `id`, `slug`, `title`, `area_id`, and `paused`, or `None`.",
        insert_text: Some("task(\"${1:task-slug}\")"),
        is_snippet: true,
    },
    DocEntry {
        label: "user",
        kind: COMPLETION_KIND_METHOD,
        detail: "ctx.user(username_or_id) -> dict | None",
        docs: "Looks up a household member by username or ID. Returns a dict with `id`, `username`, `display_name`, `accent_color`, and `is_admin`, or `None`.",
        insert_text: Some("user(\"${1:username}\")"),
        is_snippet: true,
    },
    DocEntry {
        label: "area",
        kind: COMPLETION_KIND_METHOD,
        detail: "ctx.area(slug_or_id) -> dict | None",
        docs: "Looks up an area by slug or ID. Returns a dict with `id`, `slug`, `name`, `icon`, `color`, and `sort_order`, or `None`.",
        insert_text: Some("area(\"${1:area-slug}\")"),
        is_snippet: true,
    },
    DocEntry {
        label: "completion_count",
        kind: COMPLETION_KIND_METHOD,
        detail: "ctx.completion_count(task_slug) -> int",
        docs: "Returns the total number of non-undone completions recorded for `task_slug` (or task ID).",
        insert_text: Some("completion_count(\"${1:task-slug}\")"),
        is_snippet: true,
    },
    DocEntry {
        label: "today",
        kind: COMPLETION_KIND_METHOD,
        detail: "ctx.today() -> str",
        docs: "Returns today's civil date (`YYYY-MM-DD`) in the household timezone.",
        insert_text: Some("today()"),
        is_snippet: false,
    },
    DocEntry {
        label: "now",
        kind: COMPLETION_KIND_METHOD,
        detail: "ctx.now() -> str",
        docs: "Returns the current timestamp as an RFC3339 string in the household timezone.",
        insert_text: Some("now()"),
        is_snippet: false,
    },
    DocEntry {
        label: "is_away",
        kind: COMPLETION_KIND_METHOD,
        detail: "ctx.is_away(date_str=None) -> bool",
        docs: "Returns `True` if `date_str` (defaults to `ctx.today()`) falls within any configured household away period.",
        insert_text: Some("is_away(${1:})"),
        is_snippet: true,
    },
    DocEntry {
        label: "next_morning",
        kind: COMPLETION_KIND_METHOD,
        detail: "ctx.next_morning(date_str, hour=9, minute=0) -> str",
        docs: "Returns an RFC3339 timestamp for the day after `date_str` (`YYYY-MM-DD`) at `hour:minute` in the household timezone.",
        insert_text: Some("next_morning(${1:local.date}, hour=${2:9}, minute=${3:0})"),
        is_snippet: true,
    },
    DocEntry {
        label: "add_hours",
        kind: COMPLETION_KIND_METHOD,
        detail: "ctx.add_hours(rfc3339_str, hours) -> str",
        docs: "Adds `hours` (integer, may be negative) to an RFC3339 timestamp and returns the shifted RFC3339 string in the household timezone.",
        insert_text: Some("add_hours(${1:ctx.now()}, ${2:2})"),
        is_snippet: true,
    },
    DocEntry {
        label: "add_days",
        kind: COMPLETION_KIND_METHOD,
        detail: "ctx.add_days(date_str, days) -> str",
        docs: "Adds `days` (integer, may be negative) to a `YYYY-MM-DD` civil date string and returns `YYYY-MM-DD`.",
        insert_text: Some("add_days(${1:ctx.today()}, ${2:1})"),
        is_snippet: true,
    },
];

pub const EVENT_FIELDS: &[DocEntry] = &[
    DocEntry {
        label: "kind",
        kind: COMPLETION_KIND_FIELD,
        detail: "event.kind: str",
        docs: "Trigger event kind: `\"completed\"`, `\"skipped\"`, or `\"overdue\"`.",
        insert_text: None,
        is_snippet: false,
    },
    DocEntry {
        label: "task",
        kind: COMPLETION_KIND_FIELD,
        detail: "event.task: struct(id, slug, title)",
        docs: "Task that triggered the hook. Access `event.task.id`, `event.task.slug`, and `event.task.title`.",
        insert_text: None,
        is_snippet: false,
    },
    DocEntry {
        label: "actor_user_id",
        kind: COMPLETION_KIND_FIELD,
        detail: "event.actor_user_id: str | None",
        docs: "ID of the household member who triggered the event, or `None` if triggered by a rule or system.",
        insert_text: None,
        is_snippet: false,
    },
    DocEntry {
        label: "occurred_at",
        kind: COMPLETION_KIND_FIELD,
        detail: "event.occurred_at: str",
        docs: "UTC RFC3339 timestamp when the event occurred.",
        insert_text: None,
        is_snippet: false,
    },
    DocEntry {
        label: "occurred_at_local",
        kind: COMPLETION_KIND_FIELD,
        detail: "event.occurred_at_local: struct(date, hour, minute, rfc3339, add_hours)",
        docs: "Event timestamp decomposed in the household's local timezone.",
        insert_text: None,
        is_snippet: false,
    },
];

pub const EVENT_TASK_FIELDS: &[DocEntry] = &[
    DocEntry {
        label: "id",
        kind: COMPLETION_KIND_FIELD,
        detail: "event.task.id: str",
        docs: "Stable unique identifier (UUID) of the triggering task.",
        insert_text: None,
        is_snippet: false,
    },
    DocEntry {
        label: "slug",
        kind: COMPLETION_KIND_FIELD,
        detail: "event.task.slug: str",
        docs: "URL/Starlark-friendly slug of the triggering task (e.g. `\"wash-bedsheets\"`).",
        insert_text: None,
        is_snippet: false,
    },
    DocEntry {
        label: "title",
        kind: COMPLETION_KIND_FIELD,
        detail: "event.task.title: str",
        docs: "Human-readable title of the triggering task.",
        insert_text: None,
        is_snippet: false,
    },
];

pub const EVENT_LOCAL_FIELDS: &[DocEntry] = &[
    DocEntry {
        label: "date",
        kind: COMPLETION_KIND_FIELD,
        detail: "event.occurred_at_local.date: str",
        docs: "Local civil date (`YYYY-MM-DD`) in the household timezone.",
        insert_text: None,
        is_snippet: false,
    },
    DocEntry {
        label: "hour",
        kind: COMPLETION_KIND_FIELD,
        detail: "event.occurred_at_local.hour: int",
        docs: "Local 24-hour clock hour (`0`–`23`) in the household timezone.",
        insert_text: None,
        is_snippet: false,
    },
    DocEntry {
        label: "minute",
        kind: COMPLETION_KIND_FIELD,
        detail: "event.occurred_at_local.minute: int",
        docs: "Local minute (`0`–`59`) in the household timezone.",
        insert_text: None,
        is_snippet: false,
    },
    DocEntry {
        label: "rfc3339",
        kind: COMPLETION_KIND_FIELD,
        detail: "event.occurred_at_local.rfc3339: str",
        docs: "RFC3339 timestamp with the household timezone's local UTC offset.",
        insert_text: None,
        is_snippet: false,
    },
    DocEntry {
        label: "add_hours",
        kind: COMPLETION_KIND_METHOD,
        detail: "event.occurred_at_local.add_hours(hours) -> str",
        docs: "Returns an RFC3339 timestamp shifted by `hours` from `event.occurred_at_local` in the household timezone.",
        insert_text: Some("add_hours(${1:2})"),
        is_snippet: true,
    },
];

pub fn lookup_hover(symbol: &str) -> Option<String> {
    if symbol == "ctx" {
        return Some(
            "```python\nctx: struct\n```\n\nRead-only household context snapshot. Methods: `task`, `user`, `area`, `completion_count`, `today`, `now`, `is_away`, `next_morning`, `add_hours`, `add_days`."
                .to_string(),
        );
    }
    if symbol == "event" {
        return Some(
            "```python\nevent: struct\n```\n\nTrigger event passed to `on_complete`, `on_skip`, and `on_overdue`. Fields: `kind`, `task`, `actor_user_id`, `occurred_at`, `occurred_at_local`."
                .to_string(),
        );
    }

    if let Some(member) = symbol.strip_prefix("ctx.") {
        return CTX_METHODS
            .iter()
            .find(|e| e.label == member)
            .map(DocEntry::hover_markdown);
    }
    if let Some(member) = symbol.strip_prefix("event.task.") {
        return EVENT_TASK_FIELDS
            .iter()
            .find(|e| e.label == member)
            .map(DocEntry::hover_markdown);
    }
    if let Some(member) = symbol.strip_prefix("event.occurred_at_local.") {
        return EVENT_LOCAL_FIELDS
            .iter()
            .find(|e| e.label == member)
            .map(DocEntry::hover_markdown);
    }
    if let Some(member) = symbol.strip_prefix("event.") {
        return EVENT_FIELDS
            .iter()
            .find(|e| e.label == member)
            .map(DocEntry::hover_markdown);
    }

    if let Some(entry) = HOOK_ENTRIES.iter().find(|e| e.label == symbol) {
        return Some(entry.hover_markdown());
    }
    if let Some(entry) = ACTION_ENTRIES.iter().find(|e| e.label == symbol) {
        return Some(entry.hover_markdown());
    }

    None
}
