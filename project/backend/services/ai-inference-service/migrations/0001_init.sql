-- ai_db initial schema (Cloudflare D1 / SQLite)

CREATE TABLE IF NOT EXISTS workspace_token_usage (
    workspace_id TEXT NOT NULL,
    usage_date TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, usage_date)
);

CREATE TABLE IF NOT EXISTS circuit_breaker_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    state TEXT NOT NULL DEFAULT 'CLOSED',
    consecutive_failures INTEGER NOT NULL DEFAULT 0,
    opened_at_ms INTEGER,
    updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO circuit_breaker_state (id, state, consecutive_failures, opened_at_ms, updated_at)
VALUES (1, 'CLOSED', 0, NULL, '2026-01-01T00:00:00.000Z');

CREATE TABLE IF NOT EXISTS mock_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    mode TEXT NOT NULL DEFAULT 'normal',
    updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO mock_config (id, mode, updated_at)
VALUES (1, 'normal', '2026-01-01T00:00:00.000Z');

CREATE TABLE IF NOT EXISTS inbox_events (
    event_id TEXT PRIMARY KEY,
    event_type TEXT NOT NULL,
    processed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS outbox_events (
    event_id TEXT PRIMARY KEY,
    event_type TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    correlation_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    published_at TEXT,
    created_at TEXT NOT NULL
);
