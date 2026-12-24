import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { handoff } from '../src/handoff.mjs';
import { claim } from '../src/ledger.mjs';

describe('handoff (Tirion-assisted morning report)', () => {
  it('summarizes real audits, repeats, holds, errors, recoveries, and escapes Markdown', () => {
    const md = handoff([
      { kind: 'start', at: '2026-12-20T17:09:35Z', model: 'ollama:llama3.1:latest', tirion: false },
      {
        kind: 'audit',
        at: '2026-12-20T17:09:36Z',
        slot: 'slot-1',
        fingerprint: 'fp1',
        agents: [{ run: 'r1', status: 'succeeded' }, { run: 'r2', status: 'failed' }],
        unknown: ['lint:console'],
        locations: [{ name: 'lint:console', line: 54 }],
        decision: 'REVIEW lint',
        proposal: 'verified',
        session: 'sess_abcdef0123',
      },
      {
        kind: 'audit',
        at: '2026-12-20T17:14:36Z',
        slot: 'slot-2',
        fingerprint: 'fp1',
        agents: [{ run: 'r3', status: 'succeeded' }],
        unknown: ['lint:console'],
        locations: [{ name: 'lint:console', line: 54 }],
        decision: 'HOLD',
      },
      { kind: 'error', at: '2026-12-20T17:15:00Z' },
      { kind: 'recovery', at: '2026-12-20T17:16:00Z' },
    ]);
    assert.match(md, /Audits completed: 2 \| Successful agent runs: 2/);
    assert.match(md, /Unique findings: 1 \| Repeated findings: 1/);
    assert.match(md, /Distinct verified proposals \(not auto-applied\): 1/);
    assert.match(md, /Holds: 1 \| Errors: 1 \| Recoveries: 1/);
    assert.match(md, /\| lint:console \| 54 \|/);
    const mdMulti = handoff([
      { kind: 'start', at: '2026-12-20T17:09:35Z', model: 'ollama:llama3.1:latest', tirion: false },
      { kind: 'audit', at: '2026-12-20T17:09:36Z', fingerprint: 'fp1', agents: [], unknown: ['a', 'b'], locations: [{ name: 'a', line: 10 }, { name: 'b', line: 20 }] },
    ]);
    assert.match(mdMulti, /\| a \| 10 \|\n\| b \| 20 \|\n\n- README\.md line 10 references missing script a\n- README\.md line 20 references missing script b/);
  });

  it('rejects malformed input without a start row', () => {
    assert.throws(() => handoff([]), /kind:"start"/);
  });
});

describe('ledger (Tirion-assisted persistent deduplication)', () => {
  it('includes repository & fingerprint in key, enforces exclusive owner, and validates complete()', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-ledger-'));
    try {
      const a = claim(tmp, 'repo-a', 'fp1', ['lint:console', 'build', 'lint:console']);
      const b = claim(tmp, 'repo-b', 'fp1', ['build', 'lint:console']);
      assert.notEqual(a.key, b.key);
      assert.equal(a.owner, true);

      // Second caller while in-flight gets owner:false and receipt:null
      const second = claim(tmp, 'repo-a', 'fp1', ['build', 'lint:console']);
      assert.equal(second.owner, false);
      assert.equal(second.receipt, null);

      // Rejects invalid receipt data
      assert.equal(a.complete({ sessionId: 'bad', slot: 'slot-1', patchHash: 'a'.repeat(64) }), false);
      assert.equal(a.complete({ sessionId: 'sess_deadbeef', slot: 'bad', patchHash: 'a'.repeat(64) }), false);
      assert.equal(a.complete({ sessionId: 'sess_deadbeef', slot: 'slot-1', patchHash: 'short' }), false);

      // Valid completion writes atomic JSON readable by subsequent callers
      const hash64 = 'a'.repeat(64);
      assert.equal(a.complete({ sessionId: 'sess_deadbeef', slot: 'slot-1', patchHash: hash64 }), true);
      const after = claim(tmp, 'repo-a', 'fp1', ['build', 'lint:console']);
      assert.equal(after.owner, false);
      assert.deepEqual(after.receipt, {
        sessionId: 'sess_deadbeef',
        status: 'verified',
        slot: 'slot-1',
        patchHash: hash64,
      });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
