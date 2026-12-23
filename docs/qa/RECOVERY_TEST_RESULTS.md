# RECOVERY_TEST_RESULTS

All **3** recovery drills passed independently on commit **`08da900`**:

1. **Python Runner Checkpoint Recovery (`npm run pull-the-plug`):**
   - **Duration:** `1,012 ms` | **Result:** **PASS**
   - Simulated SIGKILL after step 2/5 (`NS-plugtest01`). Restart resumed from checkpoint (`resumed_from_checkpoint: true`) completing `['telemetry_audit', 'policy_check', 'omega_dispatch', 'tirion_handoff']`.
2. **Live Omega 1.7.0 Process Kill & Resume (PR #11, `docs/LIVE_RECOVERY.md`):**
   - **Result:** **PASS** (real `ollama:llama3.1:latest` agents)
   - Killed child **PID `24356`** after policy checkpoint (`docs/omega-live-stop.json`).
   - Restarted **PID `10444`** invoked native Omega resume (`docs/omega-live-recovery.json`).
   - All **5 completed steps** matched timestamps/outputs/runtime IDs; collection, comparison, triage, and report verification each executed **once**.
3. **Full 6.5h Live Omega 1.7.0 Shift Verification (`node verify-shift.mjs runs/omega-shift-2 --require-live`):**
   - **Duration:** `628 ms` | **Result:** **PASS** (`79 audits, 0 errors, 6.4999h`).
