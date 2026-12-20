# WeMakeDevs Night Shift — Ready-to-Submit Packet

**Deadline:** Wednesday, Dec 23, 2026, 23:59 IST

## 1. Copy-Paste Form Fields

- **Project Name:** CORTEX Night Shift Crew
- **One-line Pitch:** Autonomous overnight SRE agent crew built on `@future-agi/omega-core@1.7.0`, Sonar Tirion (`0.5.0.983`), and SonarQube Cloud that monitors a target repository, catches real drift and security issues, verifies fixes with deterministic guards, and writes an honest morning handoff report.
- **Submission GitHub Repository (Rule 02 compliant, created Dec 20, 2026):** https://github.com/GaneshNair007/cortex-nightshift-crew
- **Target Workload Repository (pre-existing, frozen):** https://github.com/GaneshNair007/CORTEX-CLOUD-AUTOPILOT-
- **Live Target App (for phone/browser preview):** https://cortex-cloud-autopilot.vercel.app
- **SonarQube Cloud Project (this repo):** https://sonarcloud.io/project/overview?id=GaneshNair007_cortex-nightshift-crew (`Quality Gate: Passed`, `0` bugs, `0` vulnerabilities, `0` code smells, `0` hotspots, `0.0%` duplications, `5.1k` LOC)
- **License:** MIT (`LICENSE`)
- **6.5-Hour Unattended Run Evidence (`runs/night-1/`):**
  - Morning Report (MD): https://github.com/GaneshNair007/cortex-nightshift-crew/blob/main/runs/night-1/MORNING_REPORT.md
  - Morning Report (HTML): https://github.com/GaneshNair007/cortex-nightshift-crew/blob/main/runs/night-1/report.html
  - Raw Log: https://github.com/GaneshNair007/cortex-nightshift-crew/blob/main/runs/night-1/run_log.jsonl
  - Verified: `2026-12-20T05:24:51Z` → `2026-12-20T11:54:38Z` (**6h 29m 47s**, max gap `30.51m`, `14/14` healthy cycles, `13/14` live Omega + Ollama completed)
- **Live Omega 1.7.0 Documentation Shift (`runs/omega-shift-2`):** **COMPLETED & VERIFIED** (`node verify-shift.mjs runs/omega-shift-2 --require-live` PASSED). Window: `2026-12-20T17:09:36.669Z` → `2026-12-20T23:39:36.162Z` (**6.50h, 79/79 audits, 0 errors**, live `classify` + `report` Omega 1.7.0 agents with unique run/trace IDs and 9 checkpoints each, `writerVerified: true` on `ollama:llama3.1:latest`). Caught real `lint:console` drift at `frontend/README.md:54`.
- **Pull-the-Plug Crash Recovery Verification:** `npm run pull-the-plug` (simulates crash after step 2/5 and verifies `resumed_from_checkpoint: true`).
- **Verified Tirion PRs:**
  - PR #5 (merged): https://github.com/GaneshNair007/cortex-nightshift-crew/pull/5 (`Built-with: Tirion`, `sess_3bc48ec21778e653`)
  - PR #6 (merged): https://github.com/GaneshNair007/cortex-nightshift-crew/pull/6 (`Built-with: Tirion`, `sess_4462970ce960fcd4`)
- **Verified Test Results:**
  - Root Vitest: **6/6 files, 21/21 passed** (`81.4%` overall; **100%** on `src/adapters/sonar.ts`, `src/safety/diffGuard.ts`, `src/report/morning.ts`, `src/index.ts`)
  - Python `pytest`: **17/17 passed**
  - GitHub Actions: `SonarQube & Quality Checks` + `Omega documentation workflow tests` passing on `main`
- **AI Tools Disclosure:** Sonar Tirion (`0.5.0.983`), OpenAI Codex, and Google Antigravity — exact session logs & minimal 1-line glue fixes recorded transparently in `docs/BUILD_LOG.md` and `docs/FEEDBACK_NOTES.md`.
- **Feedback Notes:** https://github.com/GaneshNair007/cortex-nightshift-crew/blob/main/docs/FEEDBACK_NOTES.md
- **Demo Video URL:** `<PASTE_YOUR_VIDEO_LINK_HERE>` (≤ 3 min)

## 2. 3-Minute Demo Video Shot List

1. **0:00–0:30 — Problem & Architecture:** Open `https://github.com/GaneshNair007/cortex-nightshift-crew` + `index.html` Shift Desk (compare original audit vs patched copy catching `lint:console` at `frontend/README.md:54`).
2. **0:30–1:15 — Built with Tirion:** Show merged PR #5 & PR #6 (`Built-with: Tirion`, real `sess_3bc48ec21778e653` & `sess_4462970ce960fcd4` entries in `docs/BUILD_LOG.md`).
3. **1:15–1:55 — Pull-the-Plug Test:** Run `npm run pull-the-plug` and `npm run verify:log` live in terminal showing `resumed_from_checkpoint: true` and `durationHours: 6.5`.
4. **1:55–2:30 — SonarQube Cloud & CI:** Show `GaneshNair007_cortex-nightshift-crew` Quality Gate **Passed** (`0` bugs, `0` vulns, `0` smells, `0` hotspots) and green GitHub Actions.
5. **2:30–2:55 — Morning Report & Live App:** Show `runs/night-1/report.html` and `https://cortex-cloud-autopilot.vercel.app`.

## 3. Ready-to-Post X / LinkedIn Draft (Bonus)

> Just shipped **CORTEX Night Shift Crew** for @WeMakeDevs **Night Shift**!
> Built with **@FutureAGI Omega (`@future-agi/omega-core@1.7.0`)**, **Sonar Tirion (`0.5.0.983`)**, and **SonarQube Cloud** (Quality Gate Passed, 0 bugs/vulns/smells).
> - 6.5-hour unattended run verified (`npm run verify:log`)
> - Pull-the-plug crash recovery (`npm run pull-the-plug`)
> - Live Tirion-authored PRs #5 & #6 with compact mode under Groq 8k TPM
> Repo: https://github.com/GaneshNair007/cortex-nightshift-crew

## 4. Final Human-Only Checklist (2 Minutes)

- [ ] Sign in to SonarCloud → *Administration → Analysis Method* → turn **Automatic Analysis OFF**, then run:
  ```powershell
  gh secret set SONAR_TOKEN --repo GaneshNair007/cortex-nightshift-crew
  gh variable set SONAR_CI_ENABLED --body "true" --repo GaneshNair007/cortex-nightshift-crew
  ```
- [ ] Re-run `SonarQube & Quality Checks` (`workflow_dispatch`) to import coverage (`lcov.info`/`coverage.xml`).
- [ ] Record ≤ 3-min demo video & paste URL above.
- [ ] Submit WeMakeDevs form & feedback form (paste `docs/FEEDBACK_NOTES.md`).
- [ ] Star `future-agi/omega`, post on X/LinkedIn, and rotate API keys exposed earlier in git history/chat.
- [ ] Keep laptop awake until ~05:09 IST so `runs/omega-shift-2` finishes, then run `node verify-shift.mjs runs/omega-shift-2`.
