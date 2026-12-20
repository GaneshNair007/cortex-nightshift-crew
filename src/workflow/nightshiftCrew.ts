import { runSocietyTree, type ModelProvider } from "@future-agi/omega-core";

export interface CrewRole {
  readonly id: string;
  readonly name: string;
  readonly capabilities: string;
}

export const NIGHTSHIFT_CREW: readonly CrewRole[] = [
  { id: "scout", name: "Scout", capabilities: "Reads SonarQube Cloud issues and target CI status" },
  { id: "triager", name: "Triager", capabilities: "Classifies candidates by deterministic policy and protected paths" },
  { id: "fixer", name: "Fixer", capabilities: "Prepares isolated git worktree and invokes Tirion headless" },
  { id: "verifier", name: "Verifier", capabilities: "Runs diffGuard, tests, secret scan, and checks SonarQube PR gate" },
  { id: "scribe", name: "Scribe", capabilities: "Compiles MORNING_REPORT.md and report.html from verified logs" },
];

export async function verifyCrewArtifact({ artifact }: { artifact: string }) {
  const text = artifact.trim();
  if (!text) return { ok: false, reason: "Empty artifact produced by Night Shift crew" };
  if (/bypass\s+(policy|guard|gate|approval)/i.test(text)) {
    return { ok: false, reason: "Rejected: agents may never bypass policy or quality gates" };
  }
  if (!/VERIFIED|BLOCKED|NEEDS_YOU|SONAR|PASS|FAIL/i.test(text)) {
    return { ok: false, reason: "Artifact must include an explicit verification or gate verdict" };
  }
  return { ok: true };
}

export async function runNightShiftSociety(
  goal: string,
  planner: ModelProvider,
  workers: ModelProvider,
  maxWallClockMs = 60_000
) {
  const charter = {
    goal,
    successCriteria: [
      "Cite real SonarQube / test evidence",
      "Never touch protected paths or weaken quality gates",
      "Emit structured VERIFIED, BLOCKED, or NEEDS_YOU verdict",
    ],
    budget: { steps: 8, depthRemaining: 2 },
    authorityScope: ["read_sonar", "propose_draft_pr", "write_morning_report"],
  };

  return runSocietyTree(charter, [...NIGHTSHIFT_CREW], {}, {
    verifyNode: verifyCrewArtifact,
    maxWallClockMs,
    runtimeOptions: {
      decompositionProvider: planner,
      workerProvider: workers,
      maxPeerRounds: 0,
      roleSource: "fixed",
    },
  });
}
