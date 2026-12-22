# IMPLEMENTATION_PLAN — CORTEX Night Shift Crew

**Prepared:** 2026-12-22 23:23 IST | **Hard Deadline:** 2026-12-23 23:59 IST

## Objective

Complete the engineering handover documentation, prove a full repeatable end-to-end autonomous cycle (including risk gating, persistent deduplication, and self-healing retry) against an isolated controlled repository, verify crash recovery and live SonarCloud state, and push cleanly with green CI.

## Execution Phases

1. **Phase A — Repository Intelligence:** File inventory, TODO/stub scan, git status, live SonarCloud UI verification (`/browser`).
2. **Phase B — Audit & Plan Docs:** Write `docs/ENGINEERING_AUDIT.md`, `docs/IMPLEMENTATION_PLAN.md`, `docs/IMPLEMENTATION_STATUS.md`.
3. **Phase C — Controlled E2E Verification Harness (`scripts/e2e_cycle.py`):**
   - Spins up an isolated temp git repo with 4 seeded issues (`LOW` doc drift, `MEDIUM` bug, `HIGH` CI workflow, `CRITICAL` secret/policy file).
   - Executes Scout → Triager (`classify_issue_risk`) → `IssueMemoryLedger` → isolated branch → self-healing retry (Attempt 1 fails verifier, exact error fed back to Attempt 2) → independent verification → Morning Handover summary.
   - Re-runs Cycle 2 to prove **0 duplicate processing** of `VERIFIED`, `BLOCKED`, and `DEFERRED` issues.
4. **Phase D — Recovery & Evidence Re-verification:** Run `npm run pull-the-plug` and `node verify-shift.mjs runs/omega-shift-2 --require-live`.
5. **Phase E — Hackathon Documentation (`docs/hackathon/`):** Populate `HACKATHON_REQUIREMENTS.md`, `SPONSOR_INTEGRATIONS.md`, `DEMO_SCENARIO.md`, `TECHNICAL_EVIDENCE.md`, `KNOWN_LIMITATIONS.md`, `docs/TEST_RESULTS.md`, and `docs/KNOWN_LIMITATIONS.md`.
6. **Phase F — Final Validation & Push:** Run `python -m backend.scripts.scan_secrets`, commit, push to `main`, and verify GitHub Actions CI + SonarCloud `GATE=OK`.
