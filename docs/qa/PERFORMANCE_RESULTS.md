# PERFORMANCE_RESULTS

**Environment:** Windows 11 local host, Node `v24.15.0`, Python `3.12.10`, commit `08da900`.

| Operation / Benchmark | Measured Time | Notes |
| --- | ---: | --- |
| `npm run pull-the-plug` (Python SIGKILL resume) | **`1,012 ms`** | Temp checkpoint + runner resume |
| `node verify-shift.mjs runs/omega-shift-2 --require-live` | **`628 ms`** | Validates 79 audits, timestamps, fingerprints, and receipts |
| `python scripts/e2e_cycle.py` (2 full cycles, 4 issues) | **`1,474 ms`** | Temp git repo + risk gating + retry + dedup |
| `python -m backend.scripts.scan_secrets` (105 files) | **`22,950 ms`** | Full recursive regex scan (`0` findings) |
| Shift Desk HTTP load (`127.0.0.1:4173`) | **Instant (`200 OK`)** | Zero external bundles/frameworks; static HTML/CSS/JS |
| Bottleneck observed | `scan_secrets` ~23s | Scans 105 files synchronously; fine for CI, slow if run per-file in a tight loop |
