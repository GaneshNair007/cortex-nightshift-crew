interface Fetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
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
  CORTEX_API_URL?: string;
  CORTEX_OPERATOR_TOKEN?: string;
  SONAR_HOST_URL?: string;
  SONAR_PROJECT_KEY?: string;
  SONAR_TOKEN?: string;
  OMEGA_CLI_MODEL?: string;
  TARGET_REPO_URL?: string;
  GEMINI_API_KEY?: string;
  GEMINI_API_KEYS?: string;
  GEMINI_MODEL?: string;
}
