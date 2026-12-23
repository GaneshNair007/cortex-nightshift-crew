# EASY_MEDIUM_HARD_SCENARIOS

| Level | Scenario | Execution Mode | Status | Evidence |
| --- | --- | --- | --- | --- |
| **Easy (L1)** | Invalid doc command (`npm run lint:console` vs `npm run lint`) | Live Omega 1.7.0 (`runs/omega-shift-2/`) + Controlled E2E (`scripts/e2e_cycle.py`) | **PASS** (detection live; patch fix controlled fixture) | Caught at `frontend/README.md:54` across 79/79 live audits |
| **Easy (L1)** | Duplicate finding deduplication | Controlled E2E (`scripts/e2e_cycle.py`) | **PASS** | Cycle 2 returned `4/4 skipped_already_handled`, `tirion_calls_cycle_2: 0` |
| **Medium (L2)** | Unit test authoring & assertion reasoning | Live Tirion `0.5.0.983` on Groq (`PR #5`, `PR #6`) | **PASS (with 1-line glue)** | `sess_3bc48ec21778e653` & `sess_4462970ce960fcd4`; both merged green |
| **Medium (L2)** | Bug fix + self-healing retry loop | Controlled E2E (`scripts/e2e_cycle.py`) | **PASS (fixture)** | Attempt 1 failed verifier; exact error fed to Attempt 2; `verified=2` |
| **Hard (L3)** | Multi-file autonomous bug fix on live repo | Not executed unattended | **NOT VERIFIED** | Requires live multi-file Tirion run without Groq 8k TPM cap |
| **Hard (L3)** | High/Critical risk gating (`CI` & `policies.py`) | Controlled E2E (`scripts/e2e_cycle.py`) + `pytest` | **PASS** | `HIGH` → `deferred_needs_approval`; `CRITICAL` → `blocked_critical_risk` |
