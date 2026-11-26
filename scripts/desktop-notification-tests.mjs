import fs from 'node:fs';
import ts from 'typescript';
import assert from 'node:assert/strict';

const values = new Map(), popups = [], results = [];
let permission = 'granted', throwNext = false, focused = 0, permissionRequests = 0;
class MockNotification {
  static get permission() { return permission; }
  static async requestPermission() { permissionRequests++; return permission; }
  constructor(title, options) {
    if (throwNext) { throwNext = false; throw new Error('Fixture native API failed'); }
    this.title = title;
    this.options = options;
    this.closed = false;
    popups.push(this);
  }
  close() { this.closed = true; }
}
globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
globalThis.document = { documentElement: { dataset: { userPresence: 'online' } } };
globalThis.window = { Notification: MockNotification, dispatchEvent() {}, focus() { focused++; } };
const js = ts.transpileModule(fs.readFileSync('app/lib/desktopNotifications.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const api = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
const send = (eventKey, extra = {}) => api.showDesktopNotification({ userId: 'user-a', title: 'Fixture', body: 'Local test', eventKey, ...extra });
async function test(name, run) {
  await run();
  results.push({ name, status: 'PASS MOCK' });
  console.log('PASS', name);
}

await test('only assignment, status, chat and agenda events can create native popups', () => {
  for (const key of ['chat:message', 'chat-urgent:message', 'chat-buzz:message', 'chat-game:message', 'agenda:new:event', 'task:item:assigned:user', 'task:item:status:done']) assert(api.isAllowedDesktopEventKey(key));
  for (const key of [undefined, '', 'settings:saved', 'task:item:comment:id', 'system:error']) assert.equal(api.isAllowedDesktopEventKey(key), false);
  assert.equal(send('settings:saved'), false);
});
await test('permission and unsupported browsers suppress popups without requesting consent automatically', () => {
  permission = 'default'; assert.equal(send('chat:default'), false);
  permission = 'denied'; assert.equal(send('chat:denied'), false);
  window.Notification = undefined; assert.equal(api.getDesktopNotificationPermission(), 'unsupported'); assert.equal(send('chat:unsupported'), false);
  window.Notification = MockNotification; permission = 'granted';
  assert.equal(permissionRequests, 0);
});
await test('per-user mute and busy presence suppress automatic popups', () => {
  api.saveDesktopNotificationEnabled('user-a', false);
  assert.equal(send('chat:muted'), false);
  assert.equal(send('chat:muted', { userId: 'user-b' }), true);
  api.saveDesktopNotificationEnabled('user-a', true);
  document.documentElement.dataset.userPresence = 'ocupado';
  assert.equal(send('chat:busy'), false);
  document.documentElement.dataset.userPresence = 'online';
  assert.equal(send('chat:busy'), true);
});
await test('successful delivery is deduplicated for each user', () => {
  assert.equal(send('chat:dedupe'), true);
  assert.equal(send('chat:dedupe'), false);
  assert.equal(send('chat:dedupe', { userId: 'user-b' }), true);
});
await test('constructor failures do not consume the event and a retry succeeds', () => {
  throwNext = true;
  assert.equal(send('chat:retry'), false);
  assert.equal(send('chat:retry'), true);
});
await test('asynchronous native errors allow a new attempt', () => {
  assert.equal(send('chat:async-error'), true);
  popups.at(-1).onerror();
  assert.equal(send('chat:async-error'), true);
});
await test('clicking a popup focuses the portal, closes the popup and opens its destination', () => {
  let target;
  assert.equal(send('chat:navigate', { link: '/dashboard/conversas?chatId=fixture', onNavigate: value => { target = value; }, requireInteraction: true }), true);
  const popup = popups.at(-1);
  assert.equal(popup.options.requireInteraction, true);
  assert.equal(popup.options.icon, '/icon-192.png');
  assert.equal(popup.options.silent, true, 'native popup adds an unwanted system tone');
  popup.onclick();
  assert.equal(focused, 1); assert(popup.closed); assert.equal(target, '/dashboard/conversas?chatId=fixture');
});
await test('manual test handles unsupported permissions and constructor failures', async () => {
  permission = 'denied'; assert.equal(api.sendTestDesktopNotification(), false);
  permission = 'granted'; throwNext = true; assert.equal(api.sendTestDesktopNotification(), false);
  assert.equal(api.sendTestDesktopNotification(), true);
  await api.requestDesktopNotificationPermission(); assert.equal(permissionRequests, 1);
});
fs.mkdirSync('docs/notification-audit', { recursive: true });
fs.writeFileSync('docs/notification-audit/unit-results.json', JSON.stringify({ results, validation: 'Mocked native API; no real OS popup or external message sent.' }, null, 2) + '\n');
