import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { renderMorningHtml } from "../src/report/morning.js";

describe("QA defect regression checks (QA-BUG-001 through QA-BUG-007)", () => {
  const indexHtml = readFileSync(resolve("index.html"), "utf8");
  const reportHtml = readFileSync(resolve("runs/night-1/report.html"), "utf8");

  it("QA-BUG-001: index.html links Source & checks to Actions with target=_blank and safe rel", () => {
    expect(indexHtml).not.toContain("/pull/3");
    expect(indexHtml).toContain(
      'href="https://github.com/GaneshNair007/cortex-nightshift-crew/actions" target="_blank" rel="noopener noreferrer"'
    );
    expect(indexHtml).toContain('href="docs/morning/omega-shift-2/index.html"');
  });

  it("QA-BUG-002: index.html embeds and defaults to the 6.5h omega-shift-2 live shift (79 audits)", () => {
    const rawShift = readFileSync(resolve("runs/omega-shift-2/shift.jsonl"), "utf8")
      .trim()
      .split(/\r?\n/)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    const rawAudits = rawShift.filter((r) => r.kind === "audit");
    expect(rawAudits).toHaveLength(79);
    const match = indexHtml.match(/const liveShift=(\[.*\])/);
    expect(match).not.toBeNull();
    const embedded = JSON.parse(match![1]) as Record<string, unknown>[];
    expect(embedded).toHaveLength(rawShift.length);
    for (let i = 0; i < embedded.length; i++) {
      for (const [key, value] of Object.entries(embedded[i])) {
        expect(value).toEqual(rawShift[i][key]);
      }
    }
    expect(indexHtml).toContain('id="live"');
    expect(indexHtml).toContain('$("live").onclick()');
  });

  it("QA-BUG-003: morning report labels the target repo and reports remaining open issues", () => {
    const html = renderMorningHtml({
      windowStart: "2026-12-20T05:24:51Z",
      windowEnd: "2026-12-20T11:54:38Z",
      cyclesRun: 14,
      healthyCycles: 14,
      omegaCompleted: 13,
      sonarGate: "ERROR",
      sonarProjectKey: "GaneshNair007_CORTEX-CLOUD-AUTOPILOT",
      openIssues: 6,
      whatWentWrong: [],
      needsYou: ["issue-1", "(+1 more open on SonarCloud — target GaneshNair007_CORTEX-CLOUD-AUTOPILOT)"],
    });
    expect(html).toContain("Target SonarQube Gate (CORTEX-CLOUD-AUTOPILOT)");
    expect(html).toContain("Target project: GaneshNair007_CORTEX-CLOUD-AUTOPILOT");
    expect(html).toContain("Crew repo gate tracked separately");
    expect(reportHtml).toContain("CORTEX-CLOUD-AUTOPILOT");
    expect(reportHtml).toContain("(+1 more open on SonarCloud");
  });

  it("QA-BUG-004: morning report includes navigation links to dashboard, GitHub, and SonarCloud", () => {
    expect(reportHtml).toContain('href="../../index.html"');
    expect(reportHtml).toContain('href="https://github.com/GaneshNair007/cortex-nightshift-crew"');
    expect(reportHtml).toContain(
      'href="https://sonarcloud.io/project/overview?id=GaneshNair007_CORTEX-CLOUD-AUTOPILOT"'
    );
    expect(reportHtml).toContain(
      'href="https://sonarcloud.io/project/overview?id=GaneshNair007_cortex-nightshift-crew"'
    );
    expect(reportHtml).toContain('rel="noopener noreferrer"');
  });

  it("QA-BUG-005 & QA-BUG-006: index.html opens latest workflowRunId and resets scripts disclosure", () => {
    expect(indexHtml).toContain('if(i===visibleRows.length-1)entry.open=true');
    expect(indexHtml).toContain('"workflowRunId: "+(row.workflowRunId||"unavailable")');
    expect(indexHtml).toContain('id="scripts-details"');
    expect(indexHtml).toContain('$("scripts-details").open=false');
  });

  it("QA-BUG-007: index.html constrains file input accept types and labels exported report lines", () => {
    expect(indexHtml).toContain('accept=".jsonl,.ndjson,application/json"');
    expect(indexHtml).toContain('"morning-report-"+slug+".txt"');
    expect(indexHtml).toContain('"Snapshot: "+title');
    expect(indexHtml).toContain('"Latest workflowRunId: "+(latest.workflowRunId||"unavailable")');
  });
});
