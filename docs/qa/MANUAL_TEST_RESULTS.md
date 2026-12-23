# MANUAL_TEST_RESULTS — Independent Browser QA

**Tester:** Browser Subagent `c591a4bb` (host-verified origin `http://127.0.0.1:4173`)  
**Commit Tested:** `08da900` | **Console / Network Errors:** `0` JS errors, `0` HTTP 4xx/5xx

- **Initial Load (`index.html`, `1280×800`):** `Cortex / Shift desk`, `0h 0m recorded / 6h target`, `PARTIAL LOG`, `1 audits · 0 errors · 7 checkpoints`, `Writer scripted · Tirion off`, missing `npm run lint:console` (`README.md L54`), 1 wave bar (`60%`).
- **Filter `#filter`:** Switched `All scripts` (6 rows) → `Missing only` (1 row: `npm run lint:console`) → back to `All scripts` (6 rows). **PASS.**
- **Expandable details:** `Available scripts` revealed 9 scripts; `Execution history` revealed `workflow_run_a270f7a1-2ed6-415f-bc46-e92095480ee0`. **PASS.**
- **Snapshot toggles:** `#after` switched cleanly to `PATCHED COPY / ISOLATED AUDIT` (`ENDED`, 5 matched, 0 missing, `100%` bar); `#reset` restored original state. Note: `Available scripts` remained open while `Execution history` re-collapsed. **PASS (Minor state inconsistency).**
- **Downloads:** `#save` downloaded `morning-report.txt` (397B); `Download evidence ↓` downloaded `recovery.json` (393B, valid JSON with `SIGKILL` & `counts: collect=1, compare=1`). **PASS.**
- **Error path (`#open`):** Uploading invalid JSONL displayed `[role="alert"]`: `"Unable to read that shift log. The previous snapshot is still displayed."` Previous metrics preserved. **PASS.**
- **Morning Report (`runs/night-1/report.html`):** Rendered `"Good morning, developer."`, `14` Cycles / `14` Healthy / `13` Omega Completed / `ERROR (6 open)`, 1 honest error (`Cycle NS-c5ac51a506: omega=error`), 5 `Needs You` items (omits 6th without note). Zero links/buttons. **PASS (UX defects logged).**
- **Reload persistence:** Reloading `index.html` resets all client state cleanly to defaults. **PASS.**
