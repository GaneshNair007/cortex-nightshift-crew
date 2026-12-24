// Initial draft authored by Sonar Tirion (sess_a72509921bdbdef3, digest: 34b5dbdb88d89492abf29f32eab17e15e5b1a605df397007fa794115fe411bef).
// Integration fixes applied: escaped regex backslash, matched 'succeeded' agent status,
// read audit-row decision/proposal/locations fields, and counted distinct verified proposals by session.

const esc = (value) => String(value ?? '').replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c])).replace(/[|`*_\\\[\]]/g, '\\$&');

export function summarize(rows) {
  if (!Array.isArray(rows) || rows[0]?.kind !== 'start') {
    throw new Error('Expected shift rows starting with kind:"start".');
  }
  const start = rows[0];
  let audits = 0;
  const agentRuns = new Set();
  const workflowRuns = new Set();
  let checkpoints = 0;
  let holds = 0;
  let errors = 0;
  let recoveries = 0;
  let repeats = 0;
  const versions = new Set();
  const seenFindings = new Set();
  const verifiedSessions = new Set();
  const scriptLocations = new Map();
  const missingScripts = new Set();
  let latestDecision = 'none';

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    if (row.kind === 'audit') {
      audits += 1;
      if (row.workflowRunId) workflowRuns.add(row.workflowRunId);
      if (Number.isSafeInteger(row.checkpoints) && row.checkpoints >= 0) checkpoints += row.checkpoints;
      if (row.fingerprint) versions.add(String(row.fingerprint));
      if (Array.isArray(row.agents)) {
        for (const agent of row.agents) {
          if (agent?.status === 'succeeded' && agent.run) agentRuns.add(agent.run);
        }
      }
      const unknown = Array.isArray(row.unknown) ? row.unknown.map(String) : [];
      for (const name of unknown) missingScripts.add(name);
      if (row.fingerprint && unknown.length) {
        const findingKey = `${row.fingerprint}:${[...new Set(unknown)].sort((a, b) => a.localeCompare(b)).join(',')}`;
        if (seenFindings.has(findingKey)) repeats += 1;
        else seenFindings.add(findingKey);
      }
      if (Array.isArray(row.locations)) {
        for (const loc of row.locations) {
          if (loc?.name && Number.isInteger(loc.line)) {
            scriptLocations.set(`${loc.name}:${loc.line}`, { name: String(loc.name), line: loc.line });
          }
        }
      }
      if (typeof row.decision === 'string' && row.decision.trim()) {
        latestDecision = row.decision.trim();
        if (latestDecision.toUpperCase() === 'HOLD') holds += 1;
      }
      if (row.proposal === 'verified' && typeof row.session === 'string' && /^sess_[a-f0-9]+$/i.test(row.session)) {
        verifiedSessions.add(row.session);
      }
    } else if (row.kind === 'error') {
      errors += 1;
    } else if (row.kind === 'recovery') {
      recoveries += 1;
    }
  }

  const lastAudit = rows.filter(row => row?.kind === 'audit').at(-1);
  const end = rows.findLast(row => row?.kind === 'end');
  return {
    start: start.at ?? null, end: end?.at ?? null, complete: Boolean(end),
    durationMs: end && Number.isFinite(Date.parse(start.at)) && Number.isFinite(Date.parse(end.at)) ? Date.parse(end.at)-Date.parse(start.at) : null,
    model: start.model ?? 'unknown', tirion: start.tirion ?? null,
    audits, successfulAgents: agentRuns.size, workflows: workflowRuns.size,
    workflowRunIds: [...workflowRuns], checkpoints, versions: versions.size,
    issues: missingScripts.size, findings: seenFindings.size, repeats,
    verifiedProposals: verifiedSessions.size, holds, errors, recoveries, latestDecision,
    missingScripts: [...missingScripts].sort((a, b) => a.localeCompare(b)), locations: [...scriptLocations.values()],
    documented: lastAudit?.documented ?? null, scripts: lastAudit?.scripts ?? null,
  };
}

export function handoff(rows) {
  const s = summarize(rows);
  const { audits, successfulAgents, holds, errors, recoveries, repeats, latestDecision } = s;
  const start = rows[0];
  const lines = [
    '# Morning Handoff Report',
    '',
    `- Shift start: \`${esc(start.at)}\` | Writer: \`${esc(start.model || 'unknown')}\` | Tirion: \`${start.tirion ? 'enabled' : 'off'}\``,
    `- Audits completed: ${audits} | Successful agent runs: ${successfulAgents}`,
    `- Source versions observed: ${s.versions}`,
    `- Unique findings: ${s.findings} | Repeated findings: ${repeats}`,
    `- Distinct verified proposals (not auto-applied): ${s.verifiedProposals}`,
    `- Holds: ${holds} | Errors: ${errors} | Recoveries: ${recoveries}`,
    `- Latest decision: \`${esc(latestDecision)}\``,
  ];

  lines.push(`- Checkpoints: ${s.checkpoints} | Distinct issues: ${s.issues}`,
    `- Status: ${s.complete ? 'final' : 'provisional'} | Shift end: ${esc(s.end ?? 'unknown')}`,
    ...s.workflowRunIds.map(id => `- Omega run: \`${/^[a-zA-Z0-9_-]+$/.test(id) ? id : 'unavailable'}\``));
  if (s.missingScripts.length > 0) {
    lines.push(`- Missing documented scripts: ${s.missingScripts.map(esc).join(', ')}`);
  }
  if (s.locations.length > 0) {
    lines.push('', '## Script Locations', '| Script | Line |', '| --- | --- |');
    for (const { name, line } of s.locations) {
      lines.push(`| ${esc(name)} | ${line} |`);
    }
    lines.push('');
    for (const { name, line } of s.locations) {
      lines.push(`- README.md line ${line} references missing script ${esc(name)}`);
    }
  }
  lines.push('', '_Human review required before applying or merging any proposed fix._');
  return lines.join('\n');
}
