// Initial draft authored by Sonar Tirion (sess_7381e95d945fb38f, digest: 42732e7e728012ab584788bfd6d76e2468d9e7aaeb8bb455f346338d365466ed).
// Integration fixes applied: included repository and fingerprint in SHA-256 key tuple,
// and parsed JSON receipts safely (returning null for empty/in-flight/corrupt files).

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function claim(root, repository, fingerprint, missing) {
  const uniq = Array.from(new Set(Array.isArray(missing) ? missing.map(String) : [])).sort((a, b) => a.localeCompare(b));
  const key = crypto
    .createHash('sha256')
    .update(JSON.stringify([String(repository), String(fingerprint), uniq]))
    .digest('hex');
  const base = path.join(root, '.ledger');
  fs.mkdirSync(base, { recursive: true });
  const receiptPath = path.join(base, `${key}.receipt`);

  let owner = false;
  let receipt = null;
  try {
    const fd = fs.openSync(receiptPath, 'wx');
    fs.closeSync(fd);
    owner = true;
  } catch (err) {
    if (err?.code !== 'EEXIST') throw err;
    try {
      const raw = fs.readFileSync(receiptPath, 'utf8').trim();
      receipt = raw ? JSON.parse(raw) : null;
    } catch {
      receipt = null;
    }
  }

  const complete = (data) => {
    if (!owner || !data || typeof data !== 'object') return false;
    const { sessionId, slot, patchHash } = data;
    if (!/^sess_[a-f0-9]+$/.test(String(sessionId))) return false;
    if (!/^slot-[0-9]+$/.test(String(slot))) return false;
    if (!/^[a-f0-9]{64}$/.test(String(patchHash))) return false;
    const verified = { sessionId, status: 'verified', slot, patchHash };
    const tmp = `${receiptPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(verified), 'utf8');
    fs.renameSync(tmp, receiptPath);
    receipt = verified;
    return true;
  };

  return { key, owner, receipt, complete };
}
