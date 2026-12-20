import { describe, expect, it, vi, afterEach } from "vitest";
import { fetchSonarStatus } from "../src/adapters/sonar.js";

describe("SonarQube Cloud adapter", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("maps OK quality gate and open issues accurately", async () => {
    const mockFetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ projectStatus: { status: "OK" } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          total: 1,
          issues: [
            {
              key: "AX123",
              severity: "MAJOR",
              type: "VULNERABILITY",
              rule: "pythonsecurity:S8705",
              component: "proj:backend/llm/benchmark.py",
              line: 68,
              message: "Command Argument Injection",
            },
          ],
        }),
      });
    vi.stubGlobal("fetch", mockFetch);

    const status = await fetchSonarStatus("proj-key", "https://sonarcloud.io", "secret-tok");
    expect(status.qualityGate).toBe("OK");
    expect(status.openIssues).toBe(1);
    expect(status.issues[0].rule).toBe("pythonsecurity:S8705");
    expect(status.issues[0].line).toBe(68);
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining("projectKey=proj-key"),
      expect.objectContaining({ headers: { Authorization: "Bearer secret-tok" } })
    );
  });

  it("returns UNKNOWN gate and empty issues on non-OK HTTP responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    const status = await fetchSonarStatus("proj-key");
    expect(status.qualityGate).toBe("UNKNOWN");
    expect(status.openIssues).toBe(0);
    expect(status.issues).toEqual([]);
  });
});
