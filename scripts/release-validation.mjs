import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

// Requires the isolated fixture server: node scripts/phase-3-local.mjs start.
// Every authenticated browser scenario uses the sandbox, never production data.
const runs = [
  ['phase-3-local-tests.mjs'], ['phase-3-domain.mjs'],
  ['desktop-notification-tests.mjs'], ['notification-sound-tests.mjs'],
  ['sound-design-tests.mjs'], ['date-format-performance.mjs'],
  ['login-domain-tests.mjs'], ['notification-theme-tests.mjs'],
  ['settings-refinement-tests.mjs'], ['chat-navigation-audit-tests.mjs'],
  ['chat-message-delivery-tests.mjs'], ['chat-notification-center-tests.mjs'],
  ['chat-workspace-tests.mjs'], ['chat-presence-overview-tests.mjs'],
  ['navigation-performance-tests.mjs'], ['workspace-refinement-tests.mjs'],
  ['pwa-native-tests.mjs'], ['pwa-offline-tests.mjs'],
  ['task-workspace-tests.mjs'], ['task-notification-tests.mjs'],
  ...['login', 'notes', 'agenda', 'settings', 'chat'].map(area => ['phase-3-flows.mjs', area]),
];
fs.mkdirSync('docs/release', { recursive: true });
const results = [];
for (const [file, ...args] of runs) {
  const start = Date.now();
  const run = spawnSync(process.execPath, ['scripts/' + file, ...args], {
    encoding: 'utf8', timeout: 300000,
    env: { ...process.env, DOO_TEST_ENGINE: 'chromium', DOO_TEST_FILTER: '' },
    maxBuffer: 16 * 1024 * 1024,
  });
  const log = `${run.stdout || ''}\n${run.stderr || ''}`;
  const key = [file.replace('.mjs', ''), ...args].join('-');
  fs.writeFileSync(`docs/release/${key}.log`, log);
  const result = { script: file, args, exitCode: run.status, durationMs: Date.now() - start, error: run.error?.message };
  results.push(result);
  console.log(JSON.stringify(result));
  if (run.status !== 0) console.log(log.slice(-9000));
  fs.writeFileSync('docs/release/local-validation.json', JSON.stringify(results, null, 2));
}
if (results.some(result => result.exitCode !== 0)) process.exitCode = 1;
