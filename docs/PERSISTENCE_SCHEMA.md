# CORTEX Night Shift Crew — Persistence Schema & Restart Guarantees

This document describes the Cloudflare D1 persistence layer (`cortex-nightshift-db`) introduced in Phase 3 for `worker/index.ts`, `worker/persistence.ts`, and `worker/migrations/0001_initial_state.sql`.

## Database Binding

- **Binding name**: `DB`
- **Database name**: `cortex-nightshift-db`
- **Database ID**: `5e619a18-5b53-454c-8b93-8d0e57cc4f31`
- **Migration file**: `worker/migrations/0001_initial_state.sql`
- **Storage mode reporting**:
  - `/readyz` and `/api/health` report `"storage": "cloudflare-d1"` when `env.DB` is bound.
  - Only unit tests running without `env.DB` report `"storage": "ephemeral-worker-memory"`.

## Normalized Schema (`0001_initial_state.sql`)

| Table | Purpose | Primary Key / Uniqueness |
| --- | --- | --- |
| `control_plane_state` | Singleton (`id = 1`) storing `autonomy_level`, `kill_switch_engaged`, `kill_switch_reason`, `nodes_json`, `incidents_json`, `experiments_json`, `updated_at`, and monotonic `version`. | `id INTEGER PRIMARY KEY CHECK (id = 1)` |
| `audit_ledger` | Tamper-evident SHA-256 hash-chained records (`record_index`, `timestamp`, `event_type`, `actor`, `correlation_id`, `payload_json`, `prev_hash`, `record_hash`). | `id TEXT PRIMARY KEY`, `record_index INTEGER UNIQUE` |
| `approvals` | Operator approval requests (`action`, `service`, `status`, `created_at`, `expires_at`, `resolved_at`, `decision`, `payload_json`). | `id TEXT PRIMARY KEY` |
| `operations` | Executed/blocked/pending tool actions (`timestamp`, `action`, `service`, `status`, `approval_id`, `payload_json`). | `id TEXT PRIMARY KEY` |
| `events` | Bounded operator & system timeline events (`timestamp`, `type`, `payload_json`). | `id TEXT PRIMARY KEY` |
| `nightshift_issues` | Deterministic `NSI-<12 hex>` triage records (`rule`, `component`, `message`, `risk`, `policy_action`, `auto_fix_allowed`, `status`, `attempts`, `line`, `last_error`, `branch`, `updated_at`, `history_json`). | `id TEXT PRIMARY KEY` |
| `nightshift_jobs` | Async/scheduled Night Shift job tracking (`job_type`, `status`, `payload_json`, `created_at`, `updated_at`). | `id TEXT PRIMARY KEY` |

## Restart, Idempotency & Fail-Closed Guarantees

1. **Hydration on Request**:
   - When `env.DB` is bound, `loadPersistedState()` loads `control_plane_state`, `audit_ledger`, `approvals`, `operations`, `events`, and `nightshift_issues` before serving any `/readyz` or `/api/*` request.
   - `GET` requests only read from D1 and never perform implicit writes.
2. **Atomic Persistence**:
   - Control-plane mutations (`events/emit`, `events/clear`, `cortex/autonomy`, `cortex/kill-switch`, `cortex/approvals/resolve`, `tools/action`, `chaos/inject`, `chaos/clear`, `pipeline/run`, `nightshift/triage`) persist via `db.batch([...])` (single transaction in D1).
   - `nightshift_issues` upserts are idempotent on `id` (`NSI-<12 hex>`).
3. **Fail-Closed Write Semantics**:
   - D1 write errors are **never** swallowed. If `db.batch()` or `.run()` fails or returns `success: false`, `PersistentStorageError` is thrown and the Worker returns HTTP `503` (`{"error": "Persistent storage write failed."}`).
4. **Approval Idempotency Across Restarts**:
   - Because `approvals` status (`pending`, `approved`, `rejected`, `expired`) is persisted to D1, resolving an already-resolved approval after a Worker restart still returns HTTP `409` (`already_resolved`).
5. **Secret Hygiene**:
   - Operator tokens (`CORTEX_OPERATOR_TOKEN`), SonarQube tokens (`SONAR_TOKEN`), and `Authorization` headers are never written to D1 tables or `audit_ledger` payloads.
