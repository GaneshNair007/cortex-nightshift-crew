interface Fetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

interface D1Result<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
  meta?: Record<string, unknown>;
}

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  run<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
  exec?(query: string): Promise<unknown>;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

interface ExportedHandler<E = Env> {
  fetch?: (request: Request, env: E, ctx: ExecutionContext) => Response | Promise<Response>;
}

interface Env {
  ASSETS?: Fetcher;
  DB?: D1Database;
  CORTEX_API_URL?: string;
  CORTEX_OPERATOR_TOKEN?: string;
  CORTEX_ALLOWED_ORIGINS?: string;
  CORTEX_ALLOW_LOCAL_DEV?: string;
  CORTEX_DEV_ORIGINS?: string;
  SONAR_HOST_URL?: string;
  SONAR_PROJECT_KEY?: string;
  SONAR_TOKEN?: string;
  OMEGA_CLI_MODEL?: string;
  TARGET_REPO_URL?: string;
}
