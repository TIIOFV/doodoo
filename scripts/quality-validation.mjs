import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const output = 'docs/quality-audit'; fs.mkdirSync(output, { recursive: true });
const results = [];
for (const file of ['quality-audit-tests.mjs', 'release-validation.mjs', 'phase-3-additional.mjs']) {
  const started = Date.now();
  const run = spawnSync(process.execPath, ['scripts/' + file], {
    encoding: 'utf8', timeout: 1200000, maxBuffer: 20 * 1024 * 1024,
    env: { ...process.env, DOO_TEST_OUTPUT: output + '/regression', DOO_TEST_ENGINE: 'chromium', DOO_TEST_FILTER: '' },
  });
  const log = (run.stdout || '') + '\n' + (run.stderr || '');
  fs.writeFileSync(output + '/' + file.replace('.mjs', '.log'), log);
  results.push({ script: file, exitCode: run.status, elapsedMs: Date.now() - started, error: run.error?.message });
  fs.writeFileSync(output + '/validation.json', JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results.at(-1)));
  if (run.status !== 0) console.log(log.slice(-12000));
}
if (results.some(result => result.exitCode !== 0)) process.exitCode = 1;
