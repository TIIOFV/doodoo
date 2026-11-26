import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import playwrightPath from './playwright-path.mjs';

const origin = new URL(process.argv[2] || 'https://appdoodoo.vercel.app').origin;
assert(new URL(origin).protocol === 'https:' && new URL(origin).hostname.endsWith('.vercel.app'), 'Expected a Vercel deployment');
const expectedCommit = process.argv[3];
assert(expectedCommit && /^[a-f0-9]{40}$/.test(expectedCommit), 'Expected exact Git commit SHA');
const { chromium } = await import(pathToFileURL(path.join(playwrightPath, 'index.mjs')).href);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const errors = [], blocked = [], assets = [];
await context.route('**/*', async route => {
  const request = route.request();
  // This smoke test cannot log in or write to the application or its database.
  if (!['GET', 'HEAD'].includes(request.method()) || new URL(request.url()).origin !== origin) {
    blocked.push({ method: request.method(), origin: new URL(request.url()).origin });
    return route.abort();
  }
  return route.continue();
});
const page = await context.newPage();
page.setDefaultTimeout(30000);
page.on('pageerror', error => errors.push(error.message));
try {
  const metadata = await context.request.get(origin + '/api/release');
  assert.equal(metadata.status(), 200, 'Release endpoint unavailable');
  const release = await metadata.json();
  assert.equal(release.commit, expectedCommit, 'Deployment is serving a different commit');
  assert.match(metadata.headers()['cache-control'], /no-store/);
  for (const file of ['manifest.json', 'sw.js', 'offline.html', 'offline-retry.js', 'icon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png']) {
    const response = await context.request.get(origin + '/' + file);
    assert.equal(response.status(), 200, file + ' unavailable');
    const hash = data => createHash('sha256').update(data).digest('hex');
    const actualHash = hash(await response.body());
    assert.equal(actualHash, hash(fs.readFileSync('public/' + file)), file + ' differs from the validated release');
    if (file === 'sw.js') assert.match(response.headers()['cache-control'], /no-store/);
    assets.push({ file, sha256: actualHash });
  }
  await page.goto(origin + '/');
  await page.getByLabel('Usuário corporativo').waitFor();
  assert.equal(await page.getByLabel('Domínio corporativo').inputValue(), '@iofv.com');
  assert.equal(await page.getByLabel('Domínio corporativo').locator('option').count(), 2);
  assert.equal(await page.getByLabel('Selecionar tema').count(), 0);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Mobile page overflows horizontally');
  await page.setViewportSize({ width: 1440, height: 900 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Desktop page overflows horizontally');
  for (const route of ['/dashboard', '/dashboard/conversas', '/dashboard/configuracoes']) {
    await page.goto(origin + route);
    await page.getByText('Sessão Expirada', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('Mensagem', { exact: true }).count(), 0);
  }
  assert.deepEqual(errors, [], 'Uncaught browser errors');
  assert.deepEqual(blocked, [], 'Unexpected network request');
  fs.mkdirSync('docs/release', { recursive: true });
  fs.writeFileSync('docs/release/public-check.json', JSON.stringify({ origin, release, assets, errors, blocked, status: 'PASS', checkedAt: new Date().toISOString() }, null, 2));
  console.log(JSON.stringify({ origin, release, assets: assets.length, unauthenticatedRoutes: 3, status: 'PASS' }));
} finally {
  await browser.close();
}
