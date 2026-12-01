import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = ts.transpileModule(fs.readFileSync('app/lib/portalSession.ts', 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const results = [];
const session = id => ({ user: { id }, access_token: id });
function deferred() {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
async function setup() {
  const requests = [], received = [], issues = [], timers = new Map(), listeners = new Map();
  let authEvent, stopped = false, nextTimer = 0;
  const listen = (name, fn) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); };
  const unlisten = (name, fn) => listeners.get(name)?.delete(fn);
  const win = { addEventListener: listen, removeEventListener: unlisten,
    setTimeout(fn, delay) { const id = ++nextTimer; timers.set(id, { fn, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
  };
  const context = vm.createContext({ exports: {}, window: win, document: { visibilityState: 'visible', addEventListener: listen, removeEventListener: unlisten } });
  vm.runInContext(source, context);
  const client = { auth: {
    getSession() { const request = deferred(); requests.push(request); return request.promise; },
    onAuthStateChange(callback) { authEvent = callback; return { data: { subscription: { unsubscribe() { stopped = true; } } } }; },
  } };
  const observer = context.exports.observePortalSession(client, s => received.push(s), failed => issues.push(failed));
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  return { requests, received, issues, timers, listeners, observer, flush, event: (...args) => authEvent(...args), stopped: () => stopped };
}
async function test(name, run) {
  const s = await setup();
  try { await run(s); results.push({ name, status: 'PASS LOCAL MOCK' }); console.log('PASS', name); }
  finally { s.observer.stop(); }
}
await test('a late initial read cannot replace a newer signed-in account', async s => {
  s.event('SIGNED_IN', session('new'));
  s.requests[0].resolve({ data: { session: session('old') } }); await s.flush();
  assert.deepEqual(s.received.map(s => s?.user.id), ['new']);
});
await test('a stale read failure cannot expire a freshly renewed session', async s => {
  s.event('TOKEN_REFRESHED', session('renewed'));
  s.requests[0].reject(new Error('Network failure')); await s.flush();
  assert.deepEqual(s.received.map(s => s?.user.id), ['renewed']);
  assert(!s.issues.includes(true)); assert.equal(s.timers.size, 0);
});
await test('sign-out wins over an in-flight session read', async s => {
  s.event('SIGNED_OUT', null);
  s.requests[0].resolve({ data: { session: session('old') } }); await s.flush();
  assert.deepEqual(s.received, [null]);
});
await test('INITIAL_SESSION null after an SDK read error is retried without declaring sign-out', async s => {
  s.event('INITIAL_SESSION', null);
  s.requests[0].resolve({ data: { session: null }, error: new Error('Offline') }); await s.flush();
  assert.deepEqual(s.received, []); assert.equal(s.issues.at(-1), true);
  assert.equal([...s.timers.values()][0].delay, 4000);
  const timer = [...s.timers.values()][0]; timer.fn();
  s.requests[1].resolve({ data: { session: session('recovered') } }); await s.flush();
  assert.equal(s.received.at(-1).user.id, 'recovered'); assert.equal(s.issues.at(-1), false);
});
await test('a successful read confirms that a session really is absent', async s => {
  s.requests[0].resolve({ data: { session: null }, error: null }); await s.flush();
  assert.deepEqual(s.received, [null]); assert.equal(s.issues.at(-1), false);
});
await test('manual retries are serialized with the original read', async s => {
  await s.observer.retry(); await s.observer.retry(); assert.equal(s.requests.length, 1);
  s.requests[0].resolve({ data: { session: session('same') } }); await s.flush();
  const pending = s.observer.retry(); assert.equal(s.requests.length, 2);
  s.requests[1].resolve({ data: { session: session('same') } }); await pending;
});
await test('auth callbacks stay synchronous and stale INITIAL_SESSION events are ignored', async s => {
  assert.equal(s.event('SIGNED_IN', session('current')), undefined);
  s.event('INITIAL_SESSION', session('outdated')); s.event('INITIAL_SESSION', null);
  s.requests[0].resolve({ data: { session: null } }); await s.flush();
  assert.deepEqual(s.received.map(s => s?.user.id), ['current']);
});
await test('cleanup cancels retries, detaches listeners and ignores late results', async s => {
  s.observer.stop();
  s.requests[0].reject(new Error('Late failure')); await s.flush();
  assert.deepEqual(s.received, []); assert.deepEqual(s.issues, []); assert.equal(s.timers.size, 0);
  assert(s.stopped()); assert([...s.listeners.values()].every(items => items.size === 0));
});
fs.mkdirSync('docs/task-session-fix', { recursive: true });
fs.writeFileSync('docs/task-session-fix/session-tests.json', JSON.stringify({ results, productionAccess: false }, null, 2) + '\n');
