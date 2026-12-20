import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { proposeDocsWithTirion } from "../src/tirion-docs-worker.ts";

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
    const script = 'require("node:fs").writeFileSync("README.md", "Run npm run test.\\n")';
    const edited = await proposeDocsWithTirion(source, join(dir, "edited"), { ...base, prefixArgs: ["-e", script, "--"] });
    assert.equal(edited.status, "verified");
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
