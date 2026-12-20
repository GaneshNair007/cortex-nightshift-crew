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
  readonly openIssues: number;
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

  const gateRes = await fetch(
    `${base}/api/qualitygates/project_status?projectKey=${encodeURIComponent(projectKey)}`,
    { headers, signal: AbortSignal.timeout(10_000) }
  );
  const gateJson = gateRes.ok
    ? ((await gateRes.json()) as { projectStatus?: { status?: string } })
    : {};

  const issuesRes = await fetch(
    `${base}/api/issues/search?componentKeys=${encodeURIComponent(projectKey)}&resolved=false&ps=20`,
    { headers, signal: AbortSignal.timeout(10_000) }
  );
  const issuesJson = issuesRes.ok
    ? ((await issuesRes.json()) as { total?: number; issues?: Array<Record<string, unknown>> })
    : {};

  const issues: SonarIssue[] = (issuesJson.issues ?? []).map((i) => ({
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
    qualityGate: gateJson.projectStatus?.status ?? "UNKNOWN",
    openIssues: Number(issuesJson.total ?? issues.length),
    issues,
  };
}
