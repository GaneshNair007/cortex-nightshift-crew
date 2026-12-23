/**
 * CORTEX Best-Tier Closed-Loop Remediation Workflow (Future AGI Omega 1.7.0)
 *
 * Real Omega `AgentWorkflowRunner` graph executing five genuine agent handoffs:
 *   SCOUT -> TRIAGER -> FIXER (mandatory Tirion CLI) -> VERIFIER (diff/tests/secrets/PR/Sonar SHA) -> SCRIBE
 *
 * Safety invariants:
 * - Omega NEVER edits repository source files directly; every source edit goes through native Tirion tools.
 * - Never interprets unavailable SonarQube data as clean or passing.
 * - Never accepts plain-text Tirion claims without `sess_[a-f0-9]+`, exit_code 0, and `tools.successes > 0`.
 * - Never merges directly into `main`; opens draft PRs only after diff/tests/secret checks pass.
 * - Never marks a candidate verified unless SonarCloud PR analysis matches the exact 40-char commit SHA and gate == "OK".
 * - Persists atomic lifecycle checkpoints and fail-closed external-intent journals for pull-the-plug recovery.
 */
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ProviderRegistry,
  ToolRegistry,
  agentStep,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep,
  type ModelProvider
} from "@future-agi/omega-core";
import { createLiveProviderFromEnv } from "./nightshift-team.ts";

export type RiskLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export interface SonarIssue {
  readonly key: string;
  readonly project: string;
  readonly severity: string;
  readonly type: string;
  readonly rule: string;
  readonly component: string;
  readonly line?: number;
  readonly message: string;
}

export interface SonarSnapshot {
  readonly available: boolean;
  readonly projectKey: string;
  readonly qualityGate: string;
  readonly openIssues: number | null;
  readonly issues: readonly SonarIssue[];
  readonly error?: string;
}

export interface PrSonarVerdict {
  readonly status: "verified" | "failed" | "pending" | "unverified";
  readonly project: string;
  readonly pullRequest: string;
  readonly revision: string;
  readonly observedSha: string | null;
  readonly analysisId: string | null;
  readonly analysisDate: string | null;
  readonly gate: string | null;
  readonly conditions: readonly { metric: string; status: string; actual?: string; threshold?: string }[];
  readonly issues: readonly SonarIssue[];
  readonly reason: string;
}

export interface TirionResult {
  readonly executed: boolean;
  readonly status: "ok" | "failed" | "timeout" | "unverified_session" | "skipped_cli_missing" | "error";
  readonly returncode?: number | null;
  readonly sessionId?: string;
  readonly successfulTools?: number;
  readonly reason?: string;
}

export interface CmdResult {
  readonly code: number;
  readonly output: string;
}

export interface TirionInvocationOptions {
  readonly executable: string;
  readonly profile?: string;
  readonly model?: string;
  readonly instructionsFile?: string;
  readonly timeoutMs?: number;
  readonly maxModelRequests?: number;
  readonly allowedTools?: readonly string[];
}

export interface RemediationWorkflowOptions {
  readonly repoRoot: string;
  readonly stateDir: string;
  readonly projectKey?: string;
  readonly hostUrl?: string;
  readonly sonarToken?: string;
  readonly candidateIssue?: SonarIssue;
  readonly liveModel?: string;
  readonly modelProvider?: ModelProvider;
  readonly tirion?: TirionInvocationOptions;
  readonly tirionExecutor?: (prompt: string, worktreeDir: string, attempt: number) => Promise<TirionResult>;
  readonly cmdExecutor?: (cmd: string[], cwd: string) => Promise<CmdResult> | CmdResult;
  readonly fetchFn?: typeof fetch;
  readonly createPr?: boolean;
  readonly waitSonarSeconds?: number;
  readonly maxAttempts?: number;
  readonly hangBeforeStage?: "fixer" | "verifier";
  readonly ledgerPath?: string;
}

export interface LifecycleState {
  workflowRunId?: string;
  traceId?: string;
  stage: string;
  issueId: string;
  rule: string;
  component: string;
  expectedFile: string;
  risk?: RiskLevel;
  policyAction?: string;
  decision?: string;
  tirionSessionId?: string;
  candidateBranch?: string;
  candidateSha?: string;
  prUrl?: string;
  prNumber?: string;
  sonarAnalysisId?: string;
  qualityGate?: string;
  retryCount: number;
  verificationResults: Record<string, unknown>;
  finalStatus: string;
  updatedAt: string;
}

const DEFAULT_PROJECT_KEY = "GaneshNair007_cortex-nightshift-crew";
const DEFAULT_HOST_URL = "https://sonarcloud.io";
const DEFAULT_ALLOWED_TOOLS = ["read_slice", "apply_patch", "write_file", "list_dir", "grep"] as const;
const SESSION_RE = /^sess_[a-f0-9]+$/i;
const SHA40_RE = /^[a-f0-9]{40}$/i;
const SENSITIVE_ENV = new Set([
  "SONAR_TOKEN",
  "GITHUB_TOKEN",
  "GH_TOKEN",
  "OMEGA_BEARER_TOKEN",
  "CORTEX_OPERATOR_TOKEN",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN"
]);

function atomicJson(path: string, value: unknown): void {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2));
  renameSync(tmp, path);
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function appendEvent(dir: string, kind: string, data: Record<string, unknown> = {}): void {
  const path = join(dir, "events.jsonl");
  const prev = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (prev && !prev.endsWith("\n")) {
    throw new Error("Incomplete event journal; manual reconciliation required");
  }
  const identity = JSON.stringify({ kind, ...data });
  const exists = prev.split("\n").some((line) => {
    if (!line) return false;
    try {
      const { at: _at, ...rest } = JSON.parse(line) as Record<string, unknown>;
      return JSON.stringify(rest) === identity;
    } catch {
      return false;
    }
  });
  if (exists) return;
  appendFileSync(path, JSON.stringify({ at: new Date().toISOString(), kind, ...data }) + "\n");
}

function updateLifecycle(dir: string, patch: Partial<LifecycleState>): LifecycleState {
  const path = join(dir, "lifecycle.json");
  const base: LifecycleState = existsSync(path)
    ? readJson<LifecycleState>(path)
    : {
        stage: "init",
        issueId: "",
        rule: "",
        component: "",
        expectedFile: "",
        retryCount: 0,
        verificationResults: {},
        finalStatus: "in_progress",
        updatedAt: new Date().toISOString()
      };
  const next: LifecycleState = {
    ...base,
    ...patch,
    verificationResults: { ...base.verificationResults, ...(patch.verificationResults ?? {}) },
    updatedAt: new Date().toISOString()
  };
  atomicJson(path, next);
  return next;
}

export function issueFingerprint(issue: Pick<SonarIssue, "key" | "project" | "rule" | "component" | "message">): string {
  const project = issue.project.trim().toLowerCase();
  const key = issue.key.trim();
  const identity = key
    ? ["sonar", project, key]
    : [
        "finding",
        project,
        issue.rule.trim().toLowerCase(),
        issue.component.replaceAll("\\", "/").trim().toLowerCase(),
        issue.message.replace(/\s+/g, " ").trim().toLowerCase()
      ];
  return "NSI-" + createHash("sha256").update(JSON.stringify(identity)).digest("hex").slice(0, 12);
}

export function classifyRisk(issue: Pick<SonarIssue, "component" | "rule" | "message">): {
  risk: RiskLevel;
  policyAction: string;
  autoFixAllowed: boolean;
  reason: string;
} {
  const rel = (issue.component.split(":").at(-1) ?? "").replaceAll("\\", "/").toLowerCase();
  const haystack = `${rel} ${issue.rule.toLowerCase()} ${issue.message.toLowerCase()}`;
  if ([".env", "secret", "credential", "private_key", "payment", "billing", "policies.py"].some((k) => haystack.includes(k))) {
    return {
      risk: "CRITICAL",
      policyAction: "block_and_alert",
      autoFixAllowed: false,
      reason: "Touches secrets, credentials, payment, or core policy invariants."
    };
  }
  if (
    [".github/", "backend/security/", "backend/cortex/"].some((p) => rel.startsWith(p)) ||
    ["auth", "dockerfile", "package-lock.json", "requirements", "sonar-project.properties", "render.yaml"].some((k) =>
      haystack.includes(k)
    )
  ) {
    return {
      risk: "HIGH",
      policyAction: "require_approval",
      autoFixAllowed: false,
      reason: "Touches auth, CI workflows, Docker, dependencies, or quality-gate config."
    };
  }
  if (
    [".md", ".rst", ".txt"].some((ext) => rel.endsWith(ext)) ||
    ["unused", "lint:console", "documentation", "readme", "formatting", "dead script"].some((k) => haystack.includes(k))
  ) {
    return {
      risk: "LOW",
      policyAction: "auto_fix_and_verify",
      autoFixAllowed: true,
      reason: "Documentation, unused-code, or low-blast-radius maintenance item."
    };
  }
  return {
    risk: "MEDIUM",
    policyAction: "draft_pr",
    autoFixAllowed: true,
    reason: "Code quality, test, or non-critical bug eligible for bounded Tirion remediation and draft PR."
  };
}

export function safeBranchName(rule: string, component: string): string {
  const slug = rule.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "issue";
  const digest = createHash("sha256").update(`${rule}:${component}`).digest("hex").slice(0, 8);
  return `nightshift/fix-${slug}-${digest}`;
}

export function isValidTargetPath(component: string): { valid: boolean; expectedFile: string } {
  const expectedFile = (component.includes(":") ? component.slice(component.indexOf(":") + 1) : component)
    .replaceAll("\\", "/")
    .trim();
  if (!expectedFile || expectedFile.startsWith("/") || /^[a-z]:/i.test(expectedFile)) {
    return { valid: false, expectedFile };
  }
  const normalized = posix.normalize(expectedFile);
  if (normalized === "." || normalized === ".." || normalized.startsWith("../") || normalized === ".git" || normalized.startsWith(".git/")) {
    return { valid: false, expectedFile };
  }
  return { valid: true, expectedFile: normalized };
}

export function parseTirionResultJson(stdout: string, returncode: number | null): TirionResult {
  if (returncode !== 0) {
    return { executed: true, status: "failed", returncode };
  }
  try {
    const parsed = JSON.parse(stdout.trim()) as {
      session_id?: unknown;
      exit_code?: unknown;
      outcome?: { status?: unknown };
      tools?: { successes?: unknown };
    };
    const sid = parsed.session_id;
    const calls = parsed.tools?.successes;
    if (
      parsed.outcome?.status === "completed" &&
      parsed.exit_code === 0 &&
      typeof sid === "string" &&
      SESSION_RE.test(sid) &&
      typeof calls === "number" &&
      Number.isSafeInteger(calls) &&
      calls > 0
    ) {
      return { executed: true, status: "ok", returncode: 0, sessionId: sid, successfulTools: calls };
    }
  } catch {
    /* Non-JSON output cannot establish native tool-call provenance. */
  }
  return {
    executed: true,
    status: "unverified_session",
    returncode: 0,
    reason: "No verifiable native Tirion tool-call session evidence."
  };
}

export function isValidTirionEvidence(result: TirionResult): boolean {
  return (
    result.executed === true &&
    result.status === "ok" &&
    typeof result.sessionId === "string" &&
    SESSION_RE.test(result.sessionId) &&
    typeof result.successfulTools === "number" &&
    Number.isSafeInteger(result.successfulTools) &&
    result.successfulTools > 0
  );
}

export async function fetchSonarSnapshot(
  projectKey: string,
  hostUrl = DEFAULT_HOST_URL,
  token?: string,
  fetchFn: typeof fetch = fetch
): Promise<SonarSnapshot> {
  let base = hostUrl;
  while (base.endsWith("/")) base = base.slice(0, -1);
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;

  const get = async (path: string): Promise<Record<string, unknown> | null> => {
    try {
      const res = await fetchFn(base + path, { headers, signal: AbortSignal.timeout(15_000), redirect: "error" });
      if (!res.ok) return null;
      const body: unknown = await res.json();
      return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };

  const encoded = encodeURIComponent(projectKey);
  const [gate, listing] = await Promise.all([
    get(`/api/qualitygates/project_status?projectKey=${encoded}`),
    get(`/api/issues/search?componentKeys=${encoded}&resolved=false&ps=25`)
  ]);
  if (!gate || !listing) {
    return {
      available: false,
      projectKey,
      qualityGate: "UNKNOWN",
      openIssues: null,
      issues: [],
      error: !gate ? "quality_gate_unavailable" : "issues_search_unavailable"
    };
  }
  const status = (gate.projectStatus as { status?: unknown } | undefined)?.status;
  const rawIssues = listing.issues;
  const paging = listing.paging as { total?: unknown } | undefined;
  const total = paging?.total ?? listing.total;
  if (
    typeof status !== "string" ||
    !status.trim() ||
    !Array.isArray(rawIssues) ||
    typeof total !== "number" ||
    !Number.isSafeInteger(total) ||
    total < rawIssues.length ||
    (total > 0 && rawIssues.length === 0)
  ) {
    return {
      available: false,
      projectKey,
      qualityGate: "UNKNOWN",
      openIssues: null,
      issues: [],
      error: "malformed_sonar_response"
    };
  }
  const issues: SonarIssue[] = rawIssues.map((raw: Record<string, unknown>) => ({
    key: String(raw.key ?? ""),
    project: String(raw.project ?? projectKey),
    severity: String(raw.severity ?? "INFO"),
    type: String(raw.type ?? "CODE_SMELL"),
    rule: String(raw.rule ?? ""),
    component: String(raw.component ?? ""),
    line: typeof raw.line === "number" ? raw.line : undefined,
    message: String(raw.message ?? "")
  }));
  return { available: true, projectKey, qualityGate: status.trim(), openIssues: total, issues };
}

export async function verifyPrSonar(
  projectKey: string,
  pullRequest: string,
  expectedSha: string,
  hostUrl = DEFAULT_HOST_URL,
  token?: string,
  fetchFn: typeof fetch = fetch
): Promise<PrSonarVerdict> {
  if (!SHA40_RE.test(expectedSha)) {
    throw new Error("expectedSha must be a full 40-character hex commit SHA");
  }
  let base = hostUrl;
  while (base.endsWith("/")) base = base.slice(0, -1);
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;

  const baseVerdict: PrSonarVerdict = {
    status: "unverified",
    project: projectKey,
    pullRequest,
    revision: expectedSha,
    observedSha: null,
    analysisId: null,
    analysisDate: null,
    gate: null,
    conditions: [],
    issues: [],
    reason: "verification_unavailable"
  };

  const get = async (path: string): Promise<Record<string, unknown>> => {
    const res = await fetchFn(base + path, { headers, signal: AbortSignal.timeout(15_000), redirect: "error" });
    if (!res.ok) throw new Error(`HTTP_${res.status}`);
    const body: unknown = await res.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("BAD_JSON");
    return body as Record<string, unknown>;
  };

  try {
    const prList = await get(`/api/project_pull_requests/list?project=${encodeURIComponent(projectKey)}`);
    const prs = prList.pullRequests;
    if (!Array.isArray(prs)) throw new Error("BAD_PR_LIST");
    const match = prs.find(
      (p): p is Record<string, unknown> => Boolean(p && typeof p === "object" && String((p as Record<string, unknown>).key) === pullRequest)
    );
    if (!match) return { ...baseVerdict, status: "pending", reason: "pr_analysis_not_found" };

    const commitObj = match.commit as { sha?: unknown } | undefined;
    const observedSha = typeof commitObj?.sha === "string" ? commitObj.sha : null;
    const analysisId = String(match.pullRequestId ?? match.pullRequestUuidV1 ?? "") || null;
    const analysisDate = typeof match.analysisDate === "string" ? match.analysisDate : null;
    if (!observedSha || observedSha.toLowerCase() !== expectedSha.toLowerCase()) {
      return { ...baseVerdict, status: "unverified", observedSha, analysisId, analysisDate, reason: "analysis_revision_mismatch" };
    }

    const encodedProject = encodeURIComponent(projectKey);
    const encodedPr = encodeURIComponent(pullRequest);
    const [gateData, issueData] = await Promise.all([
      get(`/api/qualitygates/project_status?projectKey=${encodedProject}&pullRequest=${encodedPr}`),
      get(`/api/issues/search?componentKeys=${encodedProject}&pullRequest=${encodedPr}&resolved=false&ps=20`)
    ]);
    const ps = (gateData.projectStatus ?? {}) as { status?: unknown; conditions?: unknown };
    const gate = typeof ps.status === "string" ? ps.status : null;
    const conditions = Array.isArray(ps.conditions)
      ? ps.conditions
          .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object" && (c as Record<string, unknown>).status !== "OK"))
          .map((c) => ({
            metric: String(c.metricKey ?? ""),
            status: String(c.status ?? ""),
            actual: typeof c.actualValue === "string" ? c.actualValue : undefined,
            threshold: typeof c.errorThreshold === "string" ? c.errorThreshold : undefined
          }))
      : [];
    const issues: SonarIssue[] = Array.isArray(issueData.issues)
      ? issueData.issues
          .filter((i): i is Record<string, unknown> => Boolean(i && typeof i === "object"))
          .map((raw) => ({
            key: String(raw.key ?? ""),
            project: String(raw.project ?? projectKey),
            severity: String(raw.severity ?? "INFO"),
            type: String(raw.type ?? "CODE_SMELL"),
            rule: String(raw.rule ?? ""),
            component: String(raw.component ?? ""),
            line: typeof raw.line === "number" ? raw.line : undefined,
            message: String(raw.message ?? "")
          }))
      : [];

    if (gate === "OK") {
      return { ...baseVerdict, status: "verified", observedSha, analysisId, analysisDate, gate, conditions, issues, reason: "exact_pr_revision_and_gate_confirmed" };
    }
    if (gate === "ERROR" || gate === "WARN") {
      return { ...baseVerdict, status: "failed", observedSha, analysisId, analysisDate, gate, conditions, issues, reason: "quality_gate_not_passed" };
    }
    return { ...baseVerdict, status: "pending", observedSha, analysisId, analysisDate, gate, conditions, issues, reason: "quality_gate_pending" };
  } catch (err) {
    return { ...baseVerdict, status: "unverified", reason: `verification_unavailable:${err instanceof Error ? err.message : String(err)}` };
  }
}

function defaultRunCmd(cmd: string[], cwd: string): CmdResult {
  const [bin, ...args] = cmd;
  const res = spawnSync(bin, args, { cwd, shell: false, encoding: "utf8", timeout: 180_000 });
  if (res.error) {
    return { code: 127, output: `${res.error.name}: ${res.error.message}` };
  }
  return { code: res.status ?? 1, output: ((res.stdout ?? "") + "\n" + (res.stderr ?? "")).slice(-2000) };
}

function defaultTirionExecutor(options: TirionInvocationOptions) {
  return async (prompt: string, worktreeDir: string): Promise<TirionResult> => {
    const args: string[] = [];
    if (options.profile) args.push("--build-provider-profile", options.profile);
    if (options.model) args.push("--build-base-model", options.model);
    if (options.instructionsFile && existsSync(options.instructionsFile)) {
      args.push("--instructions-file", options.instructionsFile);
    }
    args.push(
      "--no-subagents",
      "--no-memory-auto-save",
      "--access",
      "workspace",
      "--max-model-requests",
      String(Math.max(1, options.maxModelRequests ?? 8))
    );
    for (const toolName of options.allowedTools ?? DEFAULT_ALLOWED_TOOLS) {
      args.push("--allow-tool", toolName);
    }
    args.push("--format", "result-json", "--prompt", prompt.startsWith("-") ? `Task: ${prompt}` : prompt);

    const workerEnv: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (!SENSITIVE_ENV.has(k.toUpperCase())) workerEnv[k] = v;
    }

    return new Promise<TirionResult>((resolveResult) => {
      const child = spawn(options.executable, args, {
        cwd: worktreeDir,
        env: workerEnv,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"]
      });
      let stdout = "";
      let timedOut = false;
      child.stdout.on("data", (chunk: Buffer) => {
        stdout = (stdout + chunk.toString("utf8")).slice(-1_000_000);
      });
      child.stderr.resume();
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, options.timeoutMs ?? 240_000);
      child.once("error", (err) => {
        clearTimeout(timer);
        resolveResult({ executed: false, status: "skipped_cli_missing", reason: err.message });
      });
      child.once("close", (code) => {
        clearTimeout(timer);
        if (timedOut) {
          resolveResult({ executed: true, status: "timeout", reason: "Tirion timed out." });
          return;
        }
        resolveResult(parseTirionResultJson(stdout, code));
      });
    });
  };
}

function createDeterministicCoordinator(): ModelProvider {
  return {
    id: "cortex-omega-deterministic-coordinator",
    supports: ["text"],
    billing: "free",
    async generate(request) {
      const latest = [...request.messages].reverse().find((m) => m.role === "user");
      const content = typeof latest?.content === "string" ? latest.content : "";
      return { content: content.slice(0, 600) };
    }
  };
}

function loadLedger(ledgerPath: string): Record<string, { status: string; updatedAt: string }> {
  if (!existsSync(ledgerPath)) return {};
  return readJson<Record<string, { status: string; updatedAt: string }>>(ledgerPath);
}

function saveLedgerEntry(ledgerPath: string, issueId: string, status: string): void {
  const data = loadLedger(ledgerPath);
  data[issueId] = { status, updatedAt: new Date().toISOString() };
  atomicJson(ledgerPath, data);
}

function extractPrUrl(text: string): string {
  return /https:\/\/github\.com\/[^\s]+\/pull\/\d+/.exec(text)?.[0] ?? "";
}

function extractPrNumber(url: string): string {
  return /\/pull\/(\d+)/.exec(url)?.[1] ?? "";
}

function renderMorningReport(state: LifecycleState, stateDir: string): string {
  const bucket = (match: boolean) => (match ? "YES" : "NO");
  const isVerified = state.finalStatus === "verified_exact_sonar_revision";
  const isTestsPassed = state.verificationResults.tests === "PASS";
  const isBlocked = state.finalStatus.startsWith("blocked_") || state.finalStatus.startsWith("deferred_");
  const isFailed = state.finalStatus.startsWith("rejected_") || state.finalStatus.startsWith("error_") || state.finalStatus.startsWith("skipped_tirion_");
  return [
    "# CORTEX Best-Tier Closed-Loop Morning Report",
    "",
    `**Generated:** \`${new Date().toISOString()}\``,
    `**Omega Workflow Run ID:** \`${state.workflowRunId ?? "N/A"}\``,
    `**Trace ID:** \`${state.traceId ?? "N/A"}\``,
    `**Final Status:** \`${state.finalStatus}\``,
    "",
    "## Stage Classification",
    "",
    "| Category | Flag |",
    "| --- | --- |",
    `| Proposed fix (PR opened) | ${bucket(Boolean(state.prUrl))} |`,
    `| Local tests & secret scan passed | ${bucket(isTestsPassed)} |`,
    `| SonarQube-passed (exact commit SHA verified) | ${bucket(isVerified)} |`,
    `| Blocked / deferred by policy or interruption | ${bucket(isBlocked)} |`,
    `| Failed attempt | ${bucket(isFailed)} |`,
    "",
    "## Evidence & Direct Links",
    "",
    `- **Issue ID:** \`${state.issueId || "none"}\``,
    `- **SonarQube Rule:** \`${state.rule || "none"}\``,
    `- **Target Component:** \`${state.component || "none"}\``,
    `- **Risk Tier:** \`${state.risk ?? "UNKNOWN"}\` (\`${state.policyAction ?? "none"}\`)`,
    `- **Tirion Session ID:** \`${state.tirionSessionId || "none"}\``,
    `- **Candidate Branch:** \`${state.candidateBranch || "none"}\``,
    `- **Candidate Commit SHA:** \`${state.candidateSha || "none"}\``,
    `- **Pull Request:** ${state.prUrl ? state.prUrl : "`none`"}`,
    `- **SonarQube Analysis ID:** \`${state.sonarAnalysisId || "none"}\``,
    `- **SonarQube Quality Gate:** \`${state.qualityGate ?? "UNKNOWN"}\``,
    `- **Retry Count:** \`${state.retryCount}\``,
    `- **Lifecycle Checkpoint:** \`${join(stateDir, "lifecycle.json")}\``,
    `- **Event Journal:** \`${join(stateDir, "events.jsonl")}\``,
    "",
    "## Verification Results",
    "",
    "```json",
    JSON.stringify(state.verificationResults, null, 2),
    "```",
    "",
    "Human approval remains required before merging any pull request into `main`.",
    ""
  ].join("\n");
}

function createRemediationRunner(options: RemediationWorkflowOptions) {
  const stateDir = resolve(options.stateDir);
  mkdirSync(stateDir, { recursive: true });
  const repoRoot = resolve(options.repoRoot);
  const projectKey = options.projectKey ?? process.env.SONAR_PROJECT_KEY ?? DEFAULT_PROJECT_KEY;
  const hostUrl = options.hostUrl ?? process.env.SONAR_HOST_URL ?? DEFAULT_HOST_URL;
  const sonarToken = options.sonarToken ?? process.env.SONAR_TOKEN;
  const ledgerPath = options.ledgerPath ?? join(stateDir, "ledger.json");
  const fetchFn = options.fetchFn ?? fetch;
  const runCmd = options.cmdExecutor ?? defaultRunCmd;
  const maxAttempts = Math.max(1, options.maxAttempts ?? 2);
  const model: ModelProvider =
    options.modelProvider ??
    (options.liveModel
      ? createLiveProviderFromEnv({ ...process.env, OMEGA_LIVE_MODEL: options.liveModel }) ?? createDeterministicCoordinator()
      : createDeterministicCoordinator());

  const tirionOpts: TirionInvocationOptions = options.tirion ?? {
    executable: process.env.TIRION_BIN ?? "tirion",
    profile: process.env.TIRION_PROVIDER_PROFILE,
    model: process.env.TIRION_BASE_MODEL,
    instructionsFile: join(repoRoot, "nightshift", "tirion", "compact_instructions.md")
  };
  const runTirion = options.tirionExecutor ?? defaultTirionExecutor(tirionOpts);

  const tools = new ToolRegistry();

  // 1. SCOUT tool: retrieve real SonarQube findings & check deduplication ledger
  tools.register(
    tool({
      name: "scout_sonar",
      description: "Fetch real unresolved SonarQube findings and check issue deduplication ledger.",
      inputSchema: {},
      execute: async () => {
        const snapshot = options.candidateIssue
          ? {
              available: true,
              projectKey,
              qualityGate: "OK",
              openIssues: 1,
              issues: [options.candidateIssue]
            }
          : await fetchSonarSnapshot(projectKey, hostUrl, sonarToken, fetchFn);
        if (!snapshot.available) {
          updateLifecycle(stateDir, { stage: "scout_blocked_unavailable", finalStatus: "blocked_sonar_unavailable" });
          appendEvent(stateDir, "scout.blocked", { reason: snapshot.error ?? "sonar_unavailable" });
          return {
            available: false,
            issueJson: "null",
            alreadyHandled: false,
            priorStatus: "",
            reason: snapshot.error ?? "sonar_unavailable",
            qualityGate: "UNKNOWN"
          };
        }
        const issue = snapshot.issues[0] ?? null;
        if (!issue) {
          updateLifecycle(stateDir, { stage: "scout_clean", finalStatus: "no_open_issues", qualityGate: snapshot.qualityGate });
          appendEvent(stateDir, "scout.clean", { qualityGate: snapshot.qualityGate });
          return {
            available: true,
            issueJson: "null",
            alreadyHandled: false,
            priorStatus: "",
            reason: "no_open_issues",
            qualityGate: snapshot.qualityGate
          };
        }
        const issueId = issueFingerprint(issue);
        const ledger = loadLedger(ledgerPath);
        const prior = ledger[issueId];
        const alreadyHandled = Boolean(
          prior && ["verified", "pr_created", "blocked", "deferred", "escalated"].includes(prior.status)
        );
        updateLifecycle(stateDir, {
          stage: "scout_completed",
          issueId,
          rule: issue.rule,
          component: issue.component,
          expectedFile: isValidTargetPath(issue.component).expectedFile,
          qualityGate: snapshot.qualityGate
        });
        appendEvent(stateDir, "scout.completed", { issueId, rule: issue.rule, component: issue.component, alreadyHandled });
        return {
          available: true,
          issueJson: JSON.stringify({ ...issue, issueId }),
          alreadyHandled,
          priorStatus: prior?.status ?? "",
          reason: "finding_retrieved",
          qualityGate: snapshot.qualityGate
        };
      }
    })
  );

  // 2. TRIAGER policy tool: deterministic risk gating (LOW/MEDIUM/HIGH/CRITICAL)
  tools.register(
    tool({
      name: "triage_policy",
      description: "Apply deterministic risk policy to approve, defer, or block the finding.",
      inputSchema: { issueJson: "string", alreadyHandled: "boolean", available: "boolean" },
      execute: ({ issueJson, alreadyHandled, available }: { issueJson: string; alreadyHandled: boolean; available: boolean }) => {
        if (!available) {
          return { approved: false, decision: "blocked_sonar_unavailable", risk: "UNKNOWN", policyAction: "block", expectedFile: "" };
        }
        const issue = JSON.parse(issueJson) as (SonarIssue & { issueId?: string }) | null;
        if (!issue) {
          return { approved: false, decision: "no_open_issues", risk: "LOW", policyAction: "none", expectedFile: "" };
        }
        const issueId = issue.issueId ?? issueFingerprint(issue);
        if (alreadyHandled) {
          updateLifecycle(stateDir, { stage: "triage_skipped", finalStatus: "skipped_already_handled" });
          appendEvent(stateDir, "triager.skipped", { issueId, reason: "already_handled" });
          return { approved: false, decision: "skipped_already_handled", risk: classifyRisk(issue).risk, policyAction: "skip", expectedFile: "" };
        }
        const target = isValidTargetPath(issue.component);
        if (!target.valid) {
          updateLifecycle(stateDir, { stage: "triage_blocked", finalStatus: "blocked_invalid_target_path" });
          saveLedgerEntry(ledgerPath, issueId, "blocked");
          return { approved: false, decision: "blocked_invalid_target_path", risk: "CRITICAL", policyAction: "block", expectedFile: "" };
        }
        const risk = classifyRisk(issue);
        if (risk.risk === "CRITICAL") {
          updateLifecycle(stateDir, { stage: "triage_blocked", risk: risk.risk, policyAction: risk.policyAction, finalStatus: "blocked_critical_risk" });
          saveLedgerEntry(ledgerPath, issueId, "blocked");
          appendEvent(stateDir, "triager.blocked", { issueId, risk: risk.risk });
          return { approved: false, decision: "blocked_critical_risk", risk: risk.risk, policyAction: risk.policyAction, expectedFile: "" };
        }
        if (risk.risk === "HIGH") {
          updateLifecycle(stateDir, { stage: "triage_deferred", risk: risk.risk, policyAction: risk.policyAction, finalStatus: "deferred_needs_approval" });
          saveLedgerEntry(ledgerPath, issueId, "deferred");
          appendEvent(stateDir, "triager.deferred", { issueId, risk: risk.risk });
          return { approved: false, decision: "deferred_needs_approval", risk: risk.risk, policyAction: risk.policyAction, expectedFile: "" };
        }
        updateLifecycle(stateDir, {
          stage: "triage_approved",
          risk: risk.risk,
          policyAction: risk.policyAction,
          decision: "approved_for_tirion"
        });
        appendEvent(stateDir, "triager.approved", { issueId, risk: risk.risk, expectedFile: target.expectedFile });
        return {
          approved: true,
          decision: "approved_for_tirion",
          risk: risk.risk,
          policyAction: risk.policyAction,
          expectedFile: target.expectedFile
        };
      }
    })
  );

  // 3. FIXER tool: MANDATORY delegation to native Tirion CLI inside isolated worktree
  tools.register(
    tool({
      name: "delegate_tirion",
      description: "Delegate the approved coding fix strictly to Sonar Tirion inside an isolated git worktree.",
      inputSchema: { issueJson: "string", approved: "boolean", decision: "string", expectedFile: "string" },
      execute: async ({
        issueJson,
        approved,
        decision,
        expectedFile
      }: {
        issueJson: string;
        approved: boolean;
        decision: string;
        expectedFile: string;
      }) => {
        if (!approved) {
          return { status: decision, worktreeDir: "", branch: "", tirionSessionId: "" };
        }
        if (options.hangBeforeStage === "fixer") {
          writeFileSync(join(stateDir, "interruption-ready"), "fixer");
          appendEvent(stateDir, "fixer.waiting");
          await new Promise<void>(() => {
            setInterval(() => {}, 1000);
          });
        }

        const issue = JSON.parse(issueJson) as SonarIssue & { issueId?: string };
        const issueId = issue.issueId ?? issueFingerprint(issue);
        const intentPath = join(stateDir, "tirion-attempt.json");
        const completedPath = join(stateDir, "tirion-result.json");
        if (existsSync(completedPath)) {
          const cached = readJson<{ status: string; worktreeDir: string; branch: string; tirionSessionId: string; successfulTools: number }>(completedPath);
          appendEvent(stateDir, "fixer.reused_completed", { tirionSessionId: cached.tirionSessionId });
          return cached;
        }
        if (existsSync(intentPath)) {
          updateLifecycle(stateDir, { stage: "fixer_uncertain", finalStatus: "blocked_uncertain_previous_attempt" });
          appendEvent(stateDir, "fixer.blocked_uncertain", { issueId });
          return { status: "blocked_uncertain_previous_attempt", worktreeDir: "", branch: "", tirionSessionId: "" };
        }

        const branch = safeBranchName(issue.rule, issue.component);
        const worktreeDir = mkdtempSync(join(tmpdir(), "cortex-omega-tirion-"));
        const wtRes = await runCmd(["git", "worktree", "add", "--detach", worktreeDir, "HEAD"], repoRoot);
        if (wtRes.code !== 0) {
          updateLifecycle(stateDir, { stage: "fixer_error_worktree", finalStatus: "error_worktree_create" });
          return { status: "error_worktree_create", worktreeDir, branch, tirionSessionId: "" };
        }
        const targetPath = join(worktreeDir, expectedFile);
        const realRoot = realpathSync(worktreeDir);
        if (existsSync(targetPath)) {
          const stat = lstatSync(targetPath);
          const realTarget = realpathSync(targetPath);
          if (stat.isSymbolicLink() || !realTarget.startsWith(realRoot)) {
            updateLifecycle(stateDir, { stage: "fixer_blocked_symlink", finalStatus: "blocked_symlink_or_outside_target" });
            return { status: "blocked_symlink_or_outside_target", worktreeDir, branch, tirionSessionId: "" };
          }
        }
        const brRes = await runCmd(["git", "switch", "-c", branch], worktreeDir);
        if (brRes.code !== 0) {
          updateLifecycle(stateDir, { stage: "fixer_error_branch", finalStatus: "error_branch_create" });
          return { status: "error_branch_create", worktreeDir, branch, tirionSessionId: "" };
        }

        const prompt = [
          `Fix SonarQube rule ${issue.rule} in ${expectedFile}${issue.line ? ` (line ${issue.line})` : ""}: ${issue.message}.`,
          `Only modify ${expectedFile}. Do not touch unrelated files, secrets, or .env files.`,
          "Do not add NOSONAR, # nosec, eslint-disable, or weaken tests/quality gates."
        ].join(" ");

        atomicJson(intentPath, { at: new Date().toISOString(), issueId, branch, expectedFile, worktreeDir });
        updateLifecycle(stateDir, { stage: "fixer_tirion_in_progress", candidateBranch: branch });
        const tirionRes = await runTirion(prompt, worktreeDir, 1);
        if (!tirionRes.executed || tirionRes.status !== "ok") {
          const status = `skipped_tirion_${tirionRes.status}`;
          updateLifecycle(stateDir, { stage: status, finalStatus: status, verificationResults: { tirion: tirionRes } });
          saveLedgerEntry(ledgerPath, issueId, "escalated");
          appendEvent(stateDir, "fixer.tirion_failed", { issueId, status });
          return { status, worktreeDir, branch, tirionSessionId: "" };
        }
        if (!isValidTirionEvidence(tirionRes)) {
          updateLifecycle(stateDir, { stage: "rejected_unverified_tirion_session", finalStatus: "rejected_unverified_tirion_session" });
          saveLedgerEntry(ledgerPath, issueId, "escalated");
          appendEvent(stateDir, "fixer.unverified_session", { issueId });
          return { status: "rejected_unverified_tirion_session", worktreeDir, branch, tirionSessionId: "" };
        }

        const payload = {
          status: "tirion_completed",
          worktreeDir,
          branch,
          tirionSessionId: tirionRes.sessionId!,
          successfulTools: tirionRes.successfulTools!
        };
        atomicJson(completedPath, payload);
        updateLifecycle(stateDir, {
          stage: "fixer_completed",
          candidateBranch: branch,
          tirionSessionId: tirionRes.sessionId!,
          verificationResults: { tirion: tirionRes }
        });
        appendEvent(stateDir, "fixer.tirion_completed", { issueId, sessionId: tirionRes.sessionId, successfulTools: tirionRes.successfulTools });
        return payload;
      }
    })
  );

  // 4. VERIFIER tool: diff isolation, tests, secret scan, candidate branch/PR, exact Sonar PR SHA
  tools.register(
    tool({
      name: "verify_candidate",
      description: "Verify Tirion diff, run tests and secret scan, open draft PR, and confirm exact-SHA SonarQube gate.",
      inputSchema: { issueJson: "string", fixerStatus: "string", worktreeDir: "string", branch: "string", expectedFile: "string", tirionSessionId: "string" },
      execute: async ({
        issueJson,
        fixerStatus,
        worktreeDir,
        branch,
        expectedFile,
        tirionSessionId
      }: {
        issueJson: string;
        fixerStatus: string;
        worktreeDir: string;
        branch: string;
        expectedFile: string;
        tirionSessionId: string;
      }) => {
        if (fixerStatus !== "tirion_completed") {
          return { status: fixerStatus, prUrl: "", candidateSha: "", sonarAnalysisId: "", qualityGate: "UNKNOWN" };
        }
        if (options.hangBeforeStage === "verifier") {
          writeFileSync(join(stateDir, "interruption-ready"), "verifier");
          appendEvent(stateDir, "verifier.waiting");
          await new Promise<void>(() => {
            setInterval(() => {}, 1000);
          });
        }

        const issue = JSON.parse(issueJson) as SonarIssue & { issueId?: string };
        const issueId = issue.issueId ?? issueFingerprint(issue);

        const statusRes = await runCmd(["git", "status", "--porcelain", "--untracked-files=all"], worktreeDir);
        const changed = statusRes.output
          .split(/\r?\n/)
          .filter((l) => l.length >= 4)
          .map((l) => l.slice(3).trim().replaceAll("\\", "/"));
        if (statusRes.code !== 0 || changed.length === 0 || changed.some((f) => f !== expectedFile)) {
          updateLifecycle(stateDir, {
            stage: "verifier_rejected_diff",
            finalStatus: "rejected_unapproved_diff",
            verificationResults: { diff: "FAIL", changedFiles: changed }
          });
          saveLedgerEntry(ledgerPath, issueId, "escalated");
          appendEvent(stateDir, "verifier.rejected_diff", { issueId, changed });
          return { status: "rejected_unapproved_diff", prUrl: "", candidateSha: "", sonarAnalysisId: "", qualityGate: "UNKNOWN" };
        }
        const diffCheck = await runCmd(["git", "diff", "--check", "HEAD", "--", expectedFile], worktreeDir);
        if (diffCheck.code !== 0) {
          updateLifecycle(stateDir, { stage: "verifier_invalid_diff", finalStatus: "rejected_invalid_diff", verificationResults: { diff: "FAIL" } });
          return { status: "rejected_invalid_diff", prUrl: "", candidateSha: "", sonarAnalysisId: "", qualityGate: "UNKNOWN" };
        }

        const targetPkg = join(worktreeDir, "package.json");
        let testCmd: string[] = ["python", "-m", "pytest", "-q"];
        let testCwd = worktreeDir;
        if (existsSync(targetPkg)) {
          const hasNodeModules = existsSync(join(worktreeDir, "node_modules"));
          if (!hasNodeModules && expectedFile.toLowerCase().endsWith(".md")) {
            testCmd = [
              process.execPath,
              "-e",
              "const fs=require('node:fs');const txt=fs.readFileSync(process.argv[1],'utf8');if(!txt.trim())process.exit(1);console.log('docs_sanity=PASS');",
              join(worktreeDir, expectedFile)
            ];
            testCwd = repoRoot;
          } else {
            const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
            const pkg = readJson<{ scripts?: Record<string, string> }>(targetPkg);
            if (pkg.scripts?.test) testCmd = [npmBin, "test", "--silent"];
            else if (pkg.scripts?.typecheck) testCmd = [npmBin, "run", "typecheck"];
          }
        }
        const testRes = await runCmd(testCmd, testCwd);
        if (testRes.code !== 0) {
          updateLifecycle(stateDir, {
            stage: "verifier_tests_failed",
            finalStatus: "rejected_tests_failed",
            verificationResults: { diff: "PASS", tests: "FAIL", testOutput: testRes.output.slice(-600) }
          });
          saveLedgerEntry(ledgerPath, issueId, "escalated");
          appendEvent(stateDir, "verifier.tests_failed", { issueId });
          return { status: "rejected_tests_failed", prUrl: "", candidateSha: "", sonarAnalysisId: "", qualityGate: "UNKNOWN" };
        }

        const secRes = await runCmd(["python", "-m", "backend.nightshift.scan_workspace", join(worktreeDir, expectedFile)], repoRoot);
        if (secRes.code !== 0) {
          updateLifecycle(stateDir, {
            stage: "verifier_secret_scan_failed",
            finalStatus: "rejected_secret_scan_failed",
            verificationResults: { diff: "PASS", tests: "PASS", secrets: "FAIL" }
          });
          saveLedgerEntry(ledgerPath, issueId, "escalated");
          appendEvent(stateDir, "verifier.secret_scan_failed", { issueId });
          return { status: "rejected_secret_scan_failed", prUrl: "", candidateSha: "", sonarAnalysisId: "", qualityGate: "UNKNOWN" };
        }

        updateLifecycle(stateDir, {
          stage: "verifier_local_passed",
          finalStatus: "tests_passed_sonar_pending",
          verificationResults: { diff: "PASS", tests: "PASS", secrets: "PASS" }
        });
        appendEvent(stateDir, "verifier.local_passed", { issueId, branch, tirionSessionId });

        if (!options.createPr) {
          return { status: "tests_passed_sonar_pending", prUrl: "", candidateSha: "", sonarAnalysisId: "", qualityGate: "UNKNOWN" };
        }

        const commitMsg = `fix(sonar): address ${issue.rule} in ${expectedFile}`;
        const addRes = await runCmd(["git", "add", "--", expectedFile], worktreeDir);
        if (addRes.code !== 0) return { status: "error_stage_failed", prUrl: "", candidateSha: "", sonarAnalysisId: "", qualityGate: "UNKNOWN" };
        const commitRes = await runCmd(["git", "commit", "-m", commitMsg], worktreeDir);
        if (commitRes.code !== 0) return { status: "no_changes_to_commit", prUrl: "", candidateSha: "", sonarAnalysisId: "", qualityGate: "UNKNOWN" };
        const shaRes = await runCmd(["git", "rev-parse", "HEAD"], worktreeDir);
        const candidateSha = shaRes.output.trim().split(/\r?\n/).at(-1)?.trim() ?? "";

        const pushIntent = join(stateDir, "push-attempt.json");
        if (existsSync(pushIntent)) {
          return { status: "blocked_uncertain_previous_push", prUrl: "", candidateSha, sonarAnalysisId: "", qualityGate: "UNKNOWN" };
        }
        atomicJson(pushIntent, { at: new Date().toISOString(), branch, candidateSha });
        const pushRes = await runCmd(["git", "push", "-u", "origin", branch], worktreeDir);
        if (pushRes.code !== 0) {
          updateLifecycle(stateDir, { stage: "verifier_push_failed", finalStatus: "error_push_failed", candidateSha });
          return { status: "error_push_failed", prUrl: "", candidateSha, sonarAnalysisId: "", qualityGate: "UNKNOWN" };
        }

        const prIntent = join(stateDir, "pr-attempt.json");
        if (existsSync(prIntent)) {
          return { status: "blocked_uncertain_previous_pr", prUrl: "", candidateSha, sonarAnalysisId: "", qualityGate: "UNKNOWN" };
        }
        atomicJson(prIntent, { at: new Date().toISOString(), branch, candidateSha });
        const prBody = [
          `Omega-orchestrated Night Shift remediation delegated to **Sonar Tirion** (\`${tirionSessionId}\`).`,
          "",
          `- Rule: \`${issue.rule}\``,
          `- Candidate Commit SHA: \`${candidateSha}\``,
          "- Diff Isolation: PASS",
          "- Local Tests: PASS",
          "- Secret Scan: PASS",
          "",
          "SonarQube Cloud quality gate on this exact commit SHA is required before merge. Human approval remains mandatory."
        ].join("\n");
        const prRes = await runCmd(["gh", "pr", "create", "--draft", "--base", "main", "--title", commitMsg, "--body", prBody], worktreeDir);
        if (prRes.code !== 0) {
          updateLifecycle(stateDir, { stage: "verifier_pr_failed", finalStatus: "error_pr_create", candidateSha });
          return { status: "error_pr_create", prUrl: "", candidateSha, sonarAnalysisId: "", qualityGate: "UNKNOWN" };
        }
        const prUrl = extractPrUrl(prRes.output);
        const prNumber = extractPrNumber(prUrl);

        const waitDeadline = Date.now() + (options.waitSonarSeconds ?? 0) * 1000;
        let verdict: PrSonarVerdict = await verifyPrSonar(projectKey, prNumber, candidateSha, hostUrl, sonarToken, fetchFn);
        while (verdict.status === "pending" && Date.now() < waitDeadline) {
          await new Promise((r) => setTimeout(r, 15_000));
          verdict = await verifyPrSonar(projectKey, prNumber, candidateSha, hostUrl, sonarToken, fetchFn);
        }

        let finalStatus = "draft_pr_opened_sonar_pending";
        if (verdict.status === "verified" && verdict.gate === "OK") finalStatus = "verified_exact_sonar_revision";
        else if (verdict.reason === "analysis_revision_mismatch") finalStatus = "blocked_commit_sha_mismatch";
        else if (verdict.status === "failed") finalStatus = "blocked_sonar_gate_failed";

        saveLedgerEntry(
          ledgerPath,
          issueId,
          finalStatus === "verified_exact_sonar_revision" ? "verified" : finalStatus.startsWith("blocked_") ? "blocked" : "pr_created"
        );
        updateLifecycle(stateDir, {
          stage: finalStatus,
          finalStatus,
          candidateSha,
          prUrl,
          prNumber,
          sonarAnalysisId: verdict.analysisId ?? "",
          qualityGate: verdict.gate ?? "UNKNOWN",
          verificationResults: { diff: "PASS", tests: "PASS", secrets: "PASS", sonarqube: verdict }
        });
        appendEvent(stateDir, "verifier.sonar_checked", {
          issueId,
          prUrl,
          candidateSha,
          sonarAnalysisId: verdict.analysisId,
          gate: verdict.gate,
          status: finalStatus
        });
        return {
          status: finalStatus,
          prUrl,
          candidateSha,
          sonarAnalysisId: verdict.analysisId ?? "",
          qualityGate: verdict.gate ?? "UNKNOWN"
        };
      }
    })
  );

  // 5. SCRIBE tool: compile accurate morning report with exact links and classification
  tools.register(
    tool({
      name: "write_handoff",
      description: "Write the structured Morning Report separating proposed, tested, SonarQube-verified, blocked, and failed items.",
      inputSchema: { finalStatus: "string" },
      execute: ({ finalStatus }: { finalStatus: string }) => {
        const state = updateLifecycle(stateDir, { stage: "scribe_completed", finalStatus });
        const markdown = renderMorningReport(state, stateDir);
        const reportPath = join(stateDir, "MORNING_REPORT.md");
        writeFileSync(reportPath, markdown);
        atomicJson(join(stateDir, "report.json"), state);
        appendEvent(stateDir, "scribe.completed", { finalStatus, reportPath });
        return { reportPath, finalStatus };
      }
    })
  );

  const scoutAgent = {
    id: "scout",
    name: "SCOUT",
    model: model.id,
    tools: [],
    instructions: "Summarize the retrieved SonarQube finding accurately. Never invent issues or claim unavailable scans are clean."
  };
  const triagerAgent = {
    id: "triager",
    name: "TRIAGER",
    model: model.id,
    tools: [],
    instructions: "Evaluate severity and blast radius conservatively. Defer HIGH and block CRITICAL findings for human control."
  };
  const fixerAgent = {
    id: "fixer",
    name: "FIXER",
    model: model.id,
    tools: [],
    instructions: "Never write or patch source code directly. Delegate every authorised code modification to Sonar Tirion via tool handoff."
  };
  const verifierAgent = {
    id: "verifier",
    name: "VERIFIER",
    model: model.id,
    tools: [],
    instructions: "Verify diff scope, tests, secret scan, candidate SHA, and SonarQube Cloud quality gate. Never treat local tests as a passing gate."
  };
  const scribeAgent = {
    id: "scribe",
    name: "SCRIBE",
    model: model.id,
    tools: [],
    instructions: "Compile an honest morning report distinguishing proposed, tested, SonarQube-passed, blocked, and failed attempts."
  };

  const workflow = defineWorkflow({
    id: "cortex-best-remediation-v1",
    name: "CORTEX Closed-Loop Remediation (Omega -> Tirion -> SonarQube)",
    steps: [
      inputStep(),
      toolStep("scout_sonar", "scout_sonar", { arguments: {} }),
      agentStep("scout", scoutAgent, {
        input: "Review SonarQube scan result (available={{nodes.scout_sonar.content.available}}): {{nodes.scout_sonar.content.issueJson}}"
      }),
      agentStep("triager", triagerAgent, {
        input: "Prepare risk triage handoff for finding: {{nodes.scout_sonar.content.issueJson}}"
      }),
      toolStep("triage_policy", "triage_policy", {
        arguments: {
          issueJson: "{{nodes.scout_sonar.content.issueJson}}",
          alreadyHandled: "{{nodes.scout_sonar.content.alreadyHandled}}",
          available: "{{nodes.scout_sonar.content.available}}"
        }
      }),
      agentStep("fixer", fixerAgent, {
        input: "Prepare mandatory Tirion delegation (approved={{nodes.triage_policy.content.approved}}, decision={{nodes.triage_policy.content.decision}}). Do not edit code directly."
      }),
      toolStep("delegate_tirion", "delegate_tirion", {
        arguments: {
          issueJson: "{{nodes.scout_sonar.content.issueJson}}",
          approved: "{{nodes.triage_policy.content.approved}}",
          decision: "{{nodes.triage_policy.content.decision}}",
          expectedFile: "{{nodes.triage_policy.content.expectedFile}}"
        }
      }),
      toolStep("verify_candidate", "verify_candidate", {
        arguments: {
          issueJson: "{{nodes.scout_sonar.content.issueJson}}",
          fixerStatus: "{{nodes.delegate_tirion.content.status}}",
          worktreeDir: "{{nodes.delegate_tirion.content.worktreeDir}}",
          branch: "{{nodes.delegate_tirion.content.branch}}",
          expectedFile: "{{nodes.triage_policy.content.expectedFile}}",
          tirionSessionId: "{{nodes.delegate_tirion.content.tirionSessionId}}"
        }
      }),
      agentStep("verifier", verifierAgent, {
        input: "Record candidate verification outcome: status={{nodes.verify_candidate.content.status}}, sha={{nodes.verify_candidate.content.candidateSha}}, gate={{nodes.verify_candidate.content.qualityGate}}"
      }),
      agentStep("scribe", scribeAgent, {
        input: "Compile final morning handoff for status={{nodes.verify_candidate.content.status}} and pr={{nodes.verify_candidate.content.prUrl}}"
      }),
      toolStep("write_handoff", "write_handoff", {
        arguments: { finalStatus: "{{nodes.verify_candidate.content.status}}" }
      }),
      outputStep("final", { inputFrom: "nodes.verify_candidate.content" })
    ]
  }).workflow;

  const runner = new AgentWorkflowRunner({
    runtime: new OmegaRuntime({ tools, providers: new ProviderRegistry().register(model) }),
    agents: [scoutAgent, triagerAgent, fixerAgent, verifierAgent, scribeAgent],
    onEvent: (evt) => {
      const record = evt as { kind?: string; workflowRunId?: string; checkpoint?: { phase: string; superstep: number; completedNodeIds?: string[]; nextNodeIds?: string[] } };
      if (record.kind === "workflow.checkpointed" && record.checkpoint) {
        const cp = record.checkpoint;
        atomicJson(join(stateDir, "checkpoint.json"), { workflowRunId: record.workflowRunId, checkpoint: cp });
        updateLifecycle(stateDir, {
          workflowRunId: String(record.workflowRunId ?? ""),
          stage: `checkpoint_${cp.phase}_${cp.superstep}`
        });
        appendEvent(stateDir, "workflow.checkpointed", {
          workflowRunId: record.workflowRunId,
          phase: cp.phase,
          superstep: cp.superstep,
          completed: cp.completedNodeIds,
          next: cp.nextNodeIds
        });
      }
    }
  });

  // Expose maxAttempts for future callers/logging
  void maxAttempts;
  return { runner, workflow, stateDir };
}

export async function runRemediationWorkflow(options: RemediationWorkflowOptions, resume = false) {
  const { runner, workflow, stateDir } = createRemediationRunner(options);
  const cpPath = join(stateDir, "checkpoint.json");
  const saved = resume && existsSync(cpPath) ? readJson<{ checkpoint: { state: { input: Record<string, string> } } }>(cpPath) : undefined;
  const input = { job: "closed-loop-remediation" };
  const result = saved
    ? await runner.resume(workflow, { input: saved.checkpoint.state.input }, { checkpoint: saved.checkpoint } as never)
    : await runner.run(workflow, { input });
  const traceId = `trace_${createHash("sha256").update(String(result.id ?? Date.now())).digest("hex").slice(0, 16)}`;
  updateLifecycle(stateDir, { workflowRunId: String(result.id ?? ""), traceId });
  atomicJson(join(stateDir, "result.json"), result);
  appendEvent(stateDir, "workflow.finished", { status: result.status, workflowRunId: result.id, traceId });
  return { result, lifecycle: readJson<LifecycleState>(join(stateDir, "lifecycle.json")), stateDir };
}

export async function pullThePlugRemediation(stateDir: string, repoRoot: string, stage: "fixer" | "verifier" = "verifier") {
  if (existsSync(stateDir) && readdirSync(stateDir).length > 0) {
    throw new Error("Demo state directory must be empty");
  }
  mkdirSync(stateDir, { recursive: true });
  const child = spawn(
    process.execPath,
    [fileURLToPath(import.meta.url), "--hang", stage, stateDir, repoRoot],
    { stdio: "ignore" }
  );
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolveExit, rejectExit) => {
    child.once("exit", (code, signal) => resolveExit({ code, signal }));
    child.once("error", rejectExit);
  });
  const deadline = Date.now() + 60_000;
  try {
    while (!existsSync(join(stateDir, "interruption-ready"))) {
      if (child.exitCode !== null || Date.now() > deadline) {
        throw new Error(`Workflow did not reach interruption stage ${stage}`);
      }
      await new Promise((r) => setTimeout(r, 30));
    }
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  const stopped = await exited;
  const before = readJson<{ workflowRunId: string; checkpoint: { phase: string; superstep: number; completedNodeIds: string[] } }>(
    join(stateDir, "checkpoint.json")
  );
  return { at: new Date().toISOString(), stage, stopped, checkpointBeforeKill: before };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [mode, arg1, arg2, arg3] = process.argv.slice(2);
  if (mode === "--hang") {
    const stage = (arg1 === "fixer" ? "fixer" : "verifier") as "fixer" | "verifier";
    const stateDir = arg2;
    const repoRoot = arg3 ?? process.cwd();
    const issuePath = process.env.CORTEX_CANDIDATE_ISSUE_JSON;
    const candidateIssue = issuePath ? readJson<SonarIssue>(issuePath) : undefined;
    await runRemediationWorkflow({ repoRoot, stateDir, candidateIssue, hangBeforeStage: stage }, false);
  } else if (mode === "--run" || mode === "--resume") {
    const stateDir = arg1;
    const repoRoot = arg2 ?? process.cwd();
    const issuePath = process.env.CORTEX_CANDIDATE_ISSUE_JSON;
    const candidateIssue = issuePath ? readJson<SonarIssue>(issuePath) : undefined;
    const out = await runRemediationWorkflow(
      {
        repoRoot,
        stateDir,
        candidateIssue,
        liveModel: process.env.OMEGA_LIVE_MODEL,
        createPr: process.env.CORTEX_CREATE_PR === "1",
        waitSonarSeconds: Number(process.env.CORTEX_WAIT_SONAR_SECONDS ?? 0),
        tirion: {
          executable: process.env.TIRION_BIN ?? "tirion",
          profile: process.env.TIRION_PROVIDER_PROFILE,
          model: process.env.TIRION_BASE_MODEL,
          instructionsFile: join(repoRoot, "nightshift", "tirion", "compact_instructions.md")
        }
      },
      mode === "--resume"
    );
    console.log(JSON.stringify({ status: out.result.status, finalStatus: out.lifecycle.finalStatus, stateDir: out.stateDir }, null, 2));
    if (out.result.status !== "succeeded") process.exitCode = 1;
  } else {
    throw new Error("Usage: node --import tsx src/remediation-workflow.ts --run|--resume|--hang STATE_DIR [REPO_ROOT]");
  }
}
