import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const frontendDir = resolve(repoRoot, "frontend");
const viteBin = resolve(
  frontendDir,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "vite.cmd" : "vite",
);

function run(cmd, args, cwd = repoRoot, useShell = process.platform === "win32") {
  const result = spawnSync(cmd, args, {
    cwd,
    stdio: "inherit",
    shell: useShell,
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

if (!existsSync(viteBin)) {
  console.log("Installing frontend dependencies via npm ci...");
  run("npm", ["ci", "--ignore-scripts"], frontendDir);
}

run("npm", ["run", "build:static"], frontendDir);
run(process.execPath, [resolve(repoRoot, "scripts", "copy-static-evidence.mjs")], repoRoot, false);
