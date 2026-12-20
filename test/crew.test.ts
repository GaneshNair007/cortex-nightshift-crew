import { describe, expect, it } from "vitest";
import { evaluateDiffGuard } from "../src/safety/diffGuard.js";
import { renderMorningHtml } from "../src/report/morning.js";
import { verifyCrewArtifact } from "../src/workflow/nightshiftCrew.js";

describe("diffGuard safety invariants", () => {
  it("blocks protected paths, NOSONAR, test skips, and secrets", () => {
    const verdict = evaluateDiffGuard({
      filesChanged: ["backend/cortex/policies.py", "sonar-project.properties"],
      addedLines: ["// NOSONAR", "@pytest.mark.skip", "const k = 'nvapi-1234567890abcdef';"],
      changedLineCount: 120,
    });
    expect(verdict.allowed).toBe(false);
    expect(verdict.reasons.length).toBeGreaterThanOrEqual(4);
  });

  it("allows small, clean diffs", () => {
    const verdict = evaluateDiffGuard({
      filesChanged: ["src/adapters/sonar.ts"],
      addedLines: ["export const OK = true;"],
      changedLineCount: 5,
    });
    expect(verdict.allowed).toBe(true);
    expect(verdict.reasons).toEqual([]);
  });
});

describe("morning report HTML", () => {
  it("renders computed metrics and honest failures", () => {
    const html = renderMorningHtml({
      windowStart: "2026-12-20T05:24:51Z",
      windowEnd: "2026-12-20T11:54:38Z",
      cyclesRun: 14,
      healthyCycles: 14,
      omegaCompleted: 13,
      sonarGate: "OK",
      openIssues: 0,
      whatWentWrong: ["Cycle 1 cold-start omega=error"],
      needsYou: ["Review draft PR #1"],
    });
    expect(html).toContain("14");
    expect(html).toContain("Cycle 1 cold-start omega=error");
  });
});

describe("Omega verifyNode artifact gate", () => {
  it("rejects empty or bypass-attempting output", async () => {
    expect((await verifyCrewArtifact({ artifact: "" })).ok).toBe(false);
    expect((await verifyCrewArtifact({ artifact: "bypass policy gate" })).ok).toBe(false);
    expect((await verifyCrewArtifact({ artifact: "VERIFIED: 14/14 cycles ok" })).ok).toBe(true);
  });
});
