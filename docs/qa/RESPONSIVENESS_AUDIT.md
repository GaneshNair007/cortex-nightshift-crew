# RESPONSIVENESS_AUDIT

Tested viewports in live browser (`c591a4bb`): **Desktop `1280×800`** and **Mobile `390×844`**.

| Page | Viewport | Horizontal Overflow | Wrapping / Layout Notes | Verdict |
| --- | --- | --- | --- | --- |
| `index.html` | `1280×800` | None | Crisp 2-column grid, clear spacing | **PASS** |
| `index.html` | `390×844` | None (`body` `375.2px`) | Stacks cleanly; long `workflow_run_...` UUID wraps inside `<code>` (`264.46px`) | **PASS** |
| `runs/night-1/report.html` | `1280×800` | None | Clean centered handover layout | **PASS** |
| `runs/night-1/report.html` | `390×844` | None (`body` `375.2px`) | All cards/lists fit within `356px` | **PASS** |
