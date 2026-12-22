# Technical Evidence Index

- **6.5h Live Omega 1.7.0 Shift (`runs/omega-shift-2/`):** 79/79 audits, 0 errors, `6.50h` (`verify-shift.mjs --require-live` PASS; receipts in PR #9 `f45e085`).
- **6.5h Python Runner Shift (`runs/night-1/`):** 14/14 healthy cycles, 13/14 live Omega + Ollama (`npm run verify:log` PASS).
- **Tirion-Authored PRs:** [PR #5](https://github.com/GaneshNair007/cortex-nightshift-crew/pull/5) (`bd39805`), [PR #6](https://github.com/GaneshNair007/cortex-nightshift-crew/pull/6) (`409b0ed`).
- **CI & SonarQube Cloud:** Run `51127921966` (`85c2f1e`): **`GATE=OK`, `79.6%` coverage, `0` bugs/vulns/smells/hotspots, `0.0%` duplications, `3,617` ncloc**.
- **Security Scan:** `python -m backend.scripts.scan_secrets` — `0 findings across 88 file(s)`.
- **Crash Recovery:** `npm run pull-the-plug` (`resumed_from_checkpoint: true`) + `nightshift/omega/src/pull-the-plug.mjs`.
- **Controlled E2E Self-Healing Cycle:** `python scripts/e2e_cycle.py` (risk gating, retry feedback, Cycle 2 dedup).
