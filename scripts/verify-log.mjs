#!/usr/bin/env node
/**
 * Deterministic Night Shift run-log verifier.
 * Validates JSONL integrity, chronological order, total elapsed duration,
 * inter-cycle gap ceiling (sleep detection), and live Omega completion counts.
 */
import { readFileSync } from "node:fs";
const bundled = "runs/night-1/run_log.jsonl";
const current = "runs/run_log.jsonl";
const input = (process.argv[2] ?? bundled).replaceAll("\\", "/");
if (process.argv.length > 3 || ![bundled, current, "night-1", "-"].includes(input)) {
  console.error("Usage: npm run verify:log [-- -] (pipe other JSONL logs via stdin)");
  process.exit(1);
}
const logPath = input === "-" ? "stdin" : (input === current ? current : bundled);
const minHours = 6;
const maxGapMinutes = 45;
function readLog() {
  if (input === "-") return readFileSync(0, "utf8");
  if (input === current) return readFileSync(new URL("../runs/run_log.jsonl", import.meta.url), "utf8");
  return readFileSync(new URL("../runs/night-1/run_log.jsonl", import.meta.url), "utf8");
}
const raw = readLog().trim();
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
    if (ts <= previousMs) {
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

if (omegaCompleted === 0) throw Error("No completed Omega cycles");
if (!summary.passesMinHours) {
  console.error(`FAIL: elapsed duration ${summary.durationHours}h is below ${minHours}h minimum`);
  process.exit(1);
}
if (!summary.passesMaxGap) {
  console.error(`FAIL: max inter-cycle gap ${summary.maxGapMinutes}m exceeds ${maxGapMinutes}m ceiling`);
  process.exit(1);
}
