# Tirion Night Shift Rules — CORTEX Cloud Autopilot

These rules govern **Tirion** (Sonar's coding agent) when performing autonomous
overnight maintenance on this repository.

## Scope of Overnight Chores
1. Triage failing or flaky tests in `backend/tests/` and `frontend/tests/`.
2. Detect dependency drift, unused code, and code-quality issues flagged by SonarQube.
3. Keep `docs/` and `NIGHTSHIFT.md` aligned with actual implemented routes and behavior.
4. Propose targeted, minimal diffs — never rewrite unrelated modules.

## Hard Safety Invariants
- **Never commit secrets.** Run `python -m backend.scripts.scan_secrets` after changes.
- **Never bypass CORTEX authorization.** All mutations must go through `CortexExecutionGateway`.
- **Never disable or weaken policy checks, auth tokens, or SonarQube quality gates.**
- **Do not fabricate metrics or claim unexecuted tests/scans passed.**
- Keep all edits covered by unit tests (`pytest backend/tests`).

## Morning Handoff Checklist
- Every overnight change cites the exact test command and result.
- Open SonarQube issues or failed checks are listed clearly in `nightshift/reports/MORNING_REPORT.md`.
