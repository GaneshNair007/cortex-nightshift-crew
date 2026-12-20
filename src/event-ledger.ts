import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { hashCanonical, OMEGA_MEMORY_EVENT_GENESIS_HASH } from "@future-agi/omega-core";

export const EVENT_LEDGER_GENESIS_HASH = OMEGA_MEMORY_EVENT_GENESIS_HASH;

export type EventLedgerBreakReason =
  | "seq_mismatch"
  | "prev_hash_mismatch"
  | "hash_mismatch"
  | "invalid_entry"
  | "empty_or_missing";

export interface LedgerEventInput {
  readonly eventType: string;
  readonly actor: string;
  readonly payload: unknown;
  readonly timestamp?: string;
}

export interface LedgerEventEntry {
  readonly seq: number;
  readonly timestamp: string;
  readonly eventType: string;
  readonly actor: string;
  readonly payloadHash: string;
  readonly prevHash: string | null;
  readonly hash: string;
}

export interface EventLedgerVerification {
  readonly ok: boolean;
  readonly length: number;
  readonly headHash?: string;
  readonly brokenAtSeq?: number;
  readonly reason?: EventLedgerBreakReason;
  readonly message?: string;
}

export interface VerifyEventEntriesOptions {
  readonly genesisHash?: string | null;
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export function isSha256Hex(value: unknown): value is string {
  return typeof value === "string" && SHA256_HEX_RE.test(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function computeEventPayloadHash(payload: unknown): string {
  return hashCanonical(payload ?? null);
}

export function computeEventEntryHash(entry: Omit<LedgerEventEntry, "hash">): string {
  return hashCanonical({
    seq: entry.seq,
    timestamp: entry.timestamp,
    eventType: entry.eventType,
    actor: entry.actor,
    payloadHash: entry.payloadHash,
    prevHash: entry.prevHash
  });
}

export function isLedgerEventEntry(value: unknown): value is LedgerEventEntry {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  const prevHashValid = candidate.prevHash === null || isSha256Hex(candidate.prevHash);
  return (
    typeof candidate.seq === "number" &&
    Number.isInteger(candidate.seq) &&
    candidate.seq >= 0 &&
    isNonEmptyString(candidate.timestamp) &&
    isNonEmptyString(candidate.eventType) &&
    isNonEmptyString(candidate.actor) &&
    isSha256Hex(candidate.payloadHash) &&
    prevHashValid &&
    isSha256Hex(candidate.hash)
  );
}

export function createNextEventEntry(
  input: LedgerEventInput,
  previousEntry?: LedgerEventEntry,
  genesisHash: string | null = EVENT_LEDGER_GENESIS_HASH
): LedgerEventEntry {
  if (!isNonEmptyString(input.eventType)) {
    throw new Error("eventType must be a non-empty string");
  }
  if (!isNonEmptyString(input.actor)) {
    throw new Error("actor must be a non-empty string");
  }
  const timestamp = input.timestamp ?? new Date().toISOString();
  if (!isNonEmptyString(timestamp)) {
    throw new Error("timestamp must be a non-empty string");
  }
  const seq = previousEntry ? previousEntry.seq + 1 : 0;
  const prevHash = previousEntry ? previousEntry.hash : genesisHash;
  const payloadHash = computeEventPayloadHash(input.payload);
  const body: Omit<LedgerEventEntry, "hash"> = {
    seq,
    timestamp,
    eventType: input.eventType,
    actor: input.actor,
    payloadHash,
    prevHash
  };
  return {
    ...body,
    hash: computeEventEntryHash(body)
  };
}

export function verifyEventEntries(
  entries: readonly unknown[],
  options: VerifyEventEntriesOptions = {}
): EventLedgerVerification {
  const genesisHash =
    options.genesisHash === undefined ? EVENT_LEDGER_GENESIS_HASH : options.genesisHash;

  if (entries.length === 0) {
    return {
      ok: false,
      length: 0,
      reason: "empty_or_missing",
      message: "Event ledger has no entries"
    };
  }

  let prevHashExpected: string | null = genesisHash;

  for (let index = 0; index < entries.length; index += 1) {
    const raw = entries[index];
    if (!isLedgerEventEntry(raw)) {
      return {
        ok: false,
        length: entries.length,
        brokenAtSeq: index,
        reason: "invalid_entry",
        message: `Entry at index ${index} is missing required fields or has invalid hashes`
      };
    }

    if (raw.seq !== index) {
      return {
        ok: false,
        length: entries.length,
        brokenAtSeq: index,
        reason: "seq_mismatch",
        message: `Expected seq ${index} at index ${index}, got ${raw.seq}`
      };
    }

    if (raw.prevHash !== prevHashExpected) {
      return {
        ok: false,
        length: entries.length,
        brokenAtSeq: index,
        reason: "prev_hash_mismatch",
        message: `Expected prevHash ${String(prevHashExpected)} at seq ${raw.seq}, got ${String(raw.prevHash)}`
      };
    }

    const expectedHash = computeEventEntryHash({
      seq: raw.seq,
      timestamp: raw.timestamp,
      eventType: raw.eventType,
      actor: raw.actor,
      payloadHash: raw.payloadHash,
      prevHash: raw.prevHash
    });

    if (raw.hash !== expectedHash) {
      return {
        ok: false,
        length: entries.length,
        brokenAtSeq: index,
        reason: "hash_mismatch",
        message: `Hash mismatch at seq ${raw.seq}`
      };
    }

    prevHashExpected = raw.hash;
  }

  const head = entries[entries.length - 1] as LedgerEventEntry;
  return {
    ok: true,
    length: entries.length,
    headHash: head.hash
  };
}

export function parseEventLogContent(raw: string): unknown[] {
  const trimmed = raw.trim();
  if (!trimmed) {
    return [];
  }

  if (trimmed.startsWith("[")) {
    const parsed: unknown = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) {
      throw new Error("Expected JSON array for event log");
    }
    return parsed;
  }

  if (trimmed.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        "entries" in parsed &&
        Array.isArray((parsed as { entries: unknown }).entries)
      ) {
        return (parsed as { entries: unknown[] }).entries;
      }
      return [parsed];
    } catch {
      // Multi-line JSONL starts with "{"; fall back to line-by-line parsing below.
    }
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return lines.map((line) => JSON.parse(line) as unknown);
}

async function atomicWriteTextFile(filePath: string, content: string): Promise<void> {
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(tempPath, content, "utf8");
  try {
    await rename(tempPath, filePath);
  } catch (err) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw err;
  }
}

export async function persistAppendedLogEntry<T>(
  filePath: string,
  nextEntry: T,
  existingRaw?: string
): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const trimmed = existingRaw?.trim() ?? "";

  if (!trimmed) {
    await atomicWriteTextFile(filePath, `${JSON.stringify(nextEntry)}\n`);
    return;
  }

  if (trimmed.startsWith("[")) {
    const parsed = JSON.parse(trimmed) as unknown[];
    await atomicWriteTextFile(filePath, `${JSON.stringify([...parsed, nextEntry], null, 2)}\n`);
    return;
  }

  if (trimmed.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        "entries" in parsed &&
        Array.isArray((parsed as { entries: unknown }).entries)
      ) {
        const wrapper = parsed as Record<string, unknown> & { entries: unknown[] };
        await atomicWriteTextFile(
          filePath,
          `${JSON.stringify({ ...wrapper, entries: [...wrapper.entries, nextEntry] }, null, 2)}\n`
        );
        return;
      }
      if (trimmed.includes("\n")) {
        await atomicWriteTextFile(
          filePath,
          `${JSON.stringify(parsed)}\n${JSON.stringify(nextEntry)}\n`
        );
        return;
      }
    } catch {
      // Multi-line JSONL falls through to line append below.
    }
  }

  const prefix = existingRaw && !existingRaw.endsWith("\n") ? "\n" : "";
  await appendFile(filePath, `${prefix}${JSON.stringify(nextEntry)}\n`, "utf8");
}

export async function readEventLogFile(filePath: string): Promise<unknown[]> {
  const raw = await readFile(filePath, "utf8");
  return parseEventLogContent(raw);
}

export async function appendEventLogFile(
  filePath: string,
  input: LedgerEventInput,
  options: VerifyEventEntriesOptions = {}
): Promise<LedgerEventEntry> {
  const genesisHash =
    options.genesisHash === undefined ? EVENT_LEDGER_GENESIS_HASH : options.genesisHash;

  let existingRaw: string | undefined;
  let existing: LedgerEventEntry[] = [];
  if (existsSync(filePath)) {
    existingRaw = await readFile(filePath, "utf8");
    const parsed = parseEventLogContent(existingRaw);
    if (parsed.length > 0) {
      const verification = verifyEventEntries(parsed, { genesisHash });
      if (!verification.ok) {
        throw new Error(
          `Cannot append to invalid event ledger (${verification.reason}): ${verification.message}`
        );
      }
      existing = parsed as LedgerEventEntry[];
    }
  }

  const nextEntry = createNextEventEntry(
    input,
    existing.length > 0 ? existing[existing.length - 1] : undefined,
    genesisHash
  );
  await persistAppendedLogEntry(filePath, nextEntry, existingRaw);
  return nextEntry;
}

export class EventLedger {
  private readonly entries: LedgerEventEntry[] = [];
  private readonly filePath?: string;
  private readonly genesisHash: string | null;

  constructor(options: { filePath?: string; genesisHash?: string | null } = {}) {
    this.filePath = options.filePath;
    this.genesisHash =
      options.genesisHash === undefined ? EVENT_LEDGER_GENESIS_HASH : options.genesisHash;
  }

  async append(input: LedgerEventInput): Promise<LedgerEventEntry> {
    if (this.filePath) {
      const entry = await appendEventLogFile(this.filePath, input, {
        genesisHash: this.genesisHash
      });
      this.entries.push(entry);
      return entry;
    }
    const previous = this.entries.length > 0 ? this.entries[this.entries.length - 1] : undefined;
    const entry = createNextEventEntry(input, previous, this.genesisHash);
    this.entries.push(entry);
    return entry;
  }

  async list(): Promise<LedgerEventEntry[]> {
    if (this.filePath) {
      if (!existsSync(this.filePath)) {
        return [];
      }
      const parsed = await readEventLogFile(this.filePath);
      return parsed as LedgerEventEntry[];
    }
    return [...this.entries];
  }

  async verify(): Promise<EventLedgerVerification> {
    const current = await this.list();
    return verifyEventEntries(current, { genesisHash: this.genesisHash });
  }
}
