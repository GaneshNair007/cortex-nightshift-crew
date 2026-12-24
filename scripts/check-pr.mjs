import { spawnSync } from 'node:child_process';
const npm = 'npm';
const steps = [
  ['pytest', ['backend/tests/', '--cov=backend', '--cov-report=xml:coverage.xml', '-v']],
  [process.execPath, ['scripts/verify-archive.mjs']],
  [npm, ['run', 'typecheck']],
  [npm, ['run', 'build']],
  [npm, ['run', 'test:coverage']],
  [npm, ['run', 'verify-log', '--', '--help']],
  [npm, ['run', 'test:manga']],
  [npm, ['run', 'test:gate']],
  [npm, ['--prefix', 'nightshift/omega', 'run', 'typecheck']],
  [npm, ['--prefix', 'nightshift/omega', 'test']],
  ['node', ['--test', 'nightshift/omega/src/recovery.test.mjs']],
  ['node', ['--test', 'nightshift/omega/test/sonar-review.test.mjs']],
  [npm, ['--prefix', 'nightshift/omega', 'run', 'coverage']],
  [npm, ['--prefix', 'nightshift/omega', 'run', 'dry-run']],
  [npm, ['run', 'report:manga', '--', '--input', 'runs/omega-shift-2/shift.jsonl', '--out', 'docs/morning/omega-shift-2']],
  ['git', ['diff', '--check']],
];
for (const [command, args] of steps) {
  console.log(`\n$ ${command} ${args.join(' ')}`);
  const executable = command === npm && process.env.npm_execpath ? process.execPath : command;
  const actualArgs = command === npm && process.env.npm_execpath ? [process.env.npm_execpath, ...args] : args;
  const result = spawnSync(executable, actualArgs, { stdio: 'inherit', shell: false });
  if (result.error || result.status !== 0) {
    console.error(`check:pr stopped at ${command}; exit=${result.status ?? 'spawn-error'}`);
    process.exitCode = result.status ?? 1;
    break;
  }
}
