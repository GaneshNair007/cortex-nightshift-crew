# BROWSER_E2E_REPORT — Headless Chromium (Playwright)

- **Browser:** Chromium (`chromium-1243`, Playwright Python)
- **Viewports tested:** Desktop `1280×720`, Mobile `390×844`
- **Console errors:** `0`
- **Uncaught page errors:** `0`
- **Total assertions:** `25/25 PASS`
- **Raw results artifact:** [video_assets/evidence/e2e_results.json](../video_assets/evidence/e2e_results.json)
- **Walkthrough video:** [video_assets/evidence/e2e_shift_desk_walkthrough.webm](../video_assets/evidence/e2e_shift_desk_walkthrough.webm) (`796,521` bytes)

## Summary of Executed Checks

1. Default load of `index.html` renders `6h 30m recorded / 6h target`, `79 audits · 0 errors · 9 checkpoints in latest audit`, `ENDED`, `Writer ollama:llama3.1:latest · Tirion off`.
2. Header `Source & checks ↗` link targets `https://github.com/GaneshNair007/cortex-nightshift-crew/actions` with `target="_blank"` and `rel="noopener noreferrer"`.
3. `Available scripts` expands cleanly; `#filter` set to `Missing only` shows only `npm run lint:console`.
4. Clicking `#after` (`Check patched copy`) collapses `Available scripts` (`open=false`), sets review queue to `No missing scripts`, and shows `workflowRunId: workflow_run_20868f4a-9316-42f7-b267-25368c3487ec` open in `Execution history`.
5. Clicking `#reset` (`Original audit`) restores `0h 0m recorded / 6h target`.
6. Clicking `#save` downloads `morning-report-original-audit.txt` with labeled lines (`Snapshot:`, `Last event:`, `Duration:`, `Status:`, `Runtime:`, `Totals:`, `Review queue:`, `Recommended action:`, `Latest workflowRunId:`).
7. `#open` has `accept=".jsonl,.ndjson,application/json"`; invalid file triggers `#error` alert without clearing previous snapshot; valid `runs/omega-shift-2/shift.jsonl` imports as `IMPORTED SHIFT` with `79 audits`.
8. Header `Morning report` link loads `runs/night-1/report.html` showing `CORTEX-CLOUD-AUTOPILOT`, `(+1 more open on SonarCloud`, and all 4 nav links; `← Shift desk` returns to `index.html`.
9. Mobile viewport `390×844` has `scrollWidth <= clientWidth` (no horizontal overflow).

## Captured Screenshots

- `video_assets/real_captures/01_shift_desk_live_6h30m.png`
- `video_assets/real_captures/02_shift_desk_filtered_missing.png`
- `video_assets/real_captures/03_shift_desk_patched_copy.png`
- `video_assets/real_captures/04_morning_report.png`
- `video_assets/real_captures/05_shift_desk_mobile.png`
