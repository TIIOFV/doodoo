import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import playwrightPath from './playwright-path.mjs';
import {createSandbox} from './phase-3-sandbox.mjs';
const {chromium}=await import(pathToFileURL(path.join(playwrightPath,'index.mjs')).href);
const browser=await chromium.launch({channel:'chrome',headless:true});
const output='docs/pwa-native';fs.mkdirSync(output,{recursive:true});const results=[];
async function test(name,run){
  if(process.env.DOO_TEST_FILTER&&!name.includes(process.env.DOO_TEST_FILTER))return;
  const sandbox=createSandbox(),context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,timezoneId:'America/Sao_Paulo',userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'});
  await sandbox.attach(context);const p=await context.newPage();p.setDefaultTimeout(20000);p.setDefaultNavigationTimeout(60000);const errors=[];p.on('pageerror',e=>errors.push(e.message));
  try{await run(sandbox,p,context);assert.deepEqual(errors,[]);assert.deepEqual(sandbox.blocked,[]);results.push({name,status:'PASS MOCK'});console.log('PASS',name);}
  catch(e){results.push({name,status:'FAIL',error:e.message,pageErrors:errors});console.log('FAIL',name,e.message,errors);await p.screenshot({path:output+'/failure-'+results.length+'.png'}).catch(()=>{});}
  finally{await context.close();}
}
async function go(p,route='/dashboard'){await p.goto('http://127.0.0.1:3300'+route);await p.locator('.app-shell').waitFor();await p.addStyleTag({content:'nextjs-portal{display:none!important}'});}
async function menu(p){await p.getByRole('button',{name:'Mais opções',exact:true}).click();return p.getByRole('dialog',{name:'Seu Doo Doo',exact:true});}
async function settled(p){await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));}

await test('mobile navigation stays within five accessible tabs and all modules remain reachable',async(s,p)=>{
  await go(p);await p.locator('.overview-workspace').waitFor();const nav=p.getByRole('navigation',{name:'Navegação principal do aplicativo'});
  assert.equal(await nav.locator('a,button').count(),5);
  for(const item of await nav.locator('a,button').all()){const box=await item.boundingBox();assert(box.width>=44&&box.height>=44);}
  await p.screenshot({path:output+'/home-light.png'});
  const sheet=await menu(p);await sheet.getByRole('link',{name:'Anotações',exact:true}).click();await p.locator('.notes-workspace').waitFor();await sheet.waitFor({state:'detached'});
  await p.getByRole('link',{name:'Meu perfil',exact:true}).click();await p.locator('.settings-workspace').waitFor();
  await nav.getByRole('link',{name:'Chat',exact:true}).click();await p.locator('.chat-workspace').waitFor();await p.screenshot({path:output+'/chat-list.png'});
});

await test('more sheet traps focus, dismisses with Escape and returns focus to its trigger',async(s,p)=>{
  await go(p);await p.locator('.overview-workspace').waitFor();const sheet=await menu(p);await sheet.waitFor();await p.screenshot({path:output+'/more-sheet.png'});
  await p.keyboard.press('Tab');assert(await sheet.evaluate(el=>el.contains(document.activeElement)));
  await p.keyboard.press('Escape');await sheet.waitFor({state:'detached'});
  assert.equal(await p.getByRole('button',{name:'Mais opções',exact:true}).evaluate(el=>el===document.activeElement),true);
});

await test('iPhone installation instructions use the manual Home Screen flow',async(s,p)=>{
  await go(p);await p.locator('.overview-workspace').waitFor();let sheet=await menu(p);
  await sheet.getByRole('button',{name:/Doo Doo na Tela de Início/}).click();sheet=p.getByRole('dialog',{name:'Seu portal como aplicativo',exact:true});
  await sheet.getByText('No Safari, abra o menu e toque em Compartilhar.',{exact:true}).waitFor();
  assert.equal(await sheet.getByRole('button',{name:'Instalar Doo Doo',exact:true}).count(),0);
  await p.screenshot({path:output+'/install-iphone.png'});
});

await test('supported installation requests run only from a deliberate tap and report dismissal honestly',async(s,p)=>{
  await go(p);await p.locator('.overview-workspace').waitFor();
  await p.evaluate(()=>{window.__installCalls=0;const event=new Event('beforeinstallprompt',{cancelable:true});Object.assign(event,{prompt:async()=>{window.__installCalls++;},userChoice:Promise.resolve({outcome:'dismissed'})});window.dispatchEvent(event);});
  assert.equal(await p.evaluate(()=>window.__installCalls),0);let sheet=await menu(p);await sheet.getByRole('button',{name:/Doo Doo na Tela de Início/}).click();
  sheet=p.getByRole('dialog',{name:'Seu portal como aplicativo',exact:true});await sheet.getByRole('button',{name:'Instalar Doo Doo',exact:true}).click();await sheet.getByRole('status').getByText('Você pode instalar quando quiser.',{exact:true}).waitFor();
  assert.equal(await p.evaluate(()=>window.__installCalls),1);await p.evaluate(()=>window.dispatchEvent(new Event('appinstalled')));await sheet.getByText('Você já está usando o aplicativo instalado.',{exact:true}).waitFor();
});

await test('mobile headers and cards fit narrow screens in light and dark without changing theme outside Settings',async(s,p)=>{
  await go(p);await p.locator('.overview-workspace').waitFor();
  for(const theme of ['light','dark']){
    await p.evaluate(theme=>{localStorage.setItem('doodoo_theme',theme);window.dispatchEvent(new Event('doodoo:theme'));},theme);
    for(const width of [320,390,430]){
      await p.setViewportSize({width,height:844});await settled(p);
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Horizontal overflow at '+width);
      assert.equal(await p.locator('.portal-page-header').getByRole('combobox').count(),0);
      const mismatch=await p.evaluate(()=>{const color=getComputedStyle(document.documentElement).getPropertyValue('--app-chrome').trim();return [...document.querySelectorAll('meta[name=theme-color]')].some(m=>m.content!==color);});assert.equal(mismatch,false);
    }
    await p.screenshot({path:output+'/home-'+theme+'.png'});
  }
  await p.getByRole('link',{name:'Meu perfil',exact:true}).click();await p.locator('.settings-workspace').waitFor();await settled(p);
  const chrome=await p.evaluate(()=>({header:document.querySelector('.portal-page-header').getBoundingClientRect().toJSON(),nav:document.querySelector('.portal-bottom-nav').getBoundingClientRect().toJSON(),height:innerHeight,scrollers:[...document.querySelectorAll('.app-shell,.app-shell > div,.portal-content')].map(el=>({class:el.className,top:el.scrollTop}))}));
  assert(chrome.header.y>=0&&chrome.nav.bottom<=chrome.height+1,'App chrome moved outside the viewport: '+JSON.stringify(chrome));
  await p.screenshot({path:output+'/settings-dark.png'});
});

await test('safe insets and the software keyboard keep the composer visible and hide the tab bar',async(s,p)=>{
  await go(p,'/dashboard/conversas');await p.locator('[data-chat-row]').filter({hasText:'Equipe UI'}).click();await p.getByLabel('Mensagem',{exact:true}).waitFor();
  assert.equal(await p.locator('.portal-bottom-nav').isVisible(),false);
  await p.evaluate(()=>{document.documentElement.style.setProperty('--app-safe-top','47px');document.documentElement.style.setProperty('--app-safe-bottom','34px');});
  await p.getByLabel('Mensagem',{exact:true}).focus();
  await p.evaluate(()=>{Object.defineProperty(window.visualViewport,'height',{configurable:true,get:()=>480});window.visualViewport.dispatchEvent(new Event('resize'));});await settled(p);
  assert.equal(await p.locator('html').getAttribute('data-keyboard-open'),'true');
  const box=await p.getByLabel('Mensagem',{exact:true}).boundingBox();assert(box.y+box.height<=480);
  await p.evaluate(()=>{document.activeElement.blur();delete window.visualViewport.height;window.visualViewport.dispatchEvent(new Event('resize'));});await settled(p);
  await p.getByRole('button',{name:'Voltar',exact:true}).click();await p.locator('.portal-bottom-nav').waitFor({state:'visible'});
});

await test('offline connectivity is visible without replacing open content or automatically reloading',async(s,p,context)=>{
  await go(p);await p.locator('.overview-workspace').waitFor();await context.setOffline(true);
  await p.getByRole('status').filter({hasText:'Sem conexão.'}).waitFor();assert(await p.locator('.overview-workspace').isVisible());
  await context.setOffline(false);await p.getByRole('status').filter({hasText:'Sem conexão.'}).waitFor({state:'detached'});
});

await test('a standalone session is recognized and desktop remains a sidebar layout',async(s,p,context)=>{
  await context.addInitScript(()=>{const original=window.matchMedia.bind(window);window.matchMedia=query=>query==='(display-mode: standalone)'?{...original(query),matches:true,addEventListener(){},removeEventListener(){}}:original(query);});
  await go(p);await p.locator('.overview-workspace').waitFor();assert.equal(await p.locator('html').getAttribute('data-display-mode'),'standalone');
  await p.setViewportSize({width:1440,height:960});await settled(p);assert.equal(await p.locator('.portal-bottom-nav').isVisible(),false);assert(await p.locator('aside').first().isVisible());await p.screenshot({path:output+'/desktop-preserved.png'});
});

await test('agenda, notes and conversations retain their native mobile frame and fit small screens',async(s,p)=>{
  const base={canal_id:'channel-ui',tipo:'text',metadata:{lidoPor:[s.a.nome,s.b.nome]}};
  s.tables.doodoo_mensagens.push({...base,id:'native-message-a',sender_id:s.b.user_id,sender_nome:s.b.nome,texto:'Bom dia! Podemos alinhar as prioridades da equipe?',created_at:new Date(Date.now()-120000).toISOString()},{...base,id:'native-message-b',sender_id:s.a.user_id,sender_nome:s.a.nome,texto:'Claro! Já deixei os pontos organizados na agenda.',created_at:new Date(Date.now()-60000).toISOString()});
  for(const [route,selector,name] of [['/dashboard/agenda','.agenda-workspace','agenda'],['/dashboard/notas','.notes-workspace','notes']]){
    await go(p,route);await p.locator(selector).waitFor();
    for(const width of [320,390,768]){await p.setViewportSize({width,height:844});await settled(p);assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));if(width===390)await p.screenshot({path:output+'/'+name+'.png'});}
  }
  await p.setViewportSize({width:390,height:844});await go(p,'/dashboard/conversas');await p.locator('[data-chat-row]').filter({hasText:'Equipe UI'}).click();await p.locator('#chat-message-native-message-b').waitFor();await p.screenshot({path:output+'/conversation.png'});
});

await test('mobile sign-out returns to login after local cleanup even when remote revocation fails',async(s,p)=>{
  await go(p);await p.locator('.overview-workspace').waitFor();
  await p.route('**/auth/v1/logout*',async route=>{if(route.request().method()==='POST')return route.fulfill({status:500,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:'{"message":"Unavailable (mock)"}'});return route.fallback();});
  const sheet=await menu(p);await sheet.getByRole('button',{name:'Sair do Doo Doo',exact:true}).click();await p.waitForURL('http://127.0.0.1:3300/');await p.getByRole('button',{name:'Entrar no Dashboard',exact:true}).waitFor();
  assert.equal(await p.evaluate(()=>localStorage.getItem('sb-doodoo-test-auth-token')),null);
  await p.goto('http://127.0.0.1:3300/dashboard/notas');await p.getByRole('button',{name:'Fazer Login',exact:true}).waitFor();assert.equal(await p.getByLabel('Conteúdo da anotação').count(),0);
});

await browser.close();fs.writeFileSync(output+(process.env.DOO_TEST_FILTER?'/filtered-results.json':'/results.json'),JSON.stringify(results,null,2));if(results.some(r=>r.status==='FAIL'))process.exitCode=1;
