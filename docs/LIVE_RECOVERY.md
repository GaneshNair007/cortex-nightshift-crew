# Live process recovery on December 23

This is a separate recovery drill with Omega 1.7.0 and local Ollama. It used the public frontend README and script names from [CORTEX Cloud Autopilot](https://github.com/GaneshNair007/CORTEX-CLOUD-AUTOPILOT-/tree/main/frontend). No source edits, Tirion calls or merges were performed in this drill.

1. Omega collected the inputs, found the missing lint:console command, classified it and recorded REVIEW lint.
2. The test waited for the policy checkpoint, then killed only its own child process (PID 24356). [Stop receipt](omega-live-stop.json)
3. PID 10444 invoked native resume. Omega created a new execution ID and retained the original checkpoint and classifier trace. The harness compared timestamps, outputs and runtime IDs for all five completed steps. [Recovery receipt](omega-live-recovery.json)
4. The report was verified. Collection, comparison, triage and report verification occurred once each. [Event log](omega-live-events.jsonl)

## Repeat from the repository root

Use Node 24, the Omega package dependencies, and a running Ollama server with llama3.1:latest. Run the preparation step once in a fresh checkout. It copies only the pinned README and npm script names and checks the fingerprint before writing.

~~~sh
npm ci --prefix nightshift/omega --ignore-scripts
node scripts/prepare-recovery.mjs ../CORTEX-CLOUD-AUTOPILOT-/frontend
node scripts/live-recovery.mjs
~~~

Every execution uses a new directory under runs. The local raw checkpoint contains runtime state and is excluded from Git. The evidence here contains the stop and recovery receipts plus the event stream. An earlier cold start timed out and an earlier check incorrectly expected both execution IDs to match. The harness now checks the saved checkpoint itself and each completed step. This tests docs-workflow.ts using live agents. It does not prove outer scheduler restart or exactly-once delivery of interrupted external actions.

The Codex test harness is separate from Tirion development sessions.

