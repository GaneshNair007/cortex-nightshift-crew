# USABILITY_AUDIT

- **First-time comprehension (`index.html`):** Clean dark aesthetic and readable monospace layout, **but** defaults to a 1-audit snapshot (`0h 0m recorded / 6h target`), which makes first-time visitors assume no overnight shift ran unless they manually upload `runs/omega-shift-2/shift.jsonl`.
- **Navigation & clarity:** `Source & checks ↗` points to closed PR #3 in the same tab. `report.html` is a dead-end with zero links back to `index.html` or SonarCloud.
- **Ambiguous labels:** `report.html` shows `SonarQube Gate: ERROR (6 open)` (referring to the **target repo** `CORTEX-CLOUD-AUTOPILOT-`), which looks alarming next to the crew repo's green `GATE=OK` without naming which repository it describes. Also lists 5 of 6 issues with no "+1 more" note.
- **Recovery card jargon:** `"Collection: 1 completion"`, `"Comparison: 1 completion"`, and `"old-command"` differ from the main dashboard's `npm run lint:console` audit without explanation.
- **Positive highlights:** Clear empty/error alert on invalid JSONL (`[role="alert"]`), instant client-side filtering, clean `"Good morning, developer."` visual hierarchy in `report.html`, and zero misleading live-animation fakery.
