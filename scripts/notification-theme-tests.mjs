import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import playwrightPath from './playwright-path.mjs';
import { createSandbox } from './phase-3-sandbox.mjs';

const { chromium } = await import(pathToFileURL(path.join(playwrightPath, 'index.mjs')).href);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const results = [], output = 'docs/notification-audit';
fs.mkdirSync(output, { recursive: true });
async function test(name, run) {
  const s = createSandbox(), contexts = [], errors = [];
  const open = async ({ permission = 'granted', user = s.a, supported = true } = {}) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, timezoneId: 'America/Sao_Paulo' });
    contexts.push(context);
    await context.addInitScript(({ permission, supported }) => {
      window.__nativeMock = { permission, requests: 0, items: [], throwNext: false };
      class NativeFixture {
        static get permission() { return window.__nativeMock.permission; }
        static async requestPermission() { window.__nativeMock.requests++; window.__nativeMock.permission = 'granted'; return 'granted'; }
        constructor(title, options) {
          if (window.__nativeMock.throwNext) { window.__nativeMock.throwNext = false; throw new Error('Fixture native failure'); }
          window.__nativeMock.items.push({ title, ...options });
          window.__nativeMock.last = this;
        }
        close() {}
      }
      Object.defineProperty(window, 'Notification', { configurable: true, value: supported ? NativeFixture : undefined });
    }, { permission, supported });
    await s.attach(context, user);
    const p = await context.newPage();
    p.setDefaultTimeout(12000);
    p.on('pageerror', error => errors.push(error.message));
    return p;
  };
  try {
    await run(s, open);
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
async function go(p, route = '/dashboard/configuracoes') {
  await p.goto('http://127.0.0.1:3300' + route);
  await p.locator(route === '/dashboard/configuracoes' ? '#settings-profile-form' : '.app-shell').waitFor();
  await p.addStyleTag({ content: 'nextjs-portal{display:none!important}*,*::before,*::after{animation:none!important;transition:none!important}' });
}
async function privacy(p) {
  await go(p);
  await p.locator('.settings-sidebar').getByRole('button', { name: 'Privacidade', exact: true }).click();
  await p.locator('.settings-desktop-status').waitFor();
}
async function post(p, table, body) {
  await p.evaluate(async ({ table, body }) => {
    const session = JSON.parse(localStorage.getItem('sb-doodoo-test-auth-token'));
    const response = await fetch('https://doodoo-test.invalid/rest/v1/' + table, {
      method: 'POST', headers: { authorization: 'Bearer ' + session.access_token, 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error('Fixture write failed: ' + response.status);
  }, { table, body });
}

await test('theme selection exists only in Settings and persists across all portal routes and login', async (s, open) => {
  const p = await open();
  await go(p);
  assert.equal(await p.getByLabel('Tema visual', { exact: true }).count(), 0);
  assert.equal(await p.locator('.settings-sidebar').getByRole('button', { name: /^Tema / }).count(), 0);
  await p.getByLabel('Tema das configurações').selectOption('nature');
  await p.waitForFunction(() => document.documentElement.dataset.theme === 'nature');
  for (const route of ['/dashboard', '/dashboard/agenda', '/dashboard/conversas', '/dashboard/notas', '/dashboard/tarefas']) {
    await go(p, route);
    assert.equal(await p.getByLabel('Tema visual', { exact: true }).count(), 0);
    assert.equal(await p.locator('.settings-theme-grid').count(), 0);
    assert.equal(await p.locator('html').getAttribute('data-theme'), 'nature');
  }
  const context = p.context();
  await p.evaluate(() => { localStorage.removeItem('sb-doodoo-test-auth-token'); });
  await p.goto('http://127.0.0.1:3300/');
  await p.getByRole('heading', { name: 'Acesse sua conta', exact: true }).waitFor();
  assert.equal(await p.getByRole('button', { name: /Mudar para o tema/ }).count(), 0);
  assert.equal(await p.locator('html').getAttribute('data-theme'), 'nature');
  assert(context);
});

await test('permission request, local pause, retry after failure and manual preview are reflected accurately', async (s, open) => {
  const p = await open({ permission: 'default' });
  await privacy(p);
  await p.getByText('Aguardando permissão', { exact: true }).waitFor();
  assert.equal(await p.evaluate(() => window.__nativeMock.requests), 0);
  await p.getByRole('button', { name: 'Permitir notificações', exact: true }).click();
  await p.getByText('Permissão liberada · alertas ativados', { exact: true }).waitFor();
  assert.equal(await p.evaluate(() => window.__nativeMock.requests), 1);
  const enabled = p.getByLabel('Receber notificações neste dispositivo'), preview = p.getByRole('button', { name: 'Testar notificação', exact: true });
  await enabled.uncheck();
  await p.getByText('Alertas pausados', { exact: true }).waitFor();
  assert(await preview.isDisabled());
  await enabled.check();
  await p.evaluate(() => { window.__nativeMock.throwNext = true; });
  await preview.click();
  await p.locator('.settings-desktop-feedback').filter({ hasText: 'O navegador não conseguiu criar o pop-up.' }).waitFor();
  await preview.click();
  await p.locator('.settings-desktop-feedback').filter({ hasText: 'Teste solicitado ao navegador.' }).waitFor();
  assert.equal(await p.evaluate(() => window.__nativeMock.items.length), 1);
  await p.screenshot({ path: `${output}/notifications-desktop.png` });
  await p.setViewportSize({ width: 390, height: 844 });
  await p.screenshot({ path: `${output}/notifications-mobile.png` });
});

await test('permission changes outside the portal refresh on focus and unsupported browsers are explicit', async (s, open) => {
  const p = await open({ permission: 'denied' });
  await privacy(p);
  await p.getByText('Bloqueado pelo navegador', { exact: true }).waitFor();
  assert.equal(await p.getByRole('button', { name: 'Permitir notificações', exact: true }).count(), 0);
  await p.evaluate(() => { window.__nativeMock.permission = 'granted'; window.dispatchEvent(new Event('focus')); });
  await p.getByText('Permissão liberada · alertas ativados', { exact: true }).waitFor();
  const q = await open({ supported: false });
  await privacy(q);
  await q.getByText('Indisponível neste navegador', { exact: true }).waitFor();
  assert(await q.getByLabel('Receber notificações neste dispositivo').isDisabled());
});

await test('Realtime chat creates a native popup, suppresses duplicates and navigates to the conversation', async (s, open) => {
  const p = await open();
  await go(p, '/dashboard');
  await p.locator('.overview-workspace').waitFor();
  await p.waitForTimeout(350);
  await post(p, 'doodoo_mensagens', { id: 'native-chat', canal_id: 'channel-ui', sender_id: s.b.user_id, sender_nome: s.b.nome, texto: 'Mensagem local para verificar o alerta', tipo: 'text', metadata: {}, created_at: new Date().toISOString() });
  await p.waitForFunction(() => window.__nativeMock.items.some(item => item.tag === 'chat:native-chat'));
  assert.equal(await p.evaluate(() => window.__nativeMock.items.filter(item => item.tag === 'chat:native-chat').length), 1);
  await p.evaluate(() => window.dispatchEvent(new CustomEvent('doodoo:notify', { detail: { title: 'Replay', eventKey: 'chat:native-chat' } })));
  assert.equal(await p.evaluate(() => window.__nativeMock.items.filter(item => item.tag === 'chat:native-chat').length), 1);
  await p.evaluate(() => window.__nativeMock.last.onclick());
  await p.waitForURL(url => url.pathname === '/dashboard/conversas' && url.searchParams.get('chatId') === 'channel-ui');
  assert.equal(await p.locator('#chat-message-native-chat').getAttribute('data-highlighted'), 'true');
  await p.getByLabel('Mensagem', { exact: true }).waitFor();
});

await test('automatic native events honor user opt-out and busy presence across pages', async (s, open) => {
  const p = await open();
  await privacy(p);
  await p.getByLabel('Receber notificações neste dispositivo').uncheck();
  await go(p, '/dashboard');
  await p.evaluate(() => window.dispatchEvent(new CustomEvent('doodoo:notify', { detail: { title: 'Muted', eventKey: 'agenda:new:muted' } })));
  assert.equal(await p.evaluate(() => window.__nativeMock.items.length), 0);
  await privacy(p);
  await p.getByLabel('Receber notificações neste dispositivo').check();
  await p.evaluate(() => {
    document.documentElement.dataset.userPresence = 'ocupado';
    window.dispatchEvent(new CustomEvent('doodoo:notify', { detail: { title: 'Busy', eventKey: 'chat:busy-test' } }));
  });
  assert.equal(await p.evaluate(() => window.__nativeMock.items.length), 0);
  await p.evaluate(() => {
    document.documentElement.dataset.userPresence = 'online';
    window.dispatchEvent(new CustomEvent('doodoo:notify', { detail: { title: 'Online', eventKey: 'chat:busy-test' } }));
  });
  assert.equal(await p.evaluate(() => window.__nativeMock.items.length), 1);
});

await browser.close();
fs.writeFileSync(`${output}/browser-results.json`, JSON.stringify({ results, validation: 'Local Supabase fixture and simulated native notifications. OS delivery and production Realtime not validated.' }, null, 2) + '\n');
if (results.some(row => row.status === 'FAIL')) process.exitCode = 1;
