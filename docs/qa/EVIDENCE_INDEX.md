# EVIDENCE_INDEX

- **Live Repo Commit:** `08da900` (`PR #11` merged)
- **Live Browser Session:** `c591a4bb` (`http://127.0.0.1:4173`, screenshot: `browser_evidence/c591a4bb-33a4-4286-b1d0-591a309b3289/final_step_28.png`)
- **SonarCloud Live API (`08da900`):** `GATE=OK | coverage=80.1% | bugs=0 | vulnerabilities=0 | code_smells=0 | security_hotspots=0 | duplicated_lines_density=0.0% | ncloc=3617`
- **Live Omega 6.5h Shift:** `runs/omega-shift-2/` (`79 audits, 0 errors, 6.4999h`, `receipts.zip`)
- **Live Omega Crash Recovery (PR #11):** `docs/LIVE_RECOVERY.md`, `docs/omega-live-stop.json` (`PID 24356`), `docs/omega-live-recovery.json` (`PID 10444`), `docs/omega-live-events.jsonl`
- **Python Recovery:** `npm run pull-the-plug` (`1,012 ms`, `PASS`)
- **Controlled E2E Cycle:** `python scripts/e2e_cycle.py` (`1,474 ms`, `PASS`)
- **Secret Scan:** `python -m backend.scripts.scan_secrets` (`22,950 ms`, `0 findings across 105 file(s)`)
- **Tirion-Authored PRs:** PR #5 (`bd39805`), PR #6 (`409b0ed`)
