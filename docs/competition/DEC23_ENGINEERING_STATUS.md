# CORTEX: reliability and remediation transfer — December 23, 2026

Merged into `main` via [PR #13](https://github.com/GaneshNair007/cortex-nightshift-crew/pull/13) (`da3b66e`), followed by [PR #14](https://github.com/GaneshNair007/cortex-nightshift-crew/pull/14) (`handoff.mjs` and `ledger.mjs`), [PR #15](https://github.com/GaneshNair007/cortex-nightshift-crew/pull/15) (live Workers deployment alignment), and verified green `main` at `5b786f7`. No historical execution artifacts are modified.

## Delivered in this review branch

- Persistent, repository-scoped Sonar issue memory and a fail-closed corruption policy.
- Atomic finding claims and crash-state handling before external fixer/PR operations.
- Opt-in Python Omega → Sonar issue → Tirion remediation handoff, with explicit local target checkout and Sonar project.
- Isolated Git worktree proposals, diff/path/symlink guards, bounded subprocesses and file-scoped staging.
- Native Tirion result/session evidence checks rather than accepting a successful exit code alone.
- Clean-room target-file secret scanning executed through the trusted CORTEX package.
- Exact-revision SonarQube gate verification: completed CE task, analysis ID, matching Git commit SHA and passing gate.
- Distinct morning-report counts for proposals, holds, local tests and truly verified fixes.
- Regression fixtures registered under backend/tests; CI now uses `pytest backend/tests/` instead of only one file.
- Existing upstream Omega scheduler and its live recovery tests are **retained** instead of replaced by an older fork implementation.
- Additional event deduplication and uncertain Tirion attempt intent in the Omega documentation workflow.
- Reworked project README and visual hero, with source links and attribution adjusted for the original repository.

## Preserved, not replaced

The upstream main branch gained independent newer work after the collaborator fork: `nightshift/omega/src/recovery.mjs`, `src/scheduler-recovery.mjs`, live recovery receipts, additional QA tests, browser QA, video evidence and Shift Desk improvements. These are retained. The fork's older scheduler, index.html and root CLI snapshots were **not** blindly copied over those changes.

## Test / submission claims

Previously reported collaborator tests were isolated Python module fixtures (29 passing) and dependency-free Omega scheduler fixtures (4 passing); these do **not** validate this integrated upstream PR. Upstream's historical scheduler interruption receipt demonstrates its own live recovery scenario with Tirion disabled. The transfer branch still needs a complete CI run, actual Tirion session, and SonarQube scan on this exact revision.

The original Ganesh project SonarQube key must remain `GaneshNair007_cortex-nightshift-crew`. Never replace it with the collaborator fork key, weaken the quality gate, auto-merge an unverified patch, overwrite prior logs or claim a six-hour unbroken run based on a fixture.

## Run against this transfer branch

```sh
python -m pip install --require-hashes --only-binary=:all: -r requirements-ci.txt
python -m pytest backend/tests/ -v
python -m backend.scripts.scan_secrets
npm ci --ignore-scripts
npm run typecheck
npm run build
npm run test:coverage
cd nightshift/omega
npm ci --ignore-scripts
npm run typecheck
npm test
node --test src/recovery.test.mjs
npm run coverage
```

Do not merge until checks genuinely pass and collaborators review the safety boundaries. All transferred additions were authored with GPT-6; previous Tirion, Codex and Antigravity work retains original attribution.
