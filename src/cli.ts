import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fetchSonarStatus } from "./adapters/sonar.js";
import { renderMorningHtml } from "./report/morning.js";

async function main() {
  const logPath = resolve("runs/night-1/run_log.jsonl");
  const htmlPath = resolve("runs/night-1/report.html");
  const lines = readFileSync(logPath, "utf8").trim().split("\n").filter(Boolean);
  const entries = lines.map((l) => JSON.parse(l) as Record<string, unknown>);

  const targetKey = process.env.TARGET_SONAR_PROJECT_KEY ?? "GaneshNair007_CORTEX-CLOUD-AUTOPILOT";
  const sonar = await fetchSonarStatus(targetKey, process.env.SONAR_HOST_URL, process.env.SONAR_TOKEN);

  const omegaCompleted = entries.filter(
    (e) => (e.omega as Record<string, unknown> | undefined)?.status === "completed"
  ).length;
  const whatWentWrong = entries
    .filter((e) => (e.omega as Record<string, unknown> | undefined)?.status !== "completed")
    .map((e) => `Cycle ${e.cycle_id}: omega=${(e.omega as Record<string, unknown> | undefined)?.status ?? "unknown"}`);

  const shownIssues = sonar.issues
    .slice(0, 5)
    .map((i) => `[${i.severity}] ${i.rule} in ${i.component.split(":").pop()}:${i.line ?? "?"}`);
  const remaining =
    sonar.openIssues !== null
      ? Math.max(0, sonar.openIssues - shownIssues.length)
      : Math.max(0, sonar.issues.length - shownIssues.length);
  if (remaining > 0) {
    shownIssues.push(`(+${remaining} more open on SonarCloud — target ${targetKey})`);
  }

  const html = renderMorningHtml({
    windowStart: String(entries[0]?.timestamp ?? "N/A"),
    windowEnd: String(entries.at(-1)?.timestamp ?? "N/A"),
    cyclesRun: entries.length,
    healthyCycles: entries.filter((e) => e.status === "ok").length,
    omegaCompleted,
    sonarGate: sonar.qualityGate,
    sonarProjectKey: targetKey,
    openIssues: sonar.openIssues,
    whatWentWrong,
    needsYou: shownIssues,
  });

  writeFileSync(htmlPath, html, "utf8");
  console.log(`Generated ${htmlPath} (${entries.length} cycles, target Sonar gate=${sonar.qualityGate}, open=${sonar.openIssues})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
