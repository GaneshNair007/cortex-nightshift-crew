import {
  ApprovalRecord,
  ChaosExperiment,
  ControlPlaneState,
  createControlPlaneState,
  ensureSeededLedger,
  EventRecord,
  IncidentRecord,
  LedgerRecord,
  OperationRecord,
  RecordData,
  ServiceNode,
} from "./controlPlane";
import {
  createNightShiftState,
  NightShiftIssueHistoryEntry,
  NightShiftIssueRecord,
  NightShiftState,
  PolicyAction,
  RiskLevel,
} from "./nightshift";

export type StorageMode = "cloudflare-d1" | "ephemeral-worker-memory";

export class PersistentStorageError extends Error {
  constructor(message = "Persistent storage write failed.") {
    super(message);
    this.name = "PersistentStorageError";
  }
}

export function getStorageMode(env?: Pick<Env, "DB">): StorageMode {
  return env?.DB ? "cloudflare-d1" : "ephemeral-worker-memory";
}

interface ControlPlaneStateRow {
  id: number;
  autonomy_level: number;
  kill_switch_engaged: number;
  kill_switch_reason: string;
  nodes_json: string;
  incidents_json: string;
  experiments_json: string;
  updated_at: string;
  version: number;
}

interface AuditLedgerRow {
  id: string;
  record_index: number;
  timestamp: string;
  event_type: string;
  actor: string;
  correlation_id: string;
  payload_json: string;
  prev_hash: string;
  record_hash: string;
}

interface ApprovalRow {
  id: string;
  action: string;
  service: string;
  status: string;
  created_at: number;
  expires_at: number;
  resolved_at: string | null;
  decision: string | null;
  payload_json: string;
}

interface OperationRow {
  id: string;
  timestamp: string;
  action: string;
  service: string;
  status: string;
  approval_id: string | null;
  payload_json: string;
}

interface EventRow {
  id: string;
  timestamp: string;
  type: string;
  payload_json: string;
}

interface NightShiftIssueRow {
  id: string;
  rule: string;
  component: string;
  message: string;
  risk: string;
  policy_action: string;
  auto_fix_allowed: number;
  status: string;
  attempts: number;
  line: number | null;
  last_error: string;
  branch: string;
  updated_at: string;
  history_json: string;
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function loadPersistedState(
  db: D1Database | undefined,
  controlPlaneState: ControlPlaneState,
  nightShiftState: NightShiftState,
): Promise<void> {
  if (!db) {
    await ensureSeededLedger(controlPlaneState);
    return;
  }

  // Reset in-memory isolate state before hydrating from D1 so any previously
  // failed (503) mutation in the same isolate can never leak into later reads.
  const freshControlPlane = createControlPlaneState();
  Object.assign(controlPlaneState, freshControlPlane);
  const freshNightShift = createNightShiftState();
  nightShiftState.issues.clear();
  for (const [id, issue] of freshNightShift.issues.entries()) {
    nightShiftState.issues.set(id, issue);
  }

  let cpRow: ControlPlaneStateRow | null;
  let ledgerRes: D1Result<AuditLedgerRow>;
  let approvalsRes: D1Result<ApprovalRow>;
  let operationsRes: D1Result<OperationRow>;
  let eventsRes: D1Result<EventRow>;
  let issuesRes: D1Result<NightShiftIssueRow>;

  try {
    cpRow = await db
      .prepare(
        "SELECT id, autonomy_level, kill_switch_engaged, kill_switch_reason, nodes_json, incidents_json, experiments_json, updated_at, version FROM control_plane_state WHERE id = 1",
      )
      .first<ControlPlaneStateRow>();

    ledgerRes = await db
      .prepare(
        "SELECT id, record_index, timestamp, event_type, actor, correlation_id, payload_json, prev_hash, record_hash FROM audit_ledger ORDER BY record_index ASC",
      )
      .all<AuditLedgerRow>();

    approvalsRes = await db
      .prepare(
        "SELECT id, action, service, status, created_at, expires_at, resolved_at, decision, payload_json FROM approvals ORDER BY created_at ASC",
      )
      .all<ApprovalRow>();

    operationsRes = await db
      .prepare(
        "SELECT id, timestamp, action, service, status, approval_id, payload_json FROM operations ORDER BY timestamp ASC",
      )
      .all<OperationRow>();

    eventsRes = await db
      .prepare(
        "SELECT id, timestamp, type, payload_json FROM events ORDER BY timestamp ASC",
      )
      .all<EventRow>();

    issuesRes = await db
      .prepare(
        "SELECT id, rule, component, message, risk, policy_action, auto_fix_allowed, status, attempts, line, last_error, branch, updated_at, history_json FROM nightshift_issues ORDER BY updated_at ASC",
      )
      .all<NightShiftIssueRow>();
  } catch {
    throw new PersistentStorageError("Persistent storage read failed.");
  }

  const hasPersistedControlPlane = cpRow !== null;
  if (cpRow) {
    controlPlaneState.autonomy_level = cpRow.autonomy_level;
    controlPlaneState.kill_switch_engaged = Boolean(cpRow.kill_switch_engaged);
    controlPlaneState.kill_switch_reason = cpRow.kill_switch_reason || "";
    controlPlaneState.nodes = safeJsonParse<ServiceNode[]>(
      cpRow.nodes_json,
      controlPlaneState.nodes,
    );
    controlPlaneState.incidents = safeJsonParse<IncidentRecord[]>(
      cpRow.incidents_json,
      controlPlaneState.incidents,
    );
    controlPlaneState.experiments = safeJsonParse<ChaosExperiment[]>(
      cpRow.experiments_json,
      controlPlaneState.experiments,
    );
  }

  if (ledgerRes.results.length > 0) {
    controlPlaneState.ledger = ledgerRes.results.map(
      (row): LedgerRecord => ({
        timestamp: row.timestamp,
        event_type: row.event_type,
        actor: row.actor,
        correlation_id: row.correlation_id,
        payload: safeJsonParse<RecordData>(row.payload_json, {}),
        previous_hash: row.prev_hash,
        hash: row.record_hash,
      }),
    );
    controlPlaneState.ledgerInitialized = true;
  } else {
    await ensureSeededLedger(controlPlaneState);
  }

  if (hasPersistedControlPlane || approvalsRes.results.length > 0) {
    controlPlaneState.approvals = approvalsRes.results.map((row): ApprovalRecord => {
      const extra = safeJsonParse<{
        incident_id?: string;
        params?: RecordData;
        risk_score?: number;
        ttl_seconds?: number;
      }>(row.payload_json, {});
      return {
        approval_id: row.id,
        incident_id: extra.incident_id,
        action_type: row.action,
        params: extra.params ?? (row.service ? { target: row.service } : {}),
        risk_score: typeof extra.risk_score === "number" ? extra.risk_score : 50,
        created_at: row.created_at,
        ttl_seconds:
          typeof extra.ttl_seconds === "number"
            ? extra.ttl_seconds
            : Math.max(0, row.expires_at - row.created_at),
        status: row.status,
      };
    });
  }

  if (hasPersistedControlPlane || operationsRes.results.length > 0) {
    controlPlaneState.operations = operationsRes.results.map((row): OperationRecord => {
      const extra = safeJsonParse<{
        risk_score?: number;
        guard_decision?: string | null;
        verification_outcome?: string | null;
        executed_at?: string | null;
      }>(row.payload_json, {});
      return {
        proposal_id: row.id,
        action_type: row.action,
        target: row.service,
        status: row.status,
        risk_score: typeof extra.risk_score === "number" ? extra.risk_score : 0,
        guard_decision: extra.guard_decision ?? null,
        verification_outcome: extra.verification_outcome ?? null,
        created_at: row.timestamp,
        executed_at: extra.executed_at ?? null,
      };
    });
  }

  if (hasPersistedControlPlane || eventsRes.results.length > 0) {
    controlPlaneState.events = eventsRes.results.map(
      (row): EventRecord => ({
        event_id: row.id,
        timestamp: row.timestamp,
        type: row.type,
        payload: safeJsonParse<RecordData>(row.payload_json, {}),
      }),
    );
  }

  if (issuesRes.results.length > 0) {
    nightShiftState.issues.clear();
    for (const row of issuesRes.results) {
      const issue: NightShiftIssueRecord = {
        id: row.id,
        rule: row.rule,
        component: row.component,
        message: row.message,
        risk: row.risk as RiskLevel,
        policy_action: row.policy_action as PolicyAction,
        auto_fix_allowed: Boolean(row.auto_fix_allowed),
        status: row.status,
        attempts: row.attempts,
        line: row.line,
        last_error: row.last_error,
        branch: row.branch,
        updated_at: row.updated_at,
        history: safeJsonParse<NightShiftIssueHistoryEntry[]>(row.history_json, []),
      };
      nightShiftState.issues.set(issue.id, issue);
    }
  }
}

export async function persistControlPlaneState(
  db: D1Database | undefined,
  state: ControlPlaneState,
): Promise<void> {
  if (!db) {
    return;
  }

  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO control_plane_state (
           id, autonomy_level, kill_switch_engaged, kill_switch_reason,
           nodes_json, incidents_json, experiments_json, updated_at, version
         ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, 1)
         ON CONFLICT(id) DO UPDATE SET
           autonomy_level = excluded.autonomy_level,
           kill_switch_engaged = excluded.kill_switch_engaged,
           kill_switch_reason = excluded.kill_switch_reason,
           nodes_json = excluded.nodes_json,
           incidents_json = excluded.incidents_json,
           experiments_json = excluded.experiments_json,
           updated_at = excluded.updated_at,
           version = control_plane_state.version + 1`,
      )
      .bind(
        state.autonomy_level,
        state.kill_switch_engaged ? 1 : 0,
        state.kill_switch_reason,
        JSON.stringify(state.nodes),
        JSON.stringify(state.incidents),
        JSON.stringify(state.experiments),
        now,
      ),
    db.prepare("DELETE FROM audit_ledger"),
  ];

  state.ledger.forEach((rec, index) => {
    statements.push(
      db
        .prepare(
          `INSERT INTO audit_ledger (
             id, record_index, timestamp, event_type, actor, correlation_id,
             payload_json, prev_hash, record_hash
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          `${index}:${rec.hash}`,
          index,
          rec.timestamp,
          rec.event_type,
          rec.actor,
          rec.correlation_id,
          JSON.stringify(rec.payload),
          rec.previous_hash,
          rec.hash,
        ),
    );
  });

  statements.push(db.prepare("DELETE FROM approvals"));
  for (const approval of state.approvals) {
    const service =
      typeof approval.params.target === "string"
        ? approval.params.target
        : typeof approval.params.service === "string"
          ? approval.params.service
          : "";
    const resolvedAt =
      approval.status === "pending" ? null : now;
    const decision =
      approval.status === "pending" ? null : approval.status;
    statements.push(
      db
        .prepare(
          `INSERT INTO approvals (
             id, action, service, status, created_at, expires_at,
             resolved_at, decision, payload_json
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          approval.approval_id,
          approval.action_type,
          service,
          approval.status,
          approval.created_at,
          approval.created_at + approval.ttl_seconds,
          resolvedAt,
          decision,
          JSON.stringify({
            incident_id: approval.incident_id ?? null,
            params: approval.params,
            risk_score: approval.risk_score,
            ttl_seconds: approval.ttl_seconds,
          }),
        ),
    );
  }

  statements.push(db.prepare("DELETE FROM operations"));
  for (const op of state.operations) {
    statements.push(
      db
        .prepare(
          `INSERT INTO operations (
             id, timestamp, action, service, status, approval_id, payload_json
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          op.proposal_id,
          op.created_at,
          op.action_type,
          op.target,
          op.status,
          null,
          JSON.stringify({
            risk_score: op.risk_score,
            guard_decision: op.guard_decision,
            verification_outcome: op.verification_outcome,
            executed_at: op.executed_at,
          }),
        ),
    );
  }

  statements.push(db.prepare("DELETE FROM events"));
  for (const evt of state.events) {
    statements.push(
      db
        .prepare(
          `INSERT INTO events (id, timestamp, type, payload_json)
           VALUES (?, ?, ?, ?)`,
        )
        .bind(
          evt.event_id,
          evt.timestamp,
          evt.type,
          JSON.stringify(evt.payload),
        ),
    );
  }

  try {
    const results = await db.batch(statements);
    if (results.some((res) => res && res.success === false)) {
      throw new PersistentStorageError("Persistent storage write failed.");
    }
  } catch (err) {
    if (err instanceof PersistentStorageError) {
      throw err;
    }
    throw new PersistentStorageError("Persistent storage write failed.");
  }
}

export async function persistNightShiftIssue(
  db: D1Database | undefined,
  issue: NightShiftIssueRecord,
): Promise<void> {
  if (!db) {
    return;
  }

  try {
    const result = await db
      .prepare(
        `INSERT INTO nightshift_issues (
           id, rule, component, message, risk, policy_action, auto_fix_allowed,
           status, attempts, line, last_error, branch, updated_at, history_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           rule = excluded.rule,
           component = excluded.component,
           message = excluded.message,
           risk = excluded.risk,
           policy_action = excluded.policy_action,
           auto_fix_allowed = excluded.auto_fix_allowed,
           status = excluded.status,
           attempts = excluded.attempts,
           line = excluded.line,
           last_error = excluded.last_error,
           branch = excluded.branch,
           updated_at = excluded.updated_at,
           history_json = excluded.history_json`,
      )
      .bind(
        issue.id,
        issue.rule,
        issue.component,
        issue.message,
        issue.risk,
        issue.policy_action,
        issue.auto_fix_allowed ? 1 : 0,
        issue.status,
        issue.attempts,
        issue.line,
        issue.last_error,
        issue.branch,
        issue.updated_at,
        JSON.stringify(issue.history),
      )
      .run();

    if (result && result.success === false) {
      throw new PersistentStorageError("Persistent storage write failed.");
    }
  } catch (err) {
    if (err instanceof PersistentStorageError) {
      throw err;
    }
    throw new PersistentStorageError("Persistent storage write failed.");
  }
}
