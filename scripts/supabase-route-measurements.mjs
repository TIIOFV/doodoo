import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import playwrightPath from './playwright-path.mjs';
import { createSandbox } from './phase-3-sandbox.mjs';

// Same browser scenarios for the unmodified source and the local candidate.
// Every external HTTP/WebSocket is intercepted by the existing fixture.
const phase = process.argv[2] || 'after';
if (!['before', 'after'].includes(phase)) throw Error('Use before or after');
const output = 'docs/supabase-usage/2026-12-02';
fs.mkdirSync(output, { recursive: true });
const { chromium } = await import(pathToFileURL(path.join(playwrightPath, 'index.mjs')).href);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const results = [];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function settle(s) {
  let previous = -1;
  for (let i = 0; i < 100; i++) {
    const count = s.requests.length;
    await pause(100);
    if (count === previous && count === s.requests.length) return;
    previous = count;
  }
  throw Error('Requests did not settle');
}
function counts(requests) {
  const result = {};
  for (const { table, method } of requests) {
    if (!table.startsWith('doodoo_')) continue;
    const key = `${method} /rest/v1/${table}`;
    result[key] = (result[key] || 0) + 1;
  }
  return result;
}
try {
  for (const scenario of ['one-tab-five-minutes', 'three-tabs-five-minutes', 'navigation', 'focus', 'network-return']) {
    const s = createSandbox(), errors = [];
    // Avoid unrelated administrative maintenance of the General room.
    s.tables.doodoo_canais.find(c => c.nome === 'Geral').membros.push({ user_id: s.c.user_id, name: s.c.nome, role: s.c.cargo, isAdmin: false });
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
    await s.attach(context);
    const pages = [];
    const open = async () => {
      const p = await context.newPage();
      p.on('pageerror', error => errors.push(error.message));
      // Playwright's clock belongs to the context: install/advance once for all tabs.
      if (!pages.length) await p.clock.install({ time: new Date('2026-12-02T15:00:00Z') });
      await p.goto('http://127.0.0.1:3300/dashboard');
      await p.locator('.overview-workspace').waitFor();
      await settle(s);
      pages.push(p);
      return p;
    };
    try {
      const p = await open();
      if (scenario.startsWith('three')) { await open(); await open(); }
      const startup = counts(s.requests);
      const start = s.requests.length;
      if (scenario.endsWith('five-minutes')) {
        for (let minute = 0; minute < 5; minute++) {
          for (const tab of pages) {
            await tab.evaluate(() => window.dispatchEvent(new Event('pointerdown')));
          }
          await p.clock.fastForward(60_000);
          await settle(s);
        }
      } else if (scenario === 'navigation') {
        for (let i = 0; i < 3; i++) {
          await p.getByRole('link', { name: /^Chat/ }).first().click();
          await p.getByText('Equipe UI', { exact: true }).first().click();
          await p.getByLabel('Mensagem', { exact: true }).waitFor();
          await settle(s);
          await p.getByRole('link', { name: 'Visão Geral', exact: true }).first().click();
          await p.locator('.overview-workspace').waitFor();
          await settle(s);
        }
      } else {
        for (let i = 0; i < 3; i++) {
          if (scenario === 'network-return') {
            await p.evaluate(() => { Object.defineProperty(navigator, 'onLine', { value: false, configurable: true }); window.dispatchEvent(new Event('offline')); });
            await p.clock.fastForward(30_000);
            await p.evaluate(() => { Object.defineProperty(navigator, 'onLine', { value: true, configurable: true }); window.dispatchEvent(new Event('online')); });
          } else await p.clock.fastForward(3000);
          await p.evaluate(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); });
          await settle(s);
        }
      }
      assert.deepEqual(errors, []);
      assert.deepEqual(s.blocked, []);
      results.push({ scenario, tabs: pages.length, startup, scenarioCalls: counts(s.requests.slice(start)), total: counts(s.requests), errors });
      console.log('MEASURED', phase, scenario, JSON.stringify(results.at(-1).total));
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
fs.writeFileSync(`${output}/routes-${phase}.json`, JSON.stringify({ phase, integration: 'LOCAL BROWSER MOCK', optionsMeasured: false, scenarios: results }, null, 2) + '\n');
