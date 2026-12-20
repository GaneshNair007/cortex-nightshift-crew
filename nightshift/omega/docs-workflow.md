# Documentation drift workflow

This additive Omega workflow compares the `npm run` commands in a README with the scripts in its package manifest. A collector hands its snapshot to a comparison step, and a writer summarizes the result. The output lists documented scripts that do not exist.

Install the repository's `nightshift/omega` dependencies, then run from that directory with Node 22.18 or later.

```text
node --import tsx --test test/docs-workflow.test.ts
node --import tsx src/docs-workflow.ts --demo <empty-demo-directory>
node --import tsx src/docs-workflow.ts --tick <separate-state-directory> <project-directory>
```

The demo launches and stops only its own child process, then resumes its Omega checkpoint. It writes timestamped events and `pull-the-plug-evidence.json` in the demo directory. A scripted writer is used by default. Set `DOCS_OMEGA_MODEL` to a configured Omega model specification to use a live model with `--run`, `--resume` or `--tick`. A live model can incur costs. The demo always uses the scripted writer.

Run `--tick` periodically from a single scheduler. It records a pending slot before starting and resumes it after interruption. Concurrent schedulers are unsupported. The workflow uses a 30-minute slot. It records results and checkpoints under the separate state directory.

Omega can repeat the interrupted step on resume. The steps here read local files and produce local records. Do not use this example for non-idempotent external actions without a durable tool journal or equivalent handling. The fixture demo does not establish six hours of autonomous operation or a live model run.

The writer’s summary is checked against the detected script names before the workflow succeeds. A live local-model trial and the earlier incorrect summary are recorded in `evidence/live-model-evidence.json`. This check is intentionally limited to the documentation comparison.

## Tirion documentation proposals

The optional worker copies the source README and package manifest to a temporary workspace, asks Tirion to update the README, and checks that documented scripts exist. It rejects no-op edits and manifest changes. It writes a proposal and a result record to an empty output directory. Review the proposal before applying it to a branch. The worker does not merge or open a PR.

Set `TIRION_BIN`, `TIRION_PROFILE` and `TIRION_MODEL` to your installed CLI and configured model. Then run `node --import tsx src/tirion-docs-worker.ts <source-directory> <empty-output-directory>`. The tests use a local stand-in executable, so a passing test does not demonstrate a live Tirion session.

Set `DOCS_ENABLE_TIRION=1` along with the Tirion variables to have the Omega workflow hand detected drift to the worker during `--run`, `--resume` or `--tick`. Keep the same settings when resuming. The workflow saves the proposed README for review and stops if verification fails. It does not open or merge a pull request.
