/**
 * Cloudflare Worker entrypoint for CORTEX Cloud Autopilot & Night Shift Crew.
 *
 * Serves all `/api/*` and `/readyz` endpoints directly at the edge, queries live
 * SonarQube Cloud status fail-closed, enforces deterministic policies and
 * hash-chained SHA-256 audit logging, and delegates non-API routes to `env.ASSETS`.
 */

import {
  appendLedgerRecord,
  buildEvaluationBenchmark,
  buildForecast,
  buildOptimization,
  clearChaosFaults,
  computeBlastRadius,
  ControlPlaneState,
  CORTEX_POLICIES,
  createControlPlaneState,
  ensureSeededLedger,
  executeToolAction,
  getChaosSnapshot,
  injectChaosFault,
  RecordData,
  retrieveEvidence,
  runControlPipeline,
  simulateTwin,
  verifyLedgerIntegrity,
} from "./controlPlane";
import {
  buildLlmStatusPayload,
  callGeminiWithFailover,
  createLlmRuntimeState,
} from "./gemini";
import {
  createNightShiftState,
  getNightShiftIssuesPayload,
  getNightShiftReportPayload,
  getNightShiftStatusPayload,
  NightShiftState,
  triageNightShiftIssue,
} from "./nightshift";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Correlation-ID",
};

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Cortex-Runtime": "edge-worker",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const viewA = new Uint8Array(hashA);
  const viewB = new Uint8Array(hashB);
  const subtleWithTiming = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (a: ArrayBuffer | ArrayBufferView, b: ArrayBuffer | ArrayBufferView) => boolean;
  };
  if (typeof subtleWithTiming.timingSafeEqual === "function") {
    return subtleWithTiming.timingSafeEqual(viewA, viewB);
  }
  let diff = 0;
  for (let i = 0; i < viewA.length; i += 1) {
    diff |= viewA[i] ^ viewB[i];
  }
  return diff === 0;
}

async function requireOperatorAuth(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const configured = env.CORTEX_OPERATOR_TOKEN?.trim();
  if (!configured) {
    return null;
  }
  const auth = request.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) {
    return jsonResponse({ error: "Operator authentication required." }, 401);
  }
  const token = auth.slice("Bearer ".length).trim();
  if (!token || !(await constantTimeEqual(token, configured))) {
    return jsonResponse({ error: "Invalid operator token." }, 401);
  }
  return null;
}

async function parseJsonBody(
  request: Request,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; response: Response }> {
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > 1_048_576) {
    return {
      ok: false,
      response: jsonResponse({ error: "Request body exceeds 1 MB limit." }, 413),
    };
  }
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > 1_048_576) {
    return {
      ok: false,
      response: jsonResponse({ error: "Request body exceeds 1 MB limit." }, 413),
    };
  }
  if (!raw.trim()) {
    return { ok: true, data: {} };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        ok: false,
        response: jsonResponse({ error: "JSON body must be an object." }, 400),
      };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return {
      ok: false,
      response: jsonResponse({ error: "Malformed JSON request body." }, 400),
    };
  }
}

function isSafeHttpsUpstream(rawUrl: string | undefined): URL | null {
  if (!rawUrl || !rawUrl.trim()) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "[::1]" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function toRecordData(value: unknown): RecordData {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as RecordData;
  }
  return {};
}

export interface CortexWorkerApp {
  controlPlaneState: ControlPlaneState;
  nightShiftState: NightShiftState;
  handleRequest: (
    request: Request,
    env?: Env,
    ctx?: ExecutionContext,
  ) => Promise<Response>;
}

export function createApp(options?: { fetcher?: typeof fetch }): CortexWorkerApp {
  const controlPlaneState = createControlPlaneState();
  const nightShiftState = createNightShiftState();
  const llmRuntime = createLlmRuntimeState();
  const fetcher: typeof fetch =
    options?.fetcher ?? ((input, init) => globalThis.fetch(input, init));

  async function handleRequest(
    request: Request,
    env: Env = {},
    _ctx?: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();
    const correlationId =
      request.headers.get("X-Correlation-ID")?.trim() || crypto.randomUUID();

    if (
      method === "OPTIONS" &&
      (path.startsWith("/api/") || path === "/readyz")
    ) {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    try {
      // Optional upstream proxy ONLY when ?upstream=1 and env.CORTEX_API_URL is safe HTTPS
      if (
        url.searchParams.get("upstream") === "1" &&
        (path.startsWith("/api/") || path === "/readyz")
      ) {
        const upstream = isSafeHttpsUpstream(env.CORTEX_API_URL);
        if (upstream) {
          const targetUrl = new URL(`${path}${url.search}`, upstream);
          targetUrl.searchParams.delete("upstream");
          const proxyRes = await fetcher(targetUrl.toString(), {
            method,
            headers: {
              Accept: "application/json",
              "X-Correlation-ID": correlationId,
              ...(request.headers.get("Content-Type")
                ? { "Content-Type": request.headers.get("Content-Type")! }
                : {}),
              ...(request.headers.get("Authorization")
                ? { Authorization: request.headers.get("Authorization")! }
                : {}),
            },
            body:
              method === "GET" || method === "HEAD" ? undefined : request.body,
            signal: AbortSignal.timeout(8000),
          });
          return new Response(proxyRes.body, {
            status: proxyRes.status,
            headers: {
              "Content-Type":
                proxyRes.headers.get("Content-Type") ?? "application/json",
              "Cache-Control": "no-store",
              "X-Cortex-Runtime": "edge-proxy",
              ...CORS_HEADERS,
            },
          });
        }
      }

      if (method === "GET" && path === "/readyz") {
        return jsonResponse({
          status: "ready",
          service: "cortex-nightshift-crew",
          storage: "ephemeral-worker-memory",
        });
      }

      if (!path.startsWith("/api/")) {
        if (env.ASSETS) {
          return env.ASSETS.fetch(request);
        }
        return jsonResponse({ error: "Not found", path }, 404);
      }

      if (method === "POST") {
        const authFailure = await requireOperatorAuth(request, env);
        if (authFailure) {
          return authFailure;
        }
      }

      await ensureSeededLedger(controlPlaneState);

      // 1. Health & LLM Status
      if (method === "GET" && path === "/api/health") {
        const integrity = await verifyLedgerIntegrity(controlPlaneState);
        const healthyNodes = controlPlaneState.nodes.filter(
          (n) => n.health === "healthy",
        ).length;
        const healthPct = Number(
          ((healthyNodes / Math.max(1, controlPlaneState.nodes.length)) * 100).toFixed(1),
        );
        const openIncidents = controlPlaneState.incidents.filter(
          (i) => i.status === "OPEN",
        ).length;
        const llmStatus = buildLlmStatusPayload(llmRuntime, env);

        return jsonResponse({
          status: controlPlaneState.kill_switch_engaged ? "degraded" : "ok",
          system: "CORTEX Cloud Autopilot",
          version: "2.1.0",
          autonomy_level: controlPlaneState.autonomy_level,
          kill_switch_engaged: controlPlaneState.kill_switch_engaged,
          active_incidents: openIncidents,
          system_health_pct: healthPct,
          components: {
            llm: llmStatus,
            rag: {
              status: "ready",
              schema: 2,
              documents: 35,
              index_revision: 35,
              sql_revision: 35,
            },
            executor: {
              provider: "LocalSandboxProvider",
              environment: "sandbox",
            },
            ledger: {
              status: integrity.valid ? "healthy" : "degraded",
              integrity: integrity.valid,
            },
          },
          storage: "ephemeral-worker-memory",
          timestamp: new Date().toISOString(),
        });
      }

      if (method === "GET" && path === "/api/v1/llm/status") {
        if (url.searchParams.get("probe") === "1") {
          const probe = await callGeminiWithFailover(
            llmRuntime,
            env,
            fetcher,
            "Reply with OK.",
            { maxOutputTokens: 16, timeoutMs: 7000 },
          );
          return jsonResponse({
            ...buildLlmStatusPayload(llmRuntime, env),
            probe: {
              ok: probe.ok,
              keys_tried: probe.keys_tried,
              key_slot: probe.key_slot,
              error_category: probe.error_category,
              sample_reply: probe.ok ? probe.text.slice(0, 64) : null,
            },
          });
        }
        return jsonResponse(buildLlmStatusPayload(llmRuntime, env));
      }

      if (method === "POST" && path === "/api/v1/llm/probe") {
        const probe = await callGeminiWithFailover(
          llmRuntime,
          env,
          fetcher,
          "Reply with OK.",
          { maxOutputTokens: 16, timeoutMs: 7000 },
        );
        return jsonResponse(
          {
            ...buildLlmStatusPayload(llmRuntime, env),
            probe: {
              ok: probe.ok,
              keys_tried: probe.keys_tried,
              key_slot: probe.key_slot,
              error_category: probe.error_category,
              sample_reply: probe.ok ? probe.text.slice(0, 64) : null,
            },
          },
          probe.ok ? 200 : 503,
        );
      }

      // 2. Topology & SLO Summary
      if (method === "GET" && path === "/api/topology") {
        return jsonResponse({
          nodes: controlPlaneState.nodes,
          edges: controlPlaneState.edges,
        });
      }

      if (method === "GET" && path === "/api/slo/summary") {
        const services = controlPlaneState.nodes.map((n) => {
          const headroomPct = Number(
            (((n.slo_ms - n.p95_ms) / Math.max(1, n.slo_ms)) * 100).toFixed(1),
          );
          return {
            id: n.id,
            p95_ms: n.p95_ms,
            slo_ms: n.slo_ms,
            headroom_pct: headroomPct,
            within_target: n.p95_ms <= n.slo_ms,
          };
        });
        return jsonResponse({
          services,
          overall_within_target: services.every((s) => s.within_target),
        });
      }

      // 3. Incidents, Operations & Events
      if (method === "GET" && path === "/api/incidents") {
        const statusFilter = url.searchParams.get("status")?.toUpperCase();
        const incidents = statusFilter
          ? controlPlaneState.incidents.filter((i) => i.status === statusFilter)
          : controlPlaneState.incidents;
        return jsonResponse({ incidents });
      }

      if (method === "GET" && path === "/api/operations") {
        return jsonResponse({ operations: controlPlaneState.operations });
      }

      if (method === "GET" && path === "/api/events/list") {
        return jsonResponse({
          count: controlPlaneState.events.length,
          events: controlPlaneState.events,
        });
      }

      if (method === "POST" && path === "/api/events/emit") {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return parsed.response;
        const type =
          typeof parsed.data.type === "string" && parsed.data.type.trim()
            ? parsed.data.type.trim()
            : "operator_note";
        const payload = toRecordData(parsed.data.payload);
        if (type === "operator_note") {
          const msg = payload.message;
          if (typeof msg !== "string" || !msg.trim()) {
            return jsonResponse(
              { error: "Operator note requires a non-empty payload.message." },
              400,
            );
          }
        }
        const now = new Date().toISOString();
        const event = {
          event_id: `EVT-${crypto.randomUUID().slice(0, 8)}`,
          timestamp: now,
          type,
          payload,
        };
        controlPlaneState.events.push(event);
        if (controlPlaneState.events.length > 200) {
          controlPlaneState.events.splice(0, controlPlaneState.events.length - 200);
        }
        await appendLedgerRecord(
          controlPlaneState,
          type,
          "console-operator",
          correlationId,
          payload,
          now,
        );
        return jsonResponse({ status: "success", event });
      }

      if (method === "POST" && path === "/api/events/clear") {
        const cleared = controlPlaneState.events.length;
        controlPlaneState.events.length = 0;
        await appendLedgerRecord(
          controlPlaneState,
          "timeline_cleared",
          "console-operator",
          correlationId,
          { cleared_events: cleared },
        );
        return jsonResponse({ status: "success", cleared });
      }

      // 4. Governance: Policies, Approvals, Autonomy, Kill Switch, Ledger & Audit Logs
      if (method === "GET" && path === "/api/cortex/policies") {
        return jsonResponse({ policies: CORTEX_POLICIES });
      }

      if (method === "GET" && path === "/api/cortex/approvals") {
        const nowSec = Math.floor(Date.now() / 1000);
        for (const approval of controlPlaneState.approvals) {
          if (
            approval.status === "pending" &&
            nowSec > approval.created_at + approval.ttl_seconds
          ) {
            approval.status = "expired";
          }
        }
        return jsonResponse({
          pending_approvals: controlPlaneState.approvals.filter(
            (a) => a.status === "pending",
          ),
        });
      }

      if (method === "POST" && path === "/api/cortex/approvals/resolve") {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return parsed.response;
        const approvalId =
          typeof parsed.data.approval_id === "string"
            ? parsed.data.approval_id.trim()
            : "";
        const approved = parsed.data.approved;
        const approver =
          typeof parsed.data.approver === "string" && parsed.data.approver.trim()
            ? parsed.data.approver.trim()
            : "";
        if (!approvalId || typeof approved !== "boolean" || !approver) {
          return jsonResponse(
            { error: "approval_id, boolean approved, and approver are required." },
            400,
          );
        }

        const record = controlPlaneState.approvals.find(
          (a) => a.approval_id === approvalId,
        );
        if (!record) {
          return jsonResponse(
            {
              status: "not_found",
              approval_id: approvalId,
              message: "Approval request not found.",
            },
            404,
          );
        }

        if (record.status !== "pending") {
          return jsonResponse(
            {
              status: "already_resolved",
              approval_id: approvalId,
              current_status: record.status,
              message: `Approval request is already ${record.status}.`,
            },
            409,
          );
        }

        const nowSec = Math.floor(Date.now() / 1000);
        if (nowSec > record.created_at + record.ttl_seconds) {
          record.status = "expired";
          await appendLedgerRecord(
            controlPlaneState,
            "approval_expired",
            approver,
            correlationId,
            { approval_id: approvalId },
          );
          return jsonResponse(
            {
              status: "expired",
              approval_id: approvalId,
              resolved_by: approver,
              message: "Approval TTL has expired.",
            },
            409,
          );
        }

        if (approved && controlPlaneState.kill_switch_engaged) {
          return jsonResponse(
            {
              status: "blocked_kill_switch",
              approval_id: approvalId,
              message: "Kill switch is engaged; cannot approve execution.",
            },
            409,
          );
        }

        record.status = approved ? "approved" : "rejected";
        const now = new Date().toISOString();
        let executionResult: RecordData | undefined;
        if (approved) {
          const target =
            typeof record.params.target === "string"
              ? record.params.target
              : "payment-api";
          const opId = `OP-${crypto.randomUUID().slice(0, 8)}`;
          controlPlaneState.operations.push({
            proposal_id: opId,
            action_type: record.action_type,
            target,
            status: "executed",
            risk_score: record.risk_score,
            guard_decision: "APPROVED_BY_OPERATOR",
            verification_outcome: "VERIFIED",
            created_at: now,
            executed_at: now,
          });
          executionResult = {
            status: "executed",
            operation_id: opId,
            action_type: record.action_type,
            target,
          };
        }

        await appendLedgerRecord(
          controlPlaneState,
          approved ? "approval_approved" : "approval_rejected",
          approver,
          correlationId,
          {
            approval_id: approvalId,
            action_type: record.action_type,
            approved,
          },
          now,
        );

        return jsonResponse({
          status: approved ? "approved" : "rejected",
          approval_id: approvalId,
          resolved_by: approver,
          execution_result: executionResult,
        });
      }

      if (method === "POST" && path === "/api/cortex/autonomy") {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return parsed.response;
        const level = parsed.data.level;
        if (
          typeof level !== "number" ||
          !Number.isInteger(level) ||
          level < 0 ||
          level > 3
        ) {
          return jsonResponse(
            { error: "Autonomy level must be an integer 0, 1, 2, or 3." },
            400,
          );
        }
        const prev = controlPlaneState.autonomy_level;
        controlPlaneState.autonomy_level = level;
        const now = new Date().toISOString();
        controlPlaneState.events.push({
          event_id: `EVT-${crypto.randomUUID().slice(0, 8)}`,
          timestamp: now,
          type: "autonomy_changed",
          payload: { previous: prev, autonomy_level: level },
        });
        await appendLedgerRecord(
          controlPlaneState,
          "autonomy_changed",
          "console-operator",
          correlationId,
          { previous: prev, autonomy_level: level },
          now,
        );
        return jsonResponse({ status: "success", autonomy_level: level });
      }

      if (method === "POST" && path === "/api/cortex/kill-switch") {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return parsed.response;
        const engaged = parsed.data.engaged;
        if (typeof engaged !== "boolean") {
          return jsonResponse(
            { error: "Kill switch payload requires boolean 'engaged'." },
            400,
          );
        }
        const reason =
          typeof parsed.data.reason === "string" ? parsed.data.reason.trim() : "";
        controlPlaneState.kill_switch_engaged = engaged;
        controlPlaneState.kill_switch_reason = reason;
        const now = new Date().toISOString();
        controlPlaneState.events.push({
          event_id: `EVT-${crypto.randomUUID().slice(0, 8)}`,
          timestamp: now,
          type: engaged ? "kill_switch_engaged" : "kill_switch_released",
          payload: { engaged, reason },
        });
        await appendLedgerRecord(
          controlPlaneState,
          engaged ? "kill_switch_engaged" : "kill_switch_released",
          "console-operator",
          correlationId,
          { engaged, reason },
          now,
        );
        return jsonResponse({
          status: "success",
          kill_switch_engaged: engaged,
          reason,
        });
      }

      if (method === "GET" && path === "/api/audit/ledger") {
        const integrity = await verifyLedgerIntegrity(controlPlaneState);
        return jsonResponse({
          count: controlPlaneState.ledger.length,
          integrity,
          records: controlPlaneState.ledger,
        });
      }

      if (method === "GET" && path === "/api/logs/audit") {
        const logs = controlPlaneState.ledger.map((rec) => ({
          timestamp: rec.timestamp,
          event_type: rec.event_type,
          actor: rec.actor,
          correlation_id: rec.correlation_id,
          hash: rec.hash,
          payload: rec.payload,
        }));
        return jsonResponse({ count: logs.length, logs });
      }

      // 5. Forecasting, Optimization, Digital Twin, Blast Radius & Evidence
      if (method === "GET" && path === "/api/forecast") {
        const rawHorizon = Number(url.searchParams.get("horizon") ?? "30");
        return jsonResponse(buildForecast(rawHorizon));
      }

      if (method === "POST" && path === "/api/optimizer") {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return parsed.response;
        const mode =
          typeof parsed.data.mode === "string" ? parsed.data.mode : "balanced";
        const currentReplicas = Number(parsed.data.current_replicas ?? 4);
        const forecastRps = Number(parsed.data.forecast_rps ?? 1950);
        return jsonResponse(buildOptimization(mode, currentReplicas, forecastRps));
      }

      if (method === "POST" && path === "/api/twin/simulate") {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return parsed.response;
        const actionType =
          typeof parsed.data.action_type === "string"
            ? parsed.data.action_type
            : "scale_service";
        const params = toRecordData(parsed.data.params);
        return jsonResponse(simulateTwin(controlPlaneState, actionType, params));
      }

      if (method === "POST" && path === "/api/topology/blast-radius") {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return parsed.response;
        const actionType =
          typeof parsed.data.action_type === "string"
            ? parsed.data.action_type
            : "scale_service";
        const params = toRecordData(parsed.data.params);
        return jsonResponse(
          computeBlastRadius(controlPlaneState, actionType, params),
        );
      }

      if (method === "POST" && path === "/api/v1/evidence/retrieve") {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return parsed.response;
        const query =
          typeof parsed.data.query === "string" ? parsed.data.query : "";
        const rawCtx =
          parsed.data.context && typeof parsed.data.context === "object"
            ? (parsed.data.context as {
                service?: string;
                environment?: string;
                technologies?: string[];
                failure_mode?: string;
              })
            : {};
        const rawOpts =
          parsed.data.options && typeof parsed.data.options === "object"
            ? (parsed.data.options as { top_k?: number })
            : {};
        return jsonResponse(retrieveEvidence(query, rawCtx, rawOpts.top_k ?? 5));
      }

      // 6. Tools Action, Chaos, Pipeline & Evaluation Benchmark
      if (method === "POST" && path === "/api/tools/action") {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return parsed.response;
        const actionType =
          typeof parsed.data.action_type === "string"
            ? parsed.data.action_type.trim()
            : "";
        if (!actionType) {
          return jsonResponse({ error: "action_type is required." }, 400);
        }
        const result = await executeToolAction(controlPlaneState, {
          action_type: actionType,
          params: toRecordData(parsed.data.params),
          actor:
            typeof parsed.data.actor === "string"
              ? parsed.data.actor
              : "console-operator",
          correlationId,
        });
        return jsonResponse(result);
      }

      if (method === "GET" && path === "/api/chaos/experiments") {
        return jsonResponse({ experiments: getChaosSnapshot(controlPlaneState) });
      }

      if (method === "POST" && path === "/api/chaos/inject") {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return parsed.response;
        const faultType =
          typeof parsed.data.fault_type === "string"
            ? parsed.data.fault_type.trim()
            : "";
        const targetService =
          typeof parsed.data.target_service === "string"
            ? parsed.data.target_service.trim()
            : "";
        if (!faultType || !targetService) {
          return jsonResponse(
            { error: "fault_type and target_service are required." },
            400,
          );
        }
        const res = await injectChaosFault(
          controlPlaneState,
          faultType,
          targetService,
          correlationId,
        );
        return jsonResponse(res.body, res.statusCode);
      }

      if (method === "POST" && path === "/api/chaos/clear") {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return parsed.response;
        const targetService =
          typeof parsed.data.target_service === "string"
            ? parsed.data.target_service.trim()
            : "all";
        const body = await clearChaosFaults(
          controlPlaneState,
          targetService,
          correlationId,
        );
        return jsonResponse(body);
      }

      if (method === "POST" && path === "/api/pipeline/run") {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return parsed.response;
        const service =
          typeof parsed.data.service === "string" && parsed.data.service.trim()
            ? parsed.data.service.trim()
            : "payment-api";
        const severity =
          typeof parsed.data.severity === "string" ? parsed.data.severity : "P2";
        const symptom =
          typeof parsed.data.symptom === "string"
            ? parsed.data.symptom
            : "Elevated tail latency";
        const simulateDangerous = Boolean(parsed.data.simulate_dangerous);
        const result = await runControlPipeline(controlPlaneState, {
          service,
          severity,
          symptom,
          simulate_dangerous: simulateDangerous,
          correlationId,
        });
        const ai = await callGeminiWithFailover(
          llmRuntime,
          env,
          fetcher,
          `You are CORTEX SRE analyst. In 2 concise sentences, state the likely root cause and safest next check for service=${service}, severity=${severity}, symptom=${symptom}. Do not recommend destructive commands.`,
          { maxOutputTokens: 140, timeoutMs: 7000 },
        );
        result.stages.understand = {
          ...result.stages.understand,
          ai_provider: ai.provider,
          ai_model: ai.model,
          ai_latency_ms: ai.latency_ms,
          ai_fallback_used: ai.fallback_used,
          ai_key_slot: ai.key_slot,
          ai_error_category: ai.error_category,
          ai_diagnosis: ai.ok ? ai.text : null,
        };
        return jsonResponse(result);
      }

      if (
        (method === "GET" || method === "POST") &&
        path === "/api/evaluation/benchmark"
      ) {
        return jsonResponse(buildEvaluationBenchmark());
      }

      // 7. Night Shift Crew Endpoints
      if (method === "GET" && path === "/api/nightshift/status") {
        const payload = await getNightShiftStatusPayload(
          nightShiftState,
          env,
          fetcher,
        );
        return jsonResponse(payload);
      }

      if (method === "GET" && path === "/api/nightshift/report") {
        return jsonResponse(getNightShiftReportPayload(nightShiftState));
      }

      if (method === "GET" && path === "/api/nightshift/issues") {
        return jsonResponse(getNightShiftIssuesPayload(nightShiftState));
      }

      if (method === "POST" && path === "/api/nightshift/triage") {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) return parsed.response;
        const rule =
          typeof parsed.data.rule === "string" ? parsed.data.rule.trim() : "";
        const component =
          typeof parsed.data.component === "string"
            ? parsed.data.component.trim()
            : "";
        if (!rule || !component) {
          return jsonResponse(
            { error: "Night Shift triage requires non-empty rule and component." },
            400,
          );
        }
        const triage = await triageNightShiftIssue(nightShiftState, {
          rule,
          component,
          message:
            typeof parsed.data.message === "string" ? parsed.data.message : "",
          line:
            typeof parsed.data.line === "number" &&
            Number.isSafeInteger(parsed.data.line) &&
            parsed.data.line > 0
              ? parsed.data.line
              : null,
          repository:
            typeof parsed.data.repository === "string"
              ? parsed.data.repository
              : undefined,
          key: typeof parsed.data.key === "string" ? parsed.data.key : undefined,
          source_fingerprint:
            typeof parsed.data.source_fingerprint === "string"
              ? parsed.data.source_fingerprint
              : undefined,
        });
        await appendLedgerRecord(
          controlPlaneState,
          "nightshift_triage",
          "nightshift-crew",
          correlationId,
          {
            issue_id: triage.issue.id,
            risk: triage.issue.risk,
            policy_action: triage.issue.policy_action,
            status: triage.issue.status,
          },
        );
        return jsonResponse(triage);
      }

      return jsonResponse({ error: "Not found", path }, 404);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(
        JSON.stringify({
          message: "worker unhandled error",
          path,
          method,
          correlation_id: correlationId,
          error: msg,
        }),
      );
      return jsonResponse(
        { error: "Internal server error", correlation_id: correlationId },
        500,
      );
    }
  }

  return {
    controlPlaneState,
    nightShiftState,
    handleRequest,
  };
}

const defaultApp = createApp();

export function handleRequest(
  request: Request,
  env: Env = {},
  ctx?: ExecutionContext,
): Promise<Response> {
  return defaultApp.handleRequest(request, env, ctx);
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    return defaultApp.handleRequest(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
