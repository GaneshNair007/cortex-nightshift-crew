# Restarting an interrupted documentation shift

On December 23, a live scheduler process was killed after five steps. A different process recovered the pending slot, kept the classifier trace and finished the verified report. The public frontend snapshot still referenced the missing lint:console command. No fix was applied.

## Run again from the repository root

Use Node 24 with Ollama serving llama3.1:latest and the public Cloud Autopilot checkout. The preparation command from PR #11 runs once per fresh checkout.

~~~sh
npm ci --prefix nightshift/omega --ignore-scripts
node scripts/prepare-recovery.mjs ../CORTEX-CLOUD-AUTOPILOT-/frontend
node --test nightshift/omega/src/recovery.test.mjs
node nightshift/omega/src/scheduler-recovery.mjs
~~~

For a shift you started yourself, use the same model, source, worker configuration and state directory after interruption.

~~~sh
node nightshift/omega/src/shift.mjs runs/public-source runs/overnight --resume
~~~

Use only a trusted, local state directory. The scheduler rejects ended shifts and inconsistent configuration. It reopens the original schedule and appends a recovery event. A slot completed before its audit was logged can be read from the saved result. A proposal interrupted before its result was saved needs manual review. Omega can repeat an unfinished tool call. This test does not establish exactly-once delivery of external actions.

The test uses a single scheduled audit with live Ollama, with Tirion disabled at runtime. Omega gives the resumed execution a new run ID. The harness checks the saved checkpoint ID and the timestamps, outputs and runtime identifiers of the five previously completed steps. Elapsed counters continue from the last logged value and exclude unrecorded time. The uninterrupted six-hour verifier intentionally does not certify a restarted shift.

## Development provenance

Tirion wrote a recovery draft via one successful tool call. The overall session failed. Its draft assumed the schedule was an array and failed with a TypeError against the real object. Codex adapted the parser, implemented slot selection and replay, integrated the scheduler, and wrote the tests. The original receipt below retains the failure status and original file digest. No successful Tirion session is claimed for this change.

## Tirion receipt

~~~json
{
  "provider": "groq",
  "model": "openai/gpt-oss-120b",
  "promptHash": "33fef34cfeaf4e10585111ca48012a58a3a49448a2b4b7745544d97d1fa02365",
  "job": "recovery",
  "file": "recovery.mjs",
  "started": "2026-12-23T16:55:32.395Z",
  "ended": "2026-12-23T16:55:55.162Z",
  "verified": false,
  "session": "sess_ecb9f72e2c2301db",
  "status": "failed",
  "tools": {
    "calls": 1,
    "successes": 1,
    "errors": 0,
    "denials": 0
  },
  "exit": 1,
  "digest": "e2e3617f09dad194f0b4a2ad98c510ac2ddde870cc5020bd8d4a1671e0a83548"
}
~~~

## Process interruption

~~~json
{
  "at": "2026-12-23T16:59:55.206Z",
  "pid": 29268,
  "signal": "SIGKILL",
  "originalRun": "workflow_run_6371145e-4525-400d-859c-a0e8ca455755",
  "checkpoint": "workflow_checkpoint_6c988310-3197-4096-9ccf-0eaaa4fbe904",
  "trace": "trace_91eab59c-8238-4202-a7e7-e29b15ec9ddd"
}
~~~

## Scheduler test result

~~~json
{
  "source": "Public frontend README and script names",
  "model": "ollama:llama3.1:latest",
  "tirion": false,
  "signal": "SIGKILL",
  "firstPid": 29268,
  "secondPid": 33572,
  "originalRun": "workflow_run_6371145e-4525-400d-859c-a0e8ca455755",
  "resumedRun": "workflow_run_15e90a74-c92f-4b12-be0e-1bf3048741a8",
  "completed": [
    "input",
    "collect",
    "compare",
    "classify",
    "policy"
  ],
  "reportTrace": "trace_00a95a6c-a7b4-45e3-ba51-7e2eb6f6a543",
  "checkpoint": "workflow_checkpoint_6c988310-3197-4096-9ccf-0eaaa4fbe904",
  "classifierTrace": "trace_91eab59c-8238-4202-a7e7-e29b15ec9ddd",
  "counts": {
    "collect.completed": 1,
    "compare.completed": 1,
    "triage.checked": 1,
    "report.verified": 1,
    "workflow.finished": 1
  },
  "status": "succeeded"
}
~~~

## Scheduler journal

~~~jsonl
{"elapsedMs":0,"at":"2026-12-23T16:59:54.465Z","kind":"start","interval":300000,"duration":0,"model":"ollama:llama3.1:latest","tirion":false}
{"elapsedMs":11,"at":"2026-12-23T17:00:04.262Z","kind":"recovery","slot":1798044900000,"previousRun":"workflow_run_6371145e-4525-400d-859c-a0e8ca455755","checkpoint":"workflow_checkpoint_6c988310-3197-4096-9ccf-0eaaa4fbe904","replay":false}
{"elapsedMs":1010,"at":"2026-12-23T17:00:05.262Z","kind":"audit","slot":"slot-1798044900000","agents":[{"role":"classify","run":"run_059b7a11-5f5a-4737-8091-4a5ae8c99bac","trace":"trace_91eab59c-8238-4202-a7e7-e29b15ec9ddd","status":"succeeded"},{"role":"report","run":"run_630aa257-8433-4b1c-9c5a-3dda74f76efa","trace":"trace_00a95a6c-a7b4-45e3-ba51-7e2eb6f6a543","status":"succeeded"}],"inputChanged":true,"decision":"REVIEW lint","fingerprint":"feee982de7e26f7acd2bbd5f311f450dcdf0f1c94a7251389df82851e6191823","writerVerified":true,"workflowRunId":"workflow_run_15e90a74-c92f-4b12-be0e-1bf3048741a8","documented":["build","build:static","dev","lint","lint:console","test:e2e"],"scripts":["build","build:static","clean","dev","lint","preview","start","test","test:e2e"],"unknown":["lint:console"],"locations":[{"name":"lint:console","line":54}],"checkpoints":9}
{"elapsedMs":1019,"at":"2026-12-23T17:00:05.270Z","kind":"end"}
~~~

## Workflow events

~~~jsonl
{"at":"2026-12-23T16:59:54.515Z","kind":"workflow.checkpointed","phase":"after_superstep","superstep":0,"completed":["input"],"next":["collect"]}
{"at":"2026-12-23T16:59:54.527Z","kind":"collect.completed","scripts":["build","build:static","clean","dev","lint","preview","start","test","test:e2e"],"documented":["build","build:static","dev","lint","lint:console","test:e2e"],"fingerprint":"feee982de7e26f7acd2bbd5f311f450dcdf0f1c94a7251389df82851e6191823"}
{"at":"2026-12-23T16:59:54.533Z","kind":"workflow.checkpointed","phase":"after_superstep","superstep":1,"completed":["input","collect"],"next":["compare"]}
{"at":"2026-12-23T16:59:54.536Z","kind":"compare.completed","unknown":["lint:console"]}
{"at":"2026-12-23T16:59:54.542Z","kind":"workflow.checkpointed","phase":"after_superstep","superstep":2,"completed":["input","collect","compare"],"next":["classify"]}
{"at":"2026-12-23T16:59:55.148Z","kind":"workflow.checkpointed","phase":"after_superstep","superstep":3,"completed":["input","collect","compare","classify"],"next":["policy"]}
{"at":"2026-12-23T16:59:55.150Z","kind":"triage.checked","decision":"REVIEW lint","provider":"ollama:llama3.1:latest"}
{"at":"2026-12-23T16:59:55.154Z","kind":"workflow.checkpointed","phase":"after_superstep","superstep":4,"completed":["input","collect","compare","classify","policy"],"next":["report"]}
{"at":"2026-12-23T17:00:05.225Z","kind":"workflow.checkpointed","phase":"after_superstep","superstep":5,"completed":["input","collect","compare","classify","policy","report"],"next":["verify"]}
{"at":"2026-12-23T17:00:05.231Z","kind":"report.verified"}
{"at":"2026-12-23T17:00:05.236Z","kind":"workflow.checkpointed","phase":"after_superstep","superstep":6,"completed":["input","collect","compare","classify","policy","report","verify"],"next":["final"]}
{"at":"2026-12-23T17:00:05.243Z","kind":"workflow.checkpointed","phase":"after_superstep","superstep":7,"completed":["input","collect","compare","classify","policy","report","verify","final"],"next":[]}
{"at":"2026-12-23T17:00:05.247Z","kind":"workflow.checkpointed","phase":"finished","superstep":7,"completed":["input","collect","compare","classify","policy","report","verify","final"],"next":[]}
{"at":"2026-12-23T17:00:05.252Z","kind":"workflow.finished","status":"succeeded"}
~~~
