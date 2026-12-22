# Hackathon Requirements — WeMakeDevs Night Shift

**Window:** Dec 17, 2026 (12:01 AM IST) – Dec 23, 2026 (11:59 PM IST)  
**Sponsors:** Sonar & Future AGI

| Requirement | Status | Evidence |
| --- | --- | --- |
| Public GitHub repository created in window | DONE | `https://github.com/GaneshNair007/cortex-nightshift-crew` (created Dec 20, 2026) |
| Open-source license | DONE | MIT `LICENSE` |
| `@future-agi/omega-*` packages (never `@omega/*`) | DONE | `@future-agi/omega-core@^1.7.0`, `@future-agi/omega-sdk@^1.7.0`, `@future-agi/omega-memory@^1.7.0` |
| SonarQube Quality Gate passing on `main` | DONE | **`GATE=OK`, `79.6%` coverage, `0` bugs/vulns/smells/hotspots** (CI run `51127921966`) |
| ≥ 6-hour unattended Omega run | DONE | `runs/omega-shift-2/` (`6.50h`, 79/79 live audits, 0 errors) & `runs/night-1/` (`6.50h`, 14/14 cycles) |
| Crash recovery (pull-the-plug) test | DONE | `npm run pull-the-plug` + `nightshift/omega/src/pull-the-plug.mjs` |
| Built with Tirion evidence & tool disclosure | DONE | Merged PR #5 & PR #6 (`Built-with: Tirion`); full disclosure in `README.md` & `docs/BUILD_LOG.md` |
| Star `future-agi/omega` | DONE | Starred via authenticated `gh api` on Dec 22, 2026 |
| Demo video (≤ 3 min) | PENDING (USER) | Shot list in `docs/SUBMISSION_PACKET.md` & `docs/hackathon/DEMO_SCENARIO.md` |
| Submission & feedback forms | PENDING (USER) | Copy-paste answers in `docs/SUBMISSION_PACKET.md` & `docs/FEEDBACK_NOTES.md` |
| X & LinkedIn bonus posts | PENDING (USER) | Draft in `docs/SUBMISSION_PACKET.md` |
