-- Baseline boundary for pure event-derived rotating ownership: active `completed`
-- events written after `ownership_anchor_event_id` fold forward onto `ownership_json`.
ALTER TABLE tasks ADD COLUMN ownership_anchor_event_id TEXT;

-- Typed due override (`{"kind":"date","date":"YYYY-MM-DD"}` or `{"kind":"at","at":"RFC3339"}`),
-- keeping civil dates timezone-independent and preserving explicit midnight timestamps.
ALTER TABLE tasks ADD COLUMN due_override_json TEXT;

-- Forward event facts so undo simply recomputes derived task state instead of
-- reverse-patching mutable snapshots.
ALTER TABLE task_events ADD COLUMN snooze_until TEXT;
ALTER TABLE task_events ADD COLUMN due_override_json TEXT;

-- Persist per-action Starlark idempotency keys atomically with each mutation.
CREATE TABLE rule_action_idempotency (
    action_key TEXT PRIMARY KEY NOT NULL,
    applied_at TEXT NOT NULL,
    result_event_id TEXT
);

-- Persist evaluated Starlark rule actions and cascade guard state before applying
-- them so crash retries replay the frozen action list with original cascade ancestry.
CREATE TABLE rule_pending_runs (
    idempotency_key    TEXT PRIMARY KEY NOT NULL,
    rule_id            TEXT NOT NULL REFERENCES rule_scripts(id) ON DELETE CASCADE,
    rule_name          TEXT NOT NULL,
    hook               TEXT NOT NULL,
    trigger_ref        TEXT NOT NULL,
    actions_json       TEXT NOT NULL,
    cascade_guard_json TEXT NOT NULL,
    occurred_at        TEXT NOT NULL
);
