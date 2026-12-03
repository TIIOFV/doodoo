import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import playwrightPath from './playwright-path.mjs';
import { createSandbox } from './phase-3-sandbox.mjs';

const { chromium } = await import(pathToFileURL(path.join(playwrightPath, 'index.mjs')).href);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const output = process.env.DOO_TEST_OUTPUT_DIR || 'docs/chat-message-delivery', results = [];
fs.mkdirSync(output, { recursive: true });
async function poll(fn, message) {
  for (let i = 0; i < 480; i++) { if (await fn()) return; await new Promise(resolve => setTimeout(resolve, 50)); }
  throw new Error(message);
}
async function test(name, run) {
  if (process.env.DOO_TEST_FILTER && !name.includes(process.env.DOO_TEST_FILTER)) return;
  const s = createSandbox(), contexts = [], errors = [];
  s.disabledPostgresTables = new Set(['doodoo_mensagens']);
  const open = async (user = s.a, route = '/dashboard', virtualClock = false) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, timezoneId: 'America/Sao_Paulo' });
    contexts.push(context); await s.attach(context, user);
    await context.addInitScript(() => {
      window.__nativeItems = [];
      window.Notification = class {
        static permission = 'granted';
        constructor(title, options) { window.__nativeItems.push({ title, ...options }); }
        close() {}
      };
    });
    const p = await context.newPage(); p.setDefaultTimeout(12000);
    if (virtualClock) await p.clock.install();
    p.on('pageerror', error => errors.push(error.message));
    await go(p, route); return p;
  };
  try {
    await run(s, open); assert.deepEqual(errors, []); assert.deepEqual(s.blocked, []);
    results.push({ name, status: 'PASS MOCK' }); console.log('PASS', name);
  } catch (error) {
    results.push({ name, status: 'FAIL', error: error.message }); console.log('FAIL', name, error.message);
    await contexts[0]?.pages()[0]?.screenshot({ path: `${output}/failure-${results.length}.png` }).catch(() => {});
  } finally { for (const context of contexts) await context.close(); }
}
async function go(p, route) {
  const sweep = p.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname.endsWith('/doodoo_mensagens') && url.searchParams.get('limit') === '200' && response.status() === 200;
  });
  await p.goto('http://127.0.0.1:3300' + route);
  await sweep;
  if (route.includes('/conversas')) await p.getByLabel('Mensagem', { exact: true }).waitFor();
  else await p.locator('.overview-workspace').waitFor();
  await p.addStyleTag({ content: 'nextjs-portal{display:none!important}*,*::before,*::after{animation:none!important;transition:none!important}' });
}
async function send(p, text) {
  await p.getByLabel('Mensagem', { exact: true }).fill(text);
  await p.getByRole('button', { name: 'Enviar', exact: true }).click();
}
const saved = (p, user) => p.evaluate(id => JSON.parse(localStorage.getItem('doodoo_notificacoes:' + id) || '[]'), user.user_id);
async function waitNotice(p, s, text) { await poll(async () => (await saved(p, s.a)).some(item => item.desc === text), 'Recipient notification missing: ' + text); }
async function post(p, row) {
  await p.evaluate(async row => {
    const token = JSON.parse(localStorage.getItem('sb-doodoo-test-auth-token')).access_token;
    const result = await fetch('https://doodoo-test.invalid/rest/v1/doodoo_mensagens', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(row) });
    if (!result.ok) throw new Error('Fixture insert failed');
  }, row);
}
const row = (s, id, text, created_at = new Date().toISOString()) => ({ id, canal_id: 'channel-ui', sender_id: s.b.user_id, sender_nome: s.b.nome, texto: text, tipo: 'text', metadata: { lidoPor: [s.b.nome] }, created_at });

await test('confirmed messages reach center and popup without any Postgres message events', async (s, open) => {
  const receiver = await open(), sender = await open(s.b, '/dashboard/conversas?chatId=channel-ui');
  const text = 'Entrega pelo aviso confirmado, sem evento do banco.';
  await send(sender, text); await waitNotice(receiver, s, text);
  const message = s.tables.doodoo_mensagens.find(item => item.texto === text);
  await poll(() => receiver.evaluate(id => window.__nativeItems.some(item => item.tag === 'chat:' + id), message.id), 'Native popup not requested');
  const signals = s.broadcasts.filter(item => item.event === 'message_committed');
  assert(signals.some(item => item.payload.id === message.id));
  assert(signals.every(item => Object.keys(item.payload).join(',') === 'id'), 'Broadcast leaked message contents');
  await receiver.getByRole('button', { name: 'Notificações', exact: true }).click();
  await receiver.getByRole('button', { name: /^Chat(?:\s+\d+)?$/ }).click();
  await receiver.screenshot({ path: `${output}/without-postgres-center.png` });
  await receiver.locator(`[data-notification-key="chat:${message.id}"]:visible`).click();
  await receiver.locator(`#chat-message-${message.id}[data-highlighted=true]`).waitFor();
});

await test('chat preview and sidebar badge update through the verified message when database events are missing', async (s, open) => {
  const receiver = await open(s.a, '/dashboard/conversas?chatId=channel-test'), sender = await open(s.b, '/dashboard/conversas?chatId=channel-ui');
  const text = 'Mensagem recebida enquanto outra conversa está aberta.';
  await send(sender, text); await waitNotice(receiver, s, text);
  const target = receiver.locator('[data-chat-row]').filter({ hasText: 'Equipe UI' });
  await target.getByText(text, { exact: true }).waitFor();
  await poll(async () => /Chat\s*1/.test(await receiver.locator('a[href="/dashboard/conversas"]:visible').innerText()), 'Sidebar badge did not update');
  await target.click();
  const id = s.tables.doodoo_mensagens.find(item => item.texto === text).id;
  await receiver.locator('#chat-message-' + id).waitFor();
  assert.equal(await receiver.locator('#chat-message-' + id).count(), 1);
});

await test('periodic recovery handles old senders when both database events and Broadcast are absent', async (s, open) => {
  s.dropBroadcasts = true;
  const receiver = await open(s.a, '/dashboard', true);
  const text = 'Recuperação sem nenhum aviso em tempo real.';
  await post(receiver, row(s, 'recovered-missing-event', text));
  await receiver.clock.fastForward(181000);
  await waitNotice(receiver, s, text);
  await poll(() => receiver.evaluate(() => window.__nativeItems.some(item => item.tag === 'chat:recovered-missing-event')), 'Recovered message has no popup');
  assert.equal((await saved(receiver, s.a)).filter(item => item.eventKey === 'chat:recovered-missing-event').length, 1);
});

await test('database events, Broadcast and recovery do not duplicate the same message', async (s, open) => {
  s.disabledPostgresTables.clear();
  const receiver = await open(), sender = await open(s.b, '/dashboard/conversas?chatId=channel-ui');
  const text = 'Uma mensagem com três caminhos de entrega.';
  await send(sender, text); await waitNotice(receiver, s, text);
  const id = s.tables.doodoo_mensagens.find(item => item.texto === text).id;
  await poll(() => s.broadcasts?.some(item => item.event === 'message_committed' && item.payload.id === id), 'Broadcast was not sent');
  await receiver.evaluate(() => window.dispatchEvent(new Event('online')));
  assert.equal((await saved(receiver, s.a)).filter(item => item.eventKey === 'chat:' + id).length, 1);
  assert.equal(await receiver.evaluate(id => window.__nativeItems.filter(item => item.tag === 'chat:' + id).length, id), 1);
});

await test('a public hint is verified against message access and conversation membership', async (s, open) => {
  const receiver = await open(), sender = await open(s.b, '/dashboard/conversas?chatId=channel-ui');
  const privateRow = { ...row(s, 'private-hint', 'Private fixture text'), canal_id: 'private-room' };
  s.tables.doodoo_canais.push({ id: 'private-room', nome: 'Privado', is_direct: true, membros: [{ user_id: s.b.user_id, name: s.b.nome }] });
  s.tables.doodoo_mensagens.push(privateRow);
  let lookups = 0;
  await receiver.route('**/rest/v1/doodoo_mensagens*', route => {
    if (new URL(route.request().url()).searchParams.get('id') === 'eq.private-hint') { lookups++; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(privateRow) }); }
    return route.fallback();
  });
  await sender.evaluate(() => window.dispatchEvent(new CustomEvent('doodoo:chat_message_committed', { detail: { id: 'private-hint', texto: 'Untrusted content' } })));
  await poll(() => lookups > 0, 'Hint was not verified');
  await poll(() => s.requests.some(item => item.table === 'doodoo_canais' && item.method === 'GET'), 'Membership was not checked');
  assert(!(await saved(receiver, s.a)).some(item => item.eventKey === 'chat:private-hint'));
  assert.equal(await receiver.evaluate(() => window.__nativeItems.length), 0);
});

await test('unread backlog enters the center quietly and cleared alerts stay cleared after reload', async (s, open) => {
  s.tables.doodoo_mensagens.push(row(s, 'old-unread', 'Mensagem anterior que ainda estava sem aviso.', new Date(Date.now() - 60000).toISOString()));
  const receiver = await open(); await waitNotice(receiver, s, 'Mensagem anterior que ainda estava sem aviso.');
  assert.equal(await receiver.evaluate(() => window.__nativeItems.length), 0, 'Backlog caused an old popup');
  await receiver.getByRole('button', { name: 'Notificações', exact: true }).click();
  await receiver.getByRole('button', { name: 'Ler tudo', exact: true }).click();
  await receiver.getByRole('button', { name: 'Limpar notificações lidas', exact: true }).click();
  await go(receiver, '/dashboard');
  assert(!(await saved(receiver, s.a)).some(item => item.eventKey === 'chat:old-unread'));
});

await test('WebSocket reconnect restores missed notifications without Broadcast or message events', async (s, open) => {
  s.dropBroadcasts = true;
  const receiver = await open(s.a, '/dashboard', true);
  const original = new Set(s.sockets);
  for (const client of original) await client.ws.close({ code: 1001, reason: 'Fixture reconnect' });
  s.tables.doodoo_mensagens.push(row(s, 'socket-recovered', 'Recuperação após reconectar o socket.'));
  for(let attempt=0;attempt<8&&!([...s.sockets].some(client=>!original.has(client)&&client.topics.size));attempt++) {
    await receiver.clock.fastForward(2000);await new Promise(resolve=>setTimeout(resolve,150));
  }
  assert([...s.sockets].some(client=>!original.has(client)&&client.topics.size), 'Fixture socket did not reconnect');
  await waitNotice(receiver,s,'Recuperação após reconectar o socket.');
  assert.equal((await saved(receiver,s.a)).filter(item=>item.eventKey==='chat:socket-recovered').length,1);
});

await test('a failed message write does not broadcast or notify an unconfirmed message', async (s, open) => {
  const receiver = await open(), sender = await open(s.b, '/dashboard/conversas?chatId=channel-ui');
  s.fail('doodoo_mensagens', 'POST');
  await send(sender, 'Não deve aparecer como entregue.');
  await sender.getByRole('status').filter({ hasText: 'Falha no Envio' }).waitFor();
  assert(!s.tables.doodoo_mensagens.some(item => item.texto === 'Não deve aparecer como entregue.'));
  assert(!(s.broadcasts || []).some(item => item.event === 'message_committed'));
  assert.equal(await receiver.evaluate(() => window.__nativeItems.length), 0);
});

await browser.close();
fs.writeFileSync(`${output}/${process.env.DOO_TEST_FILTER ? 'filtered-' : ''}results.json`, JSON.stringify({ results, validation: 'Local browser fixture at port 3300 with simulated APIs and WebSockets; fault injection disables message events and Broadcast. No authenticated production access or production writes.' }, null, 2) + '\n');
if (results.some(result => result.status === 'FAIL')) process.exitCode = 1;
