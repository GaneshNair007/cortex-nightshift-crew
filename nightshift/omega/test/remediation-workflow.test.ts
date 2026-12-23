import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  classifyRisk,
  isValidTargetPath,
  parseTirionResultJson,
  runRemediationWorkflow,
  verifyPrSonar,
  type CmdResult,
  type SonarIssue,
  type TirionResult
} from "../src/remediation-workflow.ts";

const SHA = "a".repeat(40);
const OTHER_SHA = "b".repeat(40);

const LOW_ISSUE: SonarIssue = {
  key: "issue-low-1",
  project: "GaneshNair007_cortex-nightshift-crew",
  severity: "MINOR",
  type: "CODE_SMELL",
  rule: "docs:stale-script",
  component: "GaneshNair007_cortex-nightshift-crew:README.md",
  line: 10,
  message: "Update outdated README script reference"
};

function withTempDir(fn: (dir: string) => Promise<void>) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "cortex-rem-test-"));
    try {
      await fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

function makeFakeFetch(opts: {
  available?: boolean;
  prSha?: string;
  gate?: string;
  prMissing?: boolean;
  issues?: unknown[];
}) {
  return (async (url: string | URL) => {
    const href = String(url);
    if (opts.available === false) {
      return new Response("unavailable", { status: 503 });
    }
    if (href.includes("/api/qualitygates/project_status") && href.includes("pullRequest=")) {
      return new Response(
        JSON.stringify({
          projectStatus: {
            status: opts.gate ?? "OK",
            conditions:
              opts.gate === "ERROR"
                ? [{ metricKey: "new_coverage", status: "ERROR", actualValue: "40", errorThreshold: "80" }]
                : []
          }
        }),
        { status: 200 }
      );
    }
    if (href.includes("/api/qualitygates/project_status")) {
      return new Response(JSON.stringify({ projectStatus: { status: opts.gate ?? "OK" } }), { status: 200 });
    }
    if (href.includes("/api/project_pull_requests/list")) {
      return new Response(
        JSON.stringify({
          pullRequests: opts.prMissing
            ? []
            : [
                {
                  key: "42",
                  pullRequestId: "pr-uuid-42",
                  analysisDate: "2026-12-24T00:10:00Z",
                  commit: { sha: opts.prSha ?? SHA }
                }
              ]
        }),
        { status: 200 }
      );
    }
    if (href.includes("/api/issues/search")) {
      return new Response(
        JSON.stringify({ paging: { total: (opts.issues ?? [LOW_ISSUE]).length }, issues: opts.issues ?? [LOW_ISSUE] }),
        { status: 200 }
      );
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

function makeCmdExecutor(opts: {
  changed?: string;
  testCode?: number;
  secCode?: number;
  prUrl?: string;
  sha?: string;
}) {
  const calls: string[][] = [];
  const executor = (cmd: string[]): CmdResult => {
    calls.push(cmd);
    if (cmd[0] === "git" && cmd[1] === "worktree") return { code: 0, output: "" };
    if (cmd[0] === "git" && cmd[1] === "switch") return { code: 0, output: "" };
    if (cmd[0] === "git" && cmd[1] === "status") return { code: 0, output: opts.changed ?? " M README.md\n" };
    if (cmd[0] === "git" && cmd[1] === "diff") return { code: 0, output: "" };
    if (cmd[0] === "git" && cmd[1] === "add") return { code: 0, output: "" };
    if (cmd[0] === "git" && cmd[1] === "commit") return { code: 0, output: "" };
    if (cmd[0] === "git" && cmd[1] === "rev-parse") return { code: 0, output: (opts.sha ?? SHA) + "\n" };
    if (cmd[0] === "git" && cmd[1] === "push") return { code: 0, output: "" };
    if (cmd[0] === "gh" && cmd[1] === "pr") return { code: 0, output: opts.prUrl ?? "https://github.com/GaneshNair007/cortex-nightshift-crew/pull/42\n" };
    if (cmd[1] === "-m" && cmd[2] === "backend.nightshift.scan_workspace") return { code: opts.secCode ?? 0, output: "" };
    if (cmd[1] === "-m" && cmd[2] === "pytest") return { code: opts.testCode ?? 0, output: "ok" };
    if (cmd[0].startsWith("npm")) return { code: opts.testCode ?? 0, output: "ok" };
    return { code: 0, output: "" };
  };
  return { executor, calls };
}

const VALID_TIRION: TirionResult = {
  executed: true,
  status: "ok",
  returncode: 0,
  sessionId: "sess_0123456789abcdef",
  successfulTools: 2
};

test("Omega 5-role handoff completes full lifecycle with exact PR SHA verified", withTempDir(async (dir) => {
  const { executor, calls } = makeCmdExecutor({});
  let tirionCalls = 0;
  const out = await runRemediationWorkflow({
    repoRoot: dir,
    stateDir: join(dir, "state"),
    createPr: true,
    fetchFn: makeFakeFetch({ prSha: SHA, gate: "OK" }),
    cmdExecutor: executor,
    tirionExecutor: async () => {
      tirionCalls += 1;
      return VALID_TIRION;
    }
  });
  assert.equal(out.result.status, "succeeded");
  assert.equal(out.lifecycle.finalStatus, "verified_exact_sonar_revision");
  assert.equal(out.lifecycle.tirionSessionId, "sess_0123456789abcdef");
  assert.equal(out.lifecycle.sonarAnalysisId, "pr-uuid-42");
  assert.equal(out.lifecycle.qualityGate, "OK");
  assert.equal(out.lifecycle.candidateSha, SHA);
  assert.equal(tirionCalls, 1);
  assert.ok(calls.some((c) => c[0] === "gh" && c[2] === "create" && c[3] === "--draft"));
  assert.ok(existsSync(join(dir, "state", "MORNING_REPORT.md")));
  const report = readFileSync(join(dir, "state", "MORNING_REPORT.md"), "utf8");
  assert.ok(report.includes("SonarQube-passed (exact commit SHA verified) | YES"));
  assert.ok(report.includes("sess_0123456789abcdef"));
}));

test("SonarQube unavailable blocks workflow and never treats missing scan as clean", withTempDir(async (dir) => {
  let tirionCalled = false;
  const out = await runRemediationWorkflow({
    repoRoot: dir,
    stateDir: join(dir, "state"),
    fetchFn: makeFakeFetch({ available: false }),
    tirionExecutor: async () => {
      tirionCalled = true;
      return VALID_TIRION;
    }
  });
  assert.equal(out.lifecycle.finalStatus, "blocked_sonar_unavailable");
  assert.equal(tirionCalled, false);
}));

test("Tirion unavailable stops safely and escalates in Morning Report", withTempDir(async (dir) => {
  const { executor } = makeCmdExecutor({});
  const out = await runRemediationWorkflow({
    repoRoot: dir,
    stateDir: join(dir, "state"),
    fetchFn: makeFakeFetch({}),
    cmdExecutor: executor,
    tirionExecutor: async () => ({ executed: false, status: "skipped_cli_missing", reason: "not installed" })
  });
  assert.equal(out.lifecycle.finalStatus, "skipped_tirion_skipped_cli_missing");
}));

test("Plain-text Tirion response without valid session evidence is rejected", withTempDir(async (dir) => {
  assert.equal(parseTirionResultJson("I fixed everything!", 0).status, "unverified_session");
  assert.equal(
    parseTirionResultJson(JSON.stringify({ session_id: "fake", exit_code: 0, outcome: { status: "completed" }, tools: { successes: 1 } }), 0).status,
    "unverified_session"
  );
  const { executor } = makeCmdExecutor({});
  const out = await runRemediationWorkflow({
    repoRoot: dir,
    stateDir: join(dir, "state"),
    fetchFn: makeFakeFetch({}),
    cmdExecutor: executor,
    tirionExecutor: async () => ({ executed: true, status: "ok", returncode: 0 })
  });
  assert.equal(out.lifecycle.finalStatus, "rejected_unverified_tirion_session");
}));

test("Commit SHA mismatch blocks verification even when PR gate is OK", withTempDir(async (dir) => {
  const { executor } = makeCmdExecutor({ sha: SHA });
  const out = await runRemediationWorkflow({
    repoRoot: dir,
    stateDir: join(dir, "state"),
    createPr: true,
    fetchFn: makeFakeFetch({ prSha: OTHER_SHA, gate: "OK" }),
    cmdExecutor: executor,
    tirionExecutor: async () => VALID_TIRION
  });
  assert.equal(out.lifecycle.finalStatus, "blocked_commit_sha_mismatch");
  const verdict = await verifyPrSonar("GaneshNair007_cortex-nightshift-crew", "42", SHA, "https://sonarcloud.io", undefined, makeFakeFetch({ prSha: OTHER_SHA, gate: "OK" }));
  assert.equal(verdict.status, "unverified");
  assert.equal(verdict.reason, "analysis_revision_mismatch");
}));

test("SonarQube failing gate blocks PR from verified status", withTempDir(async (dir) => {
  const { executor } = makeCmdExecutor({ sha: SHA });
  const out = await runRemediationWorkflow({
    repoRoot: dir,
    stateDir: join(dir, "state"),
    createPr: true,
    fetchFn: makeFakeFetch({ prSha: SHA, gate: "ERROR" }),
    cmdExecutor: executor,
    tirionExecutor: async () => VALID_TIRION
  });
  assert.equal(out.lifecycle.finalStatus, "blocked_sonar_gate_failed");
  assert.equal(out.lifecycle.qualityGate, "ERROR");
}));

test("Failed local tests and failed secret scan reject before PR creation", withTempDir(async (dir) => {
  const failedTest = makeCmdExecutor({ testCode: 1 });
  const r1 = await runRemediationWorkflow({
    repoRoot: dir,
    stateDir: join(dir, "s1"),
    createPr: true,
    fetchFn: makeFakeFetch({}),
    cmdExecutor: failedTest.executor,
    tirionExecutor: async () => VALID_TIRION
  });
  assert.equal(r1.lifecycle.finalStatus, "rejected_tests_failed");
  assert.ok(!failedTest.calls.some((c) => c[0] === "gh"));

  const failedSec = makeCmdExecutor({ secCode: 1 });
  const r2 = await runRemediationWorkflow({
    repoRoot: dir,
    stateDir: join(dir, "s2"),
    createPr: true,
    fetchFn: makeFakeFetch({}),
    cmdExecutor: failedSec.executor,
    tirionExecutor: async () => VALID_TIRION
  });
  assert.equal(r2.lifecycle.finalStatus, "rejected_secret_scan_failed");
  assert.ok(!failedSec.calls.some((c) => c[0] === "gh"));
}));

test("HIGH and CRITICAL findings never invoke Tirion; deduplication skips handled issue", withTempDir(async (dir) => {
  let called = false;
  const highIssue: SonarIssue = { ...LOW_ISSUE, key: "h1", component: "p:.github/workflows/ci.yml" };
  const critIssue: SonarIssue = { ...LOW_ISSUE, key: "c1", component: "p:backend/cortex/policies.py" };
  assert.equal(classifyRisk(highIssue).risk, "HIGH");
  assert.equal(classifyRisk(critIssue).risk, "CRITICAL");
  assert.equal(isValidTargetPath("p:../escape.txt").valid, false);

  const ledgerPath = join(dir, "shared-ledger.json");
  const rHigh = await runRemediationWorkflow({
    repoRoot: dir,
    stateDir: join(dir, "sHigh"),
    ledgerPath,
    candidateIssue: highIssue,
    tirionExecutor: async () => { called = true; return VALID_TIRION; }
  });
  assert.equal(rHigh.lifecycle.finalStatus, "deferred_needs_approval");
  assert.equal(called, false);

  const rCrit = await runRemediationWorkflow({
    repoRoot: dir,
    stateDir: join(dir, "sCrit"),
    ledgerPath,
    candidateIssue: critIssue,
    tirionExecutor: async () => { called = true; return VALID_TIRION; }
  });
  assert.equal(rCrit.lifecycle.finalStatus, "blocked_critical_risk");
  assert.equal(called, false);

  const rRepeat = await runRemediationWorkflow({
    repoRoot: dir,
    stateDir: join(dir, "sRepeat"),
    ledgerPath,
    candidateIssue: highIssue,
    tirionExecutor: async () => { called = true; return VALID_TIRION; }
  });
  assert.equal(rRepeat.lifecycle.finalStatus, "skipped_already_handled");
  assert.equal(called, false);
}));

test("Interrupted Tirion attempt fails closed on resume instead of double-executing", withTempDir(async (dir) => {
  const stateDir = join(dir, "state");
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(join(stateDir, "tirion-attempt.json"), JSON.stringify({ at: "2026-12-24T00:00:00Z" }));
  let tirionCalls = 0;
  const out = await runRemediationWorkflow({
    repoRoot: dir,
    stateDir,
    fetchFn: makeFakeFetch({}),
    cmdExecutor: makeCmdExecutor({}).executor,
    tirionExecutor: async () => {
      tirionCalls += 1;
      return VALID_TIRION;
    }
  });
  assert.equal(out.lifecycle.finalStatus, "blocked_uncertain_previous_attempt");
  assert.equal(tirionCalls, 0);
}));
