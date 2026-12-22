# ENGINEERING_AUDIT — CORTEX Night Shift Crew

**Audit Date:** 2026-12-22 23:23 IST  
**Repository:** `GaneshNair007/cortex-nightshift-crew` (`main` HEAD: `85c2f1e`)  
**Frozen Target Workload:** `GaneshNair007/CORTEX-CLOUD-AUTOPILOT-`

## 1. Architecture Overview

Two complementary stacks live in this repository (both created inside the Dec 17–23, 2026 Night Shift window):

1. **TypeScript / Node 24 Omega Runtime (`src/`, `nightshift/omega/src/`):**
   - `@future-agi/omega-core@^1.7.0`, `@future-agi/omega-sdk@^1.7.0`, `@future-agi/omega-memory@^1.7.0`
   - 5-role society (`scout`, `triager`, `fixer`, `verifier`, `scribe`) via `runSocietyTree` (`src/workflow/nightshiftCrew.ts`)
   - Durable documentation drift workflow (`nightshift/omega/src/docs-workflow.ts`) & 6.5h scheduler (`nightshift/omega/src/shift.mjs`)
   - Hash-chained event & effects ledgers (`src/event-ledger.ts`, `src/effects-ledger.ts`)
   - SonarQube Cloud adapter (`src/adapters/sonar.ts`), deterministic diff guard (`src/safety/diffGuard.ts`), Morning Report HTML (`src/report/morning.ts`), integrity verifier (`verify-shift.mjs`), and Shift Desk UI (`index.html`).
2. **Python 3.12 Overnight SRE Runner & Remediation Loop (`backend/nightshift/`):**
   - `runner.py` (atomic checkpointed 6.5h scheduler)
   - `omega_bridge.py` (`omega-client` + local `omega agents run --model`)
   - `tirion_worker.py` (compact-mode sanitized headless `tirion.exe --prompt`, `shell=False`)
   - `issue_memory.py` (SHA-256 fingerprint ledger + `LOW/MEDIUM/HIGH/CRITICAL` risk classifier)
   - `remediation_loop.py` (risk-gated, isolated branch, bounded self-healing retry loop feeding verifier errors back to Tirion, draft PR only after `pytest` + `scan_secrets`)
   - `sonarqube_client.py`, `telemetry.py` (OTel-compatible JSONL spans), `morning_report.py`
   - Read-only stdio MCP server (`nightshift/mcp/cortex_mcp_server.py`).

## 2. Component Inventory & Honest Status

| Component | Path | Status | Evidence / Notes |
| --- | --- | --- | --- |
| TypeScript Omega 5-role society | `src/workflow/nightshiftCrew.ts` | IMPLEMENTED | Exports 5 fixed roles & `verifyCrewArtifact`; live `runNightShiftSociety` uses `runSocietyTree`. |
| Durable Omega docs workflow & 6.5h shift | `nightshift/omega/src/docs-workflow.ts`, `shift.mjs` | IMPLEMENTED | **79/79 live audits, 0 errors, 6.50h** (`runs/omega-shift-2/`); receipts verified via PR #9 (`verify-shift.mjs --require-live`). |
| Hash-chained ledgers | `src/event-ledger.ts`, `src/effects-ledger.ts` | IMPLEMENTED | Verified by `test/ledger.test.ts` (7/7 passed). |
| Deterministic diff guard | `src/safety/diffGuard.ts` | IMPLEMENTED | **100%** stmt/branch/func/line coverage in Vitest. |
| SonarQube Cloud adapter & CI scan | `src/adapters/sonar.ts`, `.github/workflows/sonarqube.yml` | IMPLEMENTED | Live CI scan `51127921966` green: **`GATE=OK`, `79.6%` coverage, `0` bugs/vulns/smells/hotspots**. |
| Tirion headless worker | `backend/nightshift/tirion_worker.py` | IMPLEMENTED | Compact mode (`compact_instructions.md`, `--no-subagents`, `--allow-tool`) unlocked live native `read_slice` and `write_file` on Groq `openai/gpt-oss-120b` (PR #5 & PR #6 merged). |
| Persistent issue memory & risk tiers | `backend/nightshift/issue_memory.py` | IMPLEMENTED | SHA-256 fingerprint, atomic JSON persistence, `LOW/MEDIUM/HIGH/CRITICAL` policy tiers; tested in `pytest` (21/21). |
| Self-healing remediation loop | `backend/nightshift/remediation_loop.py` | PARTIALLY IMPLEMENTED | Risk-gated + bounded retry (`max_attempts=2`) verified by unit & E2E harness. **Live unattended overnight draft PR against target repo not yet executed.** |
| Crash recovery (`pull-the-plug`) | `scripts/pull-the-plug.mjs`, `nightshift/omega/src/pull-the-plug.mjs` | IMPLEMENTED | Both Python and Omega fixture SIGKILL recovery tests verified (`resumed_from_checkpoint: true`; 1 collection + 1 comparison). |
| Developer Morning Report | `src/report/morning.ts`, `runs/night-1/report.html` | IMPLEMENTED | `"Good morning, developer."` HTML handover generated from real logs + live SonarQube API. |
| Shift Desk UI | `index.html`, `SHIFT.md` | IMPLEMENTED | Static read-only snapshot browser; `amplify.yml` added for AWS Amplify Hosting. |
| Read-only MCP server | `nightshift/mcp/cortex_mcp_server.py` | IMPLEMENTED | Lists/calls read-only status, report, and SonarQube tools (`pytest` verified). |
| OTel-compatible telemetry | `backend/nightshift/telemetry.py` | IMPLEMENTED | Writes structured GenAI spans (`trace_id`, `span_id`, `duration_ms`). |

## 3. Code Scan Findings

- `TODO` / `FIXME` / `HACK` comments in `src/`, `backend/`, `nightshift/`: **0 found.**
- Mock/placeholder strings appear **only** inside unit tests (`test/`, `backend/tests/`), `scan_secrets.py` placeholder detection rules, and `nightshift/omega/src/nightshift-team.ts` helper export (`createMockDecompositionProvider` used for dry-run tests).

## 4. Key Engineering & Hackathon Gaps Identified

1. **End-to-end live overnight remediation PR (P0):** While PR #5 and PR #6 proved live Tirion `write_file` tool calls on `cortex-nightshift-crew`, and `remediation_loop.py` now enforces risk gating, persistent memory, and self-healing retries, an unattended overnight run opening a real draft PR on `CORTEX-CLOUD-AUTOPILOT-` is not yet logged.
2. **Groq free-tier TPM & strict JSON-schema quirks (P1):** Groq caps `openai/gpt-oss-120b` at 8,000 TPM and enforces strict required keys on `write_file` (`allow_literal_redaction_marker`, `expected_sha256`, `then_run`). Logged in `docs/FEEDBACK_NOTES.md`.
3. **Human-only submission items (External):** Demo video (≤ 3 min), WeMakeDevs submission form, feedback form, X/LinkedIn posts, Rule 02 Discord confirmation, and rotating previously exposed keys.
4. **Target repo AWS Amplify (External):** `amplify.yml` is pushed; awaiting user sign-in in AWS Console tab to deploy `cortex-nightshift-crew` Shift Desk to Amplify.

## 5. Prioritised Remediation Plan

- **P0 (This Session):** Run a repeatable E2E controlled-repository verification harness (`scripts/e2e_cycle.py`) demonstrating Scout → Triager → Risk Gate → Issue Memory Deduplication → Isolated Branch → Self-Healing Retry → Verifier → Morning Handover without duplicate side effects.
- **P1 (This Session):** Complete `docs/IMPLEMENTATION_PLAN.md`, `docs/IMPLEMENTATION_STATUS.md`, `docs/TEST_RESULTS.md`, `docs/KNOWN_LIMITATIONS.md`, and `docs/hackathon/*`.
- **P1 (This Session):** Verify live SonarCloud dashboard visually via `/browser`, re-run `scripts/pull-the-plug.mjs` and `verify-shift.mjs runs/omega-shift-2 --require-live`, commit & push docs + harness, verify CI/Sonar stay green.
