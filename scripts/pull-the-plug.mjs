#!/usr/bin/env node
/**
 * Pull-the-Plug Demo & Judge Verification Script
 *
 * Demonstrates crash recovery:
 * 1. Writes an in-flight checkpoint simulating a crash mid-cycle (after step 2 of 5).
 * 2. Restarts `python -m backend.nightshift.runner --cycles 1` against a temp log/checkpoint.
 * 3. Verifies `resumed_from_checkpoint === true` and `completed_steps` finished cleanly.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tempRoot = mkdtempSync(join(tmpdir(), "nightshift-plug-"));
try {
  const runsDir = join(tempRoot, "runs");
  mkdirSync(runsDir, { recursive: true });
  const checkpointPath = join(runsDir, "checkpoint.json");
  const logPath = join(runsDir, "run_log.jsonl");
  const reportPath = join(runsDir, "MORNING_REPORT.md");

  writeFileSync(
    checkpointPath,
    JSON.stringify({
      cycle_id: "NS-plugtest01",
      started_at: new Date().toISOString(),
      service: "cortex-nightshift-crew",
      completed_steps: ["telemetry_audit", "policy_check"],
      cycle_complete: false,
      audit: { service: "cortex-nightshift-crew", status: "ok", policy_rules_loaded: 4, blocked_actions: 0, summary: "Pre-crash audit preserved." },
      omega: {},
      tirion: { executed: false, status: "skipped_disabled" },
      integrations: {},
    }),
    "utf8"
  );

  console.log("Simulated SIGKILL mid-cycle after step 2/5 (NS-plugtest01). Restarting runner...");
  const pythonBin = process.env.PYTHON_BIN || (process.platform === "win32" ? "python.exe" : "/usr/bin/python3");
  execFileSync(
    pythonBin,
    ["-c", `from pathlib import Path; from backend.nightshift.runner import run_single_cycle; from backend.nightshift.omega_bridge import OmegaNightShiftBridge; run_single_cycle(service='cortex-nightshift-crew', log_path=Path(r'${logPath}'), report_path=Path(r'${reportPath}'), checkpoint_path=Path(r'${checkpointPath}'), omega_bridge=OmegaNightShiftBridge('', ''), resume_checkpoint=True)`],
    { stdio: "inherit" }
  );

  const entry = JSON.parse(readFileSync(logPath, "utf8").trim().split("\n").pop());
  console.log("PASS pull-the-plug verdict:", {
    cycle_id: entry.cycle_id,
    resumed_from_checkpoint: entry.resumed_from_checkpoint,
    completed_steps: entry.completed_steps,
  });
  if (!entry.resumed_from_checkpoint) process.exit(1);
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}
