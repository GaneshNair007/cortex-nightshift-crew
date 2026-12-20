# Cortex Shift Desk

Open index.html in a browser. Compare Original audit with Check patched copy. Open shift.jsonl loads another local run. The site reads snapshots and never uploads files. It displays the last successful audit, even if a later attempt failed.

## Actual maintenance case

Cloud Autopilot at 33dd96169612a355dbd2734460b66913f3b29e61 documents npm run lint:console in frontend/README.md line 54. Its frontend/package.json already routes lint to tsc --noEmit -p tsconfig.console.json. The TypeScript command passed. The original audit found one missing script among six. Applying the one-line deletion to an isolated copy left five valid script names and zero missing. The target checkout remains unchanged.

Run git apply --check PATH_TO/frontend.patch from the Cloud Autopilot root to review applicability. Only apply it in a review branch. This is a Codex patch.

## Reproduce from the Night Shift repository root

Use Node 24 and a local checkout of Cloud Autopilot. The runs directory must exist. Choose a fresh output directory for every new shift.

    npm ci --prefix nightshift/omega
    node nightshift/omega/src/shift.mjs ../CORTEX-CLOUD-AUTOPILOT-/frontend runs/smoke --once
    node nightshift/omega/src/docs-workflow.ts --demo runs/recovery
    node nightshift/omega/src/shift.mjs ../CORTEX-CLOUD-AUTOPILOT-/frontend runs/overnight
    node verify-shift.mjs runs/overnight

The scheduler reads README.md and package.json every five minutes for 6h30. Keep the machine awake. Retain shift.jsonl, MORNING_REPORT.md and the slot directories. Review checkpoints for private data before publishing. The verifier checks the time span, event sequence, unique workflow IDs, comparisons and checkpoint counts. It cannot prove nobody intervened. A stopped scheduler is a partial shift. The recovery command separately kills its own fixture process and resumes from an Omega checkpoint. An interrupted tool may execute again.

## Attribution and limits

Codex authored this dashboard, shift entry point, verifier and proposed patch. The existing workflow comes from PR 3. Prior project work includes Antigravity. The sample uses Omega 1.7.0 with a scripted writer and no Tirion worker. partial.jsonl is an excerpt. after.jsonl is a separate one-shot audit. recovery.json comes from an isolated kill and restart. None establishes six hours of autonomous AI work.

For a live trial set DOCS_OMEGA_MODEL to a configured provider model. Enable DOCS_ENABLE_TIRION=1 only with a tested TIRION_BIN, TIRION_PROFILE and TIRION_MODEL. Test with --once first. A worker may run on each drift event and incur costs. Review proposals manually. This command never pushes or merges them. Verify the actual Tirion build history, CI and SonarQube gate separately before submission.
