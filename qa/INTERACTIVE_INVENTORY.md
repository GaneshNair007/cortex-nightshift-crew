# INTERACTIVE_INVENTORY — `cortex-nightshift-crew`

Verified against local Chromium (Playwright) serving `cortex-nightshift-crew` at `http://127.0.0.1:55428`.

| Page | Element / Selector | Type | Behavior | Status |
| --- | --- | --- | --- | --- |
| `index.html` | `header a[href="runs/night-1/report.html"]` (`Morning report`) | Link | Navigates to `runs/night-1/report.html` | PASS |
| `index.html` | `header a[href=".../actions"]` (`Source & checks ↗`) | External Link | Opens GitHub Actions tab with `target="_blank" rel="noopener noreferrer"` | PASS |
| `index.html` | `#save` (`Export report ↓`) | Button | Downloads labeled `morning-report-<slug>.txt` snapshot summary | PASS |
| `index.html` | `#open` (`Open shift.jsonl`) | File Input | Accepts `.jsonl,.ndjson,application/json`, validates JSON/schema, shows `#error` on invalid file | PASS |
| `index.html` | `#filter` (`All scripts` / `Missing only`) | Select | Filters `#list` between all documented scripts and missing scripts only | PASS |
| `index.html` | `#scripts-details` (`Available scripts`) | `<details>` | Toggles full `package.json` script list; auto-resets collapsed on snapshot switch | PASS |
| `index.html` | `#log details` (`Execution history`) | `<details>` list | Newest entry auto-opens displaying `workflowRunId: <id>` | PASS |
| `index.html` | `Download evidence ↓` | Data-URI Link | Downloads `recovery.json` isolated SIGKILL fixture | PASS |
| `index.html` | `#live` (`Live 6.5h shift`) | Button | Loads embedded 81-row `runs/omega-shift-2/shift.jsonl` (79 audits, default) | PASS |
| `index.html` | `#reset` (`Original audit`) | Button | Loads 1-audit first snapshot (`0h 0m recorded / 6h target`) | PASS |
| `index.html` | `#after` (`Check patched copy`) | Button | Loads isolated patched audit (`0 missing`, `workflow_run_20868f4a...`) | PASS |
| `runs/night-1/report.html` | `nav a[href="../../index.html"]` (`← Shift desk`) | Link | Navigates back to `index.html` | PASS |
| `runs/night-1/report.html` | `nav a` (`GitHub repo ↗`) | External Link | Opens repo root with `target="_blank" rel="noopener noreferrer"` | PASS |
| `runs/night-1/report.html` | `nav a` (`Target SonarCloud ↗`) | External Link | Opens `GaneshNair007_CORTEX-CLOUD-AUTOPILOT` SonarCloud overview | PASS |
| `runs/night-1/report.html` | `nav a` (`Crew SonarCloud ↗`) | External Link | Opens `GaneshNair007_cortex-nightshift-crew` SonarCloud overview | PASS |
