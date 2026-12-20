export interface DiffGuardInput {
  readonly filesChanged: readonly string[];
  readonly addedLines: readonly string[];
  readonly changedLineCount: number;
  readonly maxFiles?: number;
  readonly maxLines?: number;
  readonly allowLockfile?: boolean;
}

export interface DiffGuardVerdict {
  readonly allowed: boolean;
  readonly reasons: readonly string[];
}

const PROTECTED_PREFIXES = [
  ".github/",
  "backend/cortex/",
  "backend/security/",
];

const PROTECTED_FILES = new Set([
  "sonar-project.properties",
  "render.yaml",
  "start_demo.bat",
]);

const FORBIDDEN_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /NOSONAR/, reason: "Suppression comment NOSONAR is forbidden" },
  { pattern: /#\s*nosec/, reason: "Suppression comment # nosec is forbidden" },
  { pattern: /eslint-disable/, reason: "Suppression comment eslint-disable is forbidden" },
  { pattern: /@(?:pytest\.mark\.skip|pytest\.mark\.xfail)/, reason: "Skipping tests is forbidden" },
  { pattern: /\b(?:it|describe|test)\.(?:skip|only)\b/, reason: "Skipping or isolating JS tests is forbidden" },
  { pattern: /(?:nvapi-|ghp_|sk-[A-Za-z0-9]{16,})/, reason: "Secret-like token detected in diff" },
];

export function evaluateDiffGuard(input: DiffGuardInput): DiffGuardVerdict {
  const reasons: string[] = [];
  const maxFiles = input.maxFiles ?? 3;
  const maxLines = input.maxLines ?? 80;

  if (input.filesChanged.length > maxFiles) {
    reasons.push(`Changed files (${input.filesChanged.length}) exceeds limit (${maxFiles})`);
  }
  if (input.changedLineCount > maxLines) {
    reasons.push(`Changed lines (${input.changedLineCount}) exceeds limit (${maxLines})`);
  }

  for (const file of input.filesChanged) {
    const norm = file.replace(/\\/g, "/");
    if (PROTECTED_FILES.has(norm) || PROTECTED_PREFIXES.some((p) => norm.startsWith(p))) {
      reasons.push(`Protected path touched: ${norm}`);
    }
    if (norm.includes(".env") && !norm.endsWith(".env.example")) {
      reasons.push(`Environment secret file touched: ${norm}`);
    }
    if (!input.allowLockfile && (norm.endsWith("package-lock.json") || norm.endsWith(".lock"))) {
      reasons.push(`Lockfile modified outside dependency lane: ${norm}`);
    }
  }

  for (const line of input.addedLines) {
    for (const rule of FORBIDDEN_PATTERNS) {
      if (rule.pattern.test(line)) {
        reasons.push(rule.reason);
      }
    }
  }

  return { allowed: reasons.length === 0, reasons: [...new Set(reasons)] };
}
