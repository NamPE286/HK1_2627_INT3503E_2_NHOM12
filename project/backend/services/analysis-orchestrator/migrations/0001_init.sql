-- analysis_db initial schema (Cloudflare D1 / SQLite)

CREATE TABLE IF NOT EXISTS lint_runs (
    run_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    document_version INTEGER NOT NULL DEFAULT 1,
    title TEXT,
    status TEXT NOT NULL CHECK (status IN ('STATIC_DONE', 'AI_RUNNING', 'COMPLETED', 'DEGRADED', 'FAILED')),
    ai_status TEXT NOT NULL CHECK (ai_status IN ('PENDING', 'RUNNING', 'COMPLETED', 'UNAVAILABLE', 'SKIPPED')),
    ai_degraded_reason TEXT,
    static_duration_ms REAL NOT NULL DEFAULT 0,
    ai_duration_ms REAL,
    deduplicated_count INTEGER NOT NULL DEFAULT 0,
    static_diagnostics_json TEXT NOT NULL DEFAULT '[]',
    ai_diagnostics_json TEXT NOT NULL DEFAULT '[]',
    merged_diagnostics_json TEXT NOT NULL DEFAULT '[]',
    metrics_json TEXT NOT NULL,
    overall_score INTEGER NOT NULL DEFAULT 100,
    diagnostic_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lint_runs_workspace ON lint_runs(workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS idempotency_keys (
    idem_key TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    run_id TEXT NOT NULL,
    created_at TEXT NOT NULL
);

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
