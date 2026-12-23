import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(process.cwd());
const frontendDist = resolve(repoRoot, "frontend", "dist");
const frontendSrc = resolve(repoRoot, "frontend", "src");

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const WORKSPACES: ReadonlyArray<{ id: string; label: string }> = [
  { id: "console", label: "Command center" },
  { id: "incidents", label: "Incidents" },
  { id: "topology", label: "Infrastructure" },
  { id: "events", label: "Activity stream" },
  { id: "predictions", label: "Predictions" },
  { id: "simulator", label: "Digital twin" },
  { id: "optimizer", label: "Optimizer" },
  { id: "memory", label: "Incident memory" },
  { id: "cortex", label: "CORTEX Guard" },
  { id: "approvals", label: "Approvals" },
  { id: "policies", label: "Policies" },
  { id: "audit", label: "Evidence ledger" },
  { id: "demo", label: "Control loop" },
  { id: "operations", label: "Execution history" },
  { id: "chaos", label: "Chaos lab" },
  { id: "reliability", label: "Reliability" },
  { id: "cost", label: "Cost planner" },
  { id: "sustainability", label: "Sustainability" },
  { id: "evaluation", label: "Evaluation" },
  { id: "providers", label: "Cloud providers" },
  { id: "settings", label: "Connection settings" },
];

describe("Frontend build and Vercel parity invariants", () => {
  it("builds frontend/dist/index.html with CORTEX · Cloud Autopilot title and valid JS/CSS asset references", () => {
    const indexPath = resolve(frontendDist, "index.html");
    expect(existsSync(indexPath)).toBe(true);

    const html = readFileSync(indexPath, "utf8");
    expect(html).toContain("<title>CORTEX · Cloud Autopilot</title>");

    const jsMatches = [...html.matchAll(/(?:\.\/)?assets\/([A-Za-z0-9_.-]+\.js)/g)].map((m) => m[1]);
    const cssMatches = [...html.matchAll(/(?:\.\/)?assets\/([A-Za-z0-9_.-]+\.css)/g)].map((m) => m[1]);

    expect(jsMatches.length).toBeGreaterThanOrEqual(1);
    expect(cssMatches.length).toBeGreaterThanOrEqual(1);

    const assetsDir = resolve(frontendDist, "assets");
    expect(existsSync(assetsDir)).toBe(true);

    for (const fileName of [...jsMatches, ...cssMatches]) {
      const assetPath = resolve(assetsDir, fileName);
      expect(existsSync(assetPath)).toBe(true);
      expect(statSync(assetPath).size).toBeGreaterThan(0);
    }
  });

  it("includes Shift Desk and Morning Report static evidence in frontend/dist", () => {
    const requiredEvidence = [
      "shift-desk.html",
      "runs/night-1/report.html",
      "runs/night-1/MORNING_REPORT.md",
      "runs/omega-shift-2/MORNING_REPORT.md",
      "runs/omega-shift-2/shift.jsonl",
    ];
    for (const rel of requiredEvidence) {
      const fullPath = resolve(frontendDist, rel);
      expect(existsSync(fullPath)).toBe(true);
      expect(statSync(fullPath).size).toBeGreaterThan(0);
    }

    const shiftDesk = readFileSync(resolve(frontendDist, "shift-desk.html"), "utf8");
    expect(shiftDesk).toContain("Cortex / Shift desk");
  });

  it("defines all 21 workspace routes and labels in frontend/src", () => {
    const files = collectSourceFiles(frontendSrc);
    expect(files.length).toBeGreaterThan(0);
    const combined = files.map((f) => readFileSync(f, "utf8")).join("\n");

    for (const ws of WORKSPACES) {
      expect(combined).toContain(ws.id);
      expect(combined).toContain(ws.label);
    }
  });

  it("defaults apiBase to empty string same-origin without hardcoded render.com URL", () => {
    const files = collectSourceFiles(frontendSrc);
    const combined = files.map((f) => readFileSync(f, "utf8")).join("\n");

    expect(combined).not.toMatch(/onrender\.com/i);
    expect(combined).not.toMatch(/render\.com/i);

    const apiClientFile = files.find((f) => /(?:client|api)\.tsx?$/.test(f));
    expect(apiClientFile).toBeDefined();
    const clientCode = readFileSync(apiClientFile!, "utf8");
    expect(clientCode).toContain("cortex.api.v1");
    expect(clientCode).toMatch(/\?\?\s*""/);
  });
});
