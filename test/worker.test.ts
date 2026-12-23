import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker, { createApp } from "../worker/index.js";

const TEST_AUTH_VALUE = ["fixture", "operator", "check"].join("-");

type WorkerFetch = NonNullable<typeof worker.fetch>;
type WorkerEnv = Parameters<WorkerFetch>[1];
type WorkerCtx = Parameters<WorkerFetch>[2];

function makeEnv(overrides: Record<string, unknown> = {}): WorkerEnv {
  const assetFetch = vi.fn(async (req: Request) => {
    const url = new URL(req.url);
    return new Response(`asset:${url.pathname}`, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  });

  return {
    ASSETS: { fetch: assetFetch },
    CORTEX_OPERATOR_TOKEN: TEST_AUTH_VALUE,
    SONAR_HOST_URL: "https://sonarcloud.io",
    SONAR_PROJECT_KEY: "GaneshNair007_cortex-nightshift-crew",
    ...overrides,
  } as WorkerEnv;
}

function makeCtx(): WorkerCtx {
  return {
    waitUntil: vi.fn(),
    passThroughOnException: vi.fn(),
  } as WorkerCtx;
}

async function callWorker(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    env?: WorkerEnv;
    headers?: Record<string, string>;
    skipAuth?: boolean;
  } = {}
) {
  const method = options.method ?? (options.body !== undefined ? "POST" : "GET");
  const env = options.env ?? makeEnv();
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(options.headers ?? {}),
  };
  if (
    !options.skipAuth &&
    method !== "GET" &&
    method !== "HEAD" &&
    method !== "OPTIONS" &&
    env.CORTEX_OPERATOR_TOKEN &&
    !headers.Authorization
  ) {
    headers.Authorization = `Bearer ${env.CORTEX_OPERATOR_TOKEN}`;
  }
  let body: string | undefined;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const req = new Request(`https://cortex.nairganesh134.workers.dev${path}`, {
    method,
    headers,
    body,
  });
  const res = await worker.fetch(req, env, makeCtx());
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    json = null;
  }
  return { res, text, json, env };
}

function expectedFingerprint(issue: {
  rule: string;
  component: string;
  message: string;
  repository?: string;
  project?: string;
  source_fingerprint?: string;
}): string {
  const rule = issue.rule.trim().toLowerCase();
  const component = issue.component.trim().replaceAll("\\", "/").toLowerCase();
  const project = (issue.repository || issue.project || component.split(":")[0] || "").trim().toLowerCase();
  const message = issue.message.trim().toLowerCase().replace(/\s+/g, " ");
  const source = (issue.source_fingerprint || "").trim();
  const identity = ["finding", project, rule, component, message, source];
  const serialized = `[${identity.map((item) => JSON.stringify(item)).join(", ")}]`;
  const digest = createHash("sha256").update(serialized, "utf8").digest("hex").slice(0, 12);
  return `NSI-${digest}`;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await callWorker("/api/cortex/kill-switch", { body: { engaged: false, reason: "test cleanup" } });
  await callWorker("/api/cortex/autonomy", { body: { level: 2 } });
});

describe("Cloudflare Worker control-plane routes", () => {
  it("handles /readyz, /api/health, /api/v1/llm/status, /api/topology, /api/slo/summary, /api/incidents, /api/operations", async () => {
    const ready = await callWorker("/readyz");
    expect(ready.res.status).toBe(200);
    expect(ready.json?.status).toBe("ready");
    expect(ready.json?.service).toBe("cortex-nightshift-crew");

    const health = await callWorker("/api/health");
    expect(health.res.status).toBe(200);
    expect(["ok", "degraded"]).toContain(health.json?.status);
    expect(health.json?.system).toBe("CORTEX Cloud Autopilot");
    const components = health.json?.components as Record<string, unknown>;
    expect(components?.llm).toBeDefined();
    expect(components?.rag).toBeDefined();
    expect(components?.executor).toBeDefined();
    expect(components?.ledger).toBeDefined();

    const llm = await callWorker("/api/v1/llm/status");
    expect(llm.res.status).toBe(200);
    expect(llm.json?.deterministic_safety).toBe("ONLINE");

    const topo = await callWorker("/api/topology");
    expect(topo.res.status).toBe(200);
    expect(Array.isArray(topo.json?.nodes)).toBe(true);
    expect(Array.isArray(topo.json?.edges)).toBe(true);
    expect((topo.json?.nodes as unknown[]).length).toBe(11);
    expect((topo.json?.edges as unknown[]).length).toBe(13);

    const slo = await callWorker("/api/slo/summary");
    expect(slo.res.status).toBe(200);
    expect(Array.isArray(slo.json?.services)).toBe(true);
    expect(typeof slo.json?.overall_within_target).toBe("boolean");

    const incidents = await callWorker("/api/incidents");
    expect(incidents.res.status).toBe(200);
    expect(Array.isArray(incidents.json?.incidents)).toBe(true);

    const operations = await callWorker("/api/operations");
    expect(operations.res.status).toBe(200);
    expect(Array.isArray(operations.json?.operations)).toBe(true);
  });

  it("supports event emit/list/clear while preserving SHA-256 audit ledger chain integrity", async () => {
    const emitted = await callWorker("/api/events/emit", {
      body: { type: "operator_note", payload: { message: "Night Shift smoke verification" } },
    });
    expect(emitted.res.status).toBe(200);
    expect(emitted.json?.status).toBe("success");

    const listed = await callWorker("/api/events/list");
    expect(listed.res.status).toBe(200);
    expect((listed.json?.events as unknown[]).length).toBeGreaterThanOrEqual(1);

    const cleared = await callWorker("/api/events/clear", { body: {} });
    expect(cleared.res.status).toBe(200);
    expect(cleared.json?.status).toBe("success");

    const afterClear = await callWorker("/api/events/list");
    expect(afterClear.res.status).toBe(200);
    expect(afterClear.json?.count).toBe(0);
    expect(afterClear.json?.events).toEqual([]);

    const ledger = await callWorker("/api/audit/ledger");
    expect(ledger.res.status).toBe(200);
    const integrity = ledger.json?.integrity as Record<string, unknown>;
    expect(integrity?.valid).toBe(true);

    const records = ledger.json?.records as Array<Record<string, unknown>>;
    expect(Array.isArray(records)).toBe(true);
    expect(records.length).toBeGreaterThanOrEqual(2);

    const serialized = JSON.stringify(records);
    expect(serialized).toContain("timeline_cleared");

    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      const hash = (rec.hash as string) || "";
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
      if (i > 0) {
        const prev = (rec.previous_hash ?? rec.prevHash ?? rec.prev_hash) as string | undefined;
        expect(prev).toBe(records[i - 1].hash);
      }
    }

    const logs = await callWorker("/api/logs/audit");
    expect(logs.res.status).toBe(200);
    expect(Array.isArray(logs.json?.logs)).toBe(true);
  });

  it("handles forecast, optimizer, twin simulation, blast radius, evidence retrieval, chaos, pipeline, and benchmark (GET + POST)", async () => {
    const forecast = await callWorker("/api/forecast?horizon=15");
    expect(forecast.res.status).toBe(200);
    expect(Array.isArray(forecast.json?.history)).toBe(true);
    const prediction = forecast.json?.prediction as Record<string, unknown>;
    expect(Array.isArray(prediction?.forecast_series)).toBe(true);

    const opt = await callWorker("/api/optimizer", {
      body: { mode: "BALANCED", current_replicas: 3, forecast_rps: 420 },
    });
    expect(opt.res.status).toBe(200);
    expect(typeof opt.json?.recommended_replicas).toBe("number");
    expect(Array.isArray(opt.json?.candidates)).toBe(true);

    const twin = await callWorker("/api/twin/simulate", {
      body: { action_type: "scale_service", params: { service: "payment-api", replicas: 4 } },
    });
    expect(twin.res.status).toBe(200);
    const blastObj = twin.json?.blast_radius as Record<string, unknown>;
    expect(typeof blastObj?.score).toBe("number");
    expect(Array.isArray(twin.json?.simulated_nodes)).toBe(true);

    const blast = await callWorker("/api/topology/blast-radius", {
      body: { action_type: "restart_service", params: { service: "order-service" } },
    });
    expect(blast.res.status).toBe(200);
    expect(typeof blast.json?.score).toBe("number");
    expect(Array.isArray(blast.json?.affected_services)).toBe(true);

    const evidence = await callWorker("/api/v1/evidence/retrieve", {
      body: { query: "omega-shift-2 audit latency", context: {}, options: { top_k: 5 } },
    });
    expect(evidence.res.status).toBe(200);
    expect(evidence.json?.status).toBe("OK");
    expect(evidence.json?.semantic_available).toBe(false);
    expect(Array.isArray(evidence.json?.results)).toBe(true);

    const experiments = await callWorker("/api/chaos/experiments");
    expect(experiments.res.status).toBe(200);
    expect(Array.isArray(experiments.json?.experiments)).toBe(true);

    const injected = await callWorker("/api/chaos/inject", {
      body: { fault_type: "latency", target_service: "payment-api" },
    });
    expect(injected.res.status).toBe(200);

    const clearedChaos = await callWorker("/api/chaos/clear", {
      body: { fault_type: "clear", target_service: "payment-api" },
    });
    expect(clearedChaos.res.status).toBe(200);

    const pipeline = await callWorker("/api/pipeline/run", {
      body: { service: "payment-api", severity: "MEDIUM", symptom: "Elevated p95 latency", simulate_dangerous: false },
    });
    expect(pipeline.res.status).toBe(200);
    expect(pipeline.json?.incident_id).toBeDefined();
    expect(pipeline.json?.stages).toBeDefined();

    const benchGet = await callWorker("/api/evaluation/benchmark");
    expect(benchGet.res.status).toBe(200);
    expect(benchGet.json?.status).toBe("completed");
    expect(Array.isArray(benchGet.json?.baselines)).toBe(true);

    const benchPost = await callWorker("/api/evaluation/benchmark", { body: {} });
    expect(benchPost.res.status).toBe(200);
    expect(benchPost.json?.status).toBe("completed");
  });

  it("handles OPTIONS CORS, unknown /api/* 404 JSON, and delegates non-API requests to ASSETS", async () => {
    const opt = await callWorker("/api/health", {
      method: "OPTIONS",
      headers: { Origin: "https://cortex.nairganesh134.workers.dev" },
    });
    expect(opt.res.status).toBe(204);
    expect(opt.res.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://cortex.nairganesh134.workers.dev",
    );
    expect(opt.res.headers.get("Vary")).toBe("Origin");
    expect(opt.res.headers.get("Access-Control-Allow-Methods")).toContain("POST");

    const unknown = await callWorker("/api/unknown-endpoint-999");
    expect(unknown.res.status).toBe(404);
    expect(unknown.json).not.toBeNull();
    expect(unknown.res.headers.get("Content-Type")).toContain("application/json");

    const asset = await callWorker("/");
    expect(asset.res.status).toBe(200);
    expect(asset.text).toContain("asset:/");
  });
});

describe("Policy, autonomy, approval, and kill-switch safety invariants", () => {
  it("exposes POL-001..POL-004 and NS-RISK-001 and validates autonomy levels", async () => {
    const policies = await callWorker("/api/cortex/policies");
    expect(policies.res.status).toBe(200);
    const codes = (policies.json?.policies as Array<{ code: string }>).map((p) => p.code);
    expect(codes).toEqual(expect.arrayContaining(["POL-001", "POL-002", "POL-003", "POL-004", "NS-RISK-001"]));

    const validAutonomy = await callWorker("/api/cortex/autonomy", { body: { level: 3 } });
    expect(validAutonomy.res.status).toBe(200);
    expect(validAutonomy.json?.autonomy_level).toBe(3);

    const invalidHigh = await callWorker("/api/cortex/autonomy", { body: { level: 9 } });
    expect(invalidHigh.res.status).toBe(400);

    const invalidType = await callWorker("/api/cortex/autonomy", { body: { level: "invalid" } });
    expect(invalidType.res.status).toBe(400);
  });

  it("enforces POL-001 (user-profile-db without failover) and POL-003 (replicas < 2)", async () => {
    await callWorker("/api/cortex/autonomy", { body: { level: 3 } });

    const pol001 = await callWorker("/api/tools/action", {
      body: {
        action_type: "restart_database",
        params: { service: "user-profile-db", failover_available: false },
        actor: "qa-test",
      },
    });
    expect(pol001.res.status).toBe(200);
    expect(String(pol001.json?.status)).toMatch(/blocked/i);

    const pol003 = await callWorker("/api/tools/action", {
      body: {
        action_type: "scale_service",
        params: { service: "payment-api", replicas: 1 },
        actor: "qa-test",
      },
    });
    expect(pol003.res.status).toBe(200);
    expect(String(pol003.json?.status)).toMatch(/blocked/i);

    const safeScale = await callWorker("/api/tools/action", {
      body: {
        action_type: "scale_service",
        params: { service: "payment-api", replicas: 3 },
        actor: "qa-test",
      },
    });
    expect(safeScale.res.status).toBe(200);
    expect(safeScale.json?.status).toBe("executed");
  });

  it("blocks /api/tools/action, /api/chaos/inject, and /api/cortex/approvals/resolve (409) when kill switch is engaged", async () => {
    // Ensure a pending approval exists (via POL-002 high blast radius or autonomy < 2)
    await callWorker("/api/cortex/autonomy", { body: { level: 1 } });
    await callWorker("/api/tools/action", {
      body: {
        action_type: "scale_service",
        params: { service: "order-service", replicas: 4 },
        actor: "qa-test",
      },
    });

    const approvals = await callWorker("/api/cortex/approvals");
    expect(approvals.res.status).toBe(200);
    const pending = approvals.json?.pending_approvals as Array<{ approval_id: string }>;
    expect(pending.length).toBeGreaterThanOrEqual(1);
    const approvalId = pending[0].approval_id;

    // Engage kill switch
    const freeze = await callWorker("/api/cortex/kill-switch", {
      body: { engaged: true, reason: "QA freeze invariant check" },
    });
    expect(freeze.res.status).toBe(200);
    expect(freeze.json?.kill_switch_engaged).toBe(true);

    const blockedAction = await callWorker("/api/tools/action", {
      body: {
        action_type: "scale_service",
        params: { service: "payment-api", replicas: 3 },
        actor: "qa-test",
      },
    });
    expect(blockedAction.res.status).toBe(200);
    expect(blockedAction.json?.status).toBe("blocked_kill_switch");

    const blockedChaos = await callWorker("/api/chaos/inject", {
      body: { fault_type: "latency", target_service: "payment-api" },
    });
    expect([200, 409]).toContain(blockedChaos.res.status);
    expect(String(blockedChaos.json?.status)).toMatch(/blocked/i);

    const blockedResolve = await callWorker("/api/cortex/approvals/resolve", {
      body: { approval_id: approvalId, approved: true, approver: "qa-operator" },
    });
    expect(blockedResolve.res.status).toBe(409);

    // Disengage and verify approval can be rejected cleanly
    await callWorker("/api/cortex/kill-switch", { body: { engaged: false, reason: "QA unfreeze" } });
    const rejected = await callWorker("/api/cortex/approvals/resolve", {
      body: { approval_id: approvalId, approved: false, approver: "qa-operator" },
    });
    expect(rejected.res.status).toBe(200);
    expect(rejected.json?.status).toBe("rejected");

    // Re-resolving an already-resolved approval must return 409 Conflict
    const reResolved = await callWorker("/api/cortex/approvals/resolve", {
      body: { approval_id: approvalId, approved: true, approver: "qa-operator" },
    });
    expect(reResolved.res.status).toBe(409);
    expect(reResolved.json?.status).toBe("already_resolved");
    expect(reResolved.json?.current_status).toBe("rejected");
  });

  it("rejects oversized JSON bodies without content-length header and normalizes invalid triage line numbers", async () => {
    const oversizedReq = new Request("https://cortex.nairganesh134.workers.dev/api/events/emit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_AUTH_VALUE}`,
      },
      body: JSON.stringify({ type: "operator_note", payload: { message: "x".repeat(1_048_600) } }),
    });
    const oversizedRes = await worker.fetch(oversizedReq, makeEnv(), makeCtx());
    expect(oversizedRes.status).toBe(413);

    const invalidLine = await callWorker("/api/nightshift/triage", {
      body: {
        rule: "docs:line-check",
        component: "GaneshNair007_cortex-nightshift-crew:docs/note.md",
        message: "Line number edge case check",
        line: -5,
      },
    });
    expect(invalidLine.res.status).toBe(200);
    const rec = (invalidLine.json?.issue ?? invalidLine.json) as Record<string, unknown>;
    expect(rec.line).toBeNull();
  });
});

describe("Worker Night Shift endpoints and SonarCloud fail-closed behavior", () => {
  it("queries SonarCloud in /api/nightshift/status and fails closed on upstream error", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/qualitygates/project_status")) {
        return new Response(JSON.stringify({ projectStatus: { status: "OK" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/api/issues/search")) {
        return new Response(
          JSON.stringify({
            total: 1,
            issues: [
              {
                key: "AX-123",
                severity: "MINOR",
                rule: "typescript:S1192",
                component: "GaneshNair007_cortex-nightshift-crew:src/index.ts",
                line: 10,
                message: "Define constant",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("unexpected", { status: 500 });
    });

    const okStatus = await callWorker("/api/nightshift/status");
    expect(okStatus.res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalled();
    const okIntegrations = okStatus.json?.integrations as Record<string, unknown> | undefined;
    const sonar = (okIntegrations?.sonarqube ?? okStatus.json?.sonarqube) as Record<string, unknown>;
    expect(sonar?.quality_gate).toBe("OK");
    expect(sonar?.open_issues).toBe(1);

    // Fail closed on network failure
    fetchMock.mockRejectedValue(new Error("sonar timeout"));
    const failStatus = await callWorker("/api/nightshift/status");
    expect(failStatus.res.status).toBe(200);
    const failIntegrations = failStatus.json?.integrations as Record<string, unknown> | undefined;
    const failSonar = (failIntegrations?.sonarqube ?? failStatus.json?.sonarqube) as Record<string, unknown>;
    expect(failSonar?.quality_gate).toBe("UNKNOWN");
    expect(failSonar?.open_issues).toBeNull();
    expect(failSonar?.error).toBeTruthy();
  });

  it("returns Morning Report summary, issue list, and deterministic NSI-<12 hex> SHA-256 triage", async () => {
    const report = await callWorker("/api/nightshift/report");
    expect(report.res.status).toBe(200);
    expect(typeof report.json?.total_cycles).toBe("number");
    expect(report.json?.shift_desk_url).toBe("shift-desk.html");
    expect(report.json?.report_html_url).toBe("runs/night-1/report.html");

    const criticalIssue = {
      rule: "python:S100",
      component: "GaneshNair007_cortex-nightshift-crew:backend/cortex/policies.py",
      message: "Guardrail policy change",
      line: 18,
    };
    const expectedCritId = expectedFingerprint(criticalIssue);

    const triagedCrit = await callWorker("/api/nightshift/triage", { body: criticalIssue });
    expect(triagedCrit.res.status).toBe(200);
    const critRecord = (triagedCrit.json?.issue ?? triagedCrit.json) as Record<string, unknown>;
    expect(critRecord.id).toMatch(/^NSI-[0-9a-f]{12}$/);
    expect(critRecord.id).toBe(expectedCritId);
    expect(critRecord.risk).toBe("CRITICAL");
    expect(critRecord.policy_action).toBe("block_and_alert");

    const lowIssue = {
      rule: "docs:lint",
      component: "GaneshNair007_cortex-nightshift-crew:README.md",
      message: "Update documentation link",
      line: 4,
    };
    const triagedLow = await callWorker("/api/nightshift/triage", { body: lowIssue });
    expect(triagedLow.res.status).toBe(200);
    const lowRecord = (triagedLow.json?.issue ?? triagedLow.json) as Record<string, unknown>;
    expect(lowRecord.id).toBe(expectedFingerprint(lowIssue));
    expect(lowRecord.risk).toBe("LOW");
    expect(lowRecord.policy_action).toBe("auto_fix_and_verify");

    const issues = await callWorker("/api/nightshift/issues");
    expect(issues.res.status).toBe(200);
    const list = issues.json?.issues as Array<{ id: string }>;
    expect(list.some((i) => i.id === expectedCritId)).toBe(true);

    const ledger = await callWorker("/api/audit/ledger");
    expect((ledger.json?.integrity as Record<string, unknown>)?.valid).toBe(true);
    expect(JSON.stringify(ledger.json?.records)).toContain(expectedCritId);
  });
});

function createSqliteD1Adapter(sqliteDb: DatabaseSync) {
  const migrationSql = readFileSync(
    resolve(process.cwd(), "worker/migrations/0001_initial_state.sql"),
    "utf8",
  );
  sqliteDb.exec(migrationSql);

  type BoundStmt = {
    query: string;
    values: unknown[];
    bind: (...args: unknown[]) => BoundStmt;
    first: <T = Record<string, unknown>>() => Promise<T | null>;
    run: <T = Record<string, unknown>>() => Promise<{ results: T[]; success: boolean }>;
    all: <T = Record<string, unknown>>() => Promise<{ results: T[]; success: boolean }>;
  };

  function makeStmt(query: string, values: unknown[] = []): BoundStmt {
    return {
      query,
      values,
      bind(...args: unknown[]) {
        return makeStmt(query, args);
      },
      async first<T = Record<string, unknown>>() {
        const row = sqliteDb.prepare(query).get(...(values as never[])) as T | undefined;
        return row ?? null;
      },
      async run<T = Record<string, unknown>>() {
        sqliteDb.prepare(query).run(...(values as never[]));
        return { results: [] as T[], success: true };
      },
      async all<T = Record<string, unknown>>() {
        const rows = sqliteDb.prepare(query).all(...(values as never[])) as T[];
        return { results: rows, success: true };
      },
    };
  }

  return {
    prepare(query: string) {
      return makeStmt(query);
    },
    async batch<T = unknown>(statements: BoundStmt[]) {
      sqliteDb.exec("BEGIN IMMEDIATE");
      try {
        const results: Array<{ results: T[]; success: boolean }> = [];
        for (const stmt of statements) {
          sqliteDb.prepare(stmt.query).run(...(stmt.values as never[]));
          results.push({ results: [] as T[], success: true });
        }
        sqliteDb.exec("COMMIT");
        return results;
      } catch (err) {
        sqliteDb.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

describe("Phase 2A & 2B: Fail-closed operator auth and restricted CORS", () => {
  it("returns 503 when CORTEX_OPERATOR_TOKEN is unset or empty, and 401 on missing/empty/invalid Bearer tokens", async () => {
    const unconfiguredEnv = makeEnv({ CORTEX_OPERATOR_TOKEN: undefined });
    const resUnconfigured = await callWorker("/api/cortex/kill-switch", {
      env: unconfiguredEnv,
      body: { engaged: true, reason: "test" },
      skipAuth: true,
    });
    expect(resUnconfigured.res.status).toBe(503);
    expect(resUnconfigured.json?.error).toContain("not configured");

    const emptySecretEnv = makeEnv({ CORTEX_OPERATOR_TOKEN: "   " });
    const resEmptySecret = await callWorker("/api/tools/action", {
      env: emptySecretEnv,
      body: { action_type: "scale_service", params: { service: "payment-api", replicas: 3 } },
      skipAuth: true,
    });
    expect(resEmptySecret.res.status).toBe(503);

    const resMissing = await callWorker("/api/events/emit", {
      body: { type: "operator_note", payload: { message: "unauth" } },
      skipAuth: true,
    });
    expect(resMissing.res.status).toBe(401);

    const resEmptyBearer = await callWorker("/api/events/emit", {
      body: { type: "operator_note", payload: { message: "empty" } },
      headers: { Authorization: "Bearer   " },
      skipAuth: true,
    });
    expect(resEmptyBearer.res.status).toBe(401);

    const resInvalid = await callWorker("/api/nightshift/triage", {
      body: { rule: "docs:lint", component: "proj:README.md", message: "test" },
      headers: { Authorization: "Bearer wrong-token" },
      skipAuth: true,
    });
    expect(resInvalid.res.status).toBe(401);

    // Public GET routes remain accessible without auth
    for (const publicPath of [
      "/readyz",
      "/api/health",
      "/api/v1/llm/status",
      "/api/topology",
      "/api/incidents",
      "/api/events/list",
      "/api/audit/ledger",
      "/api/logs/audit",
      "/api/operations",
      "/api/cortex/policies",
      "/api/cortex/approvals",
      "/api/slo/summary",
      "/api/chaos/experiments",
      "/api/evaluation/benchmark",
      "/api/nightshift/report",
      "/api/nightshift/issues",
    ]) {
      const getRes = await callWorker(publicPath, { env: unconfiguredEnv });
      expect(getRes.res.status).toBe(200);
    }
  });

  it("enforces restricted CORS allowlist, rejects untrusted OPTIONS with 403, and rejects negative Content-Length", async () => {
    const prodAllowed = await callWorker("/api/health", {
      headers: { Origin: "https://cortex.nairganesh134.workers.dev" },
    });
    expect(prodAllowed.res.status).toBe(200);
    expect(prodAllowed.res.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://cortex.nairganesh134.workers.dev",
    );
    expect(prodAllowed.res.headers.get("Vary")).toBe("Origin");

    const evilGet = await callWorker("/api/health", {
      headers: { Origin: "https://evil.example.com" },
    });
    expect(evilGet.res.status).toBe(200);
    expect(evilGet.res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(evilGet.res.headers.get("Vary")).toBe("Origin");

    const evilOptions = await callWorker("/api/health", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example.com" },
    });
    expect(evilOptions.res.status).toBe(403);
    expect(evilOptions.res.headers.get("Access-Control-Allow-Origin")).toBeNull();

    // Localhost denied by default, allowed when CORTEX_ALLOW_LOCAL_DEV=true
    const localDenied = await callWorker("/api/health", {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:5173" },
    });
    expect(localDenied.res.status).toBe(403);

    const localAllowed = await callWorker("/api/health", {
      method: "OPTIONS",
      env: makeEnv({ CORTEX_ALLOW_LOCAL_DEV: "true" }),
      headers: { Origin: "http://localhost:5173" },
    });
    expect(localAllowed.res.status).toBe(204);
    expect(localAllowed.res.headers.get("Access-Control-Allow-Origin")).toBe(
      "http://localhost:5173",
    );

    // No Origin header -> no Access-Control-Allow-Origin (never *)
    const noOrigin = await callWorker("/api/health");
    expect(noOrigin.res.headers.get("Access-Control-Allow-Origin")).toBeNull();

    // Negative Content-Length -> 400 (use a minimal request-like object since undici strips Content-Length in new Request)
    const negHeaders = new Headers({
      "Content-Type": "application/json",
      "Content-Length": "-5",
      Authorization: `Bearer ${TEST_AUTH_VALUE}`,
    });
    const negReq = {
      url: "https://cortex.nairganesh134.workers.dev/api/events/emit",
      method: "POST",
      headers: negHeaders,
      text: async () => "{}",
    } as unknown as Request;
    const negRes = await worker.fetch(negReq, makeEnv(), makeCtx());
    expect(negRes.status).toBe(400);
  });
});

describe("Phase 3: Persistent D1 storage across Worker restarts and fail-closed writes", () => {
  it("persists state, audit ledger, approvals, and nightshift issues across two separate createApp() instances", async () => {
    const sqlite = new DatabaseSync(":memory:");
    const d1 = createSqliteD1Adapter(sqlite);
    const env = makeEnv({ DB: d1 });

    // Instance 1
    const app1 = createApp();
    const readyRes = await app1.handleRequest(
      new Request("https://cortex.nairganesh134.workers.dev/readyz"),
      env,
      makeCtx(),
    );
    expect(readyRes.status).toBe(200);
    expect(((await readyRes.json()) as Record<string, unknown>).storage).toBe("cloudflare-d1");

    const authHeaders = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${TEST_AUTH_VALUE}`,
    };

    // Mutate autonomy to 1 and create a pending approval
    await app1.handleRequest(
      new Request("https://cortex.nairganesh134.workers.dev/api/cortex/autonomy", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ level: 1 }),
      }),
      env,
      makeCtx(),
    );

    const actionRes = await app1.handleRequest(
      new Request("https://cortex.nairganesh134.workers.dev/api/tools/action", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          action_type: "scale_service",
          params: { service: "order-service", replicas: 4 },
          actor: "restart-test",
        }),
      }),
      env,
      makeCtx(),
    );
    const actionBody = (await actionRes.json()) as Record<string, unknown>;
    const approvalId = String(actionBody.approval_id);
    expect(approvalId).toMatch(/^APR-/);

    // Resolve the approval as rejected in instance 1
    const resolveRes = await app1.handleRequest(
      new Request("https://cortex.nairganesh134.workers.dev/api/cortex/approvals/resolve", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          approval_id: approvalId,
          approved: false,
          approver: "qa-lead",
        }),
      }),
      env,
      makeCtx(),
    );
    expect(resolveRes.status).toBe(200);

    // Triage a Night Shift issue in instance 1
    const triageRes = await app1.handleRequest(
      new Request("https://cortex.nairganesh134.workers.dev/api/nightshift/triage", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          rule: "typescript:S1192",
          component: "GaneshNair007_cortex-nightshift-crew:worker/index.ts",
          message: "Extract constant",
          line: 42,
        }),
      }),
      env,
      makeCtx(),
    );
    expect(triageRes.status).toBe(200);
    const triagedId = String(((await triageRes.json()) as { issue: { id: string } }).issue.id);

    // Instance 2 (fresh Worker memory, same D1 SQLite backing store)
    const app2 = createApp();
    const healthRes = await app2.handleRequest(
      new Request("https://cortex.nairganesh134.workers.dev/api/health"),
      env,
      makeCtx(),
    );
    const healthBody = (await healthRes.json()) as Record<string, unknown>;
    expect(healthBody.storage).toBe("cloudflare-d1");
    expect(healthBody.autonomy_level).toBe(1);

    // Audit ledger survived with valid chain
    const ledgerRes = await app2.handleRequest(
      new Request("https://cortex.nairganesh134.workers.dev/api/audit/ledger"),
      env,
      makeCtx(),
    );
    const ledgerBody = (await ledgerRes.json()) as {
      integrity: { valid: boolean };
      records: Array<{ event_type: string }>;
    };
    expect(ledgerBody.integrity.valid).toBe(true);
    expect(ledgerBody.records.some((r) => r.event_type === "approval_rejected")).toBe(true);
    expect(ledgerBody.records.some((r) => r.event_type === "nightshift_triage")).toBe(true);

    // Nightshift issue survived restart
    const issuesRes = await app2.handleRequest(
      new Request("https://cortex.nairganesh134.workers.dev/api/nightshift/issues"),
      env,
      makeCtx(),
    );
    const issuesBody = (await issuesRes.json()) as { issues: Array<{ id: string }> };
    expect(issuesBody.issues.some((i) => i.id === triagedId)).toBe(true);

    // Duplicate resolve on same approval_id after restart must still return 409 already_resolved
    const duplicateResolve = await app2.handleRequest(
      new Request("https://cortex.nairganesh134.workers.dev/api/cortex/approvals/resolve", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          approval_id: approvalId,
          approved: true,
          approver: "qa-lead",
        }),
      }),
      env,
      makeCtx(),
    );
    expect(duplicateResolve.status).toBe(409);
    const dupBody = (await duplicateResolve.json()) as Record<string, unknown>;
    expect(dupBody.status).toBe("already_resolved");
    expect(dupBody.current_status).toBe("rejected");

    sqlite.close();
  });

  it("fails closed with 503 when D1 write fails and does not leak unpersisted state into subsequent reads", async () => {
    const sqlite = new DatabaseSync(":memory:");
    const d1 = createSqliteD1Adapter(sqlite);
    const failingD1 = {
      ...d1,
      prepare(query: string) {
        const stmt = d1.prepare(query);
        if (query.includes("INSERT INTO nightshift_issues")) {
          return {
            ...stmt,
            bind(...args: unknown[]) {
              const bound = stmt.bind(...args);
              return {
                ...bound,
                async run() {
                  throw new Error("D1 nightshift_issues write unavailable");
                },
              };
            },
          };
        }
        return stmt;
      },
      async batch() {
        throw new Error("D1 write unavailable");
      },
    };
    const env = makeEnv({ DB: failingD1 });
    const app = createApp();

    const res = await app.handleRequest(
      new Request("https://cortex.nairganesh134.workers.dev/api/cortex/kill-switch", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_AUTH_VALUE}`,
        },
        body: JSON.stringify({ engaged: true, reason: "db failure test" }),
      }),
      env,
      makeCtx(),
    );
    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toContain("Persistent storage write failed");

    // Subsequent read on the SAME isolate must still reflect unmutated D1 state
    const healthAfterFail = await app.handleRequest(
      new Request("https://cortex.nairganesh134.workers.dev/api/health"),
      env,
      makeCtx(),
    );
    expect(healthAfterFail.status).toBe(200);
    expect(((await healthAfterFail.json()) as Record<string, unknown>).kill_switch_engaged).toBe(false);

    // Failed nightshift triage write must return 503 and not leak into GET /api/nightshift/issues
    const failedTriage = await app.handleRequest(
      new Request("https://cortex.nairganesh134.workers.dev/api/nightshift/triage", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_AUTH_VALUE}`,
        },
        body: JSON.stringify({
          rule: "docs:lint",
          component: "GaneshNair007_cortex-nightshift-crew:docs/fail-test.md",
          message: "Should not leak on 503",
          line: 10,
        }),
      }),
      env,
      makeCtx(),
    );
    expect(failedTriage.status).toBe(503);

    const issuesAfterFail = await app.handleRequest(
      new Request("https://cortex.nairganesh134.workers.dev/api/nightshift/issues"),
      env,
      makeCtx(),
    );
    expect(issuesAfterFail.status).toBe(200);
    const issuesBody = (await issuesAfterFail.json()) as { issues: Array<{ component: string }> };
    expect(issuesBody.issues.some((i) => i.component.includes("fail-test.md"))).toBe(false);

    sqlite.close();
  });
});
