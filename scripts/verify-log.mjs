#!/usr/bin/env node
/**
 * Deterministic Night Shift run-log verifier.
 * Validates JSONL integrity, chronological order, total elapsed duration,
 * inter-cycle gap ceiling (sleep detection), and live Omega completion counts.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ALLOWED_LOGS = new Map([
  ["runs/night-1/run_log.jsonl", resolve("runs", "night-1", "run_log.jsonl")],
  ["night-1", resolve("runs", "night-1", "run_log.jsonl")],
  ["runs/run_log.jsonl", resolve("runs", "run_log.jsonl")],
]);
const requested = process.argv[2] ?? "runs/night-1/run_log.jsonl";
const logPath = ALLOWED_LOGS.get(requested.replaceAll("\\", "/"));
if (!logPath) {
  console.error(`FAIL: log path must be one of: ${[...ALLOWED_LOGS.keys()].join(", ")}`);
  process.exit(1);
}
const minHours = Number(process.env.MIN_HOURS ?? "6");
const maxGapMinutes = Number(process.env.MAX_GAP_MINUTES ?? "45");

const raw = readFileSync(logPath, "utf8").trim();
if (!raw) {
  console.error(`FAIL: log file is empty: ${logPath}`);
  process.exit(1);
}

const entries = raw
  .split("\n")
  .filter(Boolean)
  .map((line, idx) => {
    try {
      return JSON.parse(line);
    } catch (err) {
      console.error(`FAIL: invalid JSON on line ${idx + 1}: ${err.message}`);
      process.exit(1);
    }
  });

let previousMs = null;
let maxGapMs = 0;
let healthyCycles = 0;
let omegaCompleted = 0;
let omegaErrors = 0;

for (let i = 0; i < entries.length; i += 1) {
  const entry = entries[i];
  const ts = Date.parse(String(entry.timestamp ?? ""));
  if (Number.isNaN(ts)) {
    console.error(`FAIL: missing or invalid timestamp at entry ${i + 1}`);
    process.exit(1);
  }
  if (previousMs !== null) {
    if (ts < previousMs) {
      console.error(`FAIL: non-monotonic timestamp at entry ${i + 1}`);
      process.exit(1);
    }
    maxGapMs = Math.max(maxGapMs, ts - previousMs);
  }
  previousMs = ts;

  if (entry.status === "ok") healthyCycles += 1;
  const omegaStatus = entry.omega?.status;
  if (omegaStatus === "completed") omegaCompleted += 1;
  else if (omegaStatus === "error") omegaErrors += 1;
}

const startMs = Date.parse(String(entries[0].timestamp));
const endMs = Date.parse(String(entries.at(-1).timestamp));
const durationHours = (endMs - startMs) / 3_600_000;
const maxGapMin = maxGapMs / 60_000;

const summary = {
  logPath,
  windowStart: entries[0].timestamp,
  windowEnd: entries.at(-1).timestamp,
  durationHours: Number(durationHours.toFixed(2)),
  maxGapMinutes: Number(maxGapMin.toFixed(2)),
  cyclesRun: entries.length,
  healthyCycles,
  omegaCompleted,
  omegaErrors,
  passesMinHours: durationHours >= minHours,
  passesMaxGap: maxGapMin <= maxGapMinutes,
};

console.log(JSON.stringify(summary, null, 2));

if (!summary.passesMinHours) {
  console.error(`FAIL: elapsed duration ${summary.durationHours}h is below ${minHours}h minimum`);
  process.exit(1);
}
if (!summary.passesMaxGap) {
  console.error(`FAIL: max inter-cycle gap ${summary.maxGapMinutes}m exceeds ${maxGapMinutes}m ceiling`);
  process.exit(1);
}
