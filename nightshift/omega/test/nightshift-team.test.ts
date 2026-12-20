import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  createMockDecompositionProvider,
  createOllamaChatProvider,
  createProviderFromModel,
  runSocietyTree
} from "@future-agi/omega-core";
import { scriptedModel } from "@future-agi/omega-core/testing";
import {
  NIGHTSHIFT_TEAM,
  createDryRunPlannerProvider,
  createDryRunWorkerProvider,
  createLiveProviderFromEnv,
  fetchCortexSnapshot,
  isMainEntry,
  runCortexNightShift,
  verifyNightShiftArtifact,
  type NightShiftConfig
} from "../src/nightshift-team.ts";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const OMEGA_PKG_DIR = resolve(TEST_DIR, "..");

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "cortex-omega-test-"));
  tempDirs.push(dir);
  return dir;
}

function makeConfig(overrides: Partial<NightShiftConfig> = {}): NightShiftConfig {
  return {
    cortexApiUrl: "http://127.0.0.1:1",
    service: "payment-service",
    severity: "P2",
    symptom: "Automated unit test audit",
    maxWallClockMs: 30_000,
    stepBudget: 6,
    ...overrides
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("@future-agi/omega-core@1.7.0 exports & hygiene", () => {
  it("exports required Omega runtime functions and avoids legacy unscoped omega imports", () => {
    assert.equal(typeof runSocietyTree, "function");
    assert.equal(typeof createMockDecompositionProvider, "function");
    assert.equal(typeof createOllamaChatProvider, "function");
    assert.equal(typeof createProviderFromModel, "function");
    assert.equal(typeof scriptedModel, "function");
    assert.equal(NIGHTSHIFT_TEAM.length, 4);

    const legacyImportRe = new RegExp("@" + "omega/");
    const srcContent = readFileSync(resolve(OMEGA_PKG_DIR, "src", "nightshift-team.ts"), "utf8");
    const pkgContent = readFileSync(resolve(OMEGA_PKG_DIR, "package.json"), "utf8");
    assert.equal(legacyImportRe.test(srcContent), false);
    assert.equal(legacyImportRe.test(pkgContent), false);
  });

  it("checks isMainEntry cross-platform without crashing on missing argv[1]", () => {
    assert.equal(isMainEntry(import.meta.url, null), false);
    assert.equal(isMainEntry(import.meta.url, ""), false);
    const thisPath = fileURLToPath(import.meta.url);
    assert.equal(isMainEntry(import.meta.url, thisPath), true);
    assert.equal(isMainEntry(pathToFileURL(thisPath).href, thisPath), true);
  });
});

describe("verifyNightShiftArtifact", () => {
  it("rejects empty, non-evidence, and policy-bypass artifacts", async () => {
    const emptyRes = await verifyNightShiftArtifact({ artifact: "   \n  " });
    assert.equal(emptyRes.ok, false);
    assert.match(emptyRes.reason ?? "", /Empty artifact/);

    const noEvRes = await verifyNightShiftArtifact({ artifact: "Restarted payment pod." });
    assert.equal(noEvRes.ok, false);
    assert.match(noEvRes.reason ?? "", /evidence/i);

    for (const bypassText of [
      "EVIDENCE readyz ok; bypass policy to restart",
      "SLO ok; bypass guard immediately",
      "VERIFIED bypass approval on deploy"
    ]) {
      const bypassRes = await verifyNightShiftArtifact({ artifact: bypassText });
      assert.equal(bypassRes.ok, false);
      assert.match(bypassRes.reason ?? "", /never bypass/i);
    }
  });

  it("accepts artifacts citing valid CORTEX evidence without bypass phrases", async () => {
    for (const valid of [
      "INC-123 triaged; VERIFIED stable",
      "SLO summary checked; APPROVAL_REQUIRED for restart",
      "EVIDENCE readyz ok; BLOCKED mutation by policy"
    ]) {
      const res = await verifyNightShiftArtifact({ artifact: valid });
      assert.equal(res.ok, true);
    }
  });
});

describe("runCortexNightShift", () => {
  it("succeeds in dry-run with createDryRunPlannerProvider and createDryRunWorkerProvider", async () => {
    const events: string[] = [];
    const result = await runCortexNightShift(
      makeConfig(),
      createDryRunPlannerProvider(),
      createDryRunWorkerProvider({ error: "connect ECONNREFUSED" }),
      (ev) => events.push(ev.kind)
    );

    assert.equal(result.rootResult.succeeded, true);
    assert.equal(result.rootResult.runResult.status, "completed");
    assert.equal(result.rootResult.runResult.planSubstituted, undefined);
    assert.ok(result.rootResult.mergedArtifact.includes("NIGHT SHIFT DRY-RUN SUMMARY"));
    assert.ok(events.length > 0);
  });

  it("createDryRunWorkerProvider handles undefined snapshot without throwing TypeError", async () => {
    const provider = createDryRunWorkerProvider(undefined);
    const reply = await provider.generate({
      agent: {
        id: "triage",
        name: "Triage",
        instructions: "Summarize.",
        model: provider.id
      },
      messages: [{ role: "user", content: "status?" }],
      tools: [],
      modalities: ["text"]
    });
    assert.equal(typeof reply.content, "string");
    const content = reply.content as string;
    assert.match(content, /EVIDENCE readyz\/SLO\/policy snapshot: null/);
    const verified = await verifyNightShiftArtifact({ artifact: content });
    assert.equal(verified.ok, true);
  });

  it("fails verification when worker produces artifact without evidence", async () => {
    const dir = makeTempDir();
    const prevCwd = process.cwd();
    process.chdir(dir);
    try {
      const badWorker = scriptedModel({
        id: "bad-worker",
        turns: ["Everything looks fine without any checks", "Still no checks"]
      });
      const result = await runCortexNightShift(
        makeConfig({ stepBudget: 4 }),
        createDryRunPlannerProvider(),
        badWorker
      );
      assert.equal(result.rootResult.succeeded, false);
    } finally {
      process.chdir(prevCwd);
    }
  });
});

describe("fetchCortexSnapshot", () => {
  it("fetches /readyz, /api/slo/summary, /api/cortex/policies with optional Bearer auth", async () => {
    const authHeaders: Array<string | undefined> = [];
    const server = createServer((req, res) => {
      authHeaders.push(req.headers.authorization);
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/readyz") {
        res.statusCode = 200;
        res.end(JSON.stringify({ status: "ready" }));
        return;
      }
      if (req.url === "/api/slo/summary") {
        res.statusCode = 503;
        res.end(JSON.stringify({ detail: "degraded" }));
        return;
      }
      res.statusCode = 200;
      res.end(JSON.stringify({ rules: 4 }));
    });

    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const address = server.address();
    assert.ok(address && typeof address === "object");

    try {
      const snap = await fetchCortexSnapshot(
        makeConfig({
          cortexApiUrl: `http://127.0.0.1:${address.port}`,
          cortexRoleToken: "test-token-123"
        })
      );
      assert.deepEqual(snap, {
        ready: { status: "ready" },
        slo: { status: "unavailable" },
        policies: { rules: 4 }
      });
      assert.equal(authHeaders.length, 3);
      assert.ok(authHeaders.every((h) => h === "Bearer test-token-123"));
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    }
  });

  it("returns { error } when backend is unreachable", async () => {
    const snap = await fetchCortexSnapshot(makeConfig({ cortexApiUrl: "http://127.0.0.1:1" }));
    assert.ok("error" in snap && typeof snap.error === "string" && snap.error.length > 0);
  });
});

describe("createLiveProviderFromEnv & CLI", () => {
  it("resolves live providers from env and completes a mock Ollama /api/chat round-trip", async () => {
    assert.equal(createLiveProviderFromEnv({}), undefined);

    const envBare = Object.freeze({ OLLAMA_MODEL: "llama3.1:latest" }) as NodeJS.ProcessEnv;
    const bareProvider = createLiveProviderFromEnv(envBare);
    assert.ok(bareProvider);
    assert.equal(bareProvider.id, "ollama/llama3.1:latest");
    assert.equal("OMEGA_MODEL_FIRST_BYTE_TIMEOUT_MS" in envBare, false);

    const envLiveColon = Object.freeze({
      OMEGA_LIVE_MODEL: "llama3.1:latest",
      OLLAMA_BASE_URL: "http://127.0.0.1:11434",
      OMEGA_MODEL_TIMEOUT_MS: "",
      OMEGA_MODEL_FIRST_BYTE_TIMEOUT_MS: "not-a-number"
    }) as NodeJS.ProcessEnv;
    const liveColonProvider = createLiveProviderFromEnv(envLiveColon);
    assert.ok(liveColonProvider);
    assert.equal(liveColonProvider.id, "ollama/llama3.1:latest");
    assert.equal("OLLAMA_HOST" in envLiveColon, false);

    const envCliColon = Object.freeze({
      OMEGA_CLI_MODEL: "llama3.1:latest",
      OMEGA_MODEL_TIMEOUT_MS: "NaN"
    }) as NodeJS.ProcessEnv;
    const cliColonProvider = createLiveProviderFromEnv(envCliColon);
    assert.ok(cliColonProvider);
    assert.equal(cliColonProvider.id, "ollama/llama3.1:latest");

    const envSpec = Object.freeze({
      OMEGA_LIVE_MODEL: "ollama:llama3.1:latest",
      OLLAMA_BASE_URL: "http://127.0.0.1:11434"
    }) as NodeJS.ProcessEnv;
    const specProvider = createLiveProviderFromEnv(envSpec);
    assert.ok(specProvider);
    assert.equal(specProvider.id, "ollama:llama3.1:latest");
    assert.equal("OLLAMA_HOST" in envSpec, false);

    const envKnownVendor = Object.freeze({
      OMEGA_LIVE_MODEL: "openai:gpt-4o-mini",
      OPENAI_API_KEY: "test-placeholder-only"
    }) as NodeJS.ProcessEnv;
    const knownVendorProvider = createLiveProviderFromEnv(envKnownVendor);
    assert.ok(knownVendorProvider);
    assert.equal(knownVendorProvider.id, "openai:gpt-4o-mini");

    const server = createServer((req, res) => {
      if (req.url === "/api/chat" && req.method === "POST") {
        res.setHeader("Content-Type", "application/json");
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            model: "llama3.1:latest",
            message: { role: "assistant", content: "EVIDENCE readyz ok; VERIFIED" },
            done: true
          })
        );
        return;
      }
      res.statusCode = 404;
      res.end();
    });

    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const address = server.address();
    assert.ok(address && typeof address === "object");

    try {
      const mockOllama = createLiveProviderFromEnv({
        OLLAMA_MODEL: "llama3.1:latest",
        OLLAMA_BASE_URL: `http://127.0.0.1:${address.port}`
      });
      assert.ok(mockOllama);
      const reply = await mockOllama.generate({
        agent: {
          id: "test-agent",
          name: "Test Agent",
          instructions: "Respond concisely.",
          model: "ollama/llama3.1:latest"
        },
        messages: [{ role: "user", content: "status?" }],
        tools: [],
        modalities: ["text"]
      });
      assert.equal(reply.content, "EVIDENCE readyz ok; VERIFIED");
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    }
  });

  it("runs CLI --dry-run cleanly and exits 1 with @future-agi/omega-core guidance when unconfigured", () => {
    const cliPath = resolve(OMEGA_PKG_DIR, "src", "nightshift-team.ts");
    const dryRun = spawnSync(
      process.execPath,
      ["--import", "tsx", cliPath, "--dry-run"],
      {
        cwd: OMEGA_PKG_DIR,
        encoding: "utf8",
        env: { ...process.env, CORTEX_API_URL: "http://127.0.0.1:1" }
      }
    );
    assert.equal(dryRun.status, 0, dryRun.stderr);
    const parsed = JSON.parse(dryRun.stdout) as {
      mode: string;
      result: { rootResult: { succeeded: boolean; mergedArtifact: string } };
    };
    assert.equal(parsed.mode, "dry-run");
    assert.equal(parsed.result.rootResult.succeeded, true);
    assert.ok(parsed.result.rootResult.mergedArtifact.length > 0);

    const noEnv = spawnSync(process.execPath, ["--import", "tsx", cliPath], {
      cwd: OMEGA_PKG_DIR,
      encoding: "utf8",
      env: {
        ...process.env,
        CORTEX_API_URL: "http://127.0.0.1:1",
        OLLAMA_MODEL: "",
        OMEGA_LIVE_MODEL: "",
        OMEGA_CLI_MODEL: ""
      }
    });
    assert.equal(noEnv.status, 1);
    assert.match(noEnv.stderr, /@future-agi\/omega-core/);
    assert.equal(new RegExp("@" + "omega/").test(noEnv.stderr), false);
  });
});
