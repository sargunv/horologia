PRAGMA foreign_keys = ON;

CREATE TABLE household_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT NOT NULL,
    timezone TEXT NOT NULL
);

INSERT INTO household_settings (id, name, timezone)
VALUES (1, 'Our Home', 'UTC');

CREATE TABLE users (
    id TEXT PRIMARY KEY NOT NULL,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT,
    oidc_sub TEXT UNIQUE,
    accent_color TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE sessions (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX idx_sessions_user_id ON sessions(user_id);
CREATE INDEX idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE api_tokens (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    prefix TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    last_used_at TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX idx_api_tokens_user_id ON api_tokens(user_id);

CREATE TABLE areas (
    id TEXT PRIMARY KEY NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    icon TEXT NOT NULL,
    color TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE tasks (
    id TEXT PRIMARY KEY NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    area_id TEXT REFERENCES areas(id) ON DELETE SET NULL,
    ownership_json TEXT NOT NULL,
    schedule_json TEXT NOT NULL,
    modifiers_json TEXT NOT NULL,
    paused INTEGER NOT NULL DEFAULT 0,
    snoozed_until TEXT,
    due_override_at TEXT,
    archived_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX idx_tasks_area_id ON tasks(area_id);
CREATE INDEX idx_tasks_archived_at ON tasks(archived_at);

CREATE TABLE task_events (
    id TEXT PRIMARY KEY NOT NULL,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    task_title TEXT NOT NULL,
    kind TEXT NOT NULL,
    actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    occurred_at TEXT NOT NULL,
    for_occurrence_date TEXT,
    note TEXT,
    undone_at TEXT
);

CREATE INDEX idx_task_events_task_id_occurred_at ON task_events(task_id, occurred_at DESC);
CREATE INDEX idx_task_events_occurred_at ON task_events(occurred_at DESC);

CREATE TABLE away_periods (
    id TEXT PRIMARY KEY NOT NULL,
    label TEXT NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX idx_away_periods_dates ON away_periods(start_date, end_date);

CREATE TABLE rule_scripts (
    id TEXT PRIMARY KEY NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    mode TEXT NOT NULL,
    source TEXT NOT NULL,
    current_revision_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE rule_revisions (
    id TEXT PRIMARY KEY NOT NULL,
    rule_id TEXT NOT NULL REFERENCES rule_scripts(id) ON DELETE CASCADE,
    revision_number INTEGER NOT NULL,
    source TEXT NOT NULL,
    summary TEXT NOT NULL,
    author_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    UNIQUE(rule_id, revision_number)
);

CREATE INDEX idx_rule_revisions_rule_id ON rule_revisions(rule_id, revision_number DESC);

CREATE TABLE rule_executions (
    id TEXT PRIMARY KEY NOT NULL,
    rule_id TEXT NOT NULL REFERENCES rule_scripts(id) ON DELETE CASCADE,
    rule_name TEXT NOT NULL,
    hook TEXT NOT NULL,
    shadow INTEGER NOT NULL DEFAULT 0,
    actions_json TEXT NOT NULL,
    error TEXT,
    idempotency_key TEXT UNIQUE,
    occurred_at TEXT NOT NULL
);

CREATE INDEX idx_rule_executions_rule_id ON rule_executions(rule_id, occurred_at DESC);
