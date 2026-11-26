import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import playwrightPath from './playwright-path.mjs';
import { createSandbox } from './phase-3-sandbox.mjs';

const { chromium } = await import(pathToFileURL(path.join(playwrightPath, 'index.mjs')).href);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const output = 'docs/login-domains', results = [];
fs.mkdirSync(output, { recursive: true });
async function test(name, run) {
  if (process.env.DOO_TEST_FILTER && !name.includes(process.env.DOO_TEST_FILTER)) return;
  const s = createSandbox(), contexts = [], errors = [], attempts = [];
  s.a.email = 'ana@iofv.com';
  const open = async (remembered = null) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, timezoneId: 'America/Sao_Paulo' });
    contexts.push(context);
    await s.attach(context, null);
    if (remembered) await context.addInitScript(value => localStorage.setItem('doodoo_remember_email', value), remembered);
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/auth/v1/token*', route => { attempts.push(route.request().postDataJSON()); return route.fallback(); });
    await page.goto('http://127.0.0.1:3300/');
    await page.getByLabel('Usuário corporativo', { exact: true }).waitFor();
    await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
    return page;
  };
  try {
    await run(s, open, attempts);
    assert.deepEqual(errors, []);
    assert.deepEqual(s.blocked, []);
    results.push({ name, status: 'PASS MOCK' });
    console.log('PASS', name);
  } catch (error) {
    results.push({ name, status: 'FAIL', error: error.message });
    console.log('FAIL', name, error.message);
    await contexts[0]?.pages()[0]?.screenshot({ path: `${output}/failure-${results.length}.png` }).catch(() => {});
  } finally {
    for (const context of contexts) await context.close();
  }
}
const username = page => page.getByLabel('Usuário corporativo', { exact: true });
const domain = page => page.getByLabel('Domínio corporativo', { exact: true });
const submit = page => page.getByRole('button', { name: 'Entrar no Dashboard', exact: true });
async function enter(page) {
  await page.getByLabel('Senha', { exact: true }).fill('Fixture-only-123!');
  await submit(page).click();
  await page.waitForURL('**/dashboard');
}

await test('IOFV is preselected and a username is sent as a complete corporate email', async (s, open, attempts) => {
  const p = await open();
  assert.equal(await domain(p).inputValue(), '@iofv.com');
  assert.equal(await username(p).inputValue(), '');
  assert.equal(await domain(p).locator('option').count(), 2);
  assert.equal(await username(p).getAttribute('autocomplete'), 'username');
  await username(p).fill('ANA');
  await enter(p);
  assert.equal(attempts[0].email, 'ana@iofv.com');
  assert.equal(attempts[0].password, 'Fixture-only-123!');
});

await test('selecting CEVIPE changes the actual authentication payload', async (s, open, attempts) => {
  s.a.email = 'ana@cevipe.com';
  const p = await open();
  await username(p).fill('ana');
  await domain(p).selectOption('@cevipe.com');
  await enter(p);
  assert.equal(attempts[0].email, 'ana@cevipe.com');
});

await test('pasting an entire corporate email selects its domain without duplication', async (s, open, attempts) => {
  s.a.email = 'ana.teste+portal@cevipe.com';
  const p = await open();
  await username(p).fill('ana.teste+portal@CEVIPE.COM');
  assert.equal(await username(p).inputValue(), 'ana.teste+portal');
  assert.equal(await domain(p).inputValue(), '@cevipe.com');
  await enter(p);
  assert.equal(attempts[0].email, s.a.email);
});

await test('remember email saves and restores both username and domain', async (s, open) => {
  s.a.email = 'ana@cevipe.com';
  const p = await open();
  await username(p).fill('ana'); await domain(p).selectOption('@cevipe.com');
  await p.getByText('Lembrar e-mail', { exact: true }).click();
  await enter(p);
  assert.equal(await p.evaluate(() => localStorage.getItem('doodoo_remember_email')), 'ana@cevipe.com');
  await p.evaluate(() => localStorage.removeItem('sb-doodoo-test-auth-token'));
  await p.goto('http://127.0.0.1:3300/');
  await username(p).waitFor();
  assert.equal(await username(p).inputValue(), 'ana');
  assert.equal(await domain(p).inputValue(), '@cevipe.com');
  assert(await p.getByRole('checkbox', { name: 'Lembrar e-mail', exact: true }).isChecked());
});

await test('unknown domains and empty usernames cannot silently authenticate another account', async (s, open, attempts) => {
  const p = await open();
  await p.getByLabel('Senha', { exact: true }).fill('Fixture-only-123!');
  await submit(p).click(); assert.equal(attempts.length, 0);
  await username(p).fill('ana@other.invalid');
  await p.getByRole('alert').filter({ hasText: 'Use @iofv.com ou @cevipe.com' }).waitFor();
  await submit(p).click();
  assert.equal(attempts.length, 0);
  assert.equal(await username(p).evaluate(element => element.validity.valid), false);
});

await test('remembered unsupported domains require an explicit choice and storage errors do not prevent login', async (s, open, attempts) => {
  const p = await open('old@other.invalid');
  await p.getByRole('alert').filter({ hasText: 'O e-mail lembrado usa outro domínio' }).waitFor();
  assert.equal(await username(p).inputValue(), '');
  await username(p).fill('ana');
  await p.getByText('Lembrar e-mail', { exact: true }).click();
  await p.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) { if (key === 'doodoo_remember_email') throw new Error('Fixture storage unavailable'); return original.call(this, key, value); };
  });
  await enter(p);
  assert.equal(attempts[0].email, 'ana@iofv.com');
});

await test('corporate domain selector fits desktop and narrow screens in both themes', async (s, open) => {
  const p = await open();
  await username(p).fill('ana.oliveira');
  for (const theme of ['light', 'dark']) {
    await p.evaluate(theme => { localStorage.setItem('doodoo_theme', theme); window.dispatchEvent(new Event('doodoo:theme')); }, theme);
    await p.waitForFunction(theme => document.documentElement.dataset.theme === theme, theme);
    for (const width of [1440, 390, 320]) {
      await p.setViewportSize({ width, height: width > 1000 ? 960 : 844 });
      await domain(p).selectOption('@cevipe.com');
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert((await username(p).boundingBox()).width > 40, `Username too narrow at ${width}`);
      await p.screenshot({ path: `${output}/${theme}-${width}.png`, fullPage: true });
    }
  }
});

await browser.close();
fs.writeFileSync(`${output}/${process.env.DOO_TEST_FILTER ? "filtered-results" : "results"}.json`, JSON.stringify({ results, validation: 'Local authentication fixture. No real corporate credentials used or external requests forwarded.' }, null, 2) + '\n');
if (results.some(row => row.status === 'FAIL')) process.exitCode = 1;
