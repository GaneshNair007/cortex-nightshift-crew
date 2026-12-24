import { copyFileSync, cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const frontendDist = resolve(repoRoot, "frontend", "dist");

const copies = [
  ["index.html", "shift-desk.html"],
  ["runs/night-1/report.html", "runs/night-1/report.html"],
  ["runs/night-1/MORNING_REPORT.md", "runs/night-1/MORNING_REPORT.md"],
  ["runs/omega-shift-2/MORNING_REPORT.md", "runs/omega-shift-2/MORNING_REPORT.md"],
  ["runs/omega-shift-2/shift.jsonl", "runs/omega-shift-2/shift.jsonl"],
];
const dirCopies = [
  ["docs/morning/omega-shift-2", "docs/morning/omega-shift-2"],
];

if (!existsSync(frontendDist)) {
  throw new Error(`frontend/dist does not exist at ${frontendDist}. Run the frontend Vite build first.`);
}

let copied = 0;
for (const [srcRel, dstRel] of copies) {
  const src = resolve(repoRoot, srcRel);
  const dst = resolve(frontendDist, dstRel);
  if (!existsSync(src)) {
    throw new Error(`Missing required static evidence file: ${src}`);
  }
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
  copied += 1;
}
for (const [srcRel, dstRel] of dirCopies) {
  const src = resolve(repoRoot, srcRel);
  const dst = resolve(frontendDist, dstRel);
  if (!existsSync(src)) {
    throw new Error(`Missing required static evidence directory: ${src}`);
  }
  mkdirSync(dirname(dst), { recursive: true });
  cpSync(src, dst, { recursive: true });
  copied += 1;
}

console.log(`Copied ${copied} static evidence entries into ${frontendDist}`);
