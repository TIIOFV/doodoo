import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import playwrightPath from './playwright-path.mjs';
import { createSandbox } from './phase-3-sandbox.mjs';
const { chromium }=await import(pathToFileURL(path.join(playwrightPath,'index.mjs')).href);
const browser=await chromium.launch({channel:'chrome',headless:true});
const output='docs/navigation-performance',results=[];
fs.mkdirSync(output,{recursive:true});
async function test(name,run){
  if(process.env.DOO_TEST_FILTER&&!name.includes(process.env.DOO_TEST_FILTER))return;
  const s=createSandbox(),context=await browser.newContext({viewport:{width:1440,height:960},timezoneId:'America/Sao_Paulo'});
  await s.attach(context);const p=await context.newPage();p.setDefaultTimeout(20000);const errors=[];p.on('pageerror',e=>errors.push(e.message));
  try{await run(s,p);assert.deepEqual(errors,[]);assert.deepEqual(s.blocked,[]);results.push({name,status:'PASS MOCK'});console.log('PASS',name);}
  catch(e){results.push({name,status:'FAIL',error:e.message,pageErrors:errors});console.log('FAIL',name,e.message,JSON.stringify(errors));await p.screenshot({path:output+'/failure-'+results.length+'.png'}).catch(()=>{});}
  finally{await context.close();}
}
async function go(p,route='/dashboard'){await p.goto('http://127.0.0.1:3300'+route);await p.locator('.app-shell').waitFor();}
async function tab(p,name){await p.locator('.settings-sidebar').getByRole('button',{name,exact:true}).click();}
const reads=(s,table)=>s.requests.filter(r=>r.method==='GET'&&r.table===table).length;

await test('slow chat counters never block the validated shell or dashboard summaries',async(s,p)=>{
  let release;const gate=new Promise(resolve=>{release=resolve;});
  await p.route('**/rest/v1/doodoo_mensagens*',async route=>{await gate;return route.fallback();});
  try{await go(p);await p.locator('.overview-workspace').waitFor();assert(await p.getByRole('link',{name:'Chat',exact:true}).first().isVisible());}
  finally{release();}
});

await test('profile settings defer administrative reads and keep a loaded team across section switches',async(s,p)=>{
  await go(p,'/dashboard/configuracoes');await p.locator('.settings-workspace').waitFor();
  assert.equal(reads(s,'doodoo_logs'),0);assert.equal(reads(s,'doodoo_tarefas_categorias'),0);assert.equal(reads(s,'doodoo_permissoes'),1);
  await tab(p,'Equipe & Colaboradores');await p.locator('.settings-team-table').getByText('Bruno Teste',{exact:true}).waitFor();
  const before=reads(s,'doodoo_perfis');
  await tab(p,'Meu Perfil');await tab(p,'Equipe & Colaboradores');
  await p.locator('.settings-team-table').getByText('Bruno Teste',{exact:true}).waitFor();assert.equal(reads(s,'doodoo_perfis'),before);
});

await test('a note update refreshes only the affected overview summary',async(s,p)=>{
  await go(p);await p.locator('.overview-workspace').waitFor();await p.waitForTimeout(300);
  const tasks=reads(s,'doodoo_tarefas'),agenda=reads(s,'doodoo_agenda'),notes=reads(s,'doodoo_notas');
  await p.evaluate(async()=>{
    const session=JSON.parse(localStorage.getItem('sb-doodoo-test-auth-token'));
    await fetch('https://doodoo-test.invalid/rest/v1/doodoo_notas',{method:'POST',headers:{authorization:'Bearer '+session.access_token,'content-type':'application/json'},body:JSON.stringify({id:'perf-note',usuario_id:session.user.id,titulo:'Resumo atualizado',conteudo:'Teste isolado',updated_at:new Date().toISOString()})});
  });
  await p.locator('.overview-notes').getByText('Resumo atualizado',{exact:true}).waitFor();
  assert.equal(reads(s,'doodoo_tarefas'),tasks);assert.equal(reads(s,'doodoo_agenda'),agenda);assert.equal(reads(s,'doodoo_notas'),notes+1);
});

await test('burst focus events coalesce reads without rebuilding the dashboard',async(s,p)=>{
  await go(p);await p.locator('.overview-workspace').waitFor();await p.waitForTimeout(400);
  const before=s.requests.length;
  await p.evaluate(()=>{for(let i=0;i<5;i++){window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));}});
  await p.waitForTimeout(700);
  const requests=s.requests.slice(before).filter(r=>r.method==='GET');
  assert(requests.length<=6,'Focus burst generated '+requests.length+' reads');
  assert.equal(await p.locator('.overview-loading').isVisible(),false);
});

await test('returning to a loaded page shows its content while new data refreshes',async(s,p)=>{
  await go(p,'/dashboard/conversas');await p.locator('.chat-workspace').waitFor();
  await p.getByRole('link',{name:'Visão Geral',exact:true}).click();await p.locator('.overview-workspace').waitFor();
  let release;const gate=new Promise(resolve=>{release=resolve;});
  await p.route('**/rest/v1/doodoo_canais*',async route=>{await gate;return route.fallback();});
  try{await p.getByRole('link',{name:'Chat',exact:true}).click();await p.locator('.chat-workspace').waitFor();assert.equal(await p.locator('[data-chat-row][aria-pressed="true"]:visible').count(),0);}
  finally{release();}
});
await test('pointer movement does not write a presence lease for every event',async(s,p)=>{
  await go(p);await p.locator('.overview-workspace').waitFor();await p.waitForTimeout(300);
  await p.clock.install();await p.clock.fastForward(11000);
  const writes=await p.evaluate(()=>{
    const original=Storage.prototype.setItem;let count=0;
    Storage.prototype.setItem=function(key,value){if(key.includes(':presence:')&&key.includes(':tab:'))count++;return original.call(this,key,value);};
    for(let i=0;i<100;i++)window.dispatchEvent(new Event('pointermove'));
    Storage.prototype.setItem=original;return count;
  });
  assert(writes<=2,'Pointer burst produced '+writes+' synchronous storage writes');
});

await test('game board loads on demand and closes correctly',async(s,p)=>{
  await go(p,'/dashboard/conversas');await p.locator('[data-chat-row]').filter({hasText:'Equipe UI'}).click();
  await p.getByLabel('Mensagem',{exact:true}).fill('Rascunho durante o jogo');
  await p.getByRole('button',{name:'Jogar',exact:true}).click();await p.getByRole('button',{name:/Jogo da Velha/}).click();
  await p.getByRole('button',{name:'Abrir tabuleiro',exact:true}).click();
  const dialog=p.getByRole('dialog',{name:'Partida de Jogo da Velha',exact:true});await dialog.waitFor();
  await dialog.getByRole('button',{name:'Fechar jogo',exact:true}).click();await dialog.waitFor({state:'detached'});
  assert.equal(await p.getByLabel('Mensagem',{exact:true}).inputValue(),'Rascunho durante o jogo');
  assert.equal(await p.locator('[data-chat-row]').filter({hasText:'Equipe UI'}).getAttribute('aria-pressed'),'true');
});

await test('ZIP compression loads on demand and exports the confirmed messages',async(s,p)=>{
  s.tables.doodoo_mensagens=[{id:'export-perf',canal_id:'channel-ui',sender_id:s.a.user_id,sender_nome:s.a.nome,texto:'Conteúdo sintético exportável',tipo:'text',metadata:{deleted:true},created_at:new Date().toISOString()}];
  await go(p,'/dashboard/configuracoes');await tab(p,'Auditoria & Dados');await p.getByRole('button',{name:'Retenção do Chat',exact:true}).click();
  const waiting=p.waitForEvent('download');await p.getByRole('button',{name:'Baixar ZIP Global',exact:true}).click();
  const download=await waiting;await download.saveAs(output+'/fixture-export.zip');
  const {default:JSZip}=await import('jszip');const archive=await JSZip.loadAsync(fs.readFileSync(output+'/fixture-export.zip'));
  const contents=(await Promise.all(Object.values(archive.files).map(file=>file.async('string')))).join('\n');
  assert(contents.includes('[APAGADA] Conteúdo sintético exportável'));
});

await browser.close();fs.writeFileSync(output+(process.env.DOO_TEST_FILTER?'/lazy-loading.json':'/correctness.json'),JSON.stringify(results,null,2));if(results.some(r=>r.status==='FAIL'))process.exitCode=1;
