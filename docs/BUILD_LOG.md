# BUILD_LOG — CORTEX Night Shift Crew

Tracks every Tirion task card delegation, session reference, resulting commit SHA, and any glue edits by Antigravity per Part 1 (Rule R1) of `docs/MASTER_PROMPT.md`.

## Phase 0 — Environment & Baseline (2026-12-20, IST)

| Time (IST) | Tool / Actor | Action / Finding | Result |
| --- | --- | --- | --- |
| 02:42 | Antigravity | Checked WSL2 (`wsl -l -v`) | **Not installed** — requires human admin run of `wsl.exe --install` + reboot (Part 6.9). |
| 02:42 | Antigravity | Checked local runtimes | Node `v24.15.0`, Python `3.12.10`, `gh 2.102.0`. |
| 02:42 | Antigravity | Removed stale dev `runs/traces.jsonl` and updated `.gitignore` (`runs/dev/`, `.nightshift/`, `state/`). | Done locally; not yet pushed. |
| 02:19 | Antigravity (earlier Phase 0 verification) | Verified `tirion.exe 0.5.0.983` flags via `tirion.exe --help` | Supports `--prompt`, `--build-provider-profile`, `--build-base-model`, `mcp add`, `auth set`. Live headless test on Ollama `llama3.1:latest` completed (`session sess_dc81f73a873f3e18`, 10,203 input / 95 output tokens, `$0.00`). |

## Tirion Task Card Delegations

*(Phase 1 begins after owner confirmation.)*

| Date (IST) | Card | Tirion Session / Command | Commit SHA | Notes / What Tirion Got Wrong |
| --- | --- | --- | --- | --- |
| 2026-12-20 14:29 | TC-0 | `tirion.exe --build-provider-profile ollama --build-base-model llama3.1:latest --prompt "..."` (`sess_efbba65d629d9b77`) | `1d6baf5` | Attempted via Tirion first (`$0.00`, 1m 41s). `llama3.1:latest` printed `{"name": "write_file", ...}` as plain text with `no tool calls`. Documented in `FEEDBACK_NOTES.md`; minimal TC-0 bootstrap labelled `Glue-by: Antigravity`. |
| 2026-12-20 19:25 | TC-test | `tirion.exe --build-provider-profile groq` (`sess_2465066f941e264c`, `sess_415af1628deea270`, `sess_a765afea10aa5592`) | pending | Attempted via live Groq (`gpt-oss-120b`, `llama-3.3-70b-versatile`, `qwen/qwen3.8-27b`). Hit Groq free-tier 7k–8k TPM cap vs Tirion's ~11k–12k Turn-1 prompt (`413`), and `404` on `llama-3.3-70b-versatile`. Logged in `FEEDBACK_NOTES.md`; `test/sonar.test.ts` added with `Glue-by: Antigravity`. |
| — | TC-1..TC-9 | Pending | — | — |
