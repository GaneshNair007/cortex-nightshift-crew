# YouTube Demo Description — CORTEX Night Shift Crew

Ready-to-paste description for https://youtu.be/8PoWea4VQDQ (do not modify the video without owner authorization).

---

**CORTEX Night Shift Crew** — an autonomous overnight SRE engineering crew built for the WeMakeDevs Night Shift Hackathon using **Future AGI Omega (`@future-agi/omega-core@1.7.0`)**, **Sonar Tirion**, and **SonarQube Cloud**.

Instead of blindly modifying production code overnight, CORTEX separates repository monitoring, deterministic risk triage, isolated Tirion coding, verification, and morning handover reporting — keeping human approval in the loop before any merge.

### Links
- **GitHub Repository:** https://github.com/GaneshNair007/cortex-nightshift-crew
- **Live Deployed Control Plane & Shift Desk:** https://cortex.nairganesh134.workers.dev/
- **SonarQube Cloud Project:** https://sonarcloud.io/project/overview?id=GaneshNair007_cortex-nightshift-crew
- **Verified 6.5h Omega Run Log:** https://github.com/GaneshNair007/cortex-nightshift-crew/blob/main/runs/omega-shift-2/shift.jsonl
- **Matching Morning Report:** https://github.com/GaneshNair007/cortex-nightshift-crew/blob/main/runs/omega-shift-2/MORNING_REPORT.md

### Demo Chapters (2:22)
- `0:00` — Introduction: CORTEX Night Shift Crew (Omega · Tirion · SonarQube Cloud)
- `0:12` — Live Shift Desk: Completed 6.5-hour Omega 1.7.0 run (`79/79` audits, `0` errors, `README.md:54` `lint:console` drift)
- `0:33` — Drift Isolation & Patched Copy Verification (human review gate)
- `0:46` — Five-Role Architecture (`SCOUT`, `TRIAGER`, `FIXER`, `VERIFIER`, `SCRIBE`)
- `1:06` — Sonar Tirion Evidence (`PR #5`, `PR #6`, `PR #12`, `PR #14`)
- `1:19` — Pull-the-Plug Crash Recovery (`PID 24356` → `PID 10444`, zero duplicate executions)
- `1:38` — SonarQube Cloud Quality Gate & Metrics
- `1:55` — Desktop & Mobile Morning Handover Reports
- `2:09` — Summary & Team Credits (Ganesh Nair, Jayvee Shah, Arjit, Amrita)

### Architecture & Integrations
- **Future AGI Omega (`1.7.0`):** Orchestrates agent steps with atomic disk checkpoints (`711` checkpoint events across `79` audits and `158` `classify`/`report` agent runs in `runs/omega-shift-2/`), plus verified `SIGKILL` recovery (`PR #11`, `PR #12`).
- **Sonar Tirion:** Headless CLI integrated with compact instructions (`--instructions-file`, `--no-subagents`, `--allow-tool`). Authored test PRs `#5` (`sess_3bc48ec21778e653`) and `#6` (`sess_4462970ce960fcd4`), plus assisted drafts in `PR #14` (`handoff.mjs`, `ledger.mjs`) and `PR #12` (where `sess_ecb9f72e2c2301db` failed and was completed/rewritten by Codex).
- **SonarQube Cloud:** Integrated in GitHub Actions (`.github/workflows/sonarqube.yml`) with coverage upload and quality-gate enforcement.

### Transparent Limitations & Timeline Note
- **SonarQube Gate Timeline:** The current green `main`-branch SonarQube Quality Gate (`0` bugs, `0` vulnerabilities, `0` code smells, `0` hotspots) corresponds to post-cutoff commit `5b786f7` and later verification — at the original `23:59 IST` hackathon cutoff (`b90de2f`), `main` had a failing SonarQube gate (`pythonsecurity:S5131` and `75.8%` new-code coverage) introduced by `PR #15`.
- **Historical 6.5h Run Scope:** The `6.5h` Omega `1.7.0` shift (`runs/omega-shift-2/`) executed `2` live roles (`classify` and `report`) with Tirion disabled (`tirion: false`); the broader 5-role architecture and isolated remediation loop are verified separately.
- **Live Deployment Scope:** `https://cortex.nairganesh134.workers.dev/` serves the live control-plane UI, Shift Desk, and edge APIs; local overnight CLI runners (`tirion`, `omega`) do not run inside the Cloudflare Worker edge runtime.
