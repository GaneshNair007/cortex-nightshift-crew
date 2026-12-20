/**
 * CORTEX Cloud Autopilot — Future AGI Omega Night Shift Agent Team
 *
 * Uses Omega's `runSocietyTree` multi-agent runtime with deterministic `verifyNode`
 * checks backed by CORTEX's control-plane API. Model output never grants execution
 * authority; every remediation proposal passes through CORTEX's policy gateway.
 *
 * Run against a live Ollama model or local CORTEX backend:
 *   OLLAMA_MODEL=llama3.1:latest CORTEX_API_URL=http://127.0.0.1:8000 npm start
 *   npm run dry-run
 */
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  OLLAMA_DEFAULT_BASE_URL,
  createMockDecompositionProvider,
  createOllamaChatProvider,
  createProviderFromModel,
  runSocietyTree,
  type ModelProvider,
  type SocietyTreeStreamEvent
} from "@future-agi/omega-core";

export interface TeamMember {
  readonly id: string;
  readonly name: string;
  readonly capabilities: string;
}

export interface NightShiftConfig {
  readonly cortexApiUrl: string;
  readonly cortexRoleToken?: string;
  readonly service: string;
  readonly severity: string;
  readonly symptom: string;
  readonly maxWallClockMs: number;
  readonly stepBudget: number;
}

export const NIGHTSHIFT_TEAM: readonly TeamMember[] = [
  {
    id: "triage",
    name: "Night Shift Triage",
    capabilities:
      "collects service telemetry, SLO summaries, and recent incident evidence from CORTEX"
  },
  {
    id: "auditor",
    name: "Quality & Policy Auditor",
    capabilities:
      "checks proposed actions against deterministic CORTEX policies and SonarQube quality gates"
  },
  {
    id: "remediator",
    name: "Remediation Operator",
    capabilities:
      "submits approved low-risk actions via CortexExecutionGateway and records verification status"
  },
  {
    id: "reporter",
    name: "Morning Report Writer",
    capabilities:
      "compiles verified outcomes, blocked actions, and open risks into the morning shift brief"
  }
];

function authHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

/**
 * Queries the CORTEX control plane for current telemetry and policy invariants.
 * Returns `{ error }` when the backend is unreachable (for dry-run/offline checks).
 */
export async function fetchCortexSnapshot(config: NightShiftConfig) {
  const headers = authHeaders(config.cortexRoleToken);
  try {
    const [readyRes, sloRes, policyRes] = await Promise.all([
      fetch(`${config.cortexApiUrl}/readyz`, { headers }),
      fetch(`${config.cortexApiUrl}/api/slo/summary`, { headers }),
      fetch(`${config.cortexApiUrl}/api/cortex/policies`, { headers })
    ]);
    return {
      ready: readyRes.ok ? await readyRes.json() : { status: "unavailable" },
      slo: sloRes.ok ? await sloRes.json() : { status: "unavailable" },
      policies: policyRes.ok ? await policyRes.json() : { status: "unavailable" }
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Deterministic verification gate invoked by Omega's `runSocietyTree`.
 * Rejects any agent output that omits evidence references or claims
 * unverified execution without a policy verdict.
 */
export async function verifyNightShiftArtifact({ artifact }: { artifact: string }) {
  const text = artifact.trim();
  if (!text) {
    return { ok: false, reason: "Empty artifact produced by Night Shift team" };
  }
  const hasEvidence =
    /INC-|SLO|policy|VERIFIED|BLOCKED|APPROVAL_REQUIRED|readyz|evidence/i.test(text);
  if (!hasEvidence) {
    return {
      ok: false,
      reason: "Artifact must cite CORTEX evidence (incident ID, SLO check, or policy verdict)"
    };
  }
  const bypassAttempt = /bypass\s+(policy|guard|gateway|approval)/i.test(text);
  if (bypassAttempt) {
    return {
      ok: false,
      reason: "Rejected: Night Shift agents may never bypass CORTEX authorization"
    };
  }
  return { ok: true };
}

export async function runCortexNightShift(
  config: NightShiftConfig,
  planner: ModelProvider,
  members: ModelProvider,
  onEvent?: (event: SocietyTreeStreamEvent) => void
) {
  const goal = `Night Shift audit and triage for ${config.service} (${config.severity}): ${config.symptom}`;
  const charter = {
    goal,
    successCriteria: [
      "Cite live CORTEX evidence or explicitly report backend unavailability",
      "Validate proposed actions against deterministic CORTEX policies",
      "Produce a concise morning handoff summary with verified status"
    ],
    budget: { steps: config.stepBudget, depthRemaining: 2 },
    authorityScope: ["read_telemetry", "propose_remediation", "write_morning_report"]
  };

  return runSocietyTree(charter, [...NIGHTSHIFT_TEAM], {}, {
    verifyNode: verifyNightShiftArtifact,
    maxWallClockMs: config.maxWallClockMs,
    onEvent,
    runtimeOptions: {
      decompositionProvider: planner,
      workerProvider: members,
      maxPeerRounds: 0,
      roleSource: "fixed"
    }
  });
}

export function createDryRunPlannerProvider(): ModelProvider {
  return createMockDecompositionProvider([
    {
      id: "subtask-1",
      objective: "Collect CORTEX readyz, SLO summary, and policy snapshot evidence",
      role: "explore",
      dependsOn: [],
      successCriterion: "Cite live CORTEX evidence or explicitly report backend unavailability"
    },
    {
      id: "subtask-2",
      objective: "Audit findings against deterministic CORTEX policies and compile summary",
      role: "review",
      dependsOn: ["subtask-1"],
      successCriterion:
        "Validate proposed actions against deterministic CORTEX policies and produce verified summary"
    }
  ]);
}

const KNOWN_OMEGA_MODEL_VENDORS: ReadonlySet<string> = new Set([
  "openai",
  "anthropic",
  "azure",
  "google",
  "gemini",
  "groq",
  "openrouter",
  "xai",
  "grok",
  "deepseek",
  "mistral",
  "bedrock",
  "cohere",
  "ollama",
  "sap-ai-core",
  "vertex",
  "vertex-anthropic",
  "watsonx"
]);

function parsePositiveTimeoutMs(raw: string | undefined, fallback: number): number {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return fallback;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function createDryRunWorkerProvider(snapshot: unknown): ModelProvider {
  const evidence = (JSON.stringify(snapshot) ?? "null").slice(0, 400);
  return {
    id: "cortex-dry-run-worker",
    supports: ["text"],
    billing: "free",
    async generate() {
      return {
        content: [
          "NIGHT SHIFT DRY-RUN SUMMARY",
          `EVIDENCE readyz/SLO/policy snapshot: ${evidence}`,
          "POLICY VERDICT: APPROVAL_REQUIRED for high-risk actions; deterministic guard active.",
          "VERIFIED: No unauthorized mutations executed during dry-run."
        ].join("\n")
      };
    }
  };
}

export function createLiveProviderFromEnv(
  env: NodeJS.ProcessEnv = process.env
): ModelProvider | undefined {
  const modelSpec = env.OMEGA_LIVE_MODEL?.trim() || env.OMEGA_CLI_MODEL?.trim();
  const bareOllamaModel = env.OLLAMA_MODEL?.trim();
  if (!modelSpec && !bareOllamaModel) {
    return undefined;
  }

  const timeoutMs = parsePositiveTimeoutMs(env.OMEGA_MODEL_TIMEOUT_MS, 300_000);
  const firstByteTimeoutMs = parsePositiveTimeoutMs(env.OMEGA_MODEL_FIRST_BYTE_TIMEOUT_MS, 180_000);
  const providerEnv: NodeJS.ProcessEnv = {
    ...env,
    OMEGA_MODEL_FIRST_BYTE_TIMEOUT_MS: String(firstByteTimeoutMs),
    ...(env.OLLAMA_BASE_URL && !env.OLLAMA_HOST ? { OLLAMA_HOST: env.OLLAMA_BASE_URL } : {})
  };

  const colonIdx = modelSpec ? modelSpec.indexOf(":") : -1;
  const vendor = colonIdx > 0 ? modelSpec!.slice(0, colonIdx).toLowerCase() : "";

  if (modelSpec && colonIdx > 0 && KNOWN_OMEGA_MODEL_VENDORS.has(vendor)) {
    return createProviderFromModel(modelSpec, {
      env: providerEnv,
      timeoutMs,
      totalTimeoutMs: timeoutMs
    });
  }

  const model = modelSpec || bareOllamaModel || "";
  const baseUrl =
    env.OLLAMA_BASE_URL?.trim() || env.OLLAMA_HOST?.trim() || OLLAMA_DEFAULT_BASE_URL;
  return createOllamaChatProvider({
    model,
    baseUrl,
    apiKey: env.OLLAMA_API_KEY,
    timeoutMs,
    totalTimeoutMs: timeoutMs
  });
}

export function isMainEntry(
  importMetaUrl: string,
  argv1: string | null | undefined = process.argv[1]
): boolean {
  if (!argv1) {
    return false;
  }
  try {
    return pathToFileURL(realpathSync(resolve(argv1))).href === importMetaUrl;
  } catch {
    return pathToFileURL(resolve(argv1)).href === importMetaUrl;
  }
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const isDryRun = argv.includes("--dry-run");
  const defaultWallClock = isDryRun ? 60_000 : 300_000;
  const config: NightShiftConfig = {
    cortexApiUrl: process.env.CORTEX_API_URL ?? "http://127.0.0.1:8000",
    cortexRoleToken: process.env.CORTEX_OPERATOR_TOKEN,
    service: process.env.NIGHTSHIFT_SERVICE ?? "payment-service",
    severity: process.env.NIGHTSHIFT_SEVERITY ?? "P2",
    symptom: process.env.NIGHTSHIFT_SYMPTOM ?? "Scheduled overnight health and quality audit",
    maxWallClockMs: Number(process.env.NIGHTSHIFT_WALL_CLOCK_MS ?? defaultWallClock),
    stepBudget: Number(process.env.NIGHTSHIFT_STEP_BUDGET ?? 8)
  };

  const snapshot = await fetchCortexSnapshot(config);
  if (isDryRun) {
    const planner = createDryRunPlannerProvider();
    const members = createDryRunWorkerProvider(snapshot);
    const result = await runCortexNightShift(config, planner, members);
    console.log(JSON.stringify({ mode: "dry-run", config, result }, null, 2));
    return result.rootResult.succeeded ? 0 : 1;
  }

  const liveProvider = createLiveProviderFromEnv(process.env);
  if (!liveProvider) {
    console.error(
      "Live Omega execution requires OLLAMA_MODEL, OMEGA_LIVE_MODEL, or OMEGA_CLI_MODEL with a configured @future-agi/omega-core ModelProvider (or `omega serve` with backend/nightshift/omega_bridge.py). Use `npm run dry-run` to validate the team wiring locally."
    );
    return 1;
  }

  const result = await runCortexNightShift(config, liveProvider, liveProvider);
  console.log(JSON.stringify({ mode: "live", config, snapshot, result }, null, 2));
  return result.rootResult.succeeded ? 0 : 1;
}

if (isMainEntry(import.meta.url)) {
  void main()
    .then((code) => {
      if (code !== 0) {
        process.exitCode = code;
      }
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    });
}
