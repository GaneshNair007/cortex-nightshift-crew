import { describe, expect, it } from 'vitest';
import { evaluateDiffGuard } from '../src/safety/diffGuard.js';

describe('evaluateDiffGuard file limit', () => {
  it('should disallow when files exceed default maxFiles (3)', () => {
    const result = evaluateDiffGuard({
      filesChanged: ['a.ts', 'b.ts', 'c.ts', 'd.ts'],
      addedLines: [],
      changedLineCount: 4,
    });
    expect(result.allowed).toBe(false);
    expect(result.reasons).toEqual(['Changed files (4) exceeds limit (3)']);
  });

  it('should allow when maxFiles increased to 5', () => {
    const result = evaluateDiffGuard({
      filesChanged: ['a.ts', 'b.ts', 'c.ts', 'd.ts'],
      addedLines: [],
      changedLineCount: 4,
      maxFiles: 5,
    });
    expect(result.allowed).toBe(true);
    expect(result.reasons).toEqual([]);
  });
});
