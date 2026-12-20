export interface SonarIssue {
  readonly key: string;
  readonly severity: string;
  readonly type: string;
  readonly rule: string;
  readonly component: string;
  readonly line?: number;
  readonly message: string;
}

export interface SonarStatus {
  readonly projectKey: string;
  readonly qualityGate: string;
  readonly openIssues: number | null;
  readonly issues: readonly SonarIssue[];
}

export async function fetchSonarStatus(
  projectKey: string,
  hostUrl = "https://sonarcloud.io",
  token?: string
): Promise<SonarStatus> {
  let base = hostUrl;
  while (base.endsWith("/")) base = base.slice(0, -1);
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;

  async function get(path: string): Promise<unknown> {
    try {
      const res = await fetch(base + path, {
        headers, signal: AbortSignal.timeout(10_000), redirect: "error"
      });
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  }

  const key = encodeURIComponent(projectKey);
  const [gate, listing] = await Promise.all([
    get(`/api/qualitygates/project_status?projectKey=${key}`),
    get(`/api/issues/search?componentKeys=${key}&resolved=false&ps=20`)
  ]);
  const status = (gate as { projectStatus?: { status?: unknown } } | null)?.projectStatus?.status;
  const qualityGate = typeof status === "string" && status.trim() ? status : "UNKNOWN";
  const page = listing as { issues?: unknown; total?: unknown; paging?: { total?: unknown } } | null;
  const items = page?.issues;
  const unavailable = { projectKey, qualityGate, openIssues: null, issues: [] };
  if (!Array.isArray(items) || items.some(i => !i || typeof i !== "object" || Array.isArray(i))) {
    return unavailable;
  }
  const total = page?.paging?.total ?? page?.total ?? items.length;
  if (typeof total !== "number" || !Number.isSafeInteger(total) || total < items.length ||
      (total > 0 && !items.length)) return unavailable;

  const issues: SonarIssue[] = items.map((i: Record<string, unknown>) => ({
    key: String(i.key ?? ""),
    severity: String(i.severity ?? "INFO"),
    type: String(i.type ?? "CODE_SMELL"),
    rule: String(i.rule ?? ""),
    component: String(i.component ?? ""),
    line: typeof i.line === "number" ? i.line : undefined,
    message: String(i.message ?? ""),
  }));

  return {
    projectKey,
    qualityGate,
    openIssues: total,
    issues,
  };
}
