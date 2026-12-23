# BUTTON_AND_INTERACTION_AUDIT

| Control | Count | Tested | Passed | Failed / Defective | Blocked / N/A |
| --- | ---: | ---: | ---: | ---: | ---: |
| Links (`<a>`) | 2 (`index.html`) | 2 | 1 | 1 (`Source & checks ↗` → closed PR #3) | 0 |
| Buttons (`<button>`) | 3 (`index.html`) | 3 | 3 | 0 | 0 |
| Dropdowns (`<select>`) | 1 (`#filter`) | 1 | 1 | 0 | 0 |
| File inputs (`<input type="file">`) | 1 (`#open`) | 1 | 1 | 0 (minor: no `accept` attr) | 0 |
| Disclosures (`<details>`) | 2 (`index.html`) | 2 | 2 | 0 | 0 |
| Controls on `report.html` | 0 | 0 | 0 | 0 | N/A (zero controls) |
| **Shift/Repo/Agent live controls** | **0** | **0** | **0** | **0** | **NOT IMPLEMENTED** |

**Summary:** 10/10 visible controls on `index.html` respond without JS errors; 1 stale link defect (`QA-BUG-001`). Live shift initiation/configuration is CLI-only (`shift.mjs` / `runner.py`), not in the static Shift Desk UI.
