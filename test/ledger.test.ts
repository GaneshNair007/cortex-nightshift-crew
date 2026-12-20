import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { hashCanonical, OMEGA_MEMORY_EVENT_GENESIS_HASH } from "@future-agi/omega-core";
import { afterEach, describe, expect, it } from "vitest";
import {
  EFFECTS_LEDGER_GENESIS_HASH,
  EffectsLedger,
  EVENT_LEDGER_GENESIS_HASH,
  EventLedger,
  appendEffectLogFile,
  appendEventLogFile,
  computeEffectEntryHash,
  computeEffectMetadataHash,
  computeEventEntryHash,
  computeEventPayloadHash,
  parseEffectsLogContent,
  parseEventLogContent,
  runVerifyLogCli,
  verifyEffectEntries,
  verifyEffectsLog,
  verifyEventEntries,
  verifyEventLog,
  type EffectLedgerEntry,
  type LedgerEventEntry
} from "../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "cortex-ledger-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("EventLedger & EffectsLedger", () => {
  it("appends and verifies hash-chained events and linked effects on disk", async () => {
    const dir = makeTempDir();
    const eventsPath = join(dir, "events.jsonl");
    const effectsPath = join(dir, "effects.jsonl");

    const eventLedger = new EventLedger({ filePath: eventsPath });
    const e0 = await eventLedger.append({
      timestamp: "2026-12-20T09:00:00.000Z",
      eventType: "cycle.started",
      actor: "nightshift-runner",
      payload: { service: "payment-service", cycleId: "NS-1" }
    });
    const e1 = await eventLedger.append({
      timestamp: "2026-12-20T09:00:05.000Z",
      eventType: "policy.evaluated",
      actor: "policy-auditor",
      payload: { verdict: "approval_required", rulesLoaded: 4 }
    });

    expect(e0.seq).toBe(0);
    expect(e0.prevHash).toBe(EVENT_LEDGER_GENESIS_HASH);
    expect(e0.prevHash).toBe(OMEGA_MEMORY_EVENT_GENESIS_HASH);
    expect(e1.seq).toBe(1);
    expect(e1.prevHash).toBe(e0.hash);
    expect(await eventLedger.verify()).toEqual({
      ok: true,
      length: 2,
      headHash: e1.hash
    });

    const effectsLedger = new EffectsLedger({ filePath: effectsPath });
    const ef0 = await effectsLedger.append({
      timestamp: "2026-12-20T09:00:06.000Z",
      eventHash: e1.hash,
      effectType: "git_branch_create",
      target: "nightshift/fix-s1234",
      policyVerdict: "allow",
      idempotencyKey: "idem-branch-001",
      rollbackStatus: "completed",
      metadata: { branch: "nightshift/fix-s1234", dryRun: false }
    });
    const ef1 = await effectsLedger.append({
      timestamp: "2026-12-20T09:00:10.000Z",
      eventHash: e1.hash,
      effectType: "draft_pr_open",
      target: "GaneshNair007/cortex-nightshift-crew#2",
      policyVerdict: "approval_required",
      idempotencyKey: "idem-pr-002",
      rollbackStatus: "not_needed",
      metadata: { draft: true }
    });

    expect(ef0.prevHash).toBe(EFFECTS_LEDGER_GENESIS_HASH);
    expect(ef1.prevHash).toBe(ef0.hash);
    expect(await effectsLedger.verify(new Set([e0.hash, e1.hash]))).toEqual({
      ok: true,
      length: 2,
      headHash: ef1.hash
    });

    expect(await verifyEventLog(eventsPath)).toEqual({
      ok: true,
      length: 2,
      headHash: e1.hash
    });
    expect(await verifyEffectsLog(effectsPath, eventsPath)).toEqual({
      ok: true,
      length: 2,
      headHash: ef1.hash
    });
  });

  it("supports in-memory ledgers and canonical key-order independence via hashCanonical", async () => {
    const ledger = new EventLedger({ genesisHash: null });
    const a = await ledger.append({
      timestamp: "2026-12-20T09:01:00.000Z",
      eventType: "audit.checked",
      actor: "auditor",
      payload: { alpha: 1, nested: { z: true, a: "x" }, beta: [1, 2] }
    });
    expect(a.prevHash).toBeNull();
    expect(await ledger.verify()).toEqual({ ok: true, length: 1, headHash: a.hash });

    const hashA = computeEventPayloadHash({ alpha: 1, nested: { z: true, a: "x" }, beta: [1, 2] });
    const hashB = computeEventPayloadHash({ beta: [1, 2], nested: { a: "x", z: true }, alpha: 1 });
    expect(hashA).toBe(hashB);
    expect(hashA).toBe(hashCanonical({ alpha: 1, nested: { a: "x", z: true }, beta: [1, 2] }));

    const metaA = computeEffectMetadataHash({ z: 2, a: 1 });
    const metaB = computeEffectMetadataHash({ a: 1, z: 2 });
    expect(metaA).toBe(metaB);

    const memEffects = new EffectsLedger();
    await memEffects.append({
      eventHash: a.hash,
      effectType: "noop",
      target: "local",
      policyVerdict: "deny",
      idempotencyKey: "k1",
      rollbackStatus: "not_needed"
    });
    await expect(
      memEffects.append({
        eventHash: a.hash,
        effectType: "noop",
        target: "local",
        policyVerdict: "deny",
        idempotencyKey: "k1",
        rollbackStatus: "not_needed"
      })
    ).rejects.toThrow(/Duplicate idempotencyKey/);
  });

  it("detects tampering on every event ledger field", async () => {
    const ledger = new EventLedger();
    const e0 = await ledger.append({
      timestamp: "2026-12-20T09:00:00.000Z",
      eventType: "start",
      actor: "runner",
      payload: { ok: true }
    });
    const e1 = await ledger.append({
      timestamp: "2026-12-20T09:00:01.000Z",
      eventType: "finish",
      actor: "runner",
      payload: { ok: true }
    });

    const base = [e0, e1];
    expect(verifyEventEntries([]).reason).toBe("empty_or_missing");

    const fieldsToTamper: Array<keyof LedgerEventEntry> = [
      "eventType",
      "actor",
      "timestamp",
      "payloadHash",
      "hash"
    ];
    for (const field of fieldsToTamper) {
      const mutated: LedgerEventEntry = {
        ...e0,
        [field]:
          field === "payloadHash" || field === "hash"
            ? "f".repeat(64)
            : `tampered-${String(e0[field])}`
      };
      const result = verifyEventEntries([mutated, e1]);
      expect(result.ok).toBe(false);
      expect(result.brokenAtSeq).toBe(0);
      expect(result.reason).toBe("hash_mismatch");
    }

    const seqTampered = [{ ...e0, seq: 1 }, e1];
    expect(verifyEventEntries(seqTampered).reason).toBe("seq_mismatch");

    const prevTampered = [e0, { ...e1, prevHash: "0".repeat(64) }];
    expect(verifyEventEntries(prevTampered).reason).toBe("prev_hash_mismatch");

    const invalidShape = [{ ...e0, payloadHash: "not-hex" }];
    expect(verifyEventEntries(invalidShape).reason).toBe("invalid_entry");

    // Recomputed hash with tampered actor still fails at next entry's prevHash if chained, or passes if only seq 0 rehashed:
    const rehashed0Body = { ...e0, actor: "evil" };
    const rehashed0 = { ...rehashed0Body, hash: computeEventEntryHash(rehashed0Body) };
    const brokenNext = verifyEventEntries([rehashed0, base[1]]);
    expect(brokenNext.ok).toBe(false);
    expect(brokenNext.brokenAtSeq).toBe(1);
    expect(brokenNext.reason).toBe("prev_hash_mismatch");
  });

  it("detects tampering on effects fields, duplicate idempotency keys, and broken eventHash linkage", async () => {
    const eventLedger = new EventLedger();
    const ev0 = await eventLedger.append({
      timestamp: "2026-12-20T09:00:00.000Z",
      eventType: "step",
      actor: "worker",
      payload: { n: 1 }
    });

    const effectsLedger = new EffectsLedger();
    const ef0 = await effectsLedger.append({
      timestamp: "2026-12-20T09:00:01.000Z",
      eventHash: ev0.hash,
      effectType: "file_write",
      target: "src/foo.ts",
      policyVerdict: "allow",
      idempotencyKey: "k-1",
      rollbackStatus: "pending",
      metadata: { bytes: 42 }
    });
    const ef1 = await effectsLedger.append({
      timestamp: "2026-12-20T09:00:02.000Z",
      eventHash: ev0.hash,
      effectType: "git_commit",
      target: "HEAD",
      policyVerdict: "allow",
      idempotencyKey: "k-2",
      rollbackStatus: "completed",
      metadata: { sha: "abc" }
    });

    const knownEvents = new Set([ev0.hash]);
    expect(verifyEffectEntries([ef0, ef1], { knownEventHashes: knownEvents }).ok).toBe(true);

    // Mutate each field on ef0
    const mutations: Array<Partial<EffectLedgerEntry>> = [
      { eventHash: "a".repeat(64) },
      { effectType: "shell_exec" },
      { target: "etc/passwd" },
      { policyVerdict: "deny" },
      { idempotencyKey: "k-999" },
      { rollbackStatus: "failed" },
      { metadataHash: "b".repeat(64) },
      { timestamp: "2099-01-01T00:00:00.000Z" },
      { hash: "c".repeat(64) }
    ];
    for (const patch of mutations) {
      const result = verifyEffectEntries([{ ...ef0, ...patch }, ef1]);
      expect(result.ok).toBe(false);
      expect(result.brokenAtSeq).toBe(0);
      expect(result.reason).toBe("hash_mismatch");
    }

    expect(verifyEffectEntries([{ ...ef0, seq: 5 }]).reason).toBe("seq_mismatch");
    expect(verifyEffectEntries([ef0, { ...ef1, prevHash: "1".repeat(64) }]).reason).toBe(
      "prev_hash_mismatch"
    );

    // Broken linkage even if hashes are self-consistent
    const orphanBody = { ...ef0, eventHash: "d".repeat(64) };
    const orphan: EffectLedgerEntry = {
      ...orphanBody,
      hash: computeEffectEntryHash(orphanBody)
    };
    const linkFail = verifyEffectEntries([orphan], { knownEventHashes: knownEvents });
    expect(linkFail.ok).toBe(false);
    expect(linkFail.reason).toBe("event_hash_not_found");

    // Duplicate idempotencyKey even if hash chain is recomputed
    const dupBody = { ...ef1, idempotencyKey: ef0.idempotencyKey };
    const dupEntry: EffectLedgerEntry = {
      ...dupBody,
      hash: computeEffectEntryHash(dupBody)
    };
    const dupCheck = verifyEffectEntries([ef0, dupEntry]);
    expect(dupCheck.ok).toBe(false);
    expect(dupCheck.reason).toBe("duplicate_idempotency_key");
  });

  it("handles corrupt, empty, JSON-object, and missing log files cleanly", async () => {
    const dir = makeTempDir();
    const missing = join(dir, "missing.jsonl");
    const empty = join(dir, "empty.jsonl");
    const corrupt = join(dir, "corrupt.jsonl");
    const jsonWrapped = join(dir, "wrapped.json");

    writeFileSync(empty, "\n  \n", "utf8");
    writeFileSync(corrupt, "{not-valid-json\n", "utf8");

    expect((await verifyEventLog(missing)).reason).toBe("empty_or_missing");
    expect((await verifyEffectsLog(missing)).reason).toBe("empty_or_missing");
    expect((await verifyEventLog(empty)).reason).toBe("empty_or_missing");
    expect((await verifyEventLog(corrupt)).reason).toBe("invalid_entry");
    expect((await verifyEffectsLog(corrupt)).reason).toBe("invalid_entry");

    const ledger = new EventLedger();
    const e0 = await ledger.append({
      timestamp: "2026-12-20T09:05:00.000Z",
      eventType: "wrapped",
      actor: "test",
      payload: { ok: 1 }
    });
    writeFileSync(jsonWrapped, JSON.stringify({ entries: [e0] }), "utf8");
    expect(await verifyEventLog(jsonWrapped)).toEqual({
      ok: true,
      length: 1,
      headHash: e0.hash
    });

    // Pretty-printed multi-line { "entries": [...] } for events and effects
    const prettyWrappedEvents = join(dir, "pretty-wrapped-events.json");
    writeFileSync(prettyWrappedEvents, JSON.stringify({ entries: [e0] }, null, 2), "utf8");
    expect(parseEventLogContent(readFileSync(prettyWrappedEvents, "utf8"))).toEqual([e0]);
    expect(await verifyEventLog(prettyWrappedEvents)).toEqual({
      ok: true,
      length: 1,
      headHash: e0.hash
    });

    const efMem = new EffectsLedger();
    const ef0 = await efMem.append({
      timestamp: "2026-12-20T09:05:01.000Z",
      eventHash: e0.hash,
      effectType: "report_emit",
      target: "MORNING_REPORT.md",
      policyVerdict: "allow",
      idempotencyKey: "pretty-idem-1",
      rollbackStatus: "not_needed"
    });
    const prettyWrappedEffects = join(dir, "pretty-wrapped-effects.json");
    writeFileSync(prettyWrappedEffects, JSON.stringify({ entries: [ef0] }, null, 2), "utf8");
    expect(parseEffectsLogContent(readFileSync(prettyWrappedEffects, "utf8"))).toEqual([ef0]);
    expect(await verifyEffectsLog(prettyWrappedEffects, prettyWrappedEvents)).toEqual({
      ok: true,
      length: 1,
      headHash: ef0.hash
    });
  });

  it("appends cleanly to JSON-array, wrapped-object, and no-trailing-newline logs without corruption", async () => {
    const dir = makeTempDir();
    const evMem = new EventLedger();
    const e0 = await evMem.append({
      timestamp: "2026-12-20T09:06:00.000Z",
      eventType: "seed",
      actor: "runner",
      payload: { n: 0 }
    });

    // 1) JSON array events + effects
    const arrayEventsPath = join(dir, "events-array.json");
    writeFileSync(arrayEventsPath, JSON.stringify([e0], null, 2), "utf8");
    const e1 = await appendEventLogFile(arrayEventsPath, {
      timestamp: "2026-12-20T09:06:01.000Z",
      eventType: "step",
      actor: "runner",
      payload: { n: 1 }
    });
    expect(e1.seq).toBe(1);
    expect(e1.prevHash).toBe(e0.hash);
    expect(JSON.parse(readFileSync(arrayEventsPath, "utf8"))).toEqual([e0, e1]);
    expect(await verifyEventLog(arrayEventsPath)).toEqual({
      ok: true,
      length: 2,
      headHash: e1.hash
    });

    // 2) Wrapped { entries: [...] } events + effects
    const wrappedEventsPath = join(dir, "events-wrapped.json");
    writeFileSync(wrappedEventsPath, JSON.stringify({ entries: [e0] }, null, 2), "utf8");
    const ew1 = await appendEventLogFile(wrappedEventsPath, {
      timestamp: "2026-12-20T09:06:02.000Z",
      eventType: "wrapped-next",
      actor: "runner",
      payload: { n: 2 }
    });
    expect(JSON.parse(readFileSync(wrappedEventsPath, "utf8"))).toEqual({ entries: [e0, ew1] });
    expect(await verifyEventLog(wrappedEventsPath)).toEqual({
      ok: true,
      length: 2,
      headHash: ew1.hash
    });

    const efMem = new EffectsLedger();
    const ef0 = await efMem.append({
      timestamp: "2026-12-20T09:06:03.000Z",
      eventHash: e0.hash,
      effectType: "file_write",
      target: "out.txt",
      policyVerdict: "allow",
      idempotencyKey: "arr-idem-0",
      rollbackStatus: "not_needed"
    });

    const arrayEffectsPath = join(dir, "effects-array.json");
    writeFileSync(arrayEffectsPath, JSON.stringify([ef0]), "utf8");
    const ef1 = await appendEffectLogFile(arrayEffectsPath, {
      timestamp: "2026-12-20T09:06:04.000Z",
      eventHash: e1.hash,
      effectType: "file_write",
      target: "out2.txt",
      policyVerdict: "allow",
      idempotencyKey: "arr-idem-1",
      rollbackStatus: "not_needed"
    });
    expect(JSON.parse(readFileSync(arrayEffectsPath, "utf8"))).toEqual([ef0, ef1]);
    expect(await verifyEffectsLog(arrayEffectsPath, arrayEventsPath)).toEqual({
      ok: true,
      length: 2,
      headHash: ef1.hash
    });

    const wrappedEffectsPath = join(dir, "effects-wrapped.json");
    writeFileSync(wrappedEffectsPath, JSON.stringify({ entries: [ef0] }, null, 2), "utf8");
    const efw1 = await appendEffectLogFile(wrappedEffectsPath, {
      timestamp: "2026-12-20T09:06:05.000Z",
      eventHash: ew1.hash,
      effectType: "file_write",
      target: "out3.txt",
      policyVerdict: "allow",
      idempotencyKey: "wrap-idem-1",
      rollbackStatus: "not_needed"
    });
    expect(JSON.parse(readFileSync(wrappedEffectsPath, "utf8"))).toEqual({
      entries: [ef0, efw1]
    });
    expect(await verifyEffectsLog(wrappedEffectsPath, wrappedEventsPath)).toEqual({
      ok: true,
      length: 2,
      headHash: efw1.hash
    });

    // 3) JSONL without trailing newline
    const noNewlineJsonl = join(dir, "no-newline.jsonl");
    writeFileSync(noNewlineJsonl, JSON.stringify(e0), "utf8");
    const eNoNl1 = await appendEventLogFile(noNewlineJsonl, {
      timestamp: "2026-12-20T09:06:06.000Z",
      eventType: "after-no-nl",
      actor: "runner",
      payload: { ok: true }
    });
    expect(await verifyEventLog(noNewlineJsonl)).toEqual({
      ok: true,
      length: 2,
      headHash: eNoNl1.hash
    });
  });

  it("verifies logs via runVerifyLogCli and compiled dist/verify-log.js subprocess", {timeout: 90000}, async () => {
    const dir = makeTempDir();
    const eventsPath = join(dir, "events.jsonl");
    const effectsPath = join(dir, "effects.jsonl");

    const evLedger = new EventLedger({ filePath: eventsPath });
    const e0 = await evLedger.append({
      timestamp: "2026-12-20T09:10:00.000Z",
      eventType: "cli.test",
      actor: "vitest",
      payload: { step: 1 }
    });

    const efLedger = new EffectsLedger({ filePath: effectsPath });
    await efLedger.append({
      timestamp: "2026-12-20T09:10:01.000Z",
      eventHash: e0.hash,
      effectType: "report_emit",
      target: "MORNING_REPORT.md",
      policyVerdict: "allow",
      idempotencyKey: "cli-idem-1",
      rollbackStatus: "not_needed",
      metadata: { ok: true }
    });

    const stdoutLines: string[] = [];
    const stderrLines: string[] = [];
    const io = {
      stdout: (line: string) => stdoutLines.push(line),
      stderr: (line: string) => stderrLines.push(line)
    };

    expect(await runVerifyLogCli(["--help"], io)).toBe(0);
    expect(stdoutLines.join("\n")).toContain("Usage: verify-log");

    expect(await runVerifyLogCli([], io)).toBe(2);
    expect(await runVerifyLogCli(["--unknown"], io)).toBe(2);
    expect(await runVerifyLogCli(["--events", join(dir, "nope.jsonl")], io)).toBe(2);

    stdoutLines.length = 0;
    expect(await runVerifyLogCli(["--events", eventsPath, "--effects", effectsPath], io)).toBe(0);
    expect(JSON.parse(stdoutLines.join("\n")).ok).toBe(true);

    // Real compiled CLI subprocess check
    const distCli = resolve(process.cwd(), "dist", "verify-log.js");
    const helpProc = spawnSync(process.execPath, [distCli, "--help"], { encoding: "utf8" });
    expect(helpProc.status).toBe(0);
    expect(helpProc.stdout).toContain("Usage: verify-log");

    const okProc = spawnSync(
      process.execPath,
      [distCli, "--events", eventsPath, "--effects", effectsPath],
      { encoding: "utf8" }
    );
    expect(okProc.status).toBe(0);
    expect(JSON.parse(okProc.stdout).ok).toBe(true);

    // Tamper the events file on disk -> exit 1
    const rawLines = readFileSync(eventsPath, "utf8");
    writeFileSync(eventsPath, rawLines.replace("cli.test", "cli.evil"), "utf8");

    const tamperProc = spawnSync(
      process.execPath,
      [distCli, "--events", eventsPath, "--effects", effectsPath],
      { encoding: "utf8" }
    );
    expect(tamperProc.status).toBe(1);
    expect(JSON.parse(tamperProc.stderr).ok).toBe(false);
  }, 30_000);
});
