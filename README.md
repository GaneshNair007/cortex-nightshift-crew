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

## Quickstart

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

- **Tirion** (Sonar) — primary coding and remediation agent for Night Shift workflows.
- **Google Antigravity** — used to scaffold the Night Shift agent crew, tests, documentation, and CI config.

## License

[MIT License](LICENSE)
