/**
 * Night Shift Crew edge module for Cloudflare Workers.
 *
 * Pure Web/Fetch/WebCrypto implementation (no node:fs or cloudflare:* virtual
 * imports) so it executes identically in Cloudflare Workers and Node Vitest.
 */

export type RiskLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export type PolicyAction =
  | "auto_fix_and_verify"
  | "draft_pr"
  | "require_approval"
  | "block_and_alert";

export interface SonarIssueSummary {
  key: string;
  project: string;
  severity: string;
  rule: string;
  component: string;
  line?: number | null;
  message: string;
}

export interface SonarProjectStatus {
  project_key: string;
  host_url: string;
  quality_gate: "OK" | "WARN" | "ERROR" | "UNKNOWN";
  open_issues: number | null;
  top_issues: SonarIssueSummary[];
  error: string | null;
}

export interface NightShiftIssueHistoryEntry {
  at: string;
  from: string | null;
  to: string;
}

export interface NightShiftIssueRecord {
  id: string;
  rule: string;
  component: string;
  message: string;
  risk: RiskLevel;
  policy_action: PolicyAction;
  auto_fix_allowed: boolean;
  reason?: string;
  status: string;
  attempts: number;
  line: number | null;
  last_error: string;
  branch: string;
  updated_at: string;
  history: NightShiftIssueHistoryEntry[];
}

export interface IssueLedgerSummary {
  total_unique: number;
  discovered: number;
  triaged: number;
  fixing: number;
  verified: number;
  tests_passed: number;
  pr_created: number;
  blocked: number;
  deferred: number;
  escalated: number;
}

export interface NightShiftState {
  issues: Map<string, NightShiftIssueRecord>;
  maxIssues: number;
}

export const DEFAULT_CREW_SONAR_KEY = "GaneshNair007_cortex-nightshift-crew";
export const DEFAULT_TARGET_SONAR_KEY = "GaneshNair007_CORTEX-CLOUD-AUTOPILOT";
export const DEFAULT_SONAR_HOST = "https://sonarcloud.io";

const CRITICAL_KEYWORDS = [
  ".env",
  "secret",
  "credential",
  "private_key",
  "payment",
  "billing",
  "policies.py",
];
const HIGH_PREFIXES = [".github/", "backend/security/", "backend/cortex/"];
const HIGH_KEYWORDS = [
  "auth",
  "dockerfile",
  "package-lock.json",
  "requirements",
  "sonar-project.properties",
  "render.yaml",
];
const LOW_EXTENSIONS = [".md", ".rst", ".txt"];
const LOW_KEYWORDS = [
  "unused",
  "lint:console",
  "documentation",
  "readme",
  "formatting",
  "dead script",
];

// Archived shift evidence embedded as static TypeScript snapshots from
// runs/omega-shift-2/ and runs/night-1/ so edge responses stay deterministic
// and never invent unverified live state.
export const ARCHIVED_OMEGA_SHIFT_2 = {
  shift_id: "omega-shift-2" as const,
  audits: 79,
  holds: 0,
  errors: 0,
  decision: "REVIEW lint",
  finding: "README.md line 54 references missing script lint:console",
  model: "ollama:llama3.1:latest",
  workflow_run_id: "workflow_run_0737e5cd-2a5e-445c-b48a-d8554636e611",
};

export const ARCHIVED_NIGHT_1 = {
  shift_id: "night-1" as const,
  window_start: "2026-12-20T05:24:51.946021+00:00",
  window_end: "2026-12-20T11:54:38.201566+00:00",
  total_cycles: 14,
  healthy_cycles: 14,
  degraded_cycles: 0,
  error_cycles: 0,
  omega_completed: 13,
  omega_dispatched: 14,
  blocked_actions: 0,
  remediation_attempted: 0,
  remediation_draft_prs: 0,
  remediation_blocked: 0,
  sonar_verified_fixes: 0,
  report_html_url: "runs/night-1/report.html" as const,
  shift_desk_url: "shift-desk.html" as const,
};

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Matches Python `backend/nightshift/issue_memory.py::issue_fingerprint` byte-for-byte.
 */
export async function computeIssueFingerprint(issue: {
  rule?: unknown;
  component?: unknown;
  message?: unknown;
  repository?: unknown;
  project?: unknown;
  key?: unknown;
  sonar_key?: unknown;
  source_fingerprint?: unknown;
}): Promise<string> {
  const rule = String(issue.rule ?? "").trim().toLowerCase();
  const component = String(issue.component ?? "")
    .trim()
    .replace(/\\/g, "/")
    .toLowerCase();
  const colonIdx = component.indexOf(":");
  const defaultProject = colonIdx >= 0 ? component.slice(0, colonIdx) : component;
  const project = String(issue.repository ?? issue.project ?? defaultProject)
    .trim()
    .toLowerCase();
  const sonarKey = String(issue.key ?? issue.sonar_key ?? "").trim();
  const message = String(issue.message ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  const source = String(issue.source_fingerprint ?? "").trim();
  const identity = sonarKey
    ? ["sonar", project, sonarKey]
    : ["finding", project, rule, component, message, source];
  // Match Python json.dumps(list, ensure_ascii=False) separator ", ".
  const serialized = `[${identity.map((item) => JSON.stringify(item)).join(", ")}]`;
  const hex = await sha256Hex(serialized);
  return `NSI-${hex.slice(0, 12)}`;
}

export function classifyIssueRisk(issue: {
  rule?: unknown;
  component?: unknown;
  message?: unknown;
}): {
  risk: RiskLevel;
  policy_action: PolicyAction;
  auto_fix_allowed: boolean;
  reason: string;
} {
  const component = String(issue.component ?? "")
    .replace(/\\/g, "/")
    .toLowerCase();
  const segments = component.split(":");
  const rel = segments[segments.length - 1] ?? "";
  const rule = String(issue.rule ?? "").toLowerCase();
  const message = String(issue.message ?? "").toLowerCase();
  const haystack = `${rel} ${rule} ${message}`;

  if (CRITICAL_KEYWORDS.some((k) => haystack.includes(k))) {
    return {
      risk: "CRITICAL",
      policy_action: "block_and_alert",
      auto_fix_allowed: false,
      reason: "Touches secrets, credentials, payment, or core policy invariants.",
    };
  }

  if (
    HIGH_PREFIXES.some((p) => rel.startsWith(p)) ||
    HIGH_KEYWORDS.some((k) => haystack.includes(k))
  ) {
    return {
      risk: "HIGH",
      policy_action: "require_approval",
      auto_fix_allowed: false,
      reason:
        "Touches auth, CI workflows, Docker, dependencies, or quality-gate config.",
    };
  }

  if (
    LOW_EXTENSIONS.some((ext) => rel.endsWith(ext)) ||
    LOW_KEYWORDS.some((k) => haystack.includes(k))
  ) {
    return {
      risk: "LOW",
      policy_action: "auto_fix_and_verify",
      auto_fix_allowed: true,
      reason: "Documentation, unused-code, or low-blast-radius maintenance item.",
    };
  }

  return {
    risk: "MEDIUM",
    policy_action: "draft_pr",
    auto_fix_allowed: true,
    reason:
      "Code quality, test, or non-critical bug eligible for verified draft PR.",
  };
}

export function createNightShiftState(): NightShiftState {
  const issues = new Map<string, NightShiftIssueRecord>();
  const seedTs = "2026-12-20T23:39:36.162Z";
  // Deterministic seed matching archived omega-shift-2 lint finding (matches Python issue_fingerprint)
  const seedRecord: NightShiftIssueRecord = {
    id: "NSI-49f3d3dd7200",
    rule: "docs:missing-script",
    component: "GaneshNair007_CORTEX-CLOUD-AUTOPILOT:README.md",
    message: "README.md line 54 references missing script lint:console",
    risk: "LOW",
    policy_action: "auto_fix_and_verify",
    auto_fix_allowed: true,
    reason: "Documentation, unused-code, or low-blast-radius maintenance item.",
    status: "triaged",
    attempts: 0,
    line: 54,
    last_error: "",
    branch: "",
    updated_at: seedTs,
    history: [{ at: seedTs, from: null, to: "triaged" }],
  };
  issues.set(seedRecord.id, seedRecord);
  return { issues, maxIssues: 200 };
}

export function summarizeIssueLedger(state: NightShiftState): IssueLedgerSummary {
  const summary: IssueLedgerSummary = {
    total_unique: state.issues.size,
    discovered: 0,
    triaged: 0,
    fixing: 0,
    verified: 0,
    tests_passed: 0,
    pr_created: 0,
    blocked: 0,
    deferred: 0,
    escalated: 0,
  };
  for (const rec of state.issues.values()) {
    switch (rec.status) {
      case "discovered":
        summary.discovered += 1;
        break;
      case "triaged":
        summary.triaged += 1;
        break;
      case "fixing":
        summary.fixing += 1;
        break;
      case "verified":
        summary.verified += 1;
        break;
      case "tests_passed":
        summary.tests_passed += 1;
        break;
      case "pr_created":
        summary.pr_created += 1;
        break;
      case "blocked":
        summary.blocked += 1;
        break;
      case "deferred":
        summary.deferred += 1;
        break;
      case "escalated":
        summary.escalated += 1;
        break;
      default:
        break;
    }
  }
  return summary;
}

export async function fetchSonarProjectStatus(
  projectKey: string,
  hostUrl = DEFAULT_SONAR_HOST,
  token?: string,
  fetcher: typeof fetch = fetch,
): Promise<SonarProjectStatus> {
  let base = hostUrl.trim() || DEFAULT_SONAR_HOST;
  while (base.endsWith("/")) base = base.slice(0, -1);

  const result: SonarProjectStatus = {
    project_key: projectKey,
    host_url: base,
    quality_gate: "UNKNOWN",
    open_issues: null,
    top_issues: [],
    error: null,
  };

  // Validate host URL protocol
  let parsedBase: URL;
  try {
    parsedBase = new URL(base);
    if (parsedBase.protocol !== "https:") {
      result.error = "sonar_host_must_be_https";
      return result;
    }
  } catch {
    result.error = "invalid_sonar_host_url";
    return result;
  }

  const headers: Record<string, string> = { Accept: "application/json" };
  if (token && token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }

  const encodedKey = encodeURIComponent(projectKey);
  try {
    const [gateRes, issuesRes] = await Promise.all([
      fetcher(`${base}/api/qualitygates/project_status?projectKey=${encodedKey}`, {
        headers,
        signal: AbortSignal.timeout(5000),
      }),
      fetcher(
        `${base}/api/issues/search?componentKeys=${encodedKey}&resolved=false&ps=5`,
        {
          headers,
          signal: AbortSignal.timeout(5000),
        },
      ),
    ]);

    if (gateRes.ok) {
      const gateData = (await gateRes.json()) as {
        projectStatus?: { status?: unknown };
      };
      const rawStatus = gateData?.projectStatus?.status;
      if (
        rawStatus === "OK" ||
        rawStatus === "WARN" ||
        rawStatus === "ERROR"
      ) {
        result.quality_gate = rawStatus;
      } else {
        result.quality_gate = "UNKNOWN";
        result.error = "quality_gate_missing_status";
      }
    } else {
      result.error = `quality_gate_http_${gateRes.status}`;
    }

    if (issuesRes.ok) {
      const issuesData = (await issuesRes.json()) as {
        total?: unknown;
        paging?: { total?: unknown };
        issues?: unknown;
      };
      const items = Array.isArray(issuesData?.issues) ? issuesData.issues : null;
      const totalRaw = issuesData?.paging?.total ?? issuesData?.total;
      if (
        items !== null &&
        typeof totalRaw === "number" &&
        Number.isSafeInteger(totalRaw) &&
        totalRaw >= 0
      ) {
        result.open_issues = totalRaw;
        result.top_issues = items
          .slice(0, 5)
          .filter(
            (item): item is Record<string, unknown> =>
              Boolean(item) && typeof item === "object" && !Array.isArray(item),
          )
          .map((item) => ({
            key: String(item.key ?? ""),
            project: projectKey,
            severity: String(item.severity ?? "INFO"),
            rule: String(item.rule ?? ""),
            component: String(item.component ?? ""),
            line: typeof item.line === "number" ? item.line : null,
            message: String(item.message ?? ""),
          }));
      } else if (!result.error) {
        result.error = "issues_payload_invalid";
      }
    } else if (!result.error) {
      result.error = `issues_http_${issuesRes.status}`;
    }
  } catch (err) {
    result.quality_gate = "UNKNOWN";
    result.open_issues = null;
    result.top_issues = [];
    result.error = err instanceof Error ? err.message : "sonar_unreachable";
  }

  return result;
}

export async function getNightShiftStatusPayload(
  state: NightShiftState,
  env: Env,
  fetcher: typeof fetch = fetch,
) {
  const hostUrl = env.SONAR_HOST_URL?.trim() || DEFAULT_SONAR_HOST;
  const crewKey = env.SONAR_PROJECT_KEY?.trim() || DEFAULT_CREW_SONAR_KEY;
  const token = env.SONAR_TOKEN?.trim() || undefined;

  const [crewSonar, targetSonar] = await Promise.all([
    fetchSonarProjectStatus(crewKey, hostUrl, token, fetcher),
    fetchSonarProjectStatus(DEFAULT_TARGET_SONAR_KEY, hostUrl, token, fetcher),
  ]);

  const omegaCliModel = env.OMEGA_CLI_MODEL?.trim() || null;
  const overallStatus =
    crewSonar.quality_gate === "UNKNOWN" || crewSonar.error !== null
      ? "degraded"
      : "ok";

  return {
    service: "cortex-nightshift-crew" as const,
    status: overallStatus,
    integrations: {
      omega: {
        mode: omegaCliModel ? ("connected_local_cli" as const) : ("standby" as const),
        team_definition_present: true,
        sdk_installed: true,
        cli_available: false,
        cli_model: omegaCliModel,
      },
      tirion: {
        cli_available: false,
        rules_present: true,
        script_present: true,
      },
      sonarqube: {
        ...crewSonar,
        workflow_present: true,
        token_configured: Boolean(token),
      },
    },
    target_sonar: targetSonar,
    shifts: {
      omega_shift_2: ARCHIVED_OMEGA_SHIFT_2,
      night_1: {
        shift_id: ARCHIVED_NIGHT_1.shift_id,
        total_cycles: ARCHIVED_NIGHT_1.total_cycles,
        healthy_cycles: ARCHIVED_NIGHT_1.healthy_cycles,
        omega_completed: ARCHIVED_NIGHT_1.omega_completed,
        omega_dispatched: ARCHIVED_NIGHT_1.omega_dispatched,
        report_html_url: ARCHIVED_NIGHT_1.report_html_url,
        shift_desk_url: ARCHIVED_NIGHT_1.shift_desk_url,
      },
    },
    issue_ledger_summary: summarizeIssueLedger(state),
    timestamp: new Date().toISOString(),
  };
}

export function getNightShiftReportPayload(state: NightShiftState) {
  const generatedAt = new Date().toISOString();
  const findings = Array.from(state.issues.values()).map((issue) => ({
    id: issue.id,
    source: issue.component.includes("CORTEX-CLOUD-AUTOPILOT")
      ? "omega-shift-2"
      : "nightshift-triage",
    severity:
      issue.risk === "CRITICAL" || issue.risk === "HIGH" ? "MAJOR" : "MINOR",
    risk: issue.risk,
    rule: issue.rule,
    component: issue.component,
    line: issue.line,
    message: issue.message,
    status: issue.status,
    policy_action: issue.policy_action,
  }));

  const markdown = [
    "# CORTEX Cloud Autopilot — Night Shift Morning Report",
    "",
    `**Generated:** \`${generatedAt}\``,
    `**Window:** \`${ARCHIVED_NIGHT_1.window_start}\` → \`${ARCHIVED_NIGHT_1.window_end}\``,
    "",
    "## Shift Summary",
    "",
    "| Metric | Value |",
    "| --- | --- |",
    `| Total cycles executed | ${ARCHIVED_NIGHT_1.total_cycles} |`,
    `| Healthy cycles (\`ok\`) | ${ARCHIVED_NIGHT_1.healthy_cycles} |`,
    `| Omega runs dispatched | ${ARCHIVED_NIGHT_1.omega_dispatched} |`,
    `| Omega runs completed | ${ARCHIVED_NIGHT_1.omega_completed} |`,
    `| Omega Shift 2 audits | ${ARCHIVED_OMEGA_SHIFT_2.audits} (${ARCHIVED_OMEGA_SHIFT_2.decision}) |`,
    `| Tracked unique issues | ${state.issues.size} |`,
  ].join("\n");

  return {
    generated_at: generatedAt,
    window_start: ARCHIVED_NIGHT_1.window_start,
    window_end: ARCHIVED_NIGHT_1.window_end,
    total_cycles: ARCHIVED_NIGHT_1.total_cycles,
    healthy_cycles: ARCHIVED_NIGHT_1.healthy_cycles,
    degraded_cycles: ARCHIVED_NIGHT_1.degraded_cycles,
    error_cycles: ARCHIVED_NIGHT_1.error_cycles,
    omega_dispatched: ARCHIVED_NIGHT_1.omega_dispatched,
    omega_completed: ARCHIVED_NIGHT_1.omega_completed,
    blocked_actions: ARCHIVED_NIGHT_1.blocked_actions,
    remediation_attempted: ARCHIVED_NIGHT_1.remediation_attempted,
    remediation_draft_prs: ARCHIVED_NIGHT_1.remediation_draft_prs,
    remediation_blocked: ARCHIVED_NIGHT_1.remediation_blocked,
    sonar_verified_fixes: ARCHIVED_NIGHT_1.sonar_verified_fixes,
    findings,
    shift_desk_url: ARCHIVED_NIGHT_1.shift_desk_url,
    report_html_url: ARCHIVED_NIGHT_1.report_html_url,
    markdown,
  };
}

export function getNightShiftIssuesPayload(state: NightShiftState) {
  const issues = Array.from(state.issues.values());
  return {
    count: issues.length,
    summary: summarizeIssueLedger(state),
    issues,
  };
}

export async function triageNightShiftIssue(
  state: NightShiftState,
  input: {
    rule: string;
    component: string;
    message?: string;
    line?: number | null;
    repository?: string;
    key?: string;
    source_fingerprint?: string;
  },
) {
  const id = await computeIssueFingerprint(input);
  const existing = state.issues.get(id);
  if (existing) {
    return {
      status: "existing" as const,
      issue: existing,
      summary: summarizeIssueLedger(state),
    };
  }

  const riskInfo = classifyIssueRisk(input);
  const now = new Date().toISOString();
  const initialStatus =
    riskInfo.risk === "CRITICAL"
      ? "blocked"
      : riskInfo.risk === "HIGH"
        ? "deferred"
        : "triaged";

  const record: NightShiftIssueRecord = {
    id,
    rule: input.rule.trim(),
    component: input.component.trim(),
    message: String(input.message ?? "").trim(),
    risk: riskInfo.risk,
    policy_action: riskInfo.policy_action,
    auto_fix_allowed: riskInfo.auto_fix_allowed,
    reason: riskInfo.reason,
    status: initialStatus,
    attempts: 0,
    line: typeof input.line === "number" ? input.line : null,
    last_error: "",
    branch: "",
    updated_at: now,
    history: [{ at: now, from: null, to: initialStatus }],
  };

  if (state.issues.size >= state.maxIssues) {
    const oldestKey = state.issues.keys().next().value;
    if (oldestKey) {
      state.issues.delete(oldestKey);
    }
  }
  state.issues.set(id, record);

  return {
    status: "triaged" as const,
    issue: record,
    summary: summarizeIssueLedger(state),
  };
}
