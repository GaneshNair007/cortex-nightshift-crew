# FEEDBACK_NOTES — Tirion & Omega (Night Shift)

Real observations recorded during development for the required hackathon feedback form (sent to Sonar and Future AGI).

| Time (IST) | Tool & Version | What Worked | What Broke / Missing (with repro) |
| --- | --- | --- | --- |
| 2026-12-20 02:15 | Tirion `0.5.0.983` (Windows x64) | Installed cleanly with signature check; `tirion providers refresh --provider ollama` detected `llama3.1:latest` (131k ctx, tools); headless `--prompt` succeeded (`sess_dc81f73a873f3e18`, `$0.00`). | Passing `--provider` fails (`unknown option "--provider"`); actual headless flags are `--build-provider-profile` and `--build-base-model`. Also `tirion auth set ollama` is required even for localhost Ollama before `--prompt` accepts the profile. |
| 2026-12-20 02:10 | `@future-agi/omega` CLI (Windows, Node 24.15.0) | `omega doctor` clean except expected Windows shell-sandbox warning; `omega agents run --model ollama:llama3.1:latest` succeeded and persisted sessions. | Model spec separator is `:` (`ollama:llama3.1:latest`), not `/`. Cold-loading a 4.9 GB local Ollama model hits the default 60s `firstByteTimeoutMs` unless `OMEGA_MODEL_FIRST_BYTE_TIMEOUT_MS` is raised (e.g. `180000`). Cookbook imports `@omega/core` (monorepo alias), whereas npm publishes `@future-agi/omega-core@1.7.0`. |
| 2026-12-20 01:44 | Future AGI Cloud (`app.futureagi.com`) | — | New signup (`nairganesh134@gmail.com`) lands on early-access waitlist (`/auth/jwt/waitlist`), blocking hosted API keys — open-source local Omega CLI works without it. |
