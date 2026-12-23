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

function runNpm(args, cwd = repoRoot) {
  const npmExecPath = process.env.npm_execpath;
  if (npmExecPath && existsSync(npmExecPath)) {
    run(process.execPath, [npmExecPath, ...args], cwd, false);
    return;
  }
  if (process.platform === "win32") {
    const cmdLine = ["npm", ...args].join(" ");
    const result = spawnSync(cmdLine, {
      cwd,
      stdio: "inherit",
      shell: true,
    });
    if (result.status !== 0) {
      process.exit(result.status ?? 1);
    }
    return;
  }
  run("npm", args, cwd, false);
}

if (!existsSync(viteBin)) {
  console.log("Installing frontend dependencies via npm ci...");
  runNpm(["ci", "--ignore-scripts"], frontendDir);
}

runNpm(["run", "build:static"], frontendDir);
run(process.execPath, [resolve(repoRoot, "scripts", "copy-static-evidence.mjs")], repoRoot, false);
