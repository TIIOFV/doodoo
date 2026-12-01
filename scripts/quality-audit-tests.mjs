import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import playwrightPath from './playwright-path.mjs';
import { createSandbox } from './phase-3-sandbox.mjs';

const { chromium } = await import(pathToFileURL(path.join(playwrightPath, 'index.mjs')).href);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const output = 'docs/quality-audit'; fs.mkdirSync(output, { recursive: true });
const results = [], origin = process.env.DOO_TEST_ORIGIN || 'http://127.0.0.1:3300';
assert(['http://127.0.0.1:3300', 'http://127.0.0.1:3301'].includes(origin));
async function poll(check) { for (let i = 0; i < 150; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 50)); } assert(await check(), 'State did not converge'); }
async function test(name, run) {
  if (process.env.DOO_TEST_FILTER && !name.includes(process.env.DOO_TEST_FILTER)) return;
  const state = createSandbox({origin}), context = await browser.newContext({ viewport: { width: 1440, height: 960 }, timezoneId: 'America/Sao_Paulo' });
  const errors = []; await state.attach(context);
  const page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', e => errors.push(e.message));
  try { await run(state, page, context); assert.deepEqual(errors, []); assert.deepEqual(state.blocked, []); results.push({ name, status: 'PASS', errors, externalWrites: 0 }); console.log('PASS', name); }
  catch (error) { results.push({ name, status: 'FAIL', error: error.message, errors }); console.log('FAIL', name, error.message); await page.screenshot({ path: `${output}/failure-${results.length}.png` }).catch(() => {}); }
  finally { await context.close(); }
}
async function go(p, route) { await p.goto(origin + route); await p.locator('.app-shell').waitFor(); }
async function chat(p) { await go(p, '/dashboard/conversas'); await p.getByText('Equipe UI', { exact: true }).first().click(); await p.getByLabel('Mensagem', { exact: true }).waitFor(); }
function history(s, size = 1205) {
  const created_at = new Date(Date.now() - 3600000).toISOString();
  s.tables.doodoo_mensagens = Array.from({ length: size }, (_, i) => ({ id: 'history-' + String(i).padStart(4, '0'), canal_id: 'channel-ui', sender_id: s.a.user_id, sender_nome: s.a.nome, texto: 'Histórico ' + i, tipo: 'text', metadata: { lidoPor: [s.a.nome] }, created_at }));
}

await test('self-hosted font renders throughout the portal without overflow at desktop and mobile sizes', async (s, p, c) => {
  const fonts = [];
  for (const width of [1440, 390, 320]) {
    await p.setViewportSize({ width, height: 960 });
    for (const route of ['/dashboard', '/dashboard/conversas', '/dashboard/tarefas', '/dashboard/agenda', '/dashboard/notas', '/dashboard/configuracoes']) {
      await go(p, route); await p.evaluate(() => document.fonts.ready);
      assert.equal(await p.evaluate(() => getComputedStyle(document.documentElement).fontSize), '16px');
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Overflow: ${width} ${route}`);
      assert(!await p.evaluate(() => /[\uFFFD]|Ã[£§µ¡©]|â€/.test(document.body.innerText)), 'Broken text encoding');
      const client = await c.newCDPSession(p); await client.send('DOM.enable'); await client.send('CSS.enable');
      const selector = await p.locator('.portal-page-header h2').isVisible() ? '.portal-page-header h2' : '.mobile-tab-label';
      const { root } = await client.send('DOM.getDocument'); const { nodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector });
      const actual = await client.send('CSS.getPlatformFontsForNode', { nodeId });
      assert(actual.fonts.some(font => font.isCustomFont && /Inter/i.test(font.familyName)), 'Heading is using a fallback font');
      fonts.push({ width, route, actual }); await client.detach();
      if (route === '/dashboard/configuracoes') await p.screenshot({ path: `${output}/after-${width}.png` });
    }
  }
  fs.writeFileSync(output + '/fonts-after.json', JSON.stringify(fonts, null, 2));
});
await test('larger user text and dark mode keep navigation and settings usable', async (s, p) => {
  await go(p, '/dashboard/configuracoes'); await p.getByLabel('Nome Completo', { exact: true }).waitFor();
  await p.evaluate(() => { document.documentElement.style.fontSize = '200%'; localStorage.setItem('doodoo_theme', 'dark'); window.dispatchEvent(new Event('doodoo:theme')); });
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  assert.equal(await p.getByRole('button', { name: 'Meu Perfil', exact: true }).count(), 1);
  await p.screenshot({ path: output + '/large-text-dark.png' });
});
await test('failed note loading offers an inline retry and recovers the existing notes', async (s, p) => {
  s.fail('doodoo_notas', 'GET'); await go(p, '/dashboard/notas');
  await p.getByRole('button', { name: 'Tentar carregar anotações' }).click();
  await p.getByLabel('Conteúdo da anotação').waitFor();
  assert.equal(await p.getByRole('button', { name: 'Tentar carregar anotações' }).count(), 0);
});
await test('zero-row note deletion preserves the editor, confirmation and server note', async (s, p) => {
  await go(p, '/dashboard/notas'); await p.getByLabel('Conteúdo da anotação').waitFor();
  const id = s.tables.doodoo_notas[0].id;
  await p.getByLabel('Conteúdo da anotação').fill('Conteúdo confirmado antes de excluir');
  s.failures.push({ table: 'doodoo_notas', method: 'DELETE', empty: true });
  await p.getByRole('button', { name: 'Excluir Documento', exact: true }).click();
  await p.getByRole('button', { name: 'Sim, Excluir', exact: true }).click();
  await p.getByRole('status').filter({ hasText: /Não foi possível/ }).first().waitFor();
  assert.equal(await p.getByRole('alertdialog').count(), 1);
  assert(s.tables.doodoo_notas.some(row => row.id === id && row.conteudo === 'Conteúdo confirmado antes de excluir'));
  await p.getByRole('button', { name: 'Sim, Excluir', exact: true }).click();
  await p.getByRole('alertdialog').waitFor({ state: 'detached' });
  assert(!s.tables.doodoo_notas.some(row => row.id === id));
});
await test('settings permission failure is visible and retry replaces the failed cache entry', async (s, p) => {
  await go(p, '/dashboard/configuracoes'); await p.getByLabel('Nome Completo', { exact: true }).waitFor();
  s.fail('doodoo_permissoes', 'GET'); await p.getByRole('button', { name: 'Permissões de Abas', exact: true }).click();
  await p.getByRole('button', { name: 'Recarregar seção', exact: true }).click();
  await p.getByRole('button', { name: /Chat.*analista/ }).waitFor();
  assert.equal(await p.getByRole('button', { name: 'Recarregar seção', exact: true }).count(), 0);
});
await test('read-receipt preference changes apply to chat without reloading the session', async (s, p) => {
  await go(p, '/dashboard/configuracoes'); await p.getByRole('button', { name: 'Privacidade', exact: true }).click();
  await p.getByRole('checkbox', { name: /Confirmação de Leitura/ }).uncheck(); await poll(() => s.a.read_receipts === false);
  await p.getByRole('link', { name: 'Chat', exact: true }).first().click(); await p.getByText('Equipe UI', { exact: true }).first().click();
  await p.getByLabel('Mensagem', { exact: true }).waitFor();
  const row = { id: 'privacy-message', canal_id: 'channel-ui', sender_id: s.b.user_id, sender_nome: s.b.nome, texto: 'Leitura privada', tipo: 'text', metadata: { lidoPor: [] }, created_at: new Date().toISOString() };
  s.tables.doodoo_mensagens.push(row); s.broadcast('doodoo_mensagens', 'INSERT', row, {});
  await p.getByText('Leitura privada', { exact: true }).last().waitFor(); await p.waitForTimeout(350);
  assert(!row.metadata.lidoPor.includes(s.a.nome), 'Disabled receipts still update the shared read state');
});
await test('login service failures do not accuse the user of an incorrect password', async (s, p, c) => {
  await p.evaluate(() => localStorage.clear()).catch(() => {}); await c.clearCookies();
  await c.addInitScript(() => localStorage.removeItem('sb-doodoo-test-auth-token'));
  await p.route('**/auth/v1/token*', route => route.fulfill({ status: 500, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"message":"Service unavailable"}' }));
  await p.goto(origin); await p.getByLabel('Usuário corporativo').fill('ana'); await p.getByLabel('Senha', { exact: true }).fill('Fixture-only-123!');
  await p.getByRole('button', { name: 'Entrar no Dashboard' }).click(); await p.getByRole('alert').filter({ hasText: /conectar ao serviço/ }).waitFor();
  assert.equal(await p.getByLabel('Usuário corporativo').inputValue(), 'ana');
});
await test('long conversations show the latest messages first and paginate equal timestamps without gaps', async (s, p) => {
  history(s); await chat(p); await p.locator('[data-message-id="history-1204"]').waitFor();
  assert.equal(await p.locator('.chat-message-list [data-message-id]').count(), 200);
  for (let i = 1; i <= 6; i++) {
    await p.getByRole('button', { name: 'Carregar mensagens anteriores', exact: true }).click();
    await poll(async () => await p.locator('.chat-message-list [data-message-id]').count() === Math.min(200 * (i + 1), 1205));
  }
  const ids = await p.locator('.chat-message-list [data-message-id]').evaluateAll(nodes => nodes.map(node => node.dataset.messageId));
  assert.equal(new Set(ids).size, 1205); assert.equal(ids[0], 'history-0000'); assert.equal(ids.at(-1), 'history-1204');
});
await test('notification links still find messages beyond the initial history page', async (s, p) => {
  history(s, 450); await go(p, '/dashboard/conversas?chatId=channel-ui&messageId=history-0010');
  await p.locator('[data-message-id="history-0010"][data-highlighted="true"]').waitFor();
  assert.equal(await p.locator('.chat-message-list [data-message-id]').count(), 450);
});
await test('opening unread history limits simultaneous read-receipt writes', async (s, p) => {
  history(s, 26);
  for (const row of s.tables.doodoo_mensagens) { row.sender_id = s.b.user_id; row.sender_nome = s.b.nome; row.metadata.lidoPor = []; }
  let inFlight = 0, peak = 0;
  await p.route('**/rest/v1/doodoo_mensagens?*', async route => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    inFlight++; peak = Math.max(peak, inFlight);
    await new Promise(resolve => setTimeout(resolve, 80));
    await route.fallback(); inFlight--;
  });
  await chat(p); await poll(() => s.tables.doodoo_mensagens.every(row => row.metadata.lidoPor.includes(s.a.nome)));
  assert(peak <= 12, `Receipt writes flooded the connection: ${peak}`);
});
await test('loading older history can fail and retry without losing the current messages', async (s, p) => {
  history(s, 250); await chat(p); await p.locator('[data-message-id="history-0249"]').waitFor();
  s.fail('doodoo_mensagens', 'GET'); await p.getByRole('button', { name: 'Carregar mensagens anteriores', exact: true }).click();
  await p.getByRole('button', { name: 'Tentar carregar anteriores', exact: true }).waitFor();
  assert.equal(await p.locator('.chat-message-list [data-message-id]').count(), 200);
  await p.getByRole('button', { name: 'Tentar carregar anteriores', exact: true }).click(); await poll(async () => await p.locator('.chat-message-list [data-message-id]').count() === 250);
});

await browser.close();
const resultFile = (origin.endsWith('3301') ? 'shared-' : '') + (process.env.DOO_TEST_FILTER ? 'filtered-' : '') + 'results.json';
fs.writeFileSync(path.join(output, resultFile), JSON.stringify(results, null, 2));
if (results.some(result => result.status === 'FAIL')) process.exitCode = 1;
