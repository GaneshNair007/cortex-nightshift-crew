import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker, { createApp } from "../worker/index.js";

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
  options: { method?: string; body?: unknown; env?: WorkerEnv } = {}
) {
  const method = options.method ?? (options.body !== undefined ? "POST" : "GET");
  const headers: Record<string, string> = { Accept: "application/json" };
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
  const env = options.env ?? makeEnv();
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
    const opt = await callWorker("/api/health", { method: "OPTIONS" });
    expect(opt.res.status).toBe(204);
    expect(opt.res.headers.get("Access-Control-Allow-Origin")).toBe("*");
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
      headers: { "Content-Type": "application/json" },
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

describe("Gemini multi-key failover and truthful LLM telemetry", () => {
  it("reports CONFIGURED (not HEALTHY) before a live call succeeds, fails over on 429, and never leaks keys", async () => {
    const slotOne = "synthetic-slot-one-credential-value";
    const slotTwo = "synthetic-slot-two-credential-value";
    const env = makeEnv({
      GEMINI_API_KEYS: `${slotOne}, ${slotTwo}, ${slotOne}`,
      GEMINI_MODEL: "gemini-2.5-flash",
    });

    const seenHeaders: string[] = [];
    const seenUrls: string[] = [];
    const mockFetch: typeof fetch = vi.fn(async (input, init) => {
      seenUrls.push(String(input));
      const hdrs = new Headers(init?.headers);
      const sent = hdrs.get("x-goog-api-key") ?? "";
      seenHeaders.push(sent);
      if (sent === slotOne) {
        return new Response(JSON.stringify({ error: { message: "quota exceeded" } }), { status: 429 });
      }
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "Connection pool saturation likely; inspect active DB connections." }] } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const app = createApp({ fetcher: mockFetch });
    const pre = await app.handleRequest(new Request("https://cortex.nairganesh134.workers.dev/api/v1/llm/status"), env);
    const preJson = (await pre.json()) as Record<string, unknown>;
    expect(pre.status).toBe(200);
    expect(preJson.status).toBe("CONFIGURED");
    expect(preJson.active_provider).toBe("heuristic");
    expect(preJson.configured_key_count).toBe(2);
    expect(preJson.last_call).toBeNull();
    expect(JSON.stringify(preJson)).not.toContain(slotOne);
    expect(JSON.stringify(preJson)).not.toContain(slotTwo);

    const pipe = await app.handleRequest(
      new Request("https://cortex.nairganesh134.workers.dev/api/pipeline/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ service: "payment-api", severity: "P2", symptom: "Latency spike" }),
      }),
      env,
    );
    const pipeJson = (await pipe.json()) as { stages: { understand: Record<string, unknown> } };
    expect(pipe.status).toBe(200);
    expect(pipeJson.stages.understand.ai_provider).toBe("gemini");
    expect(pipeJson.stages.understand.ai_model).toBe("gemini-2.5-flash");
    expect(pipeJson.stages.understand.ai_key_slot).toBe(2);
    expect(pipeJson.stages.understand.ai_fallback_used).toBe(true);
    expect(String(pipeJson.stages.understand.ai_diagnosis)).toContain("Connection pool saturation");

    expect(seenHeaders).toEqual([slotOne, slotTwo]);
    expect(seenUrls.every((u) => !u.includes(slotOne) && !u.includes(slotTwo))).toBe(true);

    const post = await app.handleRequest(new Request("https://cortex.nairganesh134.workers.dev/api/v1/llm/status"), env);
    const postJson = (await post.json()) as Record<string, unknown>;
    expect(postJson.status).toBe("HEALTHY");
    expect(postJson.active_provider).toBe("gemini");
    expect(postJson.total_successes).toBe(1);
    expect(postJson.last_call).toBeTruthy();
    expect(JSON.stringify(postJson)).not.toContain(slotOne);
    expect(JSON.stringify(postJson)).not.toContain(slotTwo);
  });

  it("returns 503 UNAVAILABLE and falls back honestly to heuristic when all keys fail or return empty text", async () => {
    const slotOne = "synthetic-bad-slot-one-value";
    const slotTwo = "synthetic-empty-slot-two-value";
    const env = makeEnv({
      GEMINI_API_KEYS: `${slotOne},${slotTwo}`,
      GEMINI_MODEL: "invalid/model/name",
    });

    const mockFetch: typeof fetch = vi.fn(async (_input, init) => {
      const hdrs = new Headers(init?.headers);
      if (hdrs.get("x-goog-api-key") === slotOne) {
        return new Response("forbidden", { status: 403 });
      }
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [] } }] }), { status: 200 });
    });

    const app = createApp({ fetcher: mockFetch });
    const res = await app.handleRequest(
      new Request("https://cortex.nairganesh134.workers.dev/api/v1/llm/probe", { method: "POST" }),
      env,
    );
    const body = (await res.json()) as Record<string, unknown>;
    expect(res.status).toBe(503);
    expect(body.status).toBe("UNAVAILABLE");
    expect(body.active_provider).toBe("heuristic");
    expect(body.last_error_category).toBe("empty_response");
    expect((body.probe as Record<string, unknown>).ok).toBe(false);
    expect((body.probe as Record<string, unknown>).keys_tried).toBe(2);
    expect(JSON.stringify(body)).not.toContain(slotOne);
    expect(JSON.stringify(body)).not.toContain(slotTwo);

    const networkFailApp = createApp({
      fetcher: vi.fn(async () => {
        throw new Error("network down");
      }),
    });
    const probeGet = await networkFailApp.handleRequest(
      new Request("https://cortex.nairganesh134.workers.dev/api/v1/llm/status?probe=1"),
      env,
    );
    const probeJson = (await probeGet.json()) as Record<string, unknown>;
    expect(probeGet.status).toBe(200);
    expect(probeJson.status).toBe("UNAVAILABLE");
    expect(probeJson.last_error_category).toBe("upstream_error");
  });
});
