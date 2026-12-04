-- Embedded AI Steward sessions, message history, and reviewable proposals.
CREATE TABLE agent_sessions (
    id                 TEXT PRIMARY KEY NOT NULL,
    title              TEXT NOT NULL,
    created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at         TEXT NOT NULL,
    updated_at         TEXT NOT NULL
);

CREATE INDEX idx_agent_sessions_updated ON agent_sessions(updated_at DESC);

CREATE TABLE agent_messages (
    id              TEXT PRIMARY KEY NOT NULL,
    session_id      TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
    role            TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content         TEXT NOT NULL,
    thinking        TEXT NOT NULL DEFAULT '',
    tool_calls_json TEXT NOT NULL DEFAULT '[]',
    parts_json      TEXT NOT NULL DEFAULT '[]',
    created_at      TEXT NOT NULL
);

CREATE INDEX idx_agent_messages_session ON agent_messages(session_id, created_at ASC, id ASC);

CREATE TABLE agent_proposals (
    id                 TEXT PRIMARY KEY NOT NULL,
    session_id         TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
    status             TEXT NOT NULL CHECK (status IN ('pending', 'applying', 'applied', 'dismissed')),
    kind               TEXT NOT NULL,
    title              TEXT NOT NULL,
    summary            TEXT NOT NULL,
    action_json        TEXT NOT NULL,
    preview_json       TEXT,
    result_summary     TEXT,
    applied_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at         TEXT NOT NULL,
    resolved_at        TEXT
);

CREATE INDEX idx_agent_proposals_session ON agent_proposals(session_id, created_at ASC, id ASC);
