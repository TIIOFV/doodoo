import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {pathToFileURL} from 'node:url';
import playwrightPath from './playwright-path.mjs';import {createSandbox} from './phase-3-sandbox.mjs';
const {chromium,webkit}=await import(pathToFileURL(path.join(playwrightPath,'index.mjs')).href);
const engine=process.env.DOO_TEST_ENGINE||'chromium',browser=await(engine==='webkit'?webkit.launch({headless:true}):chromium.launch({channel:'chrome',headless:true}));
const output=process.env.DOO_TEST_OUTPUT_DIR||'docs/chat-home-audit';fs.mkdirSync(output,{recursive:true});const results=[];
async function poll(fn,message){for(let i=0;i<140;i++){if(await fn())return;await new Promise(r=>setTimeout(r,70));}throw Error(message);}
async function test(name,run){if(process.env.DOO_TEST_FILTER&&!name.includes(process.env.DOO_TEST_FILTER))return;const s=createSandbox(),contexts=[],errors=[];
 const open=async(user=s.a,options={})=>{const context=await browser.newContext({viewport:{width:1440,height:960},timezoneId:'America/Sao_Paulo',...options});contexts.push(context);await s.attach(context,user);const p=await context.newPage();p.setDefaultTimeout(10000);p.setDefaultNavigationTimeout(60000);p.on('pageerror',e=>{errors.push(e.message);console.log('PAGEERROR',name,e.stack);});return p;};
 try{await run(s,open);assert.equal(errors.length,0,errors.join('; '));assert.equal(s.blocked.length,0);results.push({name,status:'PASS MOCK'});console.log('PASS',name);}catch(e){results.push({name,status:'FAIL',error:e.message});console.log('FAIL',name,e.message);await contexts[0]?.pages()[0]?.screenshot({path:output+'/failure-'+engine+'-'+results.length+'.png'}).catch(()=>{});}finally{for(const c of contexts)await c.close();}}
async function go(p,route='/dashboard/conversas'){await p.goto('http://127.0.0.1:3300'+route);await p.addStyleTag({content:'nextjs-portal{display:none!important}'});await p.waitForFunction(()=>!document.body.innerText.includes('Verificando acesso...')&&document.body.innerText.length>100);}
async function settle(p){await p.locator('.app-shell').evaluate(async el=>{await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));await Promise.all(el.getAnimations({subtree:true}).filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a=>a.finished.catch(()=>{})));const main=el.querySelector('.portal-content');if(main)main.scrollTop=0;});}
async function chat(p){await go(p);await p.getByText('Equipe UI',{exact:true}).first().click();await p.getByLabel('Mensagem',{exact:true}).waitFor();}
async function ready(s,n=2){await poll(()=>[...s.sockets].filter(c=>c.topics.has('realtime:doodoo:typing:channel-ui')).length===n,'typing join missing');}

await test('manual presence survives inactivity, reload and navigation; auto-away recovers only for online preference',async(s,open)=>{
 const p=await open();await chat(p);await poll(()=>s.a.status_presenca==='online','initial presence missing');await p.clock.install();
 await p.getByLabel('Meu status no chat').selectOption('ocupado');await poll(()=>s.a.status_presenca==='ocupado','busy not persisted');await p.clock.fastForward(190000);await p.mouse.move(200,200);assert.equal(await p.getByLabel('Meu status no chat').inputValue(),'ocupado');await poll(()=>s.a.status_presenca==='ocupado','manual busy overwritten');
 await p.getByLabel('Meu status no chat').selectOption('ausente');await p.mouse.click(850,145);await poll(()=>s.a.status_presenca==='ausente','manual away overwritten');
 await p.getByLabel('Meu status no chat').selectOption('online');await poll(()=>s.a.status_presenca==='online','online not restored');await p.clock.fastForward(190000);await poll(()=>s.a.status_presenca==='ausente','idle did not produce away');assert.equal(await p.getByLabel('Meu status no chat').inputValue(),'online');await p.mouse.move(600,190);await poll(()=>s.a.status_presenca==='online','activity did not restore online');
 await p.getByLabel('Meu status no chat').selectOption('ocupado');await poll(()=>s.a.status_presenca==='ocupado','busy missing');await poll(async()=>await p.getByLabel('Meu status no chat').getAttribute('aria-busy')==='false','presence acknowledgement missing');await p.reload();await p.getByLabel('Meu status no chat').waitFor();assert.equal(await p.getByLabel('Meu status no chat').inputValue(),'ocupado');
 await p.getByRole('link',{name:'Visão Geral',exact:true}).first().click();await p.locator('.overview-workspace').waitFor();await p.clock.fastForward(26000);await poll(()=>s.a.status_presenca==='ocupado','other page overwrote status');assert(Date.parse(s.a.last_seen)>0);
});

await test('old direct conversations remain discoverable and directory refresh does not duplicate legacy rooms',async(s,open)=>{
 const members=s.tables.doodoo_canais[0].membros;const old={id:'old-direct',nome:'Conversa antiga',is_direct:true,is_group:false,membros:members,created_at:'2026-01-01T10:00:00Z'};
 s.tables.doodoo_canais.push(old,{...old,id:'legacy-duplicate',created_at:'2025-01-01T10:00:00Z'});
 s.tables.doodoo_mensagens.push({id:'old-message',canal_id:old.id,sender_id:s.b.user_id,sender_nome:s.b.nome,tipo:'text',texto:'Histórico anterior à última semana',created_at:'2026-01-01T10:00:00Z',metadata:{lidoPor:[s.a.nome]}});
 const p=await open();await chat(p);await p.locator('[data-chat-row]').filter({hasText:'Bruno Teste'}).click();await p.locator('.chat-conversation-header').getByText('Bruno Teste',{exact:true}).waitFor();assert(p.url().includes('chatId=old-direct'),'old room was replaced instead of opened');await p.evaluate(()=>window.dispatchEvent(new Event('focus')));await p.waitForTimeout(450);assert.equal(await p.locator('[data-chat-row]').filter({hasText:'Bruno Teste'}).count(),1);
});

await test('presence save failures are visible and retry confirms the row',async(s,open)=>{
 const p=await open();await chat(p);await poll(()=>s.a.status_presenca==='online','initial heartbeat missing');s.fail('doodoo_perfis','PATCH');await p.getByLabel('Meu status no chat').selectOption('ocupado');await p.locator('.chat-presence-feedback').filter({hasText:'Não foi possível'}).waitFor();assert.equal(s.a.status_presenca,'online');await p.locator('.chat-presence-feedback').getByRole('button',{name:'Tentar novamente'}).click();await poll(()=>s.a.status_presenca==='ocupado','retry not confirmed');await p.locator('.chat-presence-feedback').filter({hasText:'Não foi possível'}).waitFor({state:'detached'});
});

await test('same-user tabs keep a visible session online and synchronize manual preference',async(s,open)=>{
 const p=await open();await chat(p);const q=await p.context().newPage();await chat(q);await poll(()=>s.a.status_presenca==='online','presence missing');
 await q.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'});document.dispatchEvent(new Event('visibilitychange'));});await p.waitForTimeout(350);assert.equal(s.a.status_presenca,'online','hidden tab overwrote visible tab');
 await p.getByLabel('Meu status no chat').selectOption('indisponivel');await poll(async()=>await q.getByLabel('Meu status no chat').inputValue()==='indisponivel','manual preference not synced');await poll(()=>s.a.status_presenca==='indisponivel','manual status not persisted');await q.close();await poll(()=>s.a.status_presenca==='indisponivel','closing tab changed manual status');
});

await test('peer does not become away between heartbeats and stale presence expires on screen',async(s,open)=>{
 s.b.status_presenca='online';s.b.last_seen=new Date(Date.now()-50000).toISOString();const p=await open();await chat(p);await p.getByPlaceholder('Iniciar ou procurar conversa...').fill('Bruno');await p.getByText('Bruno Teste',{exact:true}).first().click();await p.locator('.chat-conversation-header').getByText(/Online/).waitFor();await p.clock.install();await p.clock.fastForward(255000);await p.locator('.chat-conversation-header').getByText(/Offline/).waitFor();assert.equal(s.b.status_presenca,'online','display expiry must not mutate peer profile');
});

await test('typing stays visible through long input, stops on blur and switching does not publish saved drafts',async(s,open)=>{
 const a=await open(),b=await open(s.b);await chat(a);await chat(b);await ready(s);const input=a.getByLabel('Mensagem',{exact:true}),indicator=b.locator('.chat-conversation-header .chat-typing-text');
 for(let i=0;i<12;i++){await input.fill('Texto em elaboração '+i);await indicator.waitFor();await a.waitForTimeout(650);assert.equal(await indicator.count(),1,'typing disappeared during continuous input');}
 await a.getByRole('button',{name:'Emojis',exact:true}).focus();await indicator.waitFor({state:'detached'});await a.getByText('Geral',{exact:true}).first().click();await a.getByText('Equipe UI',{exact:true}).first().click();assert((await input.inputValue()).startsWith('Texto em elaboração'));await a.waitForTimeout(350);assert.equal(await indicator.count(),0,'saved draft produced phantom typing');
 await input.fill('');await input.fill('Novo texto');await indicator.waitFor();await input.fill('');await indicator.waitFor({state:'detached'});await input.fill('Pausa');await indicator.waitFor();await indicator.waitFor({state:'detached',timeout:6500});assert(s.typingEvents.every(e=>Object.keys(e.payload).sort().join(',')==='typing,userId'));assert.equal(s.tables.doodoo_mensagens.length,0);
 await a.screenshot({path:output+'/'+engine+'-chat.png'});
});

await test('typing channel error is isolated to its channel and explicit retry reconnects cleanly',async(s,open)=>{
 s.typingDeniedIds=new Set(['channel-ui']);const a=await open(),b=await open(s.b);await chat(a);await chat(b);await a.getByText('Não foi possível conectar o indicador de digitação.',{exact:false}).waitFor();assert(s.typingJoins.length>0);
 await a.getByText('Geral',{exact:true}).first().click();assert.equal(await a.locator('.chat-typing-unavailable').count(),0,'one denied channel poisoned all channels');await a.getByText('Equipe UI',{exact:true}).first().click();s.typingDeniedIds.clear();await a.locator('.chat-typing-unavailable button').evaluateAll(buttons=>buttons[0]?.click());await b.locator('.chat-typing-unavailable button').evaluateAll(buttons=>buttons[0]?.click());await ready(s);await a.getByLabel('Mensagem',{exact:true}).fill('Conexão restaurada');await b.locator('.chat-conversation-header .chat-typing-text').waitFor();
});

await test('new direct conversation supports typing before first message and membership removal closes the conversation',async(s,open)=>{
 const a=await open(),b=await open(s.b);await chat(a);await chat(b);await a.getByPlaceholder('Iniciar ou procurar conversa...').fill('Bruno');await a.getByText('Bruno Teste',{exact:true}).first().click();await poll(()=>s.tables.doodoo_canais.some(c=>c.is_direct),'direct room not initialized');const direct=s.tables.doodoo_canais.find(c=>c.is_direct);await b.locator('[data-chat-row]').filter({hasText:'Ana Teste'}).click();await poll(()=>[...s.sockets].filter(c=>c.topics.has('realtime:doodoo:typing:'+direct.id)).length===2,'direct typing missing');await a.getByLabel('Mensagem',{exact:true}).fill('Antes da primeira mensagem');await b.locator('.chat-conversation-header .chat-typing-text').waitFor();assert.equal(s.tables.doodoo_mensagens.length,0);
 await a.evaluate(async({id,members})=>{const token=JSON.parse(localStorage.getItem('sb-doodoo-test-auth-token')).access_token;await fetch('https://doodoo-test.invalid/rest/v1/doodoo_canais?id=eq.'+id,{method:'PATCH',headers:{authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({membros:members})});},{id:direct.id,members:direct.membros.filter(m=>m.user_id!==s.b.user_id)});await b.evaluate(()=>window.dispatchEvent(new Event('focus')));await b.getByLabel('Mensagem',{exact:true}).waitFor({state:'detached'});await poll(()=>![...s.sockets].some(c=>c.user?.user_id===s.b.user_id&&c.topics.has('realtime:doodoo:typing:'+direct.id)),'removed member kept typing socket');
});

function fixtures(s){const date=(offset)=>{const d=new Date();d.setDate(d.getDate()+offset);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;},base=s.tables.doodoo_tarefas[0];s.tables.doodoo_tarefas=[{...base,id:'late',titulo:'Entregar revisão com prazo vencido',data_limite:date(-2).split('-').reverse().join('/')},{...base,id:'next',titulo:'Preparar documentação para a próxima entrega',data_limite:date(2).split('-').reverse().join('/')},{...base,id:'done',titulo:'Entrega concluída',status:'concluida'},{...base,id:'delegated',titulo:'Delegação para Bruno',responsavel:s.b.nome}];const ev=s.tables.doodoo_agenda[0];s.tables.doodoo_agenda=[{...ev,id:'next-event',titulo:'Alinhamento das prioridades da equipe',data:date(1),local:'Sala de planejamento',hora_inicio:'09:00',hora_fim:'10:00'},{...ev,id:'private',titulo:'Compromisso privado de outra pessoa',data:date(1),organizador_id:s.c.user_id,visibilidade:'pessoal',aceitos_por:[]}];}
await test('dashboard shows real priorities, delegated work, upcoming events and notes together on desktop/mobile',async(s,open)=>{
 fixtures(s);const p=await open();await go(p,'/dashboard');await p.locator('.overview-workspace').waitFor();await p.locator('.overview-task').getByRole('heading',{name:'Entregar revisão com prazo vencido'}).waitFor();assert.equal(await p.locator('.overview-metric').filter({hasText:'Na minha fila'}).locator('strong').innerText(),'2');assert.equal(await p.locator('.overview-metric').filter({hasText:'Prazos vencidos'}).locator('strong').innerText(),'1');await p.locator('.overview-agenda').getByText('Alinhamento das prioridades da equipe').waitFor();assert.equal(await p.getByText('Compromisso privado de outra pessoa').count(),0);assert.equal(await p.locator('.overview-notes .overview-note').count(),1);
 await p.getByRole('button',{name:/Delegadas/}).click();await p.locator('.overview-task').getByText('Delegação para Bruno').waitFor();assert((await p.locator('.overview-task').first().getAttribute('href')).includes('taskId=delegated'));await p.getByRole('button',{name:/Minha fila/}).click();await p.evaluate(()=>{localStorage.setItem('doodoo_theme','nature');window.dispatchEvent(new Event('doodoo:theme'));});await settle(p);await p.screenshot({path:output+'/'+engine+'-dashboard-desktop.png'});
 for(const width of [390,320]){await p.setViewportSize({width,height:844});await settle(p);assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'dashboard overflow '+width);assert(await p.locator('.overview-welcome h1').evaluate(el=>el.scrollHeight<=el.clientHeight+1),'greeting clipped');await p.screenshot({path:output+'/'+engine+'-dashboard-'+width+'.png',fullPage:true});}await p.evaluate(()=>{localStorage.setItem('doodoo_theme','dark');window.dispatchEvent(new Event('doodoo:theme'));});await settle(p);await p.screenshot({path:output+'/'+engine+'-dashboard-dark-mobile.png',fullPage:true});
 await p.setViewportSize({width:1440,height:960});await p.locator('.overview-metric').filter({hasText:'Concluídas'}).click();await p.locator('[data-task-id="done"]').waitFor();assert.equal(await p.locator('[data-task-id="next"]').count(),0,'completed metric opened the wrong list');
});

await test('dashboard respects module access and recovers partial query failures without fake zero counts',async(s,open)=>{
 fixtures(s);s.tables.doodoo_permissoes=s.tables.doodoo_permissoes.filter(p=>p.aba_key!=='agenda');for(let i=0;i<6;i++)s.fail('doodoo_notas','GET');const p=await open();await go(p,'/dashboard');await p.locator('.overview-error').waitFor();assert.equal(await p.locator('.overview-agenda').count(),0);assert(!s.requests.some(r=>r.table==='doodoo_agenda'));assert.equal(await p.locator('.overview-metric').filter({hasText:'Na minha fila'}).locator('strong').innerText(),'2');s.failures=[];await p.locator('.overview-error').getByRole('button',{name:'Tentar novamente'}).click();await p.locator('.overview-error').waitFor({state:'detached'});assert.equal(await p.locator('.overview-note').count(),1);
});
await test('three tabs share acknowledged heartbeats, manual offline and writer takeover',async(s,open)=>{
 const p=await open(),writes=[];await p.context().route('**/rest/v1/doodoo_perfis*',route=>{if(route.request().method()==='PATCH')writes.push(route.request().postDataJSON());return route.fallback();});await p.clock.install();await chat(p);
 const q=await p.context().newPage(),r=await p.context().newPage();await Promise.all([chat(q),chat(r)]);
 const patches=()=>s.requests.filter(item=>item.table==='doodoo_perfis'&&item.method==='PATCH').length;
 const synced=async page=>poll(async()=>await page.getByLabel('Meu status no chat').getAttribute('aria-busy')==='false','presence did not settle');
 await Promise.all([synced(p),synced(q),synced(r)]);assert.equal(patches(),1);
 await p.clock.fastForward(125000);await poll(()=>patches()>=2,'shared heartbeat missing');await Promise.all([synced(p),synced(q),synced(r)]);
 const clocks=await Promise.all([p,q,r].map(tab=>tab.evaluate(id=>({now:Date.now(),locks:!!navigator.locks,confirmed:localStorage.getItem('doodoo:presence:'+id+':confirmed')}),s.a.user_id)));
 assert.equal(patches(),2,JSON.stringify({writes,clocks}));
 await p.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'});document.dispatchEvent(new Event('visibilitychange'));});
 await p.waitForTimeout(150);assert.equal(patches(),2,'visible-tab handoff repeated a confirmed write');
 await p.getByLabel('Meu status no chat').selectOption('offline');await poll(()=>s.a.status_presenca==='offline','offline missing');await synced(p);
 const seen=s.a.last_seen;await p.clock.fastForward(120000);assert.equal(patches(),3,JSON.stringify(writes));assert.equal(s.a.last_seen,seen);
 await q.getByLabel('Meu status no chat').selectOption('ocupado');await poll(()=>s.a.status_presenca==='ocupado','manual busy missing');await synced(q);assert.equal(patches(),4);
 await q.close();await p.clock.fastForward(125000);await poll(()=>patches()>=5,'remaining tabs did not renew presence');assert.equal(patches(),5);assert.equal(s.a.status_presenca,'ocupado');
});

await test('presence remains writable when Web Locks and presence storage are unavailable',async(s,open)=>{
 const p=await open();await p.context().addInitScript(()=>{
  Object.defineProperty(navigator,'locks',{value:undefined,configurable:true});
  for(const name of ['getItem','setItem','removeItem']){const original=Storage.prototype[name];Storage.prototype[name]=function(key,...args){if(String(key).startsWith('doodoo:presence:'))throw Error('Storage disabled for fixture');return original.call(this,key,...args);};}
 });
 await chat(p);await poll(()=>s.a.status_presenca==='online','fallback initial write missing');
 await p.getByLabel('Meu status no chat').selectOption('indisponivel');await poll(()=>s.a.status_presenca==='indisponivel','fallback manual choice missing');
 s.fail('doodoo_perfis','PATCH');await p.getByLabel('Meu status no chat').selectOption('ocupado');await p.locator('.chat-presence-feedback').filter({hasText:'Não foi possível'}).waitFor();
 await p.locator('.chat-presence-feedback').getByRole('button',{name:'Tentar novamente'}).click();await poll(()=>s.a.status_presenca==='ocupado','fallback retry failed');
});

await test('a follower tab receives save errors and can retry through the active writer',async(s,open)=>{
 const p=await open();await chat(p);const q=await p.context().newPage();await chat(q);
 s.fail('doodoo_perfis','PATCH');await q.getByLabel('Meu status no chat').selectOption('ocupado');
 await q.locator('.chat-presence-feedback').filter({hasText:'Não foi possível'}).waitFor();assert.equal(s.a.status_presenca,'online');
 await q.locator('.chat-presence-feedback').getByRole('button',{name:'Tentar novamente'}).click();
 await poll(()=>s.a.status_presenca==='ocupado','follower retry was not confirmed');
 await q.locator('.chat-presence-feedback').filter({hasText:'Não foi possível'}).waitFor({state:'detached'});
});

await test('unread totals above the API limit include every page and refresh after read and delete events',async(s,open)=>{
 s.a.read_receipts=false;const created_at=new Date(Date.now()-60000).toISOString();
 for(let i=0;i<1230;i++)s.tables.doodoo_mensagens.push({id:'unread-'+String(i).padStart(5,'0'),canal_id:'channel-ui',sender_id:s.b.user_id,sender_nome:s.b.nome,texto:'Unread fixture '+i,tipo:'text',metadata:{},created_at});
 const p=await open();await p.clock.install();await go(p,'/dashboard');
 const badge=value=>p.getByRole('link',{name:new RegExp('Chat\\s*'+value+'$')}).first();await badge(1230).waitFor();
 const first=s.tables.doodoo_mensagens[0];first.metadata={lidoPor:[s.a.nome]};s.broadcast('doodoo_mensagens','UPDATE',first,{});
 await p.waitForTimeout(150);await p.clock.fastForward(3000);await p.evaluate(()=>window.dispatchEvent(new Event('focus')));await badge(1229).waitFor();
 const removed=s.tables.doodoo_mensagens.splice(1,1)[0];s.broadcast('doodoo_mensagens','DELETE',{},removed);
 await p.waitForTimeout(150);await p.clock.fastForward(3000);await p.evaluate(()=>window.dispatchEvent(new Event('focus')));await badge(1228).waitFor();
 await p.getByRole('link',{name:/^Chat/}).first().click();await p.locator('[data-chat-row]').filter({hasText:'Equipe UI'}).getByText('1228',{exact:true}).waitFor();
});

fs.writeFileSync(output+'/'+engine+(process.env.DOO_TEST_FILTER?'-filtered':'')+'-results.json',JSON.stringify(results,null,2));if(process.env.DOO_TEST_FILTER&&results.every(r=>r.status!=='FAIL')){
 const main=output+'/'+engine+'-results.json';if(fs.existsSync(main)){const previous=JSON.parse(fs.readFileSync(main,'utf8'));const merged=previous.map(row=>results.find(r=>r.name===row.name)?{...results.find(r=>r.name===row.name),verification:'Targeted rerun'}:row);fs.writeFileSync(main,JSON.stringify(merged,null,2));}
}
await browser.close();if(results.some(r=>r.status==='FAIL'))process.exitCode=1;
