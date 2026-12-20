import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { triageChoice, pullThePlug, runDocs, seedFixture, tickDocs, verifyReport } from "../src/docs-workflow.ts";

function temporaryDirectory(): string {
  return mkdtempSync(join(tmpdir(), "cortex-docs-test-"));
}

function cleanup(dir: string): void {
  assert.ok(resolve(dir).startsWith(resolve(tmpdir(), "cortex-docs-test-")));
  rmSync(dir, { recursive: true, force: true });
}

test("an interrupted Omega workflow resumes without repeating completed collection", async () => {
  const dir = temporaryDirectory();
  try {
    const evidence = await pullThePlug(dir);
    assert.equal(evidence.stopped.signal, "SIGKILL");
    assert.equal(evidence.status, "succeeded");
    assert.equal(evidence.counts["collect.completed"], 1);
    assert.equal(evidence.counts["compare.completed"], 1);
    assert.ok(evidence.output && typeof evidence.output === "object" && !Array.isArray(evidence.output) && "unknown" in evidence.output);
    assert.deepEqual(evidence.output.unknown, ["old-command"]);
  } finally { cleanup(dir); }
});

test("a schedule runs once per slot and persists its completed slot", async () => {
  const dir = temporaryDirectory();
  try {
    const source = join(dir, "source");
    const state = join(dir, "state");
    seedFixture(source);
    const first = await tickDocs(state, source, 1201, 1000);
    const repeat = await tickDocs(state, source, 1999, 1000);
    const next = await tickDocs(state, source, 2000, 1000);
    assert.equal(first.status, "completed");
    assert.equal(repeat.status, "not_due");
    assert.equal(next.status, "completed");
    const saved = JSON.parse(readFileSync(join(state, "schedule.json"), "utf8"));
    assert.equal(saved.lastCompletedSlot, 2000);
    await assert.rejects(tickDocs(state, source, 2001, 500), /configuration changed/);
  } finally { cleanup(dir); }
});

test("a demo never overwrites an existing directory", async () => {
  const dir = temporaryDirectory();
  try {
    seedFixture(dir);
    await assert.rejects(pullThePlug(dir), /must be empty/);
  } finally { cleanup(dir); }
});

test("Omega hands detected documentation drift to the configured worker", async () => {
  const dir = temporaryDirectory();
  try {
    const source = join(dir, "source");
    const state = join(dir, "state");
    seedFixture(source);
    const script = 'require("node:fs").writeFileSync("README.md", "Run npm run test and npm run build.\\n");console.log(JSON.stringify({outcome:{status:"completed"},exit_code:0,session_id:"sess_abc123",tools:{successes:1}}))';
    const result = await runDocs(state, { sourceDir: source, worker: {
      executable: process.execPath, profile: "test", model: "fixture", prefixArgs: ["-e", script, "--"]
    } });
    assert.equal(result.status, "succeeded");
    assert.match(readFileSync(join(state, "tirion-proposal", "README.proposed.md"), "utf8"), /npm run test/);
    assert.match(readFileSync(join(source, "README.md"), "utf8"), /old-command/);
    assert.match(readFileSync(join(state, "events.jsonl"), "utf8"), /tirion.completed/);
  } finally { cleanup(dir); }
});

test("writer reports must include the actual comparison findings", () => {
  const summary = "Unknown documented scripts: old-command";
  assert.equal(verifyReport(summary, "There is no comparison to summarize."), false);
  assert.equal(verifyReport(summary, "Unknown documented script: old-command."), true);
  assert.equal(verifyReport("All documented scripts exist.", "All documented scripts exist."), true);
});

test("reject contradictory reports and substring matches", () => {
  assert.equal(verifyReport("All documented scripts exist.", "No match"), false);
  assert.equal(verifyReport("Unknown documented scripts: lint", "Unknown documented scripts: lint:console"), false);
  assert.equal(verifyReport("Unknown documented scripts: dev", "No missing dev"), false);
});

test("a clean checkout skips the worker completely", async () => {
  const dir = temporaryDirectory();
  try {
    seedFixture(dir);
    writeFileSync(join(dir,"README.md"), "Run npm run test.\n");
    const result = await runDocs(dir,{worker:{executable:"no-such-worker",profile:"test",model:"test"}});
    assert.equal(result.status,"succeeded");
    assert.doesNotMatch(readFileSync(join(dir,"events.jsonl"),"utf8"),/tirion.completed/);
  } finally { cleanup(dir); }
});

test("triage cannot authorize invented commands or ambiguous results",()=>{
  assert.equal(triageChoice("lint",["lint:console"],["lint"]),"REVIEW lint");
  assert.equal(triageChoice("lint",["lint:console","build"],["lint"]),"HOLD");
  assert.equal(triageChoice("lint",["lint:console"],["test"]),"HOLD");
  assert.equal(triageChoice("lint && echo x",["lint:console"],["lint"]),"HOLD");
  assert.equal(triageChoice("lint",[],["lint"]),"CLEAN");
});
