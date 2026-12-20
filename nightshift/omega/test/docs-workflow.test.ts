import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pullThePlug, seedFixture, tickDocs } from "../src/docs-workflow.ts";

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
