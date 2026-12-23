export interface MorningReportData {
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly cyclesRun: number;
  readonly healthyCycles: number;
  readonly omegaCompleted: number;
  readonly sonarGate: string;
  readonly sonarProjectKey?: string;
  readonly dashboardHref?: string;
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
  const gateOk = data.sonarGate.toUpperCase() === "OK";
  const issueLabel = data.openIssues === null ? "issue count unavailable" : `${data.openIssues} open`;
  const targetKey = data.sonarProjectKey?.trim() ?? "";
  const targetShort = targetKey ? targetKey.replace(/^[^_]+_/, "") : "";
  const gateLabel = targetShort ? `Target SonarQube Gate (${escapeHtml(targetShort)})` : "SonarQube Gate";
  const gateNote = targetKey
    ? `<div class="sub">Target project: ${escapeHtml(targetKey)} · Crew repo gate tracked separately</div>`
    : "";
  const dashHref = data.dashboardHref ?? "../../index.html";
  const targetSonarLink = targetKey
    ? `<a href="https://sonarcloud.io/project/overview?id=${encodeURIComponent(targetKey)}" target="_blank" rel="noopener noreferrer">Target SonarCloud ↗</a>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>CORTEX Night Shift — Morning Report</title>
<style>
  :root {
    color-scheme: light dark;
    font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
    --surface: color-mix(in srgb, Canvas 92%, CanvasText 8%);
    --border: color-mix(in srgb, CanvasText 16%, transparent);
    --accent: #10b981;
    --warn: #f59e0b;
  }
  body { max-width: 820px; margin: 2.2rem auto; padding: 0 1.2rem 3rem; line-height: 1.55; }
  nav { display: flex; flex-wrap: wrap; gap: 0.9rem; margin-bottom: 1.2rem; padding-bottom: 0.75rem; border-bottom: 1px solid var(--border); font: 0.84rem ui-monospace, monospace; }
  nav a { color: inherit; text-decoration: none; opacity: 0.85; border-bottom: 1px solid transparent; }
  nav a:hover, nav a:focus-visible { opacity: 1; border-bottom-color: currentColor; }
  .eyebrow { font: 600 0.72rem ui-monospace, monospace; letter-spacing: 0.12em; text-transform: uppercase; opacity: 0.7; }
  h1 { margin: 0.25rem 0 0.4rem; font-size: clamp(1.7rem, 4vw, 2.3rem); letter-spacing: -0.03em; }
  .window { font: 0.84rem ui-monospace, monospace; opacity: 0.75; margin-bottom: 1.4rem; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(165px, 1fr)); gap: 0.85rem; margin: 1.2rem 0 1.6rem; }
  .card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 0.95rem 1rem; }
  .label { font-size: 0.76rem; text-transform: uppercase; letter-spacing: 0.06em; opacity: 0.72; }
  .val { font-size: 1.55rem; font-weight: 750; margin-top: 0.2rem; }
  .sub { font-size: 0.72rem; opacity: 0.72; margin-top: 0.25rem; overflow-wrap: anywhere; }
  .gate-ok { color: var(--accent); }
  .gate-warn { color: var(--warn); }
  section { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 1rem 1.2rem; margin-bottom: 1rem; }
  h2 { font-size: 1.05rem; margin: 0 0 0.5rem; }
  ul { margin: 0; padding-left: 1.2rem; }
  li { margin: 0.3rem 0; }
  footer { font-size: 0.8rem; opacity: 0.68; margin-top: 1.5rem; border-top: 1px solid var(--border); padding-top: 0.8rem; }
</style>
</head>
<body>
  <nav aria-label="Report navigation">
    <a href="${escapeHtml(dashHref)}">← Shift desk</a>
    <a href="https://github.com/GaneshNair007/cortex-nightshift-crew" target="_blank" rel="noopener noreferrer">GitHub repo ↗</a>
    ${targetSonarLink}
    <a href="https://sonarcloud.io/project/overview?id=GaneshNair007_cortex-nightshift-crew" target="_blank" rel="noopener noreferrer">Crew SonarCloud ↗</a>
  </nav>
  <div class="eyebrow">CORTEX Night Shift Crew · Shift Handover</div>
  <h1>Good morning, developer.</h1>
  <p class="window"><strong>Window:</strong> ${escapeHtml(data.windowStart)} → ${escapeHtml(data.windowEnd)}</p>
  <div class="grid">
    <div class="card"><div class="label">Cycles Run</div><div class="val">${data.cyclesRun}</div></div>
    <div class="card"><div class="label">Healthy</div><div class="val">${data.healthyCycles}</div></div>
    <div class="card"><div class="label">Omega Completed</div><div class="val">${data.omegaCompleted}</div></div>
    <div class="card"><div class="label">${gateLabel}</div><div class="val ${gateOk ? "gate-ok" : "gate-warn"}">${escapeHtml(data.sonarGate)} (${issueLabel})</div>${gateNote}</div>
  </div>
  <section><h2>What Went Wrong</h2><ul>${wrongItems}</ul></section>
  <section><h2>Needs You</h2><ul>${needsItems}</ul></section>
  <footer>All metrics are derived directly from verified run logs and live SonarQube Cloud API output.</footer>
</body>
</html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
