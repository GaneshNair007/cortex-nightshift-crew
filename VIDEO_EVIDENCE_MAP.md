# VIDEO_EVIDENCE_MAP — Genuine Captures vs Blocked

## Installed Capture Tooling (Verified on Local Host)

| Tool | Status | Path / Notes |
| --- | --- | --- |
| System `ffmpeg` / `ffprobe` | **NOT FOUND** on `PATH` | Only Playwright's bundled `ffmpeg-1011` is present |
| `obs64` (OBS Studio) | **NOT FOUND** on `PATH` | Manual desktop screen recording unavailable via CLI |
| Playwright (Python) | **INSTALLED** | `playwright_py: True` |
| Playwright (Node) | **NOT FOUND** | Not installed in repo or global Node |
| Chromium (Playwright) | **INSTALLED** | `C:\Users\Ganesh Nair\AppData\Local\ms-playwright\chromium-1243` |
| Playwright `ffmpeg-1011` | **INSTALLED** | Used internally by Playwright `record_video_dir` to produce `.webm` |

## Genuine Captured Assets

| Artifact | Type | Bytes | What It Shows (Genuine, Unedited) |
| --- | --- | --- | --- |
| `video_assets/evidence/e2e_shift_desk_walkthrough.webm` | Video (`1280×720`) | `796,521` | Live Playwright browser walkthrough: default 6.5h shift (`79 audits`), filtering missing scripts, switching to `Check patched copy`, resetting to `Original audit`, exporting report, uploading invalid + valid `shift.jsonl`, navigating to `runs/night-1/report.html`, and returning to `index.html` |
| `video_assets/evidence/e2e_results.json` | JSON log | structured | 25/25 Playwright E2E assertions with `0` console errors and `0` page errors |
| `video_assets/real_captures/01_shift_desk_live_6h30m.png` | PNG full-page | — | Default `index.html` loaded with `runs/omega-shift-2/shift.jsonl` (`6h 30m recorded / 6h target`, `79 audits`, `ENDED`) |
| `video_assets/real_captures/02_shift_desk_filtered_missing.png` | PNG viewport | — | `Available scripts` expanded + `Missing only` filter active (`npm run lint:console`) |
| `video_assets/real_captures/03_shift_desk_patched_copy.png` | PNG viewport | — | `Check patched copy`: `Available scripts` auto-collapsed, `No missing scripts`, open `workflowRunId: workflow_run_20868f4a-9316-42f7-b267-25368c3487ec` |
| `video_assets/real_captures/04_morning_report.png` | PNG full-page | — | Regenerated `runs/night-1/report.html` with 4 nav links, `Target SonarQube Gate (CORTEX-CLOUD-AUTOPILOT)`, `ERROR (6 open)`, and `(+1 more open on SonarCloud` |
| `video_assets/real_captures/05_shift_desk_mobile.png` | PNG full-page | — | Mobile `390×844` responsive view (`scrollWidth <= clientWidth`) |

## Blocked / Not Captured

- **Voiceover / narrated final edited MP4 demo video:** BLOCKED — no system `ffmpeg` on `PATH` for audio/video muxing, no OBS Studio installed, and no human narration track provided.
- **Live desktop IDE / Ollama 6.5h screen recording:** BLOCKED — historical `omega-shift-2` already completed on Dec 20–21, 2026; cannot retroactively capture a screen recording of a past live run without fabricating footage.
