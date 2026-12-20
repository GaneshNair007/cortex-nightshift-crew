import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { commands, scopedEdit, sessionEvidence, proposeDocsWithTirion } from "../src/tirion-docs-worker.ts";

test("the worker accepts a real file edit and rejects an empty edit", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cortex-worker-test-"));
  try {
    const source = join(dir, "source");
    mkdirSync(source);
    writeFileSync(join(source, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
    writeFileSync(join(source, "README.md"), "Run npm run old-command.\n");
    const base = { executable: process.execPath, profile: "test", model: "fixture" };
    const noEdit = await proposeDocsWithTirion(source, join(dir, "no-edit"), { ...base, prefixArgs: ["-e", "process.exit(0)", "--"] });
    assert.equal(noEdit.status, "no_edits");
    const script = 'require("node:fs").writeFileSync("README.md", "Run npm run test.\\n");console.log(JSON.stringify({outcome:{status:"completed"},exit_code:0,session_id:"sess_abc123",tools:{successes:1}}))';
    const edited = await proposeDocsWithTirion(source, join(dir, "edited"), { ...base, prefixArgs: ["-e", script, "--"] });
    assert.equal(edited.status, "verified");
    assert.equal(edited.testHarness, true);
    assert.match(readFileSync(join(dir, "edited", "README.patch"), "utf8"), /--- a\/README.md\r?\n\+\+\+ b\/README.md/);
    assert.match(readFileSync(join(dir, "edited", "README.proposed.md"), "utf8"), /npm run test/);
    assert.match(readFileSync(join(source, "README.md"), "utf8"), /old-command/);
  } finally {
    const target = resolve(dir);
    assert.equal(dirname(target), resolve(tmpdir()));
    assert.ok(target.startsWith(join(resolve(tmpdir()), "cortex-worker-test-")));
    rmSync(target, { recursive: true, force: true });
  }
});

test("the worker rejects edits that leave unknown scripts", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cortex-worker-test-"));
  try {
    const source = join(dir, "source");
    mkdirSync(source);
    writeFileSync(join(source, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
    writeFileSync(join(source, "README.md"), "Run npm run old-command.\n");
    const script = 'require("node:fs").writeFileSync("README.md", "Run npm run another-missing.\\n")';
    const result = await proposeDocsWithTirion(source, join(dir, "result"), {
      executable: process.execPath, profile: "test", model: "fixture", prefixArgs: ["-e", script, "--"]
    });
    assert.equal(result.status, "invalid_docs");
    assert.deepEqual(result.unknown, ["another-missing"]);
  } finally {
    const target = resolve(dir);
    assert.equal(dirname(target), resolve(tmpdir()));
    assert.ok(target.startsWith(join(resolve(tmpdir()), "cortex-worker-test-")));
    rmSync(target, { recursive: true, force: true });
  }
});

test("reject plain text, zero tool calls and failed sessions", () => {
  const r = {session_id:"sess_abc123", exit_code:0, outcome:{status:"completed"}, tools:{successes:0}};
  assert.equal(sessionEvidence("selected sess_abc123"), undefined);
  assert.equal(sessionEvidence(JSON.stringify(r)), undefined);
  assert.equal(sessionEvidence(JSON.stringify({...r,exit_code:1,tools:{successes:1}})), undefined);
});

test("only a stale command can change", () => {
  const original = "Verify\nnpm run lint\nnpm run lint:console\n";
  assert.ok(scopedEdit(original, "Verify\nnpm run lint\n", ["lint"]));
  assert.equal(scopedEdit(original, "npm run lint\n", ["lint"]), false);
  assert.equal(scopedEdit(original, "Verify\nnpm run lint && echo extra\n", ["lint"]), false);
  assert.equal(scopedEdit(original, "Verify\nnpm run lint\nOther text\n", ["lint"]), false);
});

test("recognize dotted and namespaced command names without sentence punctuation", () => {
  assert.deepEqual(commands("npm run build.dev. npm run-script test:ui\nnpm run  test:ui"), ["build.dev","test:ui"]);
});
