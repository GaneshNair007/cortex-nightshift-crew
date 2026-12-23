# TEST_INVENTORY — CORTEX Night Shift Crew

**Environment:** `http://127.0.0.1:4173` (`python -m http.server 4173`) | **Commit:** `08da900` | **Date:** 2026-12-23 IST

| ID | Page | Element | Expected Action | Test Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| UI-01 | `index.html` | `Source & checks ↗` link | Opens live repo/PR checks | FAIL (Stale URL) | Points to closed draft `.../pull/3`, no `target="_blank"` (`QA-BUG-001`) |
| UI-02 | `index.html` | `Export report ↓` (`#save`) | Downloads text summary | PASS (Minor UX issue) | Downloads `morning-report.txt` (397B, 9 unlabeled lines) |
| UI-03 | `index.html` | `Open shift.jsonl` (`#open`) | Loads JSONL file / rejects invalid | PASS (Missing `accept`) | Invalid JSONL triggers `[role="alert"]` cleanly; preserves prior snapshot |
| UI-04 | `index.html` | `Filter scripts` (`#filter`) | Filters `All scripts` / `Missing only` | PASS | Shows 1 missing row vs 6 total rows accurately |
| UI-05 | `index.html` | `Available scripts` `<details>` | Expands available npm scripts | PASS | Shows 9 scripts (`build`..`test:e2e`) |
| UI-06 | `index.html` | `Execution history` `<details>` | Expands `workflowRunId` | PASS | Shows `workflow_run_a270f7a1-2ed6-415f-bc46-e92095480ee0` |
| UI-07 | `index.html` | `Download evidence ↓` | Downloads `recovery.json` | PASS | `data:application/json` download (393B), valid JSON |
| UI-08 | `index.html` | `Check patched copy` (`#after`) | Displays post-patch audit | PASS (Minor defect) | Updates to 5 matched / 0 missing (`ENDED`), `100%` wave bar |
| UI-09 | `index.html` | `Original audit` (`#reset`) | Reverts to pre-patch audit | PASS | Restores 6 scripts, 1 missing (`PARTIAL LOG`) |
| UI-10 | `report.html` | Page layout & metric cards | Displays handover metrics | PASS (Ambiguous label) | `14 / 14 / 13 / ERROR (6 open)` — repo not labeled (`QA-BUG-003`) |
| UI-11 | `report.html` | Navigation links / buttons | Links back to Shift Desk/Sonar | NOT IMPLEMENTED | `0` links, `0` buttons (`QA-BUG-004`) |
| UI-12 | Both | Mobile viewport (`390×844`) | Zero horizontal overflow | PASS | Verified both pages (`body` `375.2px`, zero horizontal scroll) |
| UI-13 | `index.html` | Start/Stop shift, Repo config | Trigger live shift from UI | NOT IMPLEMENTED | Static read-only snapshot viewer (documented honestly in footer) |
