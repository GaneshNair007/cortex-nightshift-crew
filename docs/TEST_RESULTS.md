# TEST_RESULTS — CORTEX Night Shift Crew

**Recorded:** 2026-12-22 23:24 IST | **Branch:** `main`

| Command | Result | Key Metrics / Output |
| --- | --- | --- |
| `npm run typecheck` | PASS | `tsc --noEmit` exited `0` |
| `npm run build` | PASS | `tsc` exited `0` |
| `npm run test:coverage` (Vitest) | PASS | **6/6 files, 28/28 passed** (`81.7%` stmts; **100%** `sonar.ts`, `diffGuard.ts`, `morning.ts` stmts, `index.ts`) |
| `npm run coverage:runtime` | PASS | **15/15 passed**, **`95.55%` line coverage** |
| `npm run report:html` | PASS | Regenerated `runs/night-1/report.html` (`14 cycles`, live target Sonar status) |
| `python -m pytest backend/tests/test_nightshift.py -v` | PASS | **21/21 passed** (`18.74s`) |
| `python scripts/e2e_cycle.py` | PASS | Controlled fixture (clearly labeled): Cycle 1 `verified=2, deferred=1, blocked=1`, `tirion_calls=3` (self-healing retry fed exact failure back); Cycle 2 `4/4 skipped_already_handled`, `tirion_calls=0` |
| `npm run pull-the-plug` | PASS | `NS-plugtest01`, `resumed_from_checkpoint: true` |
| `node verify-shift.mjs runs/omega-shift-2 --require-live` | PASS | `79 audits, 0 errors, 6.4999h`, `writer: ollama:llama3.1:latest` |
| `python -m backend.scripts.scan_secrets` | PASS | `0 findings across 88 file(s)` |
| GitHub Actions `SonarQube & Quality Checks` (`51127921966` on `85c2f1e`) | PASS | **`GATE=OK`, `coverage=79.6%`, `0` bugs, `0` vulns, `0` smells, `0` hotspots, `0.0%` duplications, `3,617` ncloc** |
