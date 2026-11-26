import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import playwrightPath from './playwright-path.mjs';
import { createSandbox } from './phase-3-sandbox.mjs';

const { chromium } = await import(pathToFileURL(path.join(playwrightPath, 'index.mjs')).href);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const output = 'docs/brand-design';
fs.mkdirSync(output, { recursive: true });
const results = [];
try {
  for (const signedIn of [false, true]) {
    const sandbox = createSandbox();
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, timezoneId: 'America/Sao_Paulo' });
    await sandbox.attach(context, signedIn ? sandbox.a : null);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    for (const route of signedIn ? ['/dashboard', '/dashboard/agenda', '/dashboard/configuracoes'] : ['/']) {
      await page.goto(`http://127.0.0.1:3300${route}`);
      await page.locator('.doo-doo-watermark').first().waitFor({ state: 'attached' });
      await page.addStyleTag({ content: 'nextjs-portal{display:none!important}*,*::before,*::after{animation:none!important;transition:none!important}' });
      const themes = route === '/' || route === '/dashboard' ? ['light', 'dark', 'nature', 'amethyst', 'ocean', 'sunset', 'aurora', 'solar', 'coral', 'graphite'] : ['light', 'dark'];
      for (const theme of themes) {
        await page.evaluate(theme => {
          localStorage.setItem('doodoo_theme', theme);
          window.dispatchEvent(new Event('doodoo:theme'));
        }, theme);
        await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, theme);
        for (const width of [1440, 390, 320]) {
          await page.setViewportSize({ width, height: width === 1440 ? 960 : 844 });
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Overflow: ${route} ${theme} ${width}`);
          assert.equal(await page.locator('.doo-doo-watermark circle').count(), 0);
          if ((theme === 'light' && width !== 320) || (theme === 'dark' && width === 390)) {
            const name = route === '/' ? 'login' : route.split('/').at(-1);
            await page.screenshot({ path: `${output}/${name}-${theme}-${width}.png`, fullPage: true });
          }
          results.push({ route, theme, width, status: 'PASS LOCAL MOCK' });
        }
      }
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(sandbox.blocked, []);
    await context.close();
  }
  fs.writeFileSync(`${output}/verification.json`, `${JSON.stringify(results, null, 2)}\n`);
  console.log(`${results.length} local visual checks passed; all external requests intercepted.`);
} finally {
  await browser.close();
}
