import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { execFileSync } from 'node:child_process';

// Execute the actual recovery code with a virtual clock and an in-memory API.
// No credentials, external requests or production data are used.
const baseline = process.env.DOO_RECOVERY_BASELINE === 'true';
const source = ts.transpileModule(baseline ? execFileSync('git', ['show', 'HEAD:app/lib/chatMessageRecovery.ts'], { encoding: 'utf8' }) : fs.readFileSync('app/lib/chatMessageRecovery.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const results = [];
let reconnectMeasurement;
async function fixture() {
  let now = Date.parse('2026-11-30T12:00:00Z'), nextTimer = 0;
  const timers = new Map(), listeners = new Map(), requests = [], received = [], statuses = [], rows = [], known = new Set();
  const doc = { visibilityState: 'visible' }, nav = { onLine: true };
  const listen = (event, fn) => { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(fn); };
  const unlisten = (event, fn) => listeners.get(event)?.delete(fn);
  const win = {
    setTimeout(fn, delay) { const id = ++nextTimer; timers.set(id, { at: now + delay, fn }); return id; },
    clearTimeout(id) { timers.delete(id); }, addEventListener: listen, removeEventListener: unlisten,
  };
  Object.assign(doc, { addEventListener: listen, removeEventListener: unlisten });
  const state = { fail: false, requests, received, statuses, rows, known, doc, nav };
  class ClockDate extends Date { static now() { return now; } }
  const context = vm.createContext({ exports: {}, Date: ClockDate, navigator: nav, document: doc, window: win,
    require: () => ({ serverNowMs: () => now, serverNowDate: () => new Date(now) }),
  });
  vm.runInContext(source, context);
  const flush = async () => { for (let i = 0; i < 1500; i++) await Promise.resolve(); };
  state.advance = async ms => {
    const until = now + ms;
    while (true) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > until) break;
      now = next[1].at; timers.delete(next[0]); next[1].fn(); await flush();
    }
    now = until; await flush();
  };
  const client = { from() {
    const query = { offset: 0, limit: 200, id: null, bootstrap: false, cursor: null };
    const builder = {};
    for (const name of ['select', 'in', 'neq', 'gte', 'order']) builder[name] = () => builder;
    builder.limit = n => { query.limit = n; query.bootstrap = true; return builder; };
    builder.range = (a, b) => { query.offset = a; query.limit = b - a + 1; return builder; };
    builder.eq = (_, id) => { query.id = id; return builder; };
    builder.or = expression => { query.cursor = expression.match(/created_at.gt.([^,]+),and\(created_at.eq.[^,]+,id.gt.([^)]+)\)/)?.slice(1); return builder; };
    builder.maybeSingle = () => builder;
    builder.then = (ok, fail) => {
      requests.push({ ...query });
      const ordered = [...rows].sort((a,b)=>a.created_at.localeCompare(b.created_at)||a.id.localeCompare(b.id));
      const filtered = query.cursor ? ordered.filter(row=>row.created_at>query.cursor[0]||(row.created_at===query.cursor[0]&&row.id>query.cursor[1])) : ordered;
      const data = query.id ? rows.find(row => row.id === query.id) : query.bootstrap ? [] : filtered.slice(query.offset, query.offset + query.limit);
      state.afterQuery?.(query);
      const hold = state.holdNext; state.holdNext = null;
      return Promise.resolve(hold).then(() => state.fail ? { error: new Error('API unavailable') } : { data }).then(ok, fail);
    };
    return builder;
  } };
  state.recovery = context.exports.startChatMessageRecovery({ client, userId: 'recipient', userName: 'Recipient',
    channelIds: async () => ['room'], receive: async row => { if (!known.has(row.id)) received.push(row); known.add(row.id); },
    status: failed => statuses.push(failed), hasReceived: id => known.has(id),
  });
  state.emit = event => { for (const fn of [...(listeners.get(event) || [])]) fn(); };
  state.flush = flush;
  await flush();
  return state;
}
async function test(name, run) { if(process.env.DOO_TEST_FILTER&&!name.includes(process.env.DOO_TEST_FILTER))return;const s = await fixture(); try { await run(s); results.push({ name, status: 'PASS LOCAL MOCK' }); console.log('PASS', name); } finally { s.recovery.stop(); } }

await test('healthy Realtime uses one periodic query every three minutes', async s => {
  s.recovery.setRealtimeConnected(true); await s.flush();
  assert.equal(s.requests.length, 2);
  await s.advance(179_999); assert.equal(s.requests.length, 2);
  await s.advance(1); assert.equal(s.requests.length, 3);
  await s.advance(360_000); assert.equal(s.requests.length, 5);
});
await test('background polling slows down and offline polling makes no requests', async s => {
  s.doc.visibilityState = 'hidden'; s.recovery.setRealtimeConnected(true);
  await s.flush(); await s.advance(299_999); assert.equal(s.requests.length, 2);
  await s.advance(1); assert.equal(s.requests.length, 3);
  s.nav.onLine = false; await s.advance(600_000); assert.equal(s.requests.length, 3);
});
await test('disconnected Realtime keeps the faster recovery fallback', async s => {
  s.recovery.setRealtimeConnected(true); await s.flush();
  s.recovery.setRealtimeConnected(false);
  await s.advance(15_000); assert.equal(s.requests.length, 3);
  assert.equal(s.statuses.at(-1), false);
});
await test('focus and visibility events coalesce instead of duplicating HTTP reads', async s => {
  s.recovery.setRealtimeConnected(true); await s.advance(3000);
  // Rapid Alt+Tab returns inside the 30s cooldown skip redundant HTTP scans while Realtime is healthy.
  s.emit('focus'); s.emit('visibilitychange'); await s.flush();
  assert.equal(s.requests.length, 2);
  await s.advance(27_000);
  s.emit('focus'); s.emit('visibilitychange'); await s.flush();
  assert.equal(s.requests.length, 3);
  s.emit('focus'); await s.flush(); assert.equal(s.requests.length, 3);
});
await test('HTTP failures back off and success restores the normal cadence', async s => {
  s.fail = true; await s.advance(15_000); assert.equal(s.requests.length, 3);
  assert.equal(s.statuses.at(-1), true);
  await s.advance(29_999); assert.equal(s.requests.length, 3);
  await s.advance(1); assert.equal(s.requests.length, 4);
  s.fail = false; await s.advance(60_000); assert.equal(s.requests.length, 5);
  assert.equal(s.statuses.at(-1), false);
  await s.advance(15_000); assert.equal(s.requests.length, 6);
});
await test('a burst above 200 messages is fully recovered without event delivery', async s => {
  for (let i = 0; i < 450; i++) s.rows.push({ id: 'message-' + i, created_at: new Date(Date.now()).toISOString(), metadata: {} });
  s.recovery.setRealtimeConnected(true); await s.advance(180_000);
  assert.equal(s.received.length, 450);
  assert.equal(s.requests.length, 5);
});
await test('hints skip known messages and verify unknown messages with an HTTP lookup', async s => {
  const row = { id: 'verified', created_at: new Date().toISOString(), metadata: {} };
  s.rows.push(row);
  await s.recovery.hint(row.id); assert.equal(s.requests.length, 3); assert.equal(s.received.length, 1);
  await s.recovery.hint(row.id); assert.equal(s.requests.length, 3);
  await s.recovery.hint('missing'); assert.equal(s.requests.length, 4); assert.equal(s.received.length, 1);
});
await test('deleting earlier rows during a 450-message equal-timestamp burst does not skip later pages', async s => {
  const created_at = new Date().toISOString();
  for(let i=0;i<450;i++)s.rows.push({id:'stable-'+String(i).padStart(4,'0'),created_at,metadata:{}});
  let removed=false;
  s.afterQuery = query => { if(!query.id&&!removed){s.rows.splice(0,100);removed=true;} };
  await s.advance(15000);assert.equal(s.received.length,450);assert.equal(new Set(s.received.map(row=>row.id)).size,450);
});
await test('concurrent hints share a lookup and offline hints defer to recovery', async s => {
  s.rows.push({id:'concurrent',created_at:new Date().toISOString(),metadata:{}});
  await Promise.all([s.recovery.hint('concurrent'),s.recovery.hint('concurrent')]);assert.equal(s.requests.length,3);
  s.nav.onLine=false;await s.recovery.hint('offline');assert.equal(s.requests.length,3);
});
await test('a reconnect during an outstanding scan schedules one trailing recovery for later messages', async s => {
  s.recovery.setRealtimeConnected(true);await s.advance(3000);
  let release;s.holdNext=new Promise(resolve=>{release=resolve;});
  const pending=s.recovery.scan();await s.flush();
  s.recovery.setRealtimeConnected(false);s.recovery.setRealtimeConnected(true);
  s.rows.push({id:'during-reconnect',created_at:new Date().toISOString(),metadata:{}});
  release();await pending;await s.advance(2000);
  assert.equal(s.received.length,baseline?0:1);assert.equal(s.requests.length,baseline?3:4);
  reconnectMeasurement={atTwoSeconds:{getMessages:s.requests.length,received:s.received.length}};
  await s.advance(58000);assert.equal(s.received.length,1);assert.equal(s.requests.length,4);
  reconnectMeasurement.atSixtySeconds={getMessages:s.requests.length,received:s.received.length};
});
await test('stopping recovery cancels timers and return listeners', async s => {
  s.recovery.stop(); await s.advance(600_000); s.emit('focus'); await s.flush();
  assert.equal(s.requests.length, 2);
});
const output = process.env.DOO_TEST_OUTPUT_DIR || 'docs/supabase-usage';
fs.mkdirSync(output, { recursive: true });
fs.writeFileSync(output+'/local-tests.json', JSON.stringify({ results, productionAccess: false, baseline, reconnectMeasurement }, null, 2) + '\n');
