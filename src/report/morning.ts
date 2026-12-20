export interface MorningReportData {
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly cyclesRun: number;
  readonly healthyCycles: number;
  readonly omegaCompleted: number;
  readonly sonarGate: string;
  readonly openIssues: number | null;
  readonly whatWentWrong: readonly string[];
  readonly needsYou: readonly string[];
}

export function renderMorningHtml(data: MorningReportData): string {
  const wrongItems = data.whatWentWrong.length
    ? data.whatWentWrong.map((w) => `<li>${escapeHtml(w)}</li>`).join("")
    : "<li>No failures recorded.</li>";
  const needs = [...data.needsYou];
  if (data.openIssues === null) needs.push("Retry SonarQube issue lookup before approving changes.");
  const needsItems = needs.length
    ? needs.map((n) => `<li>${escapeHtml(n)}</li>`).join("")
    : "<li>Nothing pending human review.</li>";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>CORTEX Night Shift — Morning Report</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, -apple-system, sans-serif; }
  body { max-width: 720px; margin: 2rem auto; padding: 0 1rem; line-height: 1.5; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 0.75rem; margin: 1rem 0; }
  .card { border: 1px solid #8884; border-radius: 8px; padding: 0.75rem; }
  .label { font-size: 0.8rem; opacity: 0.75; }
  .val { font-size: 1.35rem; font-weight: 700; }
</style>
</head>
<body>
  <h1>CORTEX Night Shift — Morning Report</h1>
  <p><strong>Window:</strong> ${escapeHtml(data.windowStart)} → ${escapeHtml(data.windowEnd)}</p>
  <div class="grid">
    <div class="card"><div class="label">Cycles Run</div><div class="val">${data.cyclesRun}</div></div>
    <div class="card"><div class="label">Healthy</div><div class="val">${data.healthyCycles}</div></div>
    <div class="card"><div class="label">Omega Completed</div><div class="val">${data.omegaCompleted}</div></div>
    <div class="card"><div class="label">SonarQube Gate</div><div class="val">${escapeHtml(data.sonarGate)} (${data.openIssues === null ? "issue count unavailable" : data.openIssues + " open"})</div></div>
  </div>
  <h2>What Went Wrong</h2><ul>${wrongItems}</ul>
  <h2>Needs You</h2><ul>${needsItems}</ul>
</body>
</html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
