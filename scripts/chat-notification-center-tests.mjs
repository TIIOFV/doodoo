import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import playwrightPath from './playwright-path.mjs';
import { createSandbox } from './phase-3-sandbox.mjs';

const { chromium } = await import(pathToFileURL(path.join(playwrightPath, 'index.mjs')).href);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const output = 'docs/chat-notification-center', results = [];
fs.mkdirSync(output, { recursive: true });
async function poll(fn, message) {
  for (let i = 0; i < 160; i++) { if (await fn()) return; await new Promise(resolve => setTimeout(resolve, 50)); }
  throw new Error(message);
}
async function test(name, run) {
  const s = createSandbox(), contexts = [], errors = [];
  const open = async (width = 1440) => {
    const context = await browser.newContext({ viewport: { width, height: width < 1000 ? 844 : 960 }, timezoneId: 'America/Sao_Paulo' });
    contexts.push(context);
    await s.attach(context);
    const page = await context.newPage(); page.setDefaultTimeout(12000);
    page.on('pageerror', error => errors.push(error.message));
    return page;
  };
  try {
    await run(s, open);
    assert.deepEqual(errors, []); assert.deepEqual(s.blocked, []);
    results.push({ name, status: 'PASS MOCK' }); console.log('PASS', name);
  } catch (error) {
    results.push({ name, status: 'FAIL', error: error.message }); console.log('FAIL', name, error.message);
    await contexts[0]?.pages()[0]?.screenshot({ path: `${output}/failure-${results.length}.png` }).catch(() => {});
  } finally { for (const context of contexts) await context.close(); }
}
async function go(p, s, route = '/dashboard/conversas?chatId=channel-ui') {
  await p.goto('http://127.0.0.1:3300' + route);
  await p.locator('.app-shell').waitFor();
  if (route.includes('/conversas')) await p.getByLabel('Mensagem', { exact: true }).waitFor();
  else await p.locator('.overview-workspace').waitFor();
  await p.addStyleTag({ content: 'nextjs-portal{display:none!important}*,*::before,*::after{animation:none!important;transition:none!important}' });
  await poll(() => [...s.sockets].some(socket => [...socket.topics.keys()].some(topic => topic.includes('doodoo_global_network_'))), 'Global notification subscription did not join');
}
async function post(p, table, row) {
  await p.evaluate(async ({ table, row }) => {
    const session = JSON.parse(localStorage.getItem('sb-doodoo-test-auth-token'));
    const response = await fetch('https://doodoo-test.invalid/rest/v1/' + table, { method: 'POST', headers: { authorization: 'Bearer ' + session.access_token, 'content-type': 'application/json' }, body: JSON.stringify(row) });
    if (!response.ok) throw new Error('Fixture insertion failed: ' + response.status);
  }, { table, row });
}
function message(s, id, channel = 'channel-ui', extra = {}) {
  return { id, canal_id: channel, sender_id: s.b.user_id, sender_nome: s.b.nome, texto: 'Podemos revisar o documento ainda hoje?', tipo: 'text', metadata: {}, created_at: new Date().toISOString(), ...extra };
}
async function notices(p) {
  await p.getByRole('button', { name: 'Notificações', exact: true }).click();
  await p.getByRole('heading', { name: 'Central de Alertas', exact: true }).waitFor();
  await p.getByRole('button', { name: /^Chat(?:\s+\d+)?$/ }).click();
}
const card = (p, key) => p.locator(`[data-notification-key="${key}"]:visible`);
async function stored(p, s, key) {
  await p.waitForFunction(({ user, key }) => JSON.parse(localStorage.getItem('doodoo_notificacoes:' + user) || '[]').some(notice => notice.eventKey === key), { user: s.a.user_id, key });
}

await test('messages received with the chat open show sender, group, preview and exact message target', async (s, open) => {
  const p = await open(); await go(p, s);
  await p.evaluate(() => { document.hasFocus = () => true; });
  await post(p, 'doodoo_mensagens', message(s, 'same-conversation'));
  await stored(p, s, 'chat:same-conversation');
  await notices(p);
  const row = card(p, 'chat:same-conversation');
  await row.getByText('Bruno Teste · Equipe UI', { exact: true }).waitFor();
  await row.getByText('Podemos revisar o documento ainda hoje?', { exact: true }).waitFor();
  assert.equal(await row.getAttribute('data-unread'), 'true');
  await p.screenshot({ path: `${output}/chat-center-desktop.png` });
  await row.click();
  await p.locator('#chat-message-same-conversation[data-highlighted=true]').waitFor();
  await p.waitForFunction(user => JSON.parse(localStorage.getItem('doodoo_notificacoes:' + user)).find(item => item.eventKey === 'chat:same-conversation')?.unread === false, s.a.user_id);
});

await test('a new direct conversation is notified while another chat is active and click opens its sender', async (s, open) => {
  const p = await open(); await go(p, s);
  const members = [s.a, s.b].map(user => ({ user_id: user.user_id, name: user.nome, role: user.cargo }));
  await post(p, 'doodoo_canais', { id: 'direct-notice', nome: 'Conversa direta', is_direct: true, is_group: false, setor: 'TI', membros: members, created_at: new Date().toISOString() });
  await post(p, 'doodoo_mensagens', message(s, 'direct-message', 'direct-notice', { texto: 'Enviei os detalhes na nossa conversa direta.' }));
  await stored(p, s, 'chat:direct-message'); await notices(p);
  const row = card(p, 'chat:direct-message');
  await row.getByText('Bruno Teste (Conversa direta)', { exact: true }).waitFor();
  await row.click();
  await p.locator('.chat-conversation-header').getByText('Bruno Teste', { exact: true }).waitFor();
  await p.locator('#chat-message-direct-message[data-highlighted=true]').waitFor();
  assert.equal(new URL(p.url()).searchParams.get('chatId'), 'direct-notice');
});

await test('notifications from another portal page persist once and navigate to the originating message', async (s, open) => {
  const p = await open(); await go(p, s, '/dashboard');
  await post(p, 'doodoo_mensagens', message(s, 'outside-chat'));
  await stored(p, s, 'chat:outside-chat');
  const saved = await p.evaluate(user => JSON.parse(localStorage.getItem('doodoo_notificacoes:' + user)), s.a.user_id);
  assert.equal(saved.filter(notice => notice.eventKey === 'chat:outside-chat').length, 1);
  assert(saved.find(notice => notice.eventKey === 'chat:outside-chat').link.includes('messageId=outside-chat'));
  await p.reload(); await p.locator('.overview-workspace').waitFor();
  await notices(p); await card(p, 'chat:outside-chat').click();
  await p.locator('#chat-message-outside-chat[data-highlighted=true]').waitFor();
});

await test('own messages, deleted messages and inaccessible private conversations do not enter the center', async (s, open) => {
  const p = await open(); await go(p, s);
  await post(p, 'doodoo_mensagens', message(s, 'own-message', 'channel-ui', { sender_id: s.a.user_id, sender_nome: s.a.nome }));
  await post(p, 'doodoo_mensagens', message(s, 'deleted-message', 'channel-ui', { metadata: { deleted: true } }));
  await post(p, 'doodoo_canais', { id: 'private-other', nome: 'Privado', is_direct: true, membros: [{ user_id: s.b.user_id, name: s.b.nome }], created_at: new Date().toISOString() });
  await post(p, 'doodoo_mensagens', message(s, 'inaccessible-message', 'private-other'));
  await post(p, 'doodoo_mensagens', message(s, 'allowed-marker'));
  await stored(p, s, 'chat:allowed-marker');
  const keys = await p.evaluate(user => JSON.parse(localStorage.getItem('doodoo_notificacoes:' + user)).map(item => item.eventKey), s.a.user_id);
  for (const id of ['own-message', 'deleted-message', 'inaccessible-message']) assert(!keys.includes('chat:' + id));
});

await test('file and image messages include useful previews without requiring native notification permission', async (s, open) => {
  const p = await open(390); await go(p, s, '/dashboard');
  await p.evaluate(user => localStorage.setItem('doodoo:desktop-notif:' + user, 'off'), s.a.user_id);
  await post(p, 'doodoo_mensagens', message(s, 'image-message', 'channel-ui', { tipo: 'image', texto: '' }));
  await post(p, 'doodoo_mensagens', message(s, 'file-message', 'channel-ui', { tipo: 'file', texto: '', metadata: { fileName: 'Resumo da reunião.pdf' } }));
  await stored(p, s, 'chat:file-message'); await notices(p);
  await card(p, 'chat:image-message').getByText('📷 Enviou uma imagem.', { exact: true }).waitFor();
  await card(p, 'chat:file-message').getByText('📎 Enviou o documento “Resumo da reunião.pdf”.', { exact: true }).waitFor();
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await p.screenshot({ path: `${output}/chat-center-mobile.png` });
  await card(p, 'chat:file-message').click();
  await p.locator('#chat-message-file-message[data-highlighted=true]').waitFor();
});

await test('game invitations also appear in the Chat filter while the Chat page is open', async (s, open) => {
  const p = await open(); await go(p, s);
  const game = { kind: 'tictactoe', status: 'waiting', challenger: { userId: s.b.user_id, name: s.b.nome }, turn: 'p1', board: Array(9).fill(0), moveCount: 0, updatedAt: new Date().toISOString() };
  await post(p, 'doodoo_mensagens', message(s, 'game-message', 'channel-test', { metadata: { game } }));
  await stored(p, s, 'chat-game:game-message'); await notices(p);
  await card(p, 'chat-game:game-message').getByText('Bruno Teste convidou para jogar Jogo da Velha', { exact: true }).waitFor();
});

await browser.close();
fs.writeFileSync(`${output}/results.json`, JSON.stringify({ results, validation: 'Local Supabase/Realtime fixture only. Production delivery and real account permissions were not exercised.' }, null, 2) + '\n');
if (results.some(row => row.status === 'FAIL')) process.exitCode = 1;
