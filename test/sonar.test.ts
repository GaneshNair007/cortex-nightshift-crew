import { describe, expect, it, vi, afterEach } from "vitest";
import { fetchSonarStatus } from "../src/adapters/sonar.js";

import { renderMorningHtml } from "../src/report/morning.js";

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

  it("returns UNKNOWN gate and unknown count on non-OK HTTP responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    const status = await fetchSonarStatus("proj-key");
    expect(status.qualityGate).toBe("UNKNOWN");
    expect(status.openIssues).toBeNull();
    expect(status.issues).toEqual([]);
  });

  it.each([
    [{ issues: [], total: 0 }, 0],
    [{ issues: [{}], paging: { total: 53 } }, 53],
    [{ issues: [{}], total: 0 }, null],
    [{ issues: [null] }, null],
    [{ issues: [], total: 2 }, null],
    [{ total: 0 }, null],
  ])("validates the issue page %j", async (page, expected) => {
    vi.stubGlobal("fetch", vi.fn()
      .mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce({ ok: true, json: async () => page }));
    const status = await fetchSonarStatus("example");
    expect(status.qualityGate).toBe("UNKNOWN");
    expect(status.openIssues).toBe(expected);
  });

  it("preserves the gate when issue lookup fails and flags human review", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ projectStatus: { status: "OK" } }) })
      .mockRejectedValueOnce(new Error("timeout")));
    const status = await fetchSonarStatus("example");
    expect(status.qualityGate).toBe("OK");
    expect(status.openIssues).toBeNull();
    const html = renderMorningHtml({
      windowStart: "", windowEnd: "", cyclesRun: 1, healthyCycles: 1, omegaCompleted: 1,
      sonarGate: status.qualityGate, openIssues: status.openIssues, whatWentWrong: [], needsYou: []
    });
    expect(html).toContain("issue count unavailable");
    expect(html).toContain("Retry SonarQube");
    expect(html).not.toContain("(0 open)");
  });
});
