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
  createNightShiftState,
  getNightShiftIssuesPayload,
  getNightShiftReportPayload,
  getNightShiftStatusPayload,
  NightShiftState,
  triageNightShiftIssue,
} from "./nightshift";
import {
  getStorageMode,
  loadPersistedState,
  persistControlPlaneState,
  PersistentStorageError,
  persistNightShiftIssue,
} from "./persistence";

const DEFAULT_ALLOWED_ORIGIN = "https://cortex.nairganesh134.workers.dev";
const BASE_CORS_HEADERS: Record<string, string> = {
  Vary: "Origin",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Correlation-ID",
};

function parseCsvOrigins(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0 && item !== "*");
}

function isOriginAllowed(origin: string, env: Env): boolean {
  const allowlist = new Set<string>([
    DEFAULT_ALLOWED_ORIGIN,
    ...parseCsvOrigins(env.CORTEX_ALLOWED_ORIGINS),
    ...parseCsvOrigins(env.CORTEX_DEV_ORIGINS),
  ]);
  if (allowlist.has(origin)) {
    return true;
  }
  if (env.CORTEX_ALLOW_LOCAL_DEV?.trim().toLowerCase() === "true") {
    return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
  }
  return false;
}

function buildCorsContext(
  request: Request,
  env: Env,
): { headers: Record<string, string>; originPresent: boolean; originAllowed: boolean } {
  const rawOrigin = request.headers.get("Origin")?.trim() ?? "";
  if (!rawOrigin) {
    return {
      headers: { ...BASE_CORS_HEADERS },
      originPresent: false,
      originAllowed: true,
    };
  }
  const allowed = isOriginAllowed(rawOrigin, env);
  return {
    headers: allowed
      ? { ...BASE_CORS_HEADERS, "Access-Control-Allow-Origin": rawOrigin }
      : { ...BASE_CORS_HEADERS },
    originPresent: true,
    originAllowed: allowed,
  };
}

function jsonResponse(
  body: unknown,
  status = 200,
  corsHeaders: Record<string, string> = BASE_CORS_HEADERS,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Cortex-Runtime": "edge-worker",
      ...corsHeaders,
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
  corsHeaders: Record<string, string>,
): Promise<Response | null> {
  const configured = env.CORTEX_OPERATOR_TOKEN?.trim();
  if (!configured) {
    return jsonResponse(
      { error: "Operator authentication is not configured." },
      503,
      corsHeaders,
    );
  }
  const auth = request.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) {
    return jsonResponse(
      { error: "Operator authentication required." },
      401,
      corsHeaders,
    );
  }
  const token = auth.slice("Bearer ".length).trim();
  if (!token || !(await constantTimeEqual(token, configured))) {
    return jsonResponse(
      { error: "Invalid operator token." },
      401,
      corsHeaders,
    );
  }
  return null;
}

async function parseJsonBody(
  request: Request,
  corsHeaders: Record<string, string>,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; response: Response }> {
  const rawContentLength = request.headers.get("content-length");
  if (rawContentLength !== null) {
    const contentLength = Number(rawContentLength);
    if (!Number.isFinite(contentLength) || contentLength < 0) {
      return {
        ok: false,
        response: jsonResponse({ error: "Invalid Content-Length." }, 400, corsHeaders),
      };
    }
    if (contentLength > 1_048_576) {
      return {
        ok: false,
        response: jsonResponse({ error: "Request body exceeds 1 MB limit." }, 413, corsHeaders),
      };
    }
  }
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > 1_048_576) {
    return {
      ok: false,
      response: jsonResponse({ error: "Request body exceeds 1 MB limit." }, 413, corsHeaders),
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
        response: jsonResponse({ error: "JSON body must be an object." }, 400, corsHeaders),
      };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return {
      ok: false,
      response: jsonResponse({ error: "Malformed JSON request body." }, 400, corsHeaders),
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
    const cors = buildCorsContext(request, env);
    const respond = (
      body: unknown,
      status = 200,
      extraHeaders: Record<string, string> = {},
    ): Response => jsonResponse(body, status, cors.headers, extraHeaders);
    const parseBody = () => parseJsonBody(request, cors.headers);

    if (
      method === "OPTIONS" &&
      (path.startsWith("/api/") || path === "/readyz")
    ) {
      if (cors.originPresent && !cors.originAllowed) {
        return respond({ error: "CORS origin not allowed." }, 403);
      }
      return new Response(null, { status: 204, headers: cors.headers });
    }

    try {
      const isApiOrReady = path.startsWith("/api/") || path === "/readyz";
      if (isApiOrReady && method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
        const authFailure = await requireOperatorAuth(request, env, cors.headers);
        if (authFailure) {
          return authFailure;
        }
      }

      // Optional upstream proxy ONLY when ?upstream=1 and env.CORTEX_API_URL is safe HTTPS
      if (
        url.searchParams.get("upstream") === "1" &&
        isApiOrReady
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
              ...cors.headers,
            },
          });
        }
      }

      if (!isApiOrReady) {
        if (env.ASSETS) {
          return env.ASSETS.fetch(request);
        }
        return respond({ error: "Not found", path }, 404);
      }

      await loadPersistedState(env.DB, controlPlaneState, nightShiftState);

      if (method === "GET" && path === "/readyz") {
        return respond({
          status: "ready",
          service: "cortex-nightshift-crew",
          storage: getStorageMode(env),
        });
      }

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
        const llmModel = env.OMEGA_CLI_MODEL?.trim() || "unconfigured";

        return respond({
          status: controlPlaneState.kill_switch_engaged ? "degraded" : "ok",
          system: "CORTEX Cloud Autopilot",
          version: "2.1.0",
          autonomy_level: controlPlaneState.autonomy_level,
          kill_switch_engaged: controlPlaneState.kill_switch_engaged,
          active_incidents: openIncidents,
          system_health_pct: healthPct,
          components: {
            llm: {
              primary: {
                provider: env.OMEGA_CLI_MODEL?.trim() ? "ollama" : "unconfigured",
                model: llmModel,
                status: "UNAVAILABLE",
                credential_present: false,
              },
              active_provider: "heuristic",
              active_model: "deterministic-policy-engine",
              status: "UNAVAILABLE",
              fallback_used: true,
              latency_ms: null,
              last_call: null,
              configured_fallbacks: ["heuristic"],
              deterministic_safety: "ONLINE",
            },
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
          storage: getStorageMode(env),
          timestamp: new Date().toISOString(),
        });
      }

      if (method === "GET" && path === "/api/v1/llm/status") {
        const llmModel = env.OMEGA_CLI_MODEL?.trim() || "unconfigured";
        return respond({
          primary: {
            provider: env.OMEGA_CLI_MODEL?.trim() ? "ollama" : "unconfigured",
            model: llmModel,
            status: "UNAVAILABLE",
            credential_present: false,
          },
          active_provider: "heuristic",
          active_model: "deterministic-policy-engine",
          status: "UNAVAILABLE",
          fallback_used: true,
          latency_ms: null,
          last_call: null,
          configured_fallbacks: ["heuristic"],
          deterministic_safety: "ONLINE",
        });
      }

      // 2. Topology & SLO Summary
      if (method === "GET" && path === "/api/topology") {
        return respond({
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
        return respond({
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
        return respond({ incidents });
      }

      if (method === "GET" && path === "/api/operations") {
        return respond({ operations: controlPlaneState.operations });
      }

      if (method === "GET" && path === "/api/events/list") {
        return respond({
          count: controlPlaneState.events.length,
          events: controlPlaneState.events,
        });
      }

      if (method === "POST" && path === "/api/events/emit") {
        const parsed = await parseBody();
        if (!parsed.ok) return parsed.response;
        const type =
          typeof parsed.data.type === "string" && parsed.data.type.trim()
            ? parsed.data.type.trim()
            : "operator_note";
        const payload = toRecordData(parsed.data.payload);
        if (type === "operator_note") {
          const msg = payload.message;
          if (typeof msg !== "string" || !msg.trim()) {
            return respond(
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
        await persistControlPlaneState(env.DB, controlPlaneState);
        return respond({ status: "success", event });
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
        await persistControlPlaneState(env.DB, controlPlaneState);
        return respond({ status: "success", cleared });
      }

      // 4. Governance: Policies, Approvals, Autonomy, Kill Switch, Ledger & Audit Logs
      if (method === "GET" && path === "/api/cortex/policies") {
        return respond({ policies: CORTEX_POLICIES });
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
        return respond({
          pending_approvals: controlPlaneState.approvals.filter(
            (a) => a.status === "pending",
          ),
        });
      }

      if (method === "POST" && path === "/api/cortex/approvals/resolve") {
        const parsed = await parseBody();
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
          return respond(
            { error: "approval_id, boolean approved, and approver are required." },
            400,
          );
        }

        const record = controlPlaneState.approvals.find(
          (a) => a.approval_id === approvalId,
        );
        if (!record) {
          return respond(
            {
              status: "not_found",
              approval_id: approvalId,
              message: "Approval request not found.",
            },
            404,
          );
        }

        if (record.status !== "pending") {
          return respond(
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
          await persistControlPlaneState(env.DB, controlPlaneState);
          return respond(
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
          return respond(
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
          if (controlPlaneState.operations.length > 200) {
            controlPlaneState.operations.splice(
              0,
              controlPlaneState.operations.length - 200,
            );
          }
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
        await persistControlPlaneState(env.DB, controlPlaneState);

        return respond({
          status: approved ? "approved" : "rejected",
          approval_id: approvalId,
          resolved_by: approver,
          execution_result: executionResult,
        });
      }

      if (method === "POST" && path === "/api/cortex/autonomy") {
        const parsed = await parseBody();
        if (!parsed.ok) return parsed.response;
        const level = parsed.data.level;
        if (
          typeof level !== "number" ||
          !Number.isInteger(level) ||
          level < 0 ||
          level > 3
        ) {
          return respond(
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
        if (controlPlaneState.events.length > 200) {
          controlPlaneState.events.splice(
            0,
            controlPlaneState.events.length - 200,
          );
        }
        await appendLedgerRecord(
          controlPlaneState,
          "autonomy_changed",
          "console-operator",
          correlationId,
          { previous: prev, autonomy_level: level },
          now,
        );
        await persistControlPlaneState(env.DB, controlPlaneState);
        return respond({ status: "success", autonomy_level: level });
      }

      if (method === "POST" && path === "/api/cortex/kill-switch") {
        const parsed = await parseBody();
        if (!parsed.ok) return parsed.response;
        const engaged = parsed.data.engaged;
        if (typeof engaged !== "boolean") {
          return respond(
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
        if (controlPlaneState.events.length > 200) {
          controlPlaneState.events.splice(
            0,
            controlPlaneState.events.length - 200,
          );
        }
        await appendLedgerRecord(
          controlPlaneState,
          engaged ? "kill_switch_engaged" : "kill_switch_released",
          "console-operator",
          correlationId,
          { engaged, reason },
          now,
        );
        await persistControlPlaneState(env.DB, controlPlaneState);
        return respond({
          status: "success",
          kill_switch_engaged: engaged,
          reason,
        });
      }

      if (method === "GET" && path === "/api/audit/ledger") {
        const integrity = await verifyLedgerIntegrity(controlPlaneState);
        return respond({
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
        return respond({ count: logs.length, logs });
      }

      // 5. Forecasting, Optimization, Digital Twin, Blast Radius & Evidence
      if (method === "GET" && path === "/api/forecast") {
        const rawHorizon = Number(url.searchParams.get("horizon") ?? "30");
        return respond(buildForecast(rawHorizon));
      }

      if (method === "POST" && path === "/api/optimizer") {
        const parsed = await parseBody();
        if (!parsed.ok) return parsed.response;
        const mode =
          typeof parsed.data.mode === "string" ? parsed.data.mode : "balanced";
        const currentReplicas = Number(parsed.data.current_replicas ?? 4);
        const forecastRps = Number(parsed.data.forecast_rps ?? 1950);
        return respond(buildOptimization(mode, currentReplicas, forecastRps));
      }

      if (method === "POST" && path === "/api/twin/simulate") {
        const parsed = await parseBody();
        if (!parsed.ok) return parsed.response;
        const actionType =
          typeof parsed.data.action_type === "string"
            ? parsed.data.action_type
            : "scale_service";
        const params = toRecordData(parsed.data.params);
        return respond(simulateTwin(controlPlaneState, actionType, params));
      }

      if (method === "POST" && path === "/api/topology/blast-radius") {
        const parsed = await parseBody();
        if (!parsed.ok) return parsed.response;
        const actionType =
          typeof parsed.data.action_type === "string"
            ? parsed.data.action_type
            : "scale_service";
        const params = toRecordData(parsed.data.params);
        return respond(
          computeBlastRadius(controlPlaneState, actionType, params),
        );
      }

      if (method === "POST" && path === "/api/v1/evidence/retrieve") {
        const parsed = await parseBody();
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
        return respond(retrieveEvidence(query, rawCtx, rawOpts.top_k ?? 5));
      }

      // 6. Tools Action, Chaos, Pipeline & Evaluation Benchmark
      if (method === "POST" && path === "/api/tools/action") {
        const parsed = await parseBody();
        if (!parsed.ok) return parsed.response;
        const actionType =
          typeof parsed.data.action_type === "string"
            ? parsed.data.action_type.trim()
            : "";
        if (!actionType) {
          return respond({ error: "action_type is required." }, 400);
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
        await persistControlPlaneState(env.DB, controlPlaneState);
        return respond(result);
      }

      if (method === "GET" && path === "/api/chaos/experiments") {
        return respond({ experiments: getChaosSnapshot(controlPlaneState) });
      }

      if (method === "POST" && path === "/api/chaos/inject") {
        const parsed = await parseBody();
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
          return respond(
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
        if (res.statusCode === 200) {
          await persistControlPlaneState(env.DB, controlPlaneState);
        }
        return respond(res.body, res.statusCode);
      }

      if (method === "POST" && path === "/api/chaos/clear") {
        const parsed = await parseBody();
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
        await persistControlPlaneState(env.DB, controlPlaneState);
        return respond(body);
      }

      if (method === "POST" && path === "/api/pipeline/run") {
        const parsed = await parseBody();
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
        await persistControlPlaneState(env.DB, controlPlaneState);
        return respond(result);
      }

      if (
        (method === "GET" || method === "POST") &&
        path === "/api/evaluation/benchmark"
      ) {
        return respond(buildEvaluationBenchmark());
      }

      // 7. Night Shift Crew Endpoints
      if (method === "GET" && path === "/api/nightshift/status") {
        const payload = await getNightShiftStatusPayload(
          nightShiftState,
          env,
          fetcher,
        );
        return respond(payload);
      }

      if (method === "GET" && path === "/api/nightshift/report") {
        return respond(getNightShiftReportPayload(nightShiftState));
      }

      if (method === "GET" && path === "/api/nightshift/issues") {
        return respond(getNightShiftIssuesPayload(nightShiftState));
      }

      if (method === "POST" && path === "/api/nightshift/triage") {
        const parsed = await parseBody();
        if (!parsed.ok) return parsed.response;
        const rule =
          typeof parsed.data.rule === "string" ? parsed.data.rule.trim() : "";
        const component =
          typeof parsed.data.component === "string"
            ? parsed.data.component.trim()
            : "";
        if (!rule || !component) {
          return respond(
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
        await persistNightShiftIssue(env.DB, triage.issue);
        await persistControlPlaneState(env.DB, controlPlaneState);
        return respond(triage);
      }

      return respond({ error: "Not found", path }, 404);
    } catch (err) {
      if (err instanceof PersistentStorageError) {
        return respond(
          { error: err.message, correlation_id: correlationId },
          503,
        );
      }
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
      return respond(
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
