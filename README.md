# CORTEX Night Shift Crew

A standalone, **WeMakeDevs Night Shift** (Dec 17–23, 2026) autonomous overnight SRE agent crew built with **Future AGI Omega**, **Sonar Tirion**, and **SonarQube Cloud**.

- **Target repository maintained overnight:** [`GaneshNair007/CORTEX-CLOUD-AUTOPILOT-`](https://github.com/GaneshNair007/CORTEX-CLOUD-AUTOPILOT-)
- **SonarQube Cloud Quality Gate:** [`Passed` — GaneshNair007_cortex-nightshift-crew](https://sonarcloud.io/project/overview?id=GaneshNair007_cortex-nightshift-crew) (Automatic Analysis enabled)
- **Scope:** This repository contains *only* the new Night Shift agent crew created during December 17–23, 2026 (no pre-existing codebase copied in).

## Architecture

| Component | Path | Purpose |
| --- | --- | --- |
| **Future AGI Omega team** | [`nightshift/omega/src/nightshift-team.ts`](nightshift/omega/src/nightshift-team.ts) | 4-agent SRE society using **`@future-agi/omega-core`**, `@future-agi/omega-sdk`, and `@future-agi/omega-memory` (never `@omega`) with deterministic `verifyNode` checks. |
| **Python Omega bridge** | [`backend/nightshift/omega_bridge.py`](backend/nightshift/omega_bridge.py) | Connects to either a hosted `omega serve` instance (`omega-client`) or local `omega agents run --model ollama:llama3.1:latest`. |
| **Sonar Tirion worker & rules** | [`nightshift/tirion/rules.md`](nightshift/tirion/rules.md), [`backend/nightshift/tirion_worker.py`](backend/nightshift/tirion_worker.py) | Overnight guardrails + sanitized headless `tirion --prompt` execution (`shell=False`, control-byte & flag-injection protection). |
| **Closed-loop auto-PR** | [`backend/nightshift/remediation_loop.py`](backend/nightshift/remediation_loop.py) | `SonarQube open issue` → isolated `nightshift/fix-*` branch → `tirion --prompt` → `pytest` + secret scan → opens draft PR **only** if both pass. |
| **SonarQube API reader** | [`backend/nightshift/sonarqube_client.py`](backend/nightshift/sonarqube_client.py) | Reads live quality gate status and open issues from SonarQube Cloud. |
| **Crash-safe 6-hour runner** | [`backend/nightshift/runner.py`](backend/nightshift/runner.py) | Atomic step checkpoints (`runs/checkpoint.json`) + timestamped logs (`runs/run_log.jsonl`) so a restarted process resumes cleanly without repeating finished steps. |
| **OTel-compatible tracing** | [`backend/nightshift/telemetry.py`](backend/nightshift/telemetry.py) | Emits structured GenAI spans (`trace_id`, `span_id`, `duration_ms`, `gen_ai.agent.name`) to `runs/traces.jsonl`. |
| **Read-only MCP server** | [`nightshift/mcp/cortex_mcp_server.py`](nightshift/mcp/cortex_mcp_server.py) | Stdio JSON-RPC MCP server exposing `get_nightshift_status`, `get_morning_report`, and `get_sonarqube_status`. |
| **Morning Report generator** | [`backend/nightshift/morning_report.py`](backend/nightshift/morning_report.py) | Writes an honest handover report to `nightshift/reports/MORNING_REPORT.md`. |

## Integrated maintenance workflow

The [live preflight](nightshift/omega/evidence/live-preflight.jsonl) ran against Cloud Autopilot frontend documentation with two actual Omega agent steps and a local Ollama provider. The classifier selected lint for review when lint:console was missing. A policy tool checked that lint exists. The independent comparison found the same missing command and verified the writer. This is a single audit, not a six-hour certificate. Tirion was disabled. The [Sonar snapshot](nightshift/omega/evidence/sonar-summary.json) contains aggregate counts only. All six target findings were held for owner review.

From the repository root use Node 24, Git and Python 3.12. Run npm ci --ignore-scripts at the root and in nightshift/omega. Build the root package before the ledger tests. For a read-only current issue review run node nightshift/omega/src/sonar-review.mjs. An inaccessible or incomplete issue list raises an error.

For a fresh shift in PowerShell with a running local Ollama server and an existing model, replace the source path below with the trusted frontend checkout. Keep the process running on a host that stays awake.

~~~powershell
$env:DOCS_OMEGA_MODEL = "ollama:llama3.1:latest"
New-Item -ItemType Directory -Force runs | Out-Null
node nightshift/omega/src/shift.mjs ../CORTEX-CLOUD-AUTOPILOT-/frontend runs/overnight
~~~

In a second terminal run node monitor.mjs runs/overnight. After completion run node verify-shift.mjs runs/overnight --require-live. This compares monotonic duration, unique workflow and agent IDs, trace IDs, decisions, checkpoints and report checks. The monitor never restarts the job. Publish only reviewed, redacted evidence. Independent review of authorship and human intervention is still necessary.

The CI verification job builds the packages and retains coverage artifacts. The separate scanner job is opt-in via SONAR_CI_ENABLED=true after an owner-approved transition from Automatic Analysis and provision of SONAR_TOKEN. A skipped scanner is not proof of coverage import. Never weaken the project gate. No target changes or automatic merges are made.

## Reproduce the documentation audit

Open [Shift Desk](index.html) locally and compare the original and patched audits. [SHIFT.md](SHIFT.md) documents the real Cloud Autopilot case and the distinction between an isolated recovery test and an overnight shift.

Run from the repository root with Node 24, Git and a trusted checkout. These commands leave the target repository unchanged.

```powershell
npm ci --prefix nightshift/omega --ignore-scripts
node --test nightshift/omega/test/docs-workflow.test.ts nightshift/omega/test/tirion-docs-worker.test.ts
node nightshift/omega/src/docs-workflow.ts --demo runs/recovery-check
node nightshift/omega/src/shift.mjs ../CORTEX-CLOUD-AUTOPILOT-/frontend runs/preflight --once
```

For live execution configure DOCS_OMEGA_MODEL, DOCS_ENABLE_TIRION=1, TIRION_BIN, TIRION_PROFILE and TIRION_MODEL before the preflight. Use fresh output directories. Inspect the actual session and the proposal before enabling recurring work. A configured model may incur charges. See [Tirion local model setup](https://www.tirioncode.com/docs/local-models/).

A changed file must pass the command comparison and preserve unrelated lines. The worker checks structured CLI results for a completed session and successful tools. Stand-in executables in the tests are labelled testHarness. Inspect README.patch under the slot's tirion-proposal directory. From the target checkout root, check the patch with `git apply --check --directory=frontend PATH_TO_PATCH`. Review manually before opening a PR. No automatic merge occurs.

For a full shift omit --once and use runs/overnight. In another terminal run `node monitor.mjs runs/overnight`. The monitor observes progress every 30 seconds and runs the evidence verifier on completion. It stops on stalled runs. The default writer is scripted. Neither a successful timing check nor a successful test proves Tirion authorship.

## Python runner quickstart

```powershell
python -m pip install -r requirements.txt
Copy-Item .env.example .env

# Run unit tests (including pull-the-plug crash recovery):
python -m pytest backend/tests/test_nightshift.py -v

# Single verification cycle:
$env:OMEGA_CLI_MODEL = "ollama:llama3.1:latest"
python -m backend.nightshift.runner --cycles 1

# Full 6-hour unattended Night Shift (12–13 cycles, 30m interval):
python -m backend.nightshift.runner --duration-minutes 360 --interval-minutes 30
```

Add `--enable-tirion` when `tirion` CLI is installed on `PATH`.

## Pull-the-Plug Crash Recovery Test

Stop the runner mid-cycle (`Ctrl+C` or close the terminal), then re-run the same command **without** `--reset`. It reads `runs/checkpoint.json` and resumes from the last incomplete step without repeating completed work.

## AI Coding Tools Used

- **Tirion** (Sonar) was attempted for coding and remediation. A successful Tirion-authored build has yet to be established. The checks using stand-in processes are integration tests only.
- **OpenAI Codex** implemented the documentation workflow, scheduler, dashboard, verification, tests and CI changes in PR #3.
- **Google Antigravity** — used to scaffold the Night Shift agent crew, tests, documentation, and CI config.

## License

[MIT License](LICENSE)

