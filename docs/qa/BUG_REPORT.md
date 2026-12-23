# BUG_REPORT — Independent QA Defects

*No production code was silently modified during this QA pass (per Part 18 Rule #20).*

| ID | Severity | Page | Summary | Steps / Evidence | Retest Status |
| --- | --- | --- | --- | --- | --- |
| `QA-BUG-001` | **P2 — Major** | `index.html` | `Source & checks ↗` links to closed draft PR #3 | Inspect/click header link → `https://github.com/GaneshNair007/cortex-nightshift-crew/pull/3`, no `target="_blank"`. Fix: link to repo root or Actions tab with `target="_blank" rel="noreferrer"`. | OPEN |
| `QA-BUG-002` | **P2 — Major** | `index.html` | Default snapshot shows `0h 0m recorded / 6h target` (1 scripted audit) | Load `index.html` → judges must manually upload `runs/omega-shift-2/shift.jsonl` to see the 6.50h live shift. Fix: embed/load a switcher button for `runs/omega-shift-2/shift.jsonl`. | OPEN |
| `QA-BUG-003` | **P3 — Moderate** | `report.html` | `SonarQube Gate: ERROR (6 open)` omits target repo name & drops 6th issue | Open `runs/night-1/report.html` → shows `ERROR (6 open)` (belongs to target `CORTEX-CLOUD-AUTOPILOT-`, not crew repo `GATE=OK`) and lists only 5 items without `(+1 more)`. | OPEN |
| `QA-BUG-004` | **P3 — Moderate** | `report.html` | Zero navigation links/buttons | No link back to `index.html`, GitHub PRs, or SonarCloud dashboard. | OPEN |
| `QA-BUG-005` | **P3 — Moderate** | `index.html` | Patched copy `<details>` in `#log` rendered without `<code>` run ID | Click `Check patched copy` → expand `Execution history` (`4:59:05 PM · 0 missing · 7 checkpoints`) → no visible `<code>` child in browser inspection. | OPEN |
| `QA-BUG-006` | **P3 — Moderate** | `index.html` | Inconsistent `<details>` state on snapshot toggle | Expand `Available scripts` & `Execution history` → click `#after` → `#reset`: `Available scripts` stays open, `Execution history` collapses. | OPEN |
| `QA-BUG-007` | **P4 — Minor** | `index.html` | `#open` file input lacks `accept` attr & export filename is hardcoded | `<input type="file" id="open">` allows any extension; `#save` always downloads `morning-report.txt` with unlabeled lines. | OPEN |
