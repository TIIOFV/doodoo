import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import ts from 'typescript';

let now = Date.parse('2026-12-02T15:00:00Z');
class ClockDate extends Date { static now() { return now; } }
const context = vm.createContext({ exports: {}, Date: ClockDate, structuredClone,
  require: () => ({ serverNowDate: () => new Date(now) }),
});
vm.runInContext(ts.transpileModule(fs.readFileSync('app/lib/chatReadCache.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, context);
const { readChatChannels, readChatRecentMessages, invalidateChatReads, clearChatReadCache } = context.exports;
const results = [];
function fixture() {
  const state = { requests: [], channels: [{ id: 'room', nome: 'Room', membros: [{ user_id: 'a' }], created_at: new Date(now).toISOString() }], messages: [], fail: false, hold: null };
  state.client = { from(table) {
    const q = { table, offset: 0, limit: 200 }, builder = {};
    for (const name of ['select', 'neq', 'in', 'gte']) builder[name] = (...args) => { q[name] = args; return builder; };
    builder.order = (_, { ascending }) => { q.ascending = ascending; return builder; };
    builder.range = (a,b) => { q.offset=a; q.limit=b-a+1; return builder; };
    builder.or = value => { q.cursor = value.match(/^created_at\.(lt|gt)\.([^,]+),and\(created_at.eq.[^,]+,id\.(?:lt|gt)\.([^)]+)\)$/)?.slice(1); assert(q.cursor); return builder; };
    builder.then = async (ok, fail) => {
      try {
        state.requests.push(q);
        let rows = structuredClone(table==='doodoo_canais'?state.channels:state.messages);
        if(q.in) rows=rows.filter(row=>q.in[1].includes(row[q.in[0]]));
        if(q.neq) rows=rows.filter(row=>row[q.neq[0]]!==q.neq[1]);
        if(q.gte) rows=rows.filter(row=>row[q.gte[0]]>=q.gte[1]);
        rows.sort((a,b)=>(a.created_at.localeCompare(b.created_at)||a.id.localeCompare(b.id))*(q.ascending?1:-1));
        if(q.cursor){const [op,date,id]=q.cursor;rows=rows.filter(row=>op==='lt'?(row.created_at<date||(row.created_at===date&&row.id<id)):(row.created_at>date||(row.created_at===date&&row.id>id)));}
        rows=rows.slice(q.offset,q.offset+q.limit);
        const hold=state.hold;state.hold=null;if(hold)await hold;
        return ok(state.fail?{error:Error('API failed')}:{data:rows});
      } catch(error) { return fail(error); }
    };
    return builder;
  } };
  return state;
}
async function test(name, run) { await run(); results.push({name,status:'PASS LOCAL MOCK'});console.log('PASS',name); }
await test('simultaneous layout/page reads share one request and callers cannot mutate cached rows',async()=>{
  const s=fixture();const [a,b,c]=await Promise.all([readChatChannels(s.client,'a'),readChatChannels(s.client,'a'),readChatChannels(s.client,'a')]);
  assert.equal(s.requests.length,1);a[0].membros=[];assert.equal(b[0].membros.length,1);assert.equal(c[0].membros.length,1);
  assert.equal((await readChatChannels(s.client,'a'))[0].membros.length,1);
});
await test('user/client scopes, permission invalidation and expiry require new authorized reads',async()=>{
  const s=fixture();await readChatChannels(s.client,'a');s.channels=[];
  assert.equal((await readChatChannels(s.client,'b')).length,0);
  assert.equal((await readChatChannels(fixture().client,'a')).length,1);
  invalidateChatReads(s.client,'a');assert.equal((await readChatChannels(s.client,'a')).length,0);
  s.channels=fixture().channels;now+=180001;assert.equal((await readChatChannels(s.client,'a')).length,1);
});
await test('invalidation during an outstanding read retries instead of caching a stale membership',async()=>{
  const s=fixture();let release;s.hold=new Promise(r=>{release=r;});
  const request=readChatChannels(s.client,'a');await Promise.resolve();await Promise.resolve();
  s.channels=[];invalidateChatReads(s.client,'a');release();assert.equal((await request).length,0);assert.equal(s.requests.length,2);
});
await test('logout discards outstanding responses and failed reads never become successful cache entries',async()=>{
  const s=fixture();let release;s.hold=new Promise(r=>{release=r;});
  const request=readChatChannels(s.client,'a');await Promise.resolve();await Promise.resolve();clearChatReadCache(s.client);release();
  await assert.rejects(request,/session changed/);s.fail=true;await assert.rejects(readChatChannels(s.client,'a'),/API failed/);
  s.fail=false;assert.equal((await readChatChannels(s.client,'a')).length,1);
});
await test('1230 equal-timestamp messages paginate completely and unread projection excludes own messages',async()=>{
  const s=fixture();for(let i=0;i<1230;i++)s.messages.push({id:'m-'+String(i).padStart(5,'0'),canal_id:'room',sender_id:'b',metadata:{},created_at:new Date(now).toISOString()});
  s.messages.push({...s.messages[0],id:'own',sender_id:'a'});
  const rows=await readChatRecentMessages(s.client,'a',['room'],true);assert.equal(rows.length,1230);assert.equal(new Set(rows.map(row=>row.id)).size,1230);
  assert.equal(s.requests.length,7);assert(s.requests.every(q=>q.select[0]==='id,canal_id,sender_id,metadata,created_at'));
});
await test('message changes invalidate summaries without evicting shared channels',async()=>{
  const s=fixture();await readChatChannels(s.client,'a');await readChatRecentMessages(s.client,'a',['room']);
  invalidateChatReads(s.client,'a','messages');await readChatChannels(s.client,'a');await readChatRecentMessages(s.client,'a',['room']);
  assert.equal(s.requests.filter(q=>q.table==='doodoo_canais').length,1);assert.equal(s.requests.filter(q=>q.table==='doodoo_mensagens').length,2);
});
const output='docs/supabase-usage/2026-12-02';fs.mkdirSync(output,{recursive:true});fs.writeFileSync(output+'/cache-tests.json',JSON.stringify({results,productionAccess:false},null,2)+'\n');
