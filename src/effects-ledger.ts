import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { hashCanonical, OMEGA_MEMORY_EVENT_GENESIS_HASH } from "@future-agi/omega-core";
import {
  isNonEmptyString,
  isSha256Hex,
  parseEventLogContent,
  persistAppendedLogEntry
} from "./event-ledger.js";

export const EFFECTS_LEDGER_GENESIS_HASH = OMEGA_MEMORY_EVENT_GENESIS_HASH;

export const POLICY_VERDICTS = ["allow", "deny", "approval_required"] as const;
export type PolicyVerdict = (typeof POLICY_VERDICTS)[number];

export const ROLLBACK_STATUSES = ["not_needed", "pending", "completed", "failed"] as const;
export type RollbackStatus = (typeof ROLLBACK_STATUSES)[number];

export type EffectsLedgerBreakReason =
  | "seq_mismatch"
  | "prev_hash_mismatch"
  | "hash_mismatch"
  | "invalid_entry"
  | "empty_or_missing"
  | "event_hash_not_found"
  | "duplicate_idempotency_key";

export interface EffectRecordInput {
  readonly eventHash: string;
  readonly effectType: string;
  readonly target: string;
  readonly policyVerdict: PolicyVerdict;
  readonly idempotencyKey: string;
  readonly rollbackStatus: RollbackStatus;
  readonly metadata?: unknown;
  readonly timestamp?: string;
}

export interface EffectLedgerEntry {
  readonly seq: number;
  readonly timestamp: string;
  readonly eventHash: string;
  readonly effectType: string;
  readonly target: string;
  readonly policyVerdict: PolicyVerdict;
  readonly idempotencyKey: string;
  readonly rollbackStatus: RollbackStatus;
  readonly metadataHash: string;
  readonly prevHash: string | null;
  readonly hash: string;
}

export interface EffectsLedgerVerification {
  readonly ok: boolean;
  readonly length: number;
  readonly headHash?: string;
  readonly brokenAtSeq?: number;
  readonly reason?: EffectsLedgerBreakReason;
  readonly message?: string;
}

export interface VerifyEffectEntriesOptions {
  readonly genesisHash?: string | null;
  readonly knownEventHashes?: ReadonlySet<string>;
  readonly requireUniqueIdempotencyKeys?: boolean;
}

export function isPolicyVerdict(value: unknown): value is PolicyVerdict {
  return typeof value === "string" && (POLICY_VERDICTS as readonly string[]).includes(value);
}

export function isRollbackStatus(value: unknown): value is RollbackStatus {
  return typeof value === "string" && (ROLLBACK_STATUSES as readonly string[]).includes(value);
}

export function computeEffectMetadataHash(metadata: unknown): string {
  return hashCanonical(metadata ?? {});
}

export function computeEffectEntryHash(entry: Omit<EffectLedgerEntry, "hash">): string {
  return hashCanonical({
    seq: entry.seq,
    timestamp: entry.timestamp,
    eventHash: entry.eventHash,
    effectType: entry.effectType,
    target: entry.target,
    policyVerdict: entry.policyVerdict,
    idempotencyKey: entry.idempotencyKey,
    rollbackStatus: entry.rollbackStatus,
    metadataHash: entry.metadataHash,
    prevHash: entry.prevHash
  });
}

export function isEffectLedgerEntry(value: unknown): value is EffectLedgerEntry {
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
    isSha256Hex(candidate.eventHash) &&
    isNonEmptyString(candidate.effectType) &&
    isNonEmptyString(candidate.target) &&
    isPolicyVerdict(candidate.policyVerdict) &&
    isNonEmptyString(candidate.idempotencyKey) &&
    isRollbackStatus(candidate.rollbackStatus) &&
    isSha256Hex(candidate.metadataHash) &&
    prevHashValid &&
    isSha256Hex(candidate.hash)
  );
}

export function createNextEffectEntry(
  input: EffectRecordInput,
  previousEntry?: EffectLedgerEntry,
  genesisHash: string | null = EFFECTS_LEDGER_GENESIS_HASH
): EffectLedgerEntry {
  if (!isSha256Hex(input.eventHash)) {
    throw new Error("eventHash must be a valid 64-char lowercase SHA-256 hex digest");
  }
  if (!isNonEmptyString(input.effectType)) {
    throw new Error("effectType must be a non-empty string");
  }
  if (!isNonEmptyString(input.target)) {
    throw new Error("target must be a non-empty string");
  }
  if (!isPolicyVerdict(input.policyVerdict)) {
    throw new Error(`Invalid policyVerdict: ${String(input.policyVerdict)}`);
  }
  if (!isNonEmptyString(input.idempotencyKey)) {
    throw new Error("idempotencyKey must be a non-empty string");
  }
  if (!isRollbackStatus(input.rollbackStatus)) {
    throw new Error(`Invalid rollbackStatus: ${String(input.rollbackStatus)}`);
  }
  const timestamp = input.timestamp ?? new Date().toISOString();
  if (!isNonEmptyString(timestamp)) {
    throw new Error("timestamp must be a non-empty string");
  }

  const seq = previousEntry ? previousEntry.seq + 1 : 0;
  const prevHash = previousEntry ? previousEntry.hash : genesisHash;
  const metadataHash = computeEffectMetadataHash(input.metadata);
  const body: Omit<EffectLedgerEntry, "hash"> = {
    seq,
    timestamp,
    eventHash: input.eventHash,
    effectType: input.effectType,
    target: input.target,
    policyVerdict: input.policyVerdict,
    idempotencyKey: input.idempotencyKey,
    rollbackStatus: input.rollbackStatus,
    metadataHash,
    prevHash
  };
  return {
    ...body,
    hash: computeEffectEntryHash(body)
  };
}

export function verifyEffectEntries(
  entries: readonly unknown[],
  options: VerifyEffectEntriesOptions = {}
): EffectsLedgerVerification {
  const genesisHash =
    options.genesisHash === undefined ? EFFECTS_LEDGER_GENESIS_HASH : options.genesisHash;
  const requireUniqueIdempotencyKeys = options.requireUniqueIdempotencyKeys ?? true;

  if (entries.length === 0) {
    return {
      ok: false,
      length: 0,
      reason: "empty_or_missing",
      message: "Effects ledger has no entries"
    };
  }

  let prevHashExpected: string | null = genesisHash;
  const seenKeys = new Set<string>();

  for (let index = 0; index < entries.length; index += 1) {
    const raw = entries[index];
    if (!isEffectLedgerEntry(raw)) {
      return {
        ok: false,
        length: entries.length,
        brokenAtSeq: index,
        reason: "invalid_entry",
        message: `Effect entry at index ${index} is missing required fields or has invalid values`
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

    const expectedHash = computeEffectEntryHash({
      seq: raw.seq,
      timestamp: raw.timestamp,
      eventHash: raw.eventHash,
      effectType: raw.effectType,
      target: raw.target,
      policyVerdict: raw.policyVerdict,
      idempotencyKey: raw.idempotencyKey,
      rollbackStatus: raw.rollbackStatus,
      metadataHash: raw.metadataHash,
      prevHash: raw.prevHash
    });

    if (raw.hash !== expectedHash) {
      return {
        ok: false,
        length: entries.length,
        brokenAtSeq: index,
        reason: "hash_mismatch",
        message: `Hash mismatch at effect seq ${raw.seq}`
      };
    }

    if (requireUniqueIdempotencyKeys) {
      if (seenKeys.has(raw.idempotencyKey)) {
        return {
          ok: false,
          length: entries.length,
          brokenAtSeq: index,
          reason: "duplicate_idempotency_key",
          message: `Duplicate idempotencyKey "${raw.idempotencyKey}" at seq ${raw.seq}`
        };
      }
      seenKeys.add(raw.idempotencyKey);
    }

    if (options.knownEventHashes && !options.knownEventHashes.has(raw.eventHash)) {
      return {
        ok: false,
        length: entries.length,
        brokenAtSeq: index,
        reason: "event_hash_not_found",
        message: `Effect seq ${raw.seq} references unknown eventHash ${raw.eventHash}`
      };
    }

    prevHashExpected = raw.hash;
  }

  const head = entries[entries.length - 1] as EffectLedgerEntry;
  return {
    ok: true,
    length: entries.length,
    headHash: head.hash
  };
}

export function parseEffectsLogContent(raw: string): unknown[] {
  return parseEventLogContent(raw);
}

export async function readEffectsLogFile(filePath: string): Promise<unknown[]> {
  const raw = await readFile(filePath, "utf8");
  return parseEffectsLogContent(raw);
}

export async function appendEffectLogFile(
  filePath: string,
  input: EffectRecordInput,
  options: VerifyEffectEntriesOptions = {}
): Promise<EffectLedgerEntry> {
  const genesisHash =
    options.genesisHash === undefined ? EFFECTS_LEDGER_GENESIS_HASH : options.genesisHash;

  let existingRaw: string | undefined;
  let existing: EffectLedgerEntry[] = [];
  if (existsSync(filePath)) {
    existingRaw = await readFile(filePath, "utf8");
    const parsed = parseEffectsLogContent(existingRaw);
    if (parsed.length > 0) {
      const verification = verifyEffectEntries(parsed, {
        genesisHash,
        requireUniqueIdempotencyKeys: options.requireUniqueIdempotencyKeys
      });
      if (!verification.ok) {
        throw new Error(
          `Cannot append to invalid effects ledger (${verification.reason}): ${verification.message}`
        );
      }
      existing = parsed as EffectLedgerEntry[];
    }
  }

  if (existing.some((entry) => entry.idempotencyKey === input.idempotencyKey)) {
    throw new Error(`Duplicate idempotencyKey: ${input.idempotencyKey}`);
  }

  const nextEntry = createNextEffectEntry(
    input,
    existing.length > 0 ? existing[existing.length - 1] : undefined,
    genesisHash
  );
  await persistAppendedLogEntry(filePath, nextEntry, existingRaw);
  return nextEntry;
}

export class EffectsLedger {
  private readonly entries: EffectLedgerEntry[] = [];
  private readonly filePath?: string;
  private readonly genesisHash: string | null;

  constructor(options: { filePath?: string; genesisHash?: string | null } = {}) {
    this.filePath = options.filePath;
    this.genesisHash =
      options.genesisHash === undefined ? EFFECTS_LEDGER_GENESIS_HASH : options.genesisHash;
  }

  async append(input: EffectRecordInput): Promise<EffectLedgerEntry> {
    if (this.filePath) {
      const entry = await appendEffectLogFile(this.filePath, input, {
        genesisHash: this.genesisHash
      });
      this.entries.push(entry);
      return entry;
    }
    if (this.entries.some((entry) => entry.idempotencyKey === input.idempotencyKey)) {
      throw new Error(`Duplicate idempotencyKey: ${input.idempotencyKey}`);
    }
    const previous = this.entries.length > 0 ? this.entries[this.entries.length - 1] : undefined;
    const entry = createNextEffectEntry(input, previous, this.genesisHash);
    this.entries.push(entry);
    return entry;
  }

  async list(): Promise<EffectLedgerEntry[]> {
    if (this.filePath) {
      if (!existsSync(this.filePath)) {
        return [];
      }
      const parsed = await readEffectsLogFile(this.filePath);
      return parsed as EffectLedgerEntry[];
    }
    return [...this.entries];
  }

  async verify(knownEventHashes?: ReadonlySet<string>): Promise<EffectsLedgerVerification> {
    const current = await this.list();
    return verifyEffectEntries(current, {
      genesisHash: this.genesisHash,
      knownEventHashes
    });
  }
}
