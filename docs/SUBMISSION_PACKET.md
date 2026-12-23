# WeMakeDevs Night Shift — Submission Packet & Evidence Record

**Original Hackathon Cutoff:** Wednesday, Dec 23, 2026, 23:59 IST (`main` at `b90de2f`; filed at `23:57 IST`)  
**Verified Green `main` Baseline:** `5b786f7` (`2026-12-24 00:25 IST`, post-cutoff)  
**Post-Hackathon Remediation Branch:** `fix/final-judge-findings`

## 1. Core Links & Metadata

- **Project Name:** CORTEX Night Shift Crew
- **One-line Pitch:** Autonomous overnight SRE agent crew built on `@future-agi/omega-core@1.7.0`, Sonar Tirion, and SonarQube Cloud that monitors a repository, catches real drift and quality issues, enforces deterministic risk policies, and writes an honest morning handover report.
- **Submission GitHub Repository (Rule 02 compliant, created Dec 20, 2026):** https://github.com/GaneshNair007/cortex-nightshift-crew
- **Live Deployed Application (Cloudflare Workers):** https://cortex.nairganesh134.workers.dev/ *(serves the live control-plane UI, Shift Desk, and edge APIs; local overnight CLI runners do not execute inside the edge Worker)*
- **Target Workload Repository (pre-existing, frozen):** https://github.com/GaneshNair007/CORTEX-CLOUD-AUTOPILOT-
- **SonarQube Cloud Project:** https://sonarcloud.io/project/overview?id=GaneshNair007_cortex-nightshift-crew
  - **Verified `main` (`5b786f7`, post-cutoff):** Quality Gate `OK`, `0` bugs, `0` vulnerabilities, `0` code smells, `0` security hotspots, `91.5%` new-code coverage (`84.5%` overall), `0.0%` duplications.
  - **Cutoff Note (`23:57–23:59 IST`):** At the original `23:59 IST` cutoff, `main` (`b90de2f`) was failing SonarCloud (`pythonsecurity:S5131` and `75.8%` new coverage) following `PR #15`; `ccd6d03` and `5b786f7` resolved those issues after midnight IST.
- **License:** MIT (`LICENSE`)
- **Demo Video (2:22):** https://youtu.be/8PoWea4VQDQ *(ready-to-paste description in [docs/YOUTUBE_DESCRIPTION.md](YOUTUBE_DESCRIPTION.md))*
- **Social Post:** https://lnkd.in/p/dDaGs72F

## 2. Verified 6.5-Hour Runs & Morning Reports

- **Primary 6.5-Hour Omega 1.7.0 Run (`runs/omega-shift-2/`):**
  - **Matching Morning Report (MD):** https://github.com/GaneshNair007/cortex-nightshift-crew/blob/main/runs/omega-shift-2/MORNING_REPORT.md
  - **Raw Shift Log (`shift.jsonl`):** https://github.com/GaneshNair007/cortex-nightshift-crew/blob/main/runs/omega-shift-2/shift.jsonl
  - **Verified Scope:** `2026-12-20T17:09:36.669Z` → `2026-12-20T23:39:36.162Z` (`6.50h`, `79/79` audits, `158` distinct `classify`/`report` agent runs, `711` checkpoint events, `0` errors, `writerVerified: true` on `ollama:llama3.1:latest`). Caught real `lint:console` drift at `frontend/README.md:54`. **Only 2 live roles (`classify`, `report`) ran in this historical shift, with Tirion disabled (`tirion: false`).**
- **Separate Historical 6.5-Hour Python Bridge Run (`runs/night-1/`):**
  - **Morning Report (MD):** https://github.com/GaneshNair007/cortex-nightshift-crew/blob/main/runs/night-1/MORNING_REPORT.md
  - **Morning Report (HTML):** https://github.com/GaneshNair007/cortex-nightshift-crew/blob/main/runs/night-1/report.html
  - **Raw Log (`run_log.jsonl`):** https://github.com/GaneshNair007/cortex-nightshift-crew/blob/main/runs/night-1/run_log.jsonl
  - **Verified Scope:** `2026-12-20T05:24:51Z` → `2026-12-20T11:54:38Z` (`6h 29m 47s`, `14/14` healthy cycles, `13/14` live Omega + Ollama completed).

## 3. Pull-the-Plug Crash Recovery & Tirion PR Evidence

- **Pull-the-Plug Crash Recovery:**
  - Local fixture demo: `npm run pull-the-plug`
  - Live `SIGKILL` 5-step preservation in [PR #11](https://github.com/GaneshNair007/cortex-nightshift-crew/pull/11) (`PID 24356 → 10444`, `docs/LIVE_RECOVERY.md`)
  - Outer scheduler `--resume` recovery in [PR #12](https://github.com/GaneshNair007/cortex-nightshift-crew/pull/12) (`PID 29268 → 33572`, `nightshift/omega/src/RECOVERY.md`)
- **Tirion & Tirion-Assisted Pull Requests (All Merged on `main`):**
  - [PR #5](https://github.com/GaneshNair007/cortex-nightshift-crew/pull/5) (`Built-with: Tirion`, `sess_3bc48ec21778e653`): `test/diffGuardLimit.test.ts` via native `read_slice` + `write_file` (with 1-line assertion glue fix logged in `docs/BUILD_LOG.md`).
  - [PR #6](https://github.com/GaneshNair007/cortex-nightshift-crew/pull/6) (`Built-with: Tirion`, `sess_4462970ce960fcd4`): `test/sonarEdges.test.ts` via 2 native `write_file` calls (with 1-line `vi.fn()`/`vi.stubGlobal` fix logged in `docs/BUILD_LOG.md`).
  - [PR #12](https://github.com/GaneshNair007/cortex-nightshift-crew/pull/12) (`feat/shift-resume`, **failed Tirion draft**): Tirion `sess_ecb9f72e2c2301db` wrote an initial draft of `recovery.mjs` but exited `1` with a `TypeError` on object-vs-array input; Codex/human review rewrote and integrated the production `--resume` scheduler recovery.
  - [PR #14](https://github.com/GaneshNair007/cortex-nightshift-crew/pull/14) (`feat/tirion-handoff-ledger`, **Tirion-assisted drafts**): Tirion wrote `handoff.mjs` (`sess_a72509921bdbdef3`) and `ledger.mjs` (`sess_7381e95d945fb38f`) via native `write_file` before exiting `1`; human/agent review fixed regex escaping, `'succeeded'` status handling, `repository`+`fingerprint` key tuple, and safe JSON parsing, and added `handoff-ledger.test.mjs` (`3/3` passed).

## 4. AI Tools & Attribution Disclosure

- **Sonar Tirion (`0.5.0.983` / `0.6.0.998`):** Native tool-call coding in PR #5, PR #6, and assisted drafts in PR #12 and PR #14.
- **OpenAI Codex & GPT-6:** Omega workflow, scheduler recovery (`PR #12`), issue-memory, and remediation-safety modules.
- **Google Antigravity:** Project orchestration, CI/SonarQube fixes, Cloudflare Worker deployment, and QA verification.
- **Feedback Notes:** [docs/FEEDBACK_NOTES.md](FEEDBACK_NOTES.md)
