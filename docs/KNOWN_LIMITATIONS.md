# KNOWN_LIMITATIONS — CORTEX Night Shift Crew

**Updated:** 2026-12-22 23:24 IST

1. **Controlled E2E vs live overnight remediation PR:** `scripts/e2e_cycle.py` verifies risk gating, deduplication, and self-healing retries on an isolated fixture repo with clearly labeled fixture handlers. Live Tirion editing is proven separately in merged PR #5 (`sess_3bc48ec21778e653`) and PR #6 (`sess_4462970ce960fcd4`); a live unattended overnight remediation PR against `CORTEX-CLOUD-AUTOPILOT-` is not yet logged.
2. **Groq free-tier TPM & strict JSON-schema quirks:** Groq caps `openai/gpt-oss-120b` at 8,000 TPM (mitigated via Tirion compact mode in `nightshift/tirion/compact_instructions.md`, reducing Turn-1 to ~3.9k–5.7k tokens) and requires explicit optional keys on `write_file`.
3. **Local 8B Ollama tool calling in Tirion:** `llama3.1:latest` emits plain-text JSON without native tool calls in Tirion (`sess_efbba65d629d9b77`), though it runs live Omega 1.7.0 `classify` + `report` steps reliably (79/79 audits in `runs/omega-shift-2/`).
4. **Omega tool journal warning:** Live `shift.mjs` logs `[OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT]`; idempotency is preserved for the read-only documentation audit, and adding a durable tool journal is recommended before enabling mutating tools.
5. **AWS Amplify Shift Desk deploy:** `amplify.yml` is pushed (`e04448c`), awaiting user sign-in in the AWS Console tab (`ap-south-1`).
6. **External human items:** Demo video (≤ 3 min), WeMakeDevs submission form, feedback form, X/LinkedIn posts, Rule 02 Discord confirmation, and rotating previously exposed keys.
