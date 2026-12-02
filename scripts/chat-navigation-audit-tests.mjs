import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import playwrightPath from './playwright-path.mjs';
import { createSandbox } from './phase-3-sandbox.mjs';

const { chromium } = await import(pathToFileURL(path.join(playwrightPath, 'index.mjs')).href);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const output = process.env.DOO_TEST_OUTPUT_DIR || 'docs/chat-navigation-audit';
fs.mkdirSync(output, { recursive: true });
const results = [];
async function poll(fn, message) {
  for (let i=0;i<160;i++) { if(await fn())return;await new Promise(r=>setTimeout(r,50)); }
  throw Error(message);
}
async function test(name, run) {
  if(process.env.DOO_TEST_FILTER&&!name.includes(process.env.DOO_TEST_FILTER))return;
  const s=createSandbox(), contexts=[], errors=[];
  const open=async(width=1440)=>{
    const c=await browser.newContext({viewport:{width,height:width<1000?844:960},timezoneId:'America/Sao_Paulo'});
    contexts.push(c);await s.attach(c);const p=await c.newPage();p.setDefaultTimeout(12000);p.setDefaultNavigationTimeout(60000);
    p.on('pageerror',e=>errors.push(e.message));return p;
  };
  try { await run(s,open);assert.deepEqual(errors,[]);assert.deepEqual(s.blocked,[]);results.push({name,status:'PASS MOCK'});console.log('PASS',name); }
  catch(e) { results.push({name,status:'FAIL',error:e.message});console.log('FAIL',name,e.message);await contexts[0]?.pages()[0]?.screenshot({path:output+'/failure-'+results.length+'.png'}).catch(()=>{}); }
  finally { for(const c of contexts)await c.close(); }
}
const row=(s,id,text,channel='channel-ui',sender=s.b)=>({id,canal_id:channel,sender_id:sender.user_id,sender_nome:sender.nome,texto:text,tipo:'text',metadata:{},created_at:new Date(Date.now()-60000).toISOString()});
const composer=p=>p.getByLabel('Mensagem',{exact:true});
const room=(p,name='Equipe UI')=>p.locator('[data-chat-row]').filter({hasText:name});
async function go(p,route='/dashboard/conversas') {
  await p.goto('http://127.0.0.1:3300'+route);await p.locator('.app-shell').waitFor();
  await p.addStyleTag({content:'nextjs-portal{display:none!important}'});
}
async function openRoom(p,name='Equipe UI') { await room(p,name).click();await composer(p).waitFor(); }
async function post(p,method,body,id) {
  await p.evaluate(async({method,body,id})=>{
    const session=JSON.parse(localStorage.getItem('sb-doodoo-test-auth-token'));
    const response=await fetch('https://doodoo-test.invalid/rest/v1/doodoo_mensagens'+(id?'?id=eq.'+id:''),{method,headers:{authorization:'Bearer '+session.access_token,'content-type':'application/json'},body:JSON.stringify(body)});
    if(!response.ok)throw Error('Fixture write failed');
  },{method,body,id});
}

await test('menu re-entry clears selection and overlays while preserving each draft',async(s,open)=>{
  const p=await open();await go(p);await openRoom(p);
  await composer(p).fill('Rascunho da equipe');
  await room(p,'Geral').click();await composer(p).fill('Rascunho geral');
  await p.getByRole('button',{name:'Detalhes da conversa',exact:true}).click();
  await p.getByRole('link',{name:'Anotações',exact:true}).click();await p.waitForURL('**/dashboard/notas');
  await p.getByRole('link',{name:'Chat',exact:true}).click();await p.waitForURL('**/dashboard/conversas');
  await p.getByText('Selecione ou inicie uma conversa',{exact:true}).waitFor();
  assert.equal(await p.locator('[data-chat-row][aria-pressed="true"]:visible').count(),0);
  await openRoom(p);assert.equal(await composer(p).inputValue(),'Rascunho da equipe');
  await room(p,'Geral').click();assert.equal(await composer(p).inputValue(),'Rascunho geral');
  await p.screenshot({path:output+'/desktop.png'});
  await p.getByRole('link',{name:'Chat',exact:true}).click();await p.getByText('Selecione ou inicie uma conversa',{exact:true}).waitFor();
});

await test('mobile return and resizing restore navigation and the conversation list',async(s,open)=>{
  const p=await open(390);await go(p);await openRoom(p);
  await p.getByRole('button',{name:'Voltar',exact:true}).click();
  await p.getByRole('link',{name:'Meu perfil',exact:true}).click();await p.waitForURL('**/dashboard/configuracoes');
  await p.locator('.portal-bottom-nav').getByRole('link',{name:'Chat',exact:true}).click();await room(p).waitFor();
  assert.equal(await composer(p).isVisible(),false);
  await openRoom(p);await p.setViewportSize({width:1440,height:960});await p.setViewportSize({width:390,height:844});
  await poll(()=>p.locator('.portal-bottom-nav').isVisible().then(v=>!v),'Navigation remained visible inside a mobile conversation');
  await p.getByRole('button',{name:'Voltar',exact:true}).click();await p.locator('.portal-bottom-nav').waitFor({state:'visible'});
  await p.screenshot({path:output+'/mobile-list.png'});
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
});

await test('URL changes and browser history select only the requested room and message',async(s,open)=>{
  s.tables.doodoo_mensagens.push(row(s,'target-message','Mensagem alvo'));
  const p=await open();await go(p);await openRoom(p,'Geral');
  await p.evaluate(()=>history.pushState(null,'','/dashboard/conversas?chatId=channel-ui&messageId=target-message'));
  await p.locator('#chat-message-target-message[data-highlighted="true"]').waitFor();
  await p.goBack();await poll(()=>room(p,'Geral').getAttribute('aria-pressed').then(v=>v==='true'),'Back did not restore the URL room');
  await p.goForward();await p.locator('#chat-message-target-message[data-highlighted="true"]').waitFor();
});

await test('editing preserves a separate unsent draft and concurrent message metadata',async(s,open)=>{
  s.tables.doodoo_mensagens.push(row(s,'own-message','Texto original','channel-ui',s.a));
  const p=await open();await go(p);await openRoom(p);await p.locator('#chat-message-own-message').waitFor();
  await composer(p).fill('Meu rascunho anterior');
  await p.getByRole('button',{name:'Editar mensagem',exact:true}).click();await composer(p).fill('Primeira edição');
  await p.getByRole('button',{name:'Cancelar edição',exact:true}).click();assert.equal(await composer(p).inputValue(),'Meu rascunho anterior');
  await p.getByRole('button',{name:'Editar mensagem',exact:true}).click();await composer(p).fill('Texto corrigido');
  s.tables.doodoo_mensagens.find(m=>m.id==='own-message').metadata={reactions:{'👍':[s.b.user_id]},lidoPor:[s.b.nome]};
  await p.getByRole('button',{name:'Enviar',exact:true}).click();
  await poll(()=>s.tables.doodoo_mensagens.find(m=>m.id==='own-message').texto==='Texto corrigido','Edit not saved');
  assert.deepEqual(s.tables.doodoo_mensagens.find(m=>m.id==='own-message').metadata.reactions,{'👍':[s.b.user_id]});
  assert.equal(await composer(p).inputValue(),'Meu rascunho anterior');
});

await test('preference updates keep subscriptions and directory stable while new messages use current privacy settings',async(s,open)=>{
  const p=await open();await go(p);await openRoom(p);await p.waitForTimeout(300);
  const topics=()=>[...s.sockets].flatMap(client=>[...client.topics.keys()]).filter(topic=>/chat_sync_|doodoo_global_network_/.test(topic)).sort();
  const before=topics(),directory=s.requests.filter(r=>r.table==='doodoo_canais'&&r.method==='GET').length;
  s.a.read_receipts=false;s.broadcast('doodoo_perfis','UPDATE',s.a,{});await p.waitForTimeout(200);
  const incoming=row(s,'latest-privacy','Mensagem com preferência atualizada');incoming.metadata={lidoPor:[]};s.tables.doodoo_mensagens.push(incoming);s.broadcast('doodoo_mensagens','INSERT',incoming,{});
  await p.locator('#chat-message-latest-privacy').waitFor();await p.waitForTimeout(300);
  assert(!incoming.metadata.lidoPor.includes(s.a.nome));assert.deepEqual(topics(),before);
  assert.equal(s.requests.filter(r=>r.table==='doodoo_canais'&&r.method==='GET').length,directory);
});

await test('a privacy change while history is in flight prevents late read-receipt writes',async(s,open)=>{
  const incoming=row(s,'privacy-in-flight','Histórico com privacidade atualizada');incoming.metadata={lidoPor:[]};s.tables.doodoo_mensagens.push(incoming);
  const p=await open();let release,waiting=false;const gate=new Promise(resolve=>{release=resolve;});
  await p.route('**/rest/v1/doodoo_mensagens*',async route=>{
    if(new URL(route.request().url()).searchParams.get('canal_id')==='eq.channel-ui'){waiting=true;await gate;}
    return route.fallback();
  });
  try {
    await go(p);await openRoom(p);await poll(()=>waiting,'history request missing');
    s.a.read_receipts=false;s.broadcast('doodoo_perfis','UPDATE',s.a,{});await p.waitForTimeout(200);release();
    await p.locator('#chat-message-privacy-in-flight').waitFor();await p.waitForTimeout(200);
    assert(!incoming.metadata.lidoPor.includes(s.a.nome));
  } finally {release();}
});

await test('directory failure offers retry without initializing a false empty general room',async(s,open)=>{
  const p=await open();let fail=true;
  await p.route('**/rest/v1/doodoo_canais*',async route=>{
    if(fail&&new URL(route.request().url()).searchParams.get('order')?.startsWith('created_at.desc')) { return route.fulfill({status:403,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:'{"message":"Unavailable"}'}); }
    return route.fallback();
  });
  await go(p);await p.getByText('Não foi possível carregar o chat',{exact:true}).waitFor();
  assert.equal(s.requests.filter(r=>r.table==='doodoo_canais'&&r.method==='POST').length,0);
  fail=false;
  await p.getByRole('button',{name:'Tentar novamente',exact:true}).click();await room(p).waitFor();await openRoom(p);
});

await test('failed history keeps visible messages and supports an inline retry',async(s,open)=>{
  const p=await open();await go(p);await openRoom(p);
  await post(p,'POST',row(s,'keep-message','Mensagem já recebida'));await p.locator('#chat-message-keep-message').waitFor();
  await p.route('**/rest/v1/doodoo_mensagens*',async route=>{
    if(new URL(route.request().url()).searchParams.get('canal_id')==='eq.channel-ui') return route.fulfill({status:403,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:'{"message":"Unavailable"}'});
    return route.fallback();
  });
  await p.getByRole('button',{name:'Atualizar conversa',exact:true}).click();
  await p.getByText('Não foi possível atualizar as mensagens.',{exact:true}).waitFor();
  assert(await p.locator('#chat-message-keep-message').isVisible());
  await p.unroute('**/rest/v1/doodoo_mensagens*');await p.getByRole('button',{name:'Tentar novamente',exact:true}).click();
  await p.locator('#chat-message-keep-message').waitFor();
});

await test('a delayed response from an older visit cannot replace a newer history snapshot',async(s,open)=>{
  const p=await open();await go(p);await room(p).waitFor();let release,held=false;
  const gate=new Promise(resolve=>{release=resolve;});
  await p.route('**/rest/v1/doodoo_mensagens*',async route=>{
    if(!held&&new URL(route.request().url()).searchParams.get('canal_id')==='eq.channel-ui') {
      held=true;const snapshot=structuredClone(s.tables.doodoo_mensagens.filter(m=>m.canal_id==='channel-ui'));
      await gate;return route.fulfill({status:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(snapshot)});
    }
    return route.fallback();
  });
  await openRoom(p);await poll(()=>held,'No request held');await room(p,'Geral').click();
  s.tables.doodoo_mensagens.push(row(s,'new-snapshot','Mensagem do carregamento mais recente'));
  await room(p).click();await p.locator('#chat-message-new-snapshot').waitFor();release();
  await p.waitForTimeout(300);assert(await p.locator('#chat-message-new-snapshot').isVisible());
});

await test('deleting an older message keeps the latest preview and deleted messages are not unread',async(s,open)=>{
  const old=row(s,'old-message','Texto antigo');old.created_at=new Date(Date.now()-120000).toISOString();
  const latest=row(s,'latest-message','Última mensagem');
  const deleted=row(s,'deleted-message','Apagada');deleted.metadata={deleted:true};deleted.created_at=new Date(Date.now()-180000).toISOString();
  s.tables.doodoo_mensagens.push(old,latest,deleted);
  const p=await open();await go(p);await room(p).getByText('Última mensagem',{exact:true}).waitFor();
  assert.equal(await room(p).innerText().then(t=>t.trim().split('\n').at(-1)),'2');
  await post(p,'PATCH',{metadata:{deleted:true}},old.id);
  await room(p).getByText('Última mensagem',{exact:true}).waitFor();
});

await test('attachment completion stays in its original room without clearing a reply in another room',async(s,open)=>{
  s.tables.doodoo_mensagens.push(row(s,'general-reply','Mensagem para responder','channel-test'));
  const p=await open();await go(p);await openRoom(p);let release,held=false;
  const gate=new Promise(resolve=>{release=resolve;});
  await p.route('**/storage/v1/object/chat_midia/**',async route=>{
    if(route.request().method()==='POST'){held=true;await gate;}
    return route.fallback();
  });
  const upload=p.locator('input[type="file"]').nth(1).setInputFiles({name:'registro.txt',mimeType:'text/plain',buffer:Buffer.from('Fixture attachment')});
  await poll(()=>held,'Upload not started');await room(p,'Geral').click();await p.locator('#chat-message-general-reply').waitFor();
  await p.getByRole('button',{name:'Responder',exact:true}).click();await composer(p).fill('Resposta preservada');
  release();await upload;
  await poll(()=>s.tables.doodoo_mensagens.some(m=>m.tipo==='file'),'Attachment not sent');
  const attachment=s.tables.doodoo_mensagens.find(m=>m.tipo==='file');assert.equal(attachment.canal_id,'channel-ui');
  assert.equal(await composer(p).inputValue(),'Resposta preservada');
  await p.getByRole('button',{name:'Enviar',exact:true}).click();
  await poll(()=>s.tables.doodoo_mensagens.some(m=>m.texto==='Resposta preservada'&&m.metadata.replyTo?.id==='general-reply'),'A different-room upload cleared the reply');
});

await test('failed editing retains the correction and the separate composition draft',async(s,open)=>{
  s.tables.doodoo_mensagens.push(row(s,'edit-retry','Texto original','channel-ui',s.a));
  const p=await open();await go(p);await openRoom(p);await p.locator('#chat-message-edit-retry').waitFor();
  await composer(p).fill('Texto que ainda não enviei');await p.getByRole('button',{name:'Editar mensagem',exact:true}).click();
  await composer(p).fill('Correção preservada');s.fail('doodoo_mensagens','PATCH',403);
  await p.getByRole('button',{name:'Enviar',exact:true}).click();
  await p.getByRole('button',{name:'Cancelar edição',exact:true}).waitFor();
  assert.equal(await composer(p).inputValue(),'Correção preservada');
  await p.getByRole('button',{name:'Cancelar edição',exact:true}).click();assert.equal(await composer(p).inputValue(),'Texto que ainda não enviei');
});

await browser.close();fs.writeFileSync(output+(process.env.DOO_TEST_FILTER?'/filtered-results.json':'/results.json'),JSON.stringify(results,null,2));
if(results.some(r=>r.status==='FAIL'))process.exitCode=1;
