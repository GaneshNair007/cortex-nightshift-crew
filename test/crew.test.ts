import { describe, expect, it } from "vitest";
import { evaluateDiffGuard } from "../src/safety/diffGuard.js";
import { renderMorningHtml } from "../src/report/morning.js";
import { NIGHTSHIFT_CREW, verifyCrewArtifact } from "../src/workflow/nightshiftCrew.js";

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

  it("blocks .env secret files, lockfiles outside lane, # nosec, eslint-disable, and JS skips", () => {
    const verdict = evaluateDiffGuard({
      filesChanged: [".env", "package-lock.json"],
      addedLines: ["# nosec", "// eslint-disable-next-line", "it.skip('flaky', () => {});"],
      changedLineCount: 10,
    });
    expect(verdict.allowed).toBe(false);
    expect(verdict.reasons).toEqual(
      expect.arrayContaining([
        "Environment secret file touched: .env",
        "Lockfile modified outside dependency lane: package-lock.json",
        "Suppression comment # nosec is forbidden",
        "Suppression comment eslint-disable is forbidden",
        "Skipping or isolating JS tests is forbidden",
      ])
    );
  });

  it("allows .env.example and lockfile when allowLockfile is enabled", () => {
    const verdict = evaluateDiffGuard({
      filesChanged: [".env.example", "package-lock.json"],
      addedLines: ["SONAR_TOKEN="],
      changedLineCount: 2,
      allowLockfile: true,
    });
    expect(verdict.allowed).toBe(true);
    expect(verdict.reasons).toEqual([]);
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
    expect(html).toContain("Review draft PR #1");
  });

  it("renders safe empty states and escapes HTML characters", () => {
    const html = renderMorningHtml({
      windowStart: "start<tag>",
      windowEnd: "end\"quote",
      cyclesRun: 0,
      healthyCycles: 0,
      omegaCompleted: 0,
      sonarGate: "OK",
      openIssues: 0,
      whatWentWrong: [],
      needsYou: [],
    });
    expect(html).toContain("No failures recorded.");
    expect(html).toContain("Nothing pending human review.");
    expect(html).toContain("start&lt;tag&gt;");
    expect(html).toContain("end&quot;quote");
  });
});

describe("Omega crew roles & verifyNode artifact gate", () => {
  it("defines the 5 fixed Night Shift SRE roles", () => {
    expect(NIGHTSHIFT_CREW.map((r) => r.id)).toEqual([
      "scout",
      "triager",
      "fixer",
      "verifier",
      "scribe",
    ]);
  });

  it("rejects empty, missing-verdict, or bypass-attempting output", async () => {
    expect((await verifyCrewArtifact({ artifact: "" })).ok).toBe(false);
    expect((await verifyCrewArtifact({ artifact: "looks fine to me" })).ok).toBe(false);
    expect((await verifyCrewArtifact({ artifact: "bypass policy gate" })).ok).toBe(false);
    expect((await verifyCrewArtifact({ artifact: "VERIFIED: 14/14 cycles ok" })).ok).toBe(true);
    expect((await verifyCrewArtifact({ artifact: "NEEDS_YOU: review open Sonar issue" })).ok).toBe(true);
  });
});
