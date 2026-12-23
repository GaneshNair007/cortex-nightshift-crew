/**
 * Server-side Gemini REST client with multi-key failover and truthful telemetry.
 *
 * Security invariants:
 * - Keys are read strictly from Worker secret bindings (`env.GEMINI_API_KEYS` / `env.GEMINI_API_KEY`).
 * - Keys are always sent in the `x-goog-api-key` HTTP header, never in URLs.
 * - No key value, fragment, or raw upstream error body is ever logged or returned.
 * - `status: "HEALTHY"` is only reported after a real `generateContent` call returns text.
 */

export type LlmErrorCategory =
  | "unconfigured"
  | "rate_limited"
  | "invalid_key"
  | "upstream_error"
  | "empty_response";

export interface LlmLastCall {
  provider: string;
  model: string;
  fallback_used: boolean;
  completed_at: number;
  latency_ms: number;
  key_slot?: number;
}

export interface LlmRuntimeState {
  active_provider: string;
  active_model: string;
  status: "UNAVAILABLE" | "CONFIGURED" | "HEALTHY";
  fallback_used: boolean;
  latency_ms: number | null;
  last_call: LlmLastCall | null;
  last_error_category: LlmErrorCategory | null;
  last_error_http_status: number | null;
  next_key_index: number;
  total_successes: number;
  total_failures: number;
}

export interface GeminiCallSuccess {
  ok: true;
  text: string;
  provider: "gemini";
  model: string;
  latency_ms: number;
  key_slot: number;
  keys_tried: number;
  fallback_used: boolean;
  error_category: null;
}

export interface GeminiCallFailure {
  ok: false;
  text: null;
  provider: "heuristic";
  model: "deterministic-policy-engine";
  latency_ms: number;
  key_slot: null;
  keys_tried: number;
  fallback_used: true;
  error_category: LlmErrorCategory;
  http_status: number | null;
}

export type GeminiCallResult = GeminiCallSuccess | GeminiCallFailure;

const DEFAULT_GEMINI_MODEL = "gemini-flash-lite-latest";
const FALLBACK_GEMINI_MODELS = ["gemini-flash-lite-latest", "gemini-flash-latest"];
const GEMINI_MODEL_PATTERN = /^gemini-[a-z0-9.-]+$/i;
const DEFAULT_TIMEOUT_MS = 8000;

export function createLlmRuntimeState(): LlmRuntimeState {
  return {
    active_provider: "heuristic",
    active_model: "deterministic-policy-engine",
    status: "UNAVAILABLE",
    fallback_used: true,
    latency_ms: null,
    last_call: null,
    last_error_category: null,
    last_error_http_status: null,
    next_key_index: 0,
    total_successes: 0,
    total_failures: 0,
  };
}

export function parseGeminiKeys(env: Env): string[] {
  const combined = [env.GEMINI_API_KEYS ?? "", env.GEMINI_API_KEY ?? ""].join(",");
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of combined.split(/[\s,;]+/)) {
    const trimmed = part.trim();
    if (trimmed.length >= 16 && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

export function resolveGeminiModel(env: Env): string {
  const raw = env.GEMINI_MODEL?.trim().replace(/^models\//i, "") ?? "";
  if (raw && GEMINI_MODEL_PATTERN.test(raw)) {
    return raw;
  }
  return DEFAULT_GEMINI_MODEL;
}

function classifyHttpStatus(status: number): LlmErrorCategory {
  if (status === 429) {
    return "rate_limited";
  }
  if (status === 400 || status === 401 || status === 403) {
    return "invalid_key";
  }
  return "upstream_error";
}

function extractCandidateText(payload: unknown): string {
  if (!payload || typeof payload !== "object") {
    return "";
  }
  const candidates = (payload as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return "";
  }
  const first = candidates[0] as { content?: { parts?: unknown } } | undefined;
  const parts = first?.content?.parts;
  if (!Array.isArray(parts)) {
    return "";
  }
  const chunks: string[] = [];
  for (const part of parts) {
    if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
      const piece = (part as { text: string }).text.trim();
      if (piece) {
        chunks.push(piece);
      }
    }
  }
  return chunks.join("\n").trim();
}

export async function callGeminiWithFailover(
  runtime: LlmRuntimeState,
  env: Env,
  fetcher: typeof fetch,
  prompt: string,
  options?: { maxOutputTokens?: number; timeoutMs?: number },
): Promise<GeminiCallResult> {
  const keys = parseGeminiKeys(env);
  if (keys.length === 0) {
    const cliModel = env.OMEGA_CLI_MODEL?.trim();
    runtime.status = "UNAVAILABLE";
    runtime.active_provider = "heuristic";
    runtime.active_model = "deterministic-policy-engine";
    runtime.fallback_used = true;
    runtime.last_error_category = "unconfigured";
    runtime.last_error_http_status = null;
    if (!cliModel) {
      runtime.latency_ms = null;
    }
    return {
      ok: false,
      text: null,
      provider: "heuristic",
      model: "deterministic-policy-engine",
      latency_ms: 0,
      key_slot: null,
      keys_tried: 0,
      fallback_used: true,
      error_category: "unconfigured",
      http_status: null,
    };
  }

  const primaryModel = resolveGeminiModel(env);
  const candidateModels = [
    primaryModel,
    ...FALLBACK_GEMINI_MODELS.filter((m) => m !== primaryModel),
  ];
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutputTokens = options?.maxOutputTokens ?? 160;
  const startedAll = Date.now();
  const startIdx = runtime.next_key_index % keys.length;

  let lastCategory: LlmErrorCategory = "upstream_error";
  let lastStatus: number | null = null;
  let keysTried = 0;

  for (let attempt = 0; attempt < keys.length; attempt += 1) {
    const idx = (startIdx + attempt) % keys.length;
    const apiKey = keys[idx];
    keysTried += 1;

    for (const model of candidateModels) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const callStarted = Date.now();

      try {
        const response = await fetcher(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: {
              maxOutputTokens,
              temperature: 0.2,
            },
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (!response.ok) {
          lastStatus = response.status;
          lastCategory = classifyHttpStatus(response.status);
          await response.body?.cancel().catch(() => undefined);
          // Only try another model alias on model-not-found (404) or transient overload (503).
          if (response.status === 404 || response.status === 503) {
            continue;
          }
          break;
        }

        const data: unknown = await response.json();
        const text = extractCandidateText(data);
        if (!text) {
          lastStatus = response.status;
          lastCategory = "empty_response";
          break;
        }

        const latencyMs = Math.max(1, Date.now() - callStarted);
        const usedFallback = attempt > 0 || model !== primaryModel;
        runtime.active_provider = "gemini";
        runtime.active_model = model;
        runtime.status = "HEALTHY";
        runtime.fallback_used = usedFallback;
        runtime.latency_ms = latencyMs;
        runtime.last_call = {
          provider: "gemini",
          model,
          fallback_used: usedFallback,
          completed_at: Math.floor(Date.now() / 1000),
          latency_ms: latencyMs,
          key_slot: idx + 1,
        };
        runtime.last_error_category = null;
        runtime.last_error_http_status = null;
        runtime.next_key_index = idx;
        runtime.total_successes += 1;

        return {
          ok: true,
          text,
          provider: "gemini",
          model,
          latency_ms: latencyMs,
          key_slot: idx + 1,
          keys_tried: keysTried,
          fallback_used: usedFallback,
          error_category: null,
        };
      } catch {
        lastStatus = null;
        lastCategory = "upstream_error";
        break;
      }
    }
  }

  const totalLatency = Math.max(1, Date.now() - startedAll);
  runtime.active_provider = "heuristic";
  runtime.active_model = "deterministic-policy-engine";
  runtime.status = "UNAVAILABLE";
  runtime.fallback_used = true;
  runtime.latency_ms = totalLatency;
  runtime.last_call = null;
  runtime.last_error_category = lastCategory;
  runtime.last_error_http_status = lastStatus;
  runtime.total_failures += 1;

  return {
    ok: false,
    text: null,
    provider: "heuristic",
    model: "deterministic-policy-engine",
    latency_ms: totalLatency,
    key_slot: null,
    keys_tried: keys.length,
    fallback_used: true,
    error_category: lastCategory,
    http_status: lastStatus,
  };
}

export function buildLlmStatusPayload(runtime: LlmRuntimeState, env: Env) {
  const keys = parseGeminiKeys(env);
  if (keys.length > 0) {
    const model = resolveGeminiModel(env);
    const hasLiveCall = runtime.last_call !== null && runtime.status === "HEALTHY";
    const status = hasLiveCall
      ? "HEALTHY"
      : runtime.last_error_category
        ? "UNAVAILABLE"
        : "CONFIGURED";
    return {
      primary: {
        provider: "gemini",
        model,
        status,
        credential_present: true,
      },
      active_provider: hasLiveCall ? "gemini" : "heuristic",
      active_model: hasLiveCall ? runtime.active_model : "deterministic-policy-engine",
      status,
      fallback_used: hasLiveCall ? runtime.fallback_used : true,
      latency_ms: runtime.latency_ms,
      last_call: runtime.last_call,
      configured_fallbacks: ["heuristic"],
      configured_key_count: keys.length,
      last_error_category: runtime.last_error_category,
      last_error_http_status: runtime.last_error_http_status,
      total_successes: runtime.total_successes,
      total_failures: runtime.total_failures,
      deterministic_safety: "ONLINE",
    };
  }

  const cliModel = env.OMEGA_CLI_MODEL?.trim() || "unconfigured";
  return {
    primary: {
      provider: env.OMEGA_CLI_MODEL?.trim() ? "ollama" : "unconfigured",
      model: cliModel,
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
    configured_key_count: 0,
    last_error_category: "unconfigured",
    last_error_http_status: null,
    total_successes: runtime.total_successes,
    total_failures: runtime.total_failures,
    deterministic_safety: "ONLINE",
  };
}
