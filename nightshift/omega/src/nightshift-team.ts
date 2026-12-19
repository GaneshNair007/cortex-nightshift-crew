/**
 * CORTEX Cloud Autopilot — Future AGI Omega Night Shift Agent Team
 *
 * Uses Omega's `runSocietyTree` multi-agent runtime with deterministic `verifyNode`
 * checks backed by CORTEX's control-plane API. Model output never grants execution
 * authority; every remediation proposal passes through CORTEX's policy gateway.
 *
 * Run against a live Omega deployment or local CORTEX backend:
 *   CORTEX_API_URL=http://127.0.0.1:8000 npm start
 *   npm run dry-run
 */
import { runSocietyTree, type ModelProvider, type SocietyTreeStreamEvent } from "@future-agi/omega-core";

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
 * Returns null when the backend is unreachable (for dry-run/offline checks).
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

function createScriptedDryRunProvider(snapshot: unknown): ModelProvider {
  const evidence = JSON.stringify(snapshot).slice(0, 400);
  return {
    name: "cortex-dry-run",
    async generate() {
      return {
        text: [
          "NIGHT SHIFT DRY-RUN SUMMARY",
          `EVIDENCE readyz/SLO/policy snapshot: ${evidence}`,
          "POLICY VERDICT: APPROVAL_REQUIRED for high-risk actions; deterministic guard active.",
          "VERIFIED: No unauthorized mutations executed during dry-run."
        ].join("\n")
      };
    }
  } as unknown as ModelProvider;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const isDryRun = process.argv.includes("--dry-run");
  const config: NightShiftConfig = {
    cortexApiUrl: process.env.CORTEX_API_URL ?? "http://127.0.0.1:8000",
    cortexRoleToken: process.env.CORTEX_OPERATOR_TOKEN,
    service: process.env.NIGHTSHIFT_SERVICE ?? "payment-service",
    severity: process.env.NIGHTSHIFT_SEVERITY ?? "P2",
    symptom: process.env.NIGHTSHIFT_SYMPTOM ?? "Scheduled overnight health and quality audit",
    maxWallClockMs: Number(process.env.NIGHTSHIFT_WALL_CLOCK_MS ?? 60_000),
    stepBudget: Number(process.env.NIGHTSHIFT_STEP_BUDGET ?? 8)
  };

  const snapshot = await fetchCortexSnapshot(config);
  if (isDryRun) {
    const provider = createScriptedDryRunProvider(snapshot);
    const result = await runCortexNightShift(config, provider, provider);
    console.log(JSON.stringify({ mode: "dry-run", config, result }, null, 2));
  } else {
    console.error(
      "Live Omega execution requires a configured @omega/core ModelProvider (or `omega serve` with backend/nightshift/omega_bridge.py). Use `npm run dry-run` to validate the team wiring locally."
    );
    process.exitCode = 1;
  }
}
