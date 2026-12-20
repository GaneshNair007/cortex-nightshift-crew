import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export type WorkerOptions = { executable: string; profile: string; model: string; timeoutMs?: number; prefixArgs?: string[] };

export async function proposeDocsWithTirion(sourceDir: string, outputDir: string, options: WorkerOptions) {
  if (!options.executable || !options.profile || !options.model) throw new Error("Tirion executable, profile and model are required");
  if (existsSync(outputDir) && readdirSync(outputDir).length) throw new Error("Output directory must be empty");
  mkdirSync(outputDir, { recursive: true });
  const original = readFileSync(join(sourceDir, "README.md"), "utf8");
  const manifest = readFileSync(join(sourceDir, "package.json"), "utf8");
  const scratch = mkdtempSync(join(tmpdir(), "cortex-tirion-docs-"));
  try {
    writeFileSync(join(scratch, "README.md"), original);
    writeFileSync(join(scratch, "package.json"), manifest);
    const prompt = "Update README.md so every npm run command refers to an existing script in package.json. Edit README.md on disk. Leave package.json unchanged. Report what you changed.";
    const args = [...(options.prefixArgs ?? []), "--build-provider-profile", options.profile, "--build-base-model", options.model, "--prompt", prompt];
    const outcome = await new Promise<{ code: number | null; timedOut: boolean; output: string }>((resolveResult) => {
      const child = spawn(options.executable, args, { cwd: scratch, shell: false, stdio: ["ignore", "pipe", "pipe"] });
      let output = "";
      let timedOut = false;
      const append = (chunk: Buffer) => { output = (output + chunk.toString()).slice(-16000); };
      child.stdout.on("data", append);
      child.stderr.on("data", append);
      const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, options.timeoutMs ?? 180000);
      child.once("error", error => { clearTimeout(timer); resolveResult({ code: null, timedOut, output: String(error) }); });
      child.once("close", code => { clearTimeout(timer); resolveResult({ code, timedOut, output }); });
    });
    const proposed = readFileSync(join(scratch, "README.md"), "utf8");
    const unchangedManifest = readFileSync(join(scratch, "package.json"), "utf8") === manifest;
    const scripts = Object.keys(JSON.parse(manifest).scripts ?? {});
    const documented = [...new Set([...proposed.matchAll(/\bnpm run ([\w:-]+)/g)].map(match => match[1]))];
    const unknown = documented.filter(name => !scripts.includes(name));
    const status = outcome.timedOut ? "timeout" : outcome.code !== 0 ? "failed" : !unchangedManifest ? "manifest_changed" : proposed === original ? "no_edits" : unknown.length || !documented.length ? "invalid_docs" : "verified";
    const sessionId = outcome.output.match(/\bsess_[a-f0-9]+\b/i)?.[0];
    const report = { at: new Date().toISOString(), status, exitCode: outcome.code, profile: options.profile, model: options.model, sessionId, unknown, manifestUnchanged: unchangedManifest };
    writeFileSync(join(outputDir, "result.json"), JSON.stringify(report, null, 2));
    if (status === "verified") writeFileSync(join(outputDir, "README.proposed.md"), proposed);
    return report;
  } finally {
    const target = resolve(scratch);
    if (dirname(target) !== resolve(tmpdir()) || !basename(target).startsWith("cortex-tirion-docs-")) throw new Error("Unexpected temporary directory");
    rmSync(target, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [source, output] = process.argv.slice(2);
  if (!source || !output) throw new Error("Usage: node src/tirion-docs-worker.ts SOURCE_DIR EMPTY_OUTPUT_DIR");
  const report = await proposeDocsWithTirion(source, output, {
    executable: process.env.TIRION_BIN ?? "tirion", profile: process.env.TIRION_PROFILE ?? "", model: process.env.TIRION_MODEL ?? ""
  });
  console.log(JSON.stringify(report, null, 2));
  if (report.status !== "verified") process.exitCode = 1;
}
