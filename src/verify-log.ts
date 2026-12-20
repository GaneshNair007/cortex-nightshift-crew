import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  type EventLedgerVerification,
  type LedgerEventEntry,
  readEventLogFile,
  verifyEventEntries
} from "./event-ledger.js";
import {
  type EffectsLedgerVerification,
  readEffectsLogFile,
  verifyEffectEntries
} from "./effects-ledger.js";

export async function verifyEventLog(filePath: string): Promise<EventLedgerVerification> {
  if (!existsSync(filePath)) {
    return {
      ok: false,
      length: 0,
      reason: "empty_or_missing",
      message: `Event log file not found: ${filePath}`
    };
  }
  let entries: unknown[];
  try {
    entries = await readEventLogFile(filePath);
  } catch (err) {
    return {
      ok: false,
      length: 0,
      reason: "invalid_entry",
      message: `Corrupt event log: ${err instanceof Error ? err.message : String(err)}`
    };
  }
  return verifyEventEntries(entries);
}

export async function verifyEffectsLog(
  filePath: string,
  eventLogPath?: string
): Promise<EffectsLedgerVerification> {
  if (!existsSync(filePath)) {
    return {
      ok: false,
      length: 0,
      reason: "empty_or_missing",
      message: `Effects log file not found: ${filePath}`
    };
  }

  let knownEventHashes: Set<string> | undefined;
  if (eventLogPath) {
    const eventVerification = await verifyEventLog(eventLogPath);
    if (!eventVerification.ok) {
      return {
        ok: false,
        length: 0,
        reason: "event_hash_not_found",
        message: `Linked event log verification failed: ${eventVerification.message ?? eventVerification.reason}`
      };
    }
    const eventEntries = (await readEventLogFile(eventLogPath)) as LedgerEventEntry[];
    knownEventHashes = new Set(eventEntries.map((entry) => entry.hash));
  }

  let entries: unknown[];
  try {
    entries = await readEffectsLogFile(filePath);
  } catch (err) {
    return {
      ok: false,
      length: 0,
      reason: "invalid_entry",
      message: `Corrupt effects log: ${err instanceof Error ? err.message : String(err)}`
    };
  }

  return verifyEffectEntries(entries, { knownEventHashes });
}

interface ParsedVerifyArgs {
  readonly help: boolean;
  readonly eventsPath?: string;
  readonly effectsPath?: string;
  readonly error?: string;
}

function parseVerifyArgs(argv: readonly string[]): ParsedVerifyArgs {
  let eventsPath: string | undefined;
  let effectsPath: string | undefined;
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      return { help: true };
    }
    if (arg === "--events") {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        return { help: false, error: "Missing file path after --events" };
      }
      eventsPath = next;
      i += 1;
      continue;
    }
    if (arg === "--effects") {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        return { help: false, error: "Missing file path after --effects" };
      }
      effectsPath = next;
      i += 1;
      continue;
    }
    if (arg.startsWith("-")) {
      return { help: false, error: `Unknown option: ${arg}` };
    }
    positional.push(arg);
  }

  if (positional.length > 0) {
    if (!eventsPath && !effectsPath) {
      eventsPath = positional[0];
      if (positional.length > 1) {
        effectsPath = positional[1];
      }
      if (positional.length > 2) {
        return { help: false, error: `Unexpected extra argument: ${positional[2]}` };
      }
    } else {
      return { help: false, error: `Unexpected positional argument: ${positional[0]}` };
    }
  }

  if (!eventsPath && !effectsPath) {
    return {
      help: false,
      error: "Provide --events <path> and/or --effects <path>"
    };
  }

  return { help: false, eventsPath, effectsPath };
}

export interface VerifyLogCliIo {
  readonly stdout?: (line: string) => void;
  readonly stderr?: (line: string) => void;
}

export async function runVerifyLogCli(
  argv: readonly string[] = process.argv.slice(2),
  io: VerifyLogCliIo = {}
): Promise<number> {
  const writeOut = io.stdout ?? ((msg: string) => console.log(msg));
  const writeErr = io.stderr ?? ((msg: string) => console.error(msg));

  const parsed = parseVerifyArgs(argv);
  if (parsed.help) {
    writeOut(
      [
        "Usage: verify-log --events <events.jsonl> [--effects <effects.jsonl>]",
        "       verify-log <events.jsonl> [<effects.jsonl>]",
        "",
        "Exit codes:",
        "  0  All specified logs verified cleanly",
        "  1  Verification failed (tampered hash/seq/prevHash, corrupt JSON, empty log, or broken event linkage)",
        "  2  Invalid CLI arguments or missing file"
      ].join("\n")
    );
    return 0;
  }

  if (parsed.error) {
    writeErr(`verify-log error: ${parsed.error}`);
    return 2;
  }

  if (parsed.eventsPath && !existsSync(parsed.eventsPath)) {
    writeErr(`verify-log error: Event log file not found: ${parsed.eventsPath}`);
    return 2;
  }
  if (parsed.effectsPath && !existsSync(parsed.effectsPath)) {
    writeErr(`verify-log error: Effects log file not found: ${parsed.effectsPath}`);
    return 2;
  }

  const report: {
    events?: EventLedgerVerification;
    effects?: EffectsLedgerVerification;
  } = {};

  let ok = true;

  if (parsed.eventsPath) {
    const evResult = await verifyEventLog(parsed.eventsPath);
    report.events = evResult;
    if (!evResult.ok) {
      ok = false;
    }
  }

  if (parsed.effectsPath) {
    const efResult = await verifyEffectsLog(parsed.effectsPath, parsed.eventsPath);
    report.effects = efResult;
    if (!efResult.ok) {
      ok = false;
    }
  }

  const rendered = JSON.stringify({ ok, ...report }, null, 2);
  if (ok) {
    writeOut(rendered);
    return 0;
  }
  writeErr(rendered);
  return 1;
}

function isMainEntry(importMetaUrl: string, argv1 = process.argv[1]): boolean {
  if (!argv1) {
    return false;
  }
  try {
    return pathToFileURL(realpathSync(resolve(argv1))).href === importMetaUrl;
  } catch {
    return pathToFileURL(resolve(argv1)).href === importMetaUrl;
  }
}

if (isMainEntry(import.meta.url)) {
  void runVerifyLogCli()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    });
}
