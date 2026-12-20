# CORTEX Night Shift Crew

A standalone, **WeMakeDevs Night Shift** (Dec 17–23, 2026) autonomous overnight SRE agent crew built with **Future AGI Omega**, **Sonar Tirion**, and **SonarQube Cloud**.

- **Target repository maintained overnight:** [`GaneshNair007/CORTEX-CLOUD-AUTOPILOT-`](https://github.com/GaneshNair007/CORTEX-CLOUD-AUTOPILOT-) (frozen pre-event workload; no code copied into this repo)
- **Live target dashboard (phone & desktop):** [`cortex-cloud-autopilot.vercel.app`](https://cortex-cloud-autopilot.vercel.app)
- **SonarQube Cloud Quality Gate (this repo):** [`Passed` — GaneshNair007_cortex-nightshift-crew](https://sonarcloud.io/project/overview?id=GaneshNair007_cortex-nightshift-crew) (Automatic Analysis enabled, 0 open issues)
- **6.5-hour Night Shift evidence:** [`runs/night-1/MORNING_REPORT.md`](runs/night-1/MORNING_REPORT.md) | [`runs/night-1/report.html`](runs/night-1/report.html) | [`runs/night-1/run_log.jsonl`](runs/night-1/run_log.jsonl)
- **Scope:** Created inside the Dec 17–23, 2026 hackathon window. Only `@future-agi/omega-*` packages are used (never `@omega/*`).

## Architecture

| Component | Path | Purpose |
| --- | --- | --- |
| **TypeScript Omega 5-role crew** | [`src/workflow/nightshiftCrew.ts`](src/workflow/nightshiftCrew.ts) | 5-role SRE society (`scout`, `triager`, `fixer`, `verifier`, `scribe`) on **`@future-agi/omega-core@^1.7.0`** (`runSocietyTree`) with deterministic `verifyCrewArtifact` gate. |
| **Deterministic diff guard** | [`src/safety/diffGuard.ts`](src/safety/diffGuard.ts) | Blocks protected paths, `.env*` secret files, lockfiles outside dependency lane, `NOSONAR`, `# nosec`, `eslint-disable`, test skips, and secret tokens. |
| **SonarQube Cloud adapter** | [`src/adapters/sonar.ts`](src/adapters/sonar.ts) | Reads live quality gate status and open issues from SonarQube Cloud. |
| **Morning report HTML CLI** | [`src/cli.ts`](src/cli.ts), [`src/report/morning.ts`](src/report/morning.ts) | Generates mobile-friendly light/dark `runs/night-1/report.html` from real run logs + live SonarQube Cloud API. |
| **Log verifier** | [`scripts/verify-log.mjs`](scripts/verify-log.mjs) | Verifies JSONL integrity, monotonic timestamps, `>= 6h` duration, inter-cycle gap ceiling, and Omega completion counts. |
| **Pull-the-plug test** | [`scripts/pull-the-plug.mjs`](scripts/pull-the-plug.mjs) | Simulates mid-cycle crash after step 2/5 and verifies atomic checkpoint resume (`resumed_from_checkpoint: true`). |
| **Python Omega bridge & runner** | [`backend/nightshift/omega_bridge.py`](backend/nightshift/omega_bridge.py), [`backend/nightshift/runner.py`](backend/nightshift/runner.py) | Connects to `omega serve` or local `omega agents run --model ollama:llama3.1:latest` with atomic checkpoints and 6+ hour unattended scheduling. |
| **Sonar Tirion worker & rules** | [`nightshift/tirion/rules.md`](nightshift/tirion/rules.md), [`backend/nightshift/tirion_worker.py`](backend/nightshift/tirion_worker.py) | Overnight guardrails + sanitized headless `tirion --prompt` execution (`shell=False`). |
| **Closed-loop auto-PR** | [`backend/nightshift/remediation_loop.py`](backend/nightshift/remediation_loop.py) | `SonarQube open issue` → isolated `nightshift/fix-*` branch → `tirion --prompt` → `pytest` + secret scan → draft PR only if checks pass. |
| **OTel-compatible tracing** | [`backend/nightshift/telemetry.py`](backend/nightshift/telemetry.py) | Structured GenAI spans (`trace_id`, `span_id`, `duration_ms`, `gen_ai.agent.name`). |
| **Read-only MCP server** | [`nightshift/mcp/cortex_mcp_server.py`](nightshift/mcp/cortex_mcp_server.py) | Stdio JSON-RPC MCP server exposing `get_nightshift_status`, `get_morning_report`, and `get_sonarqube_status`. |

## Quickstart & Verification

```powershell
# TypeScript crew
npm install
npm run typecheck
npm run build
npm run test:coverage
npm run verify:log
npm run pull-the-plug
npm run report:html

# Python runner & tests
python -m pip install -r requirements.txt
Copy-Item .env.example .env
python -m pytest backend/tests/test_nightshift.py -v
```

### Run a 6+ hour unattended shift

```powershell
$env:OMEGA_CLI_MODEL = "ollama:llama3.1:latest"
python -m backend.nightshift.runner --duration-minutes 360 --interval-minutes 30
```

Add `--enable-tirion` when `tirion` CLI is installed on `PATH`. Stop mid-cycle (`Ctrl+C`) and re-run without `--reset` to resume from `runs/checkpoint.json`.

## Verified Night 1 Run (`runs/night-1/`)

- **Window:** `2026-12-20T05:24:51Z` → `2026-12-20T11:54:38Z` (**6h 29m 47s**, zero sleep gaps)
- **Cycles:** **14/14** `ok` (**13/14** live Omega + Ollama `llama3.1:latest` completed; Cycle 1 cold-start `omega=error` honestly logged)
- **Verify locally:** `npm run verify:log`

## Honest Known Limitations

- **Tirion headless model constraints:** Local 8B `llama3.1:latest` emits plain-text JSON without native tool calls (`sess_efbba65d629d9b77`), and Groq free tier hits 7k–8k TPM caps vs Tirion's ~11k–12k Turn-1 prompt (`413` logged in [`docs/BUILD_LOG.md`](docs/BUILD_LOG.md) and [`docs/FEEDBACK_NOTES.md`](docs/FEEDBACK_NOTES.md)).
- **Coverage upload:** SonarQube Cloud currently runs **Automatic Analysis** on this repo; CI `lcov.info` upload requires a GitHub token with `workflow` scope.
- **Night 1 runner:** Executed on the Python runner (`backend/nightshift/runner.py`) with live Ollama + Omega CLI.
- **Local vs phone access:** `http://localhost:3100` is only reachable on the dev laptop; use [`https://cortex-cloud-autopilot.vercel.app`](https://cortex-cloud-autopilot.vercel.app) on a phone.

## AI Coding Tools Disclosure

- **Sonar Tirion (`0.5.0.983`)** — configured and invoked for headless smoke/agent sessions logged verbatim in [`docs/BUILD_LOG.md`](docs/BUILD_LOG.md) and [`docs/FEEDBACK_NOTES.md`](docs/FEEDBACK_NOTES.md).
- **Google Antigravity** — used as project lead, terminal operator, and scaffolding/testing assistant where Tirion hit model/TPM limits.

## License

[MIT License](LICENSE)
