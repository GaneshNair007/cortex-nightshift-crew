-- Migration 0001: Initial persistent state schema for CORTEX Night Shift Crew (Cloudflare D1)

CREATE TABLE IF NOT EXISTS control_plane_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  autonomy_level INTEGER NOT NULL DEFAULT 2,
  kill_switch_engaged INTEGER NOT NULL DEFAULT 0,
  kill_switch_reason TEXT NOT NULL DEFAULT '',
  nodes_json TEXT NOT NULL,
  incidents_json TEXT NOT NULL,
  experiments_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS audit_ledger (
  id TEXT PRIMARY KEY,
  record_index INTEGER NOT NULL UNIQUE,
  timestamp TEXT NOT NULL,
  event_type TEXT NOT NULL,
  actor TEXT NOT NULL,
  correlation_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  record_hash TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_ledger_index ON audit_ledger (record_index);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  service TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  resolved_at TEXT,
  decision TEXT,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_approvals_status ON approvals (status);

CREATE TABLE IF NOT EXISTS operations (
  id TEXT PRIMARY KEY,
  timestamp TEXT NOT NULL,
  action TEXT NOT NULL,
  service TEXT NOT NULL,
  status TEXT NOT NULL,
  approval_id TEXT,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_operations_timestamp ON operations (timestamp);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  timestamp TEXT NOT NULL,
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_timestamp ON events (timestamp);

CREATE TABLE IF NOT EXISTS nightshift_issues (
  id TEXT PRIMARY KEY,
  rule TEXT NOT NULL,
  component TEXT NOT NULL,
  message TEXT NOT NULL,
  risk TEXT NOT NULL,
  policy_action TEXT NOT NULL,
  auto_fix_allowed INTEGER NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  line INTEGER,
  last_error TEXT NOT NULL DEFAULT '',
  branch TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  history_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_nightshift_issues_status ON nightshift_issues (status);

CREATE TABLE IF NOT EXISTS nightshift_jobs (
  id TEXT PRIMARY KEY,
  job_type TEXT NOT NULL,
  status TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_nightshift_jobs_status ON nightshift_jobs (status);
