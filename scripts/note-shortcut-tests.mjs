import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import playwrightPath from './playwright-path.mjs';
import { createSandbox } from './phase-3-sandbox.mjs';

const { chromium } = await import(pathToFileURL(path.join(playwrightPath, 'index.mjs')).href);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const output = 'docs/note-shortcuts'; fs.mkdirSync(output, { recursive: true });
const results = [];
async function poll(check, message) {
  for (let i = 0; i < 140; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 60)); }
  throw new Error(message);
}
async function test(name, run, options = {}) {
  if (process.env.DOO_TEST_FILTER && !name.includes(process.env.DOO_TEST_FILTER)) return;
  const s = createSandbox();
  s.tables.doodoo_notas = [{ ...s.tables.doodoo_notas[0], id: 'note-shortcuts', titulo: 'Atalhos de teste', conteudo: 'Antes [alvo]depois', cor: 'Geral', updated_at: new Date().toISOString() }];
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, timezoneId: 'America/Sao_Paulo', ...options });
  await s.attach(context);
  const p = await context.newPage(), errors = [];
  p.setDefaultTimeout(12000); p.on('pageerror', e => errors.push(e.message));
  try {
    await go(p); await run(s, p);
    assert.deepEqual(errors, []); assert.deepEqual(s.blocked, []);
    results.push({ name, status: 'PASS MOCK' }); console.log('PASS', name);
  } catch (e) {
    results.push({ name, status: 'FAIL', error: e.message }); console.log('FAIL', name, e.message);
    await p.screenshot({ path: output + '/failure-' + results.length + '.png' }).catch(() => {});
  } finally { await context.close(); }
}
const editor = p => p.getByLabel('Conteúdo da anotação');
async function go(p) {
  await p.goto('http://127.0.0.1:3300/dashboard/notas');
  await p.locator('.app-shell').waitFor();
  await p.addStyleTag({ content: 'nextjs-portal{display:none!important}*,*::before,*::after{animation:none!important;transition:none!important}' });
  if (!await editor(p).isVisible()) await p.locator('[data-note-card]').filter({ hasText: 'Atalhos de teste' }).click();
  await editor(p).waitFor();
}
async function select(p, start, end = start) {
  await editor(p).focus();
  await editor(p).evaluate((el, range) => el.setSelectionRange(...range), [start, end]);
}
async function saved(s, p) {
  const content = await editor(p).inputValue();
  await poll(() => s.tables.doodoo_notas.find(n => n.id === 'note-shortcuts').conteudo === content, 'Autosave did not persist the insertion');
}

for (const [name, snippet] of [['Tópico', '• '], ['Checklist', '[ ] '], ['Data e hora', null], ['Divisor', '\n──────────────\n']]) {
  await test(name + ' replaces the selected text and preserves the following text', async (s, p) => {
    await select(p, 6, 12);
    await p.getByRole('button', { name, exact: true }).click();
    const value = await editor(p).inputValue();
    if (snippet) assert.equal(value, 'Antes ' + snippet + 'depois');
    else assert.match(value, /^Antes \d{2}\/\d{2}\/\d{4} \d{2}:\d{2} — depois$/);
    assert(await editor(p).evaluate(el => document.activeElement === el));
    const caret = await editor(p).evaluate(el => [el.selectionStart, el.selectionEnd]);
    assert.deepEqual(caret, [value.length - 6, value.length - 6]);
    await saved(s, p); await p.reload(); await editor(p).waitFor();
    assert.equal(await editor(p).inputValue(), value);
  });
}

await test('keyboard toolbar activation uses the last content caret', async (s, p) => {
  await select(p, 6);
  for (let i = 0; i < 4; i++) await p.keyboard.press('Shift+Tab');
  assert(await p.getByRole('button', { name: 'Tópico', exact: true }).evaluate(el => document.activeElement === el));
  await p.keyboard.press('Enter');
  assert.equal(await editor(p).inputValue(), 'Antes • [alvo]depois');
  await saved(s, p);
});

await test('touch toolbar activation inserts at the selected position', async (s, p) => {
  await select(p, 0, 5);
  await p.getByRole('button', { name: 'Checklist', exact: true }).tap();
  assert.equal(await editor(p).inputValue(), '[ ]  [alvo]depois');
  await saved(s, p);
}, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

await test('switching notes never reuses the previous notes selection', async (s, p) => {
  s.tables.doodoo_notas.push({ ...s.tables.doodoo_notas[0], id: 'note-second', titulo: 'Outra nota', conteudo: 'Texto de outra nota', updated_at: new Date(Date.now() - 10000).toISOString() });
  await p.reload(); await editor(p).waitFor();
  await select(p, 0, 5);
  await p.locator('[data-note-card]').filter({ hasText: 'Outra nota' }).click();
  await p.getByRole('button', { name: 'Tópico', exact: true }).click();
  assert.equal(await editor(p).inputValue(), 'Texto de outra nota\n• ');
  assert.equal(s.tables.doodoo_notas.find(n => n.id === 'note-shortcuts').conteudo, 'Antes [alvo]depois');
});

await test('repeated shortcuts keep advancing the caret in the same position', async (s, p) => {
  await select(p, 6);
  await p.getByRole('button', { name: 'Tópico', exact: true }).click();
  await p.getByRole('button', { name: 'Checklist', exact: true }).click();
  await p.keyboard.type('Detalhe ');
  assert.equal(await editor(p).inputValue(), 'Antes • [ ] Detalhe [alvo]depois');
  await saved(s, p);
});

await test('replacing an identical shortcut still returns focus before typing', async (s, p) => {
  await editor(p).fill('Antes • depois');
  await select(p, 6, 8);
  await p.getByRole('button', { name: 'Tópico', exact: true }).click();
  await p.keyboard.type('Texto ');
  assert.equal(await editor(p).inputValue(), 'Antes • Texto depois');
  await saved(s, p);
});

await browser.close();
fs.writeFileSync(output + '/' + (process.env.DOO_TEST_FILTER ? 'filtered-' : '') + 'results.json', JSON.stringify({ results, productionAccess: false }, null, 2) + '\n');
if (results.some(r => r.status === 'FAIL')) process.exitCode = 1;
