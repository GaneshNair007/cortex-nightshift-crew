import { describe, expect, it, vi, afterEach } from 'vitest';
import { fetchSonarStatus } from '../src/adapters/sonar.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fetchSonarStatus', () => {
  it('should fetch status and issues correctly', async () => {
    const mockFetch = vi.fn();
    vi.stubGlobal('fetch', mockFetch);

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ projectStatus: { status: 'OK' } })
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ issues: [{}] })
      });

    const status = await fetchSonarStatus('proj', 'https://sonarcloud.io///');

    // Ensure URL passed to fetch starts correctly
    expect(mockFetch.mock.calls[0][0]).toMatch(/^https:\/\/sonarcloud\.io\/api\//);

    expect(status.openIssues).toBe(1);
    expect(status.issues[0]).toEqual({
      key: '',
      severity: 'INFO',
      type: 'CODE_SMELL',
      rule: '',
      component: '',
      line: undefined,
      message: ''
    });
  });
});
