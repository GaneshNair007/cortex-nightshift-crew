# EVIDENCE — Phase 0 Baseline (2026-12-20, ~02:43 IST)

All numbers below come directly from live API queries and local commands executed during Phase 0.

## 1. SonarQube Cloud Status (Live API)

### SELF: `GaneshNair007_cortex-nightshift-crew`
- Dashboard: `https://sonarcloud.io/project/overview?id=GaneshNair007_cortex-nightshift-crew`
- Analysis mode: Automatic Analysis (to be switched to CI-based analysis in Phase 1 / TC-0 for `coverage/lcov.info` import)
- Quality Gate: **`OK`**
- Open issues: **`0`**

### TARGET: `GaneshNair007_CORTEX-CLOUD-AUTOPILOT`
- Dashboard: `https://sonarcloud.io/project/overview?id=GaneshNair007_CORTEX-CLOUD-AUTOPILOT`
- Quality Gate: **`ERROR`**
- Open issues: **`6`** (all `MAJOR / VULNERABILITY`)
- By rule:
  - `pythonsecurity:S6350`: 1 (`backend/nightshift/omega_bridge.py:95` — duplicated legacy Night Shift layer)
  - `pythonsecurity:S8705`: 1 (`backend/llm/benchmark.py:68`)
  - `docker:S8541`: 2 (`backend/Dockerfile:12`, `backend/Dockerfile:13`)
  - `docker:S8544`: 2 (`backend/Dockerfile:12`, `backend/Dockerfile:13`)

### Phase 0 Backlog Conclusion (Part 5.2)
Because the target's SonarQube backlog has **6 open issues** (below the 20-candidate target) and **all 6 are `VULNERABILITY`** (not `CODE_SMELL`), **Lane B (dependency audit: `pip-audit`, `npm audit`, outdated packages)** should be enabled alongside the target's SonarQube findings once Phase 1 starts.

## 2. Environment Baseline
- OS: Windows (WSL2 **not installed** — `wsl.exe --install` needed by owner + reboot)
- Node.js: `v24.15.0`
- Python: `3.12.10`
- GitHub CLI: `gh version 2.102.0`
- Tirion: `0.5.0.983` installed (`C:\Users\Ganesh Nair\AppData\Local\Programs\tirion\tirion.exe`); verified live headless run on Ollama `llama3.1:latest` (`sess_dc81f73a873f3e18`, `$0.00`).
- Omega: `@future-agi/omega` CLI installed globally; npm packages `@future-agi/omega-core`, `-sdk`, `-memory` verified published at `1.7.0`.

## 3. Target Repo Test Baseline
- Full suite (`backend/tests`) ran earlier in this session: **181 passed, 1 failed** (`test_real_chroma_migration_and_learn_loop`, local `torch`/`torchvision` mismatch: `operator torchvision::nms does not exist`), **7 deprecation warnings**, `88.27s`.
- Fast subset recommended for `targets/cortex.yaml`: `pytest backend/tests/test_security_invariants.py backend/tests/test_twin_and_topology.py backend/tests/test_pipeline.py` (under 15s, no `torch`/`chromadb`).
