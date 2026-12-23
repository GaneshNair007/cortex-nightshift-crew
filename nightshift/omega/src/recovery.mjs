// Tirion draft sess_ecb9f72e2c2301db. Codex corrected schedule parsing and replay.
export function planResume(rows, schedule, now) {
  // Helper to safely parse dates
  const parseDate = (s) => {
    const t = Date.parse(s);
    return Number.isNaN(t) ? null : t;
  };

  // Initialise result fields
  let start = null;
  let prior = null;
  let errors = 0;
  const auditedSet = new Set();
  const first = rows[0];
  const {pendingSlot, lastCompletedSlot, intervalMs} = schedule;
  if (first?.kind !== 'start' || !Number.isSafeInteger(now) ||
      !Number.isSafeInteger(intervalMs) || intervalMs <= 0 ||
      first.interval !== intervalMs || !Number.isSafeInteger(first.duration) ||
      first.duration < 0) throw Error('Invalid shift header');

  // Process rows
  for (const row of rows) {
    if (!row || typeof row.kind !== "string") throw Error("Malformed row");
    switch (row.kind) {
      case "start": {
        const parsed = parseDate(row.at);
        if (parsed === null || parsed > now || start !== null) throw Error('Invalid start');
        start = parsed;
        break;
      }
      case "audit": {
        if (!/^slot-\d+$/.test(row.slot) || !row.fingerprint || auditedSet.has(row.slot)) {
          throw Error('Invalid or duplicate audit');
        }
        auditedSet.add(row.slot);
        prior = row.fingerprint;
        break;
      }
      case "error": {
        errors++;
        break;
      }
      case "recovery":
        break;
      default:
        throw Error('Ended or malformed shift');
    }
  }
  for (const slot of [pendingSlot, lastCompletedSlot]) {
    if (slot !== undefined && (!Number.isSafeInteger(slot) || slot < 0 ||
        slot > now || slot % intervalMs !== 0)) throw Error('Invalid slot');
  }
  if (pendingSlot !== undefined && (auditedSet.has('slot-'+pendingSlot) ||
      (lastCompletedSlot !== undefined && pendingSlot <= lastCompletedSlot))) throw Error('Inconsistent pending slot');
  for (const name of auditedSet) {
    const ts = Number(name.slice(5));
    if (!Number.isSafeInteger(ts) || ts % intervalMs || lastCompletedSlot === undefined ||
        ts > lastCompletedSlot) throw Error('Audit outside completed schedule');
  }
  const replay = lastCompletedSlot !== undefined && !auditedSet.has('slot-'+lastCompletedSlot);
  if (replay && pendingSlot !== undefined) throw Error('Missing prior audit');
  const next = pendingSlot ?? (replay ? lastCompletedSlot :
    Math.max(now, (lastCompletedSlot ?? -intervalMs) + intervalMs));
  return {start, prior, errors, next, replay};
}
