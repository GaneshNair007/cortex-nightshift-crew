# 3-Minute Demo Scenario — CORTEX Night Shift Crew

1. **0:00–0:30 — Problem & Shift Desk (`index.html`):** Open the Shift Desk, compare Original Audit (`npm run lint:console` missing at `frontend/README.md:54`) vs Patched Copy.
2. **0:30–1:15 — Real Tirion Authorship:** Show merged [PR #5](https://github.com/GaneshNair007/cortex-nightshift-crew/pull/5) & [PR #6](https://github.com/GaneshNair007/cortex-nightshift-crew/pull/6) (`Built-with: Tirion`) and session logs in `docs/BUILD_LOG.md`.
3. **1:15–1:55 — Self-Healing, Risk Gate & Recovery:** Run:
   ```powershell
   python scripts/e2e_cycle.py
   npm run pull-the-plug
   node verify-shift.mjs runs/omega-shift-2 --require-live
   ```
4. **1:55–2:30 — SonarQube Cloud & CI:** Show `GaneshNair007_cortex-nightshift-crew` **`GATE=OK`**, **`79.6%` coverage**, `0` bugs/vulns/smells/hotspots, and green GitHub Actions.
5. **2:30–2:55 — Morning Report:** Open `runs/night-1/report.html` (`"Good morning, developer."`) and summarize next steps.
