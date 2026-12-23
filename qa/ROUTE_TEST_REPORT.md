# ROUTE_TEST_REPORT — Static Pages & External API Probes

| Route / Endpoint | Method / Mode | Result | Notes |
| --- | --- | --- | --- |
| `/index.html` | Local HTTP (Chromium) | **200 OK** | Renders live 6.5h shift (`6h 30m recorded / 6h target`, `79 audits`, `0 errors`, `ENDED`) |
| `/runs/night-1/report.html` | Local HTTP (Chromium) | **200 OK** | Renders 14 cycles, 14 healthy, 13 Omega completed, target gate `ERROR (6 open)`, 5 issues + `(+1 more open on SonarCloud)` |
| `index.html` → `runs/night-1/report.html` | In-page navigation | **PASS** | Header `Morning report` link navigates cleanly |
| `runs/night-1/report.html` → `../../index.html` | In-page navigation | **PASS** | Top nav `← Shift desk` link navigates cleanly back |
| `https://sonarcloud.io/api/qualitygates/project_status?projectKey=GaneshNair007_cortex-nightshift-crew` | Live HTTPS GET | **OK** | Crew repository quality gate is `OK` |
| `https://sonarcloud.io/api/qualitygates/project_status?projectKey=GaneshNair007_CORTEX-CLOUD-AUTOPILOT` | Live HTTPS GET | **ERROR** | Target workload repo quality gate is `ERROR` (expected, accurately labeled) |
| `https://sonarcloud.io/api/issues/search?componentKeys=GaneshNair007_CORTEX-CLOUD-AUTOPILOT&resolved=false&ps=1` | Live HTTPS GET | **6 open** | Matches `runs/night-1/report.html` regenerated via `npm run report:html` |

*Historical evidence files (`runs/omega-shift-2/shift.jsonl`, `docs/BUILD_LOG.md`, `docs/omega-live-*.json`) were NOT modified (`git diff` empty).*
