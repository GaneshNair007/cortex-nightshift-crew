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
| 2026-12-20 22:10 | TC-diffguard | `tirion.exe --build-provider-profile groq --build-base-model openai/gpt-oss-120b --instructions-file nightshift/tirion/compact_instructions.md --no-subagents --allow-tool write_file` (`sess_44de223206e6d186`, `sess_8e5d4ebd8b6232cd`, `sess_c0c16c23960b4545`, `sess_3bc48ec21778e653`) | feat/tirion-diffguard-maxfiles-test | **SUCCESS (native tool calls)!** Compact mode cut Turn-1 prompt from ~12k to ~3.9k–5.7k tokens (under Groq's 8k TPM cap). `sess_44de223206e6d186` executed `read_slice package.json` (`$0.004383`). `sess_8e5d4ebd8b6232cd` executed 4 `read_slice` calls on `src/safety/diffGuard.ts`. `sess_3bc48ec21778e653` executed `write_file test/diffGuardLimit.test.ts` (`$0.003819`, 10,110 in / 684 out). What Tirion got wrong: used `toContain('exceeds limit (3)')` instead of exact array element `'Changed files (4) exceeds limit (3)'` (1-line assertion fix by Antigravity), and after writing attempted an unlisted `exec` tool on Groq. |
| 2026-12-20 22:43 | TC-sonar-edges | `tirion.exe --build-provider-profile groq --build-base-model openai/gpt-oss-120b --instructions-file nightshift/tirion/compact_instructions.md --no-subagents --allow-tool write_file` (`sess_4462970ce960fcd4`) | `409b0ed` (PR #6) | **SUCCESS (2 native `write_file` calls, `$0.004521`, 10,561 in / 1,463 out)!** Wrote `test/sonarEdges.test.ts` covering trailing-slash stripping and sparse issue defaults in `src/adapters/sonar.ts`. What Tirion got wrong: assigned `const mockFetch = vi.stubGlobal('fetch', vi.fn())` instead of separating `vi.fn()` before `vi.stubGlobal` (1-line fix by Antigravity). |
| 2026-12-23 16:50 | PR #12 recovery draft | `tirion.exe` (`sess_ecb9f72e2c2301db`) | `32843ae` (PR #12) | **FAILED SESSION (exit 1):** Tirion wrote an initial draft of `recovery.mjs` via `write_file`, then failed with `TypeError` on object-vs-array input. Codex rewrote and integrated `--resume` scheduler recovery (`nightshift/omega/src/RECOVERY.md`). |
| 2026-12-23 17:35 | PR #14 handoff & ledger drafts | `tirion.exe` (`sess_a72509921bdbdef3`, `sess_7381e95d945fb38f`) | `a428bd9` (PR #14) | **ASSISTED DRAFTS (1/1 `write_file` each, then exit 1):** Tirion wrote `handoff.mjs` (`sess_a72509921bdbdef3`) and `ledger.mjs` (`sess_7381e95d945fb38f`); human/agent fixes repaired regex escape, `'succeeded'` status, `repository`+`fingerprint` key tuple, and safe JSON parsing, plus 3/3 tests in `handoff-ledger.test.mjs`. |
