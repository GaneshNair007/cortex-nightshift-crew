import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
export function requiredGate({verify, scan, revision, expectedRevision, project, expectedProject, evidence}) {
  return verify === 'success' && scan === 'success' && evidence === 'verified' &&
    /^[a-f0-9]{40}$/i.test(expectedRevision ?? '') && revision === expectedRevision &&
    Boolean(expectedProject) && project === expectedProject;
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const e=process.env;
  if(!requiredGate({verify:e.VERIFY_RESULT,scan:e.SCAN_RESULT,revision:e.SCANNED_REVISION,expectedRevision:e.EXPECTED_REVISION,project:e.SCANNED_PROJECT,expectedProject:'GaneshNair007_cortex-nightshift-crew',evidence:e.SCAN_EVIDENCE})) {
    console.error('Required gate failed: both jobs and exact-revision scanner evidence must explicitly succeed. Maintainer review cannot substitute a green scan.');process.exitCode=1;
  }
}
