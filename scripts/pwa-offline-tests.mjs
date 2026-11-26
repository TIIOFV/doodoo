import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import playwrightPath from './playwright-path.mjs';
import {createSandbox} from './phase-3-sandbox.mjs';
const {chromium}=await import(pathToFileURL(path.join(playwrightPath,'index.mjs')).href);
const browser=await chromium.launch({channel:'chrome',headless:true});
const context=await browser.newContext({viewport:{width:390,height:844}});
const sandbox=createSandbox();await sandbox.attach(context);
const page=await context.newPage();page.setDefaultTimeout(20000);const output='docs/pwa-native';fs.mkdirSync(output,{recursive:true});
try{
  await page.goto('http://127.0.0.1:3300/dashboard');await page.locator('.overview-workspace').waitFor();
  await page.evaluate(async()=>{
    const registration=await navigator.serviceWorker.ready;
    if(!navigator.serviceWorker.controller)await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));
    if(!registration.active)throw Error('No active worker');
  });
  const headers=await context.request.get('http://127.0.0.1:3300/sw.js');assert(headers.headers()['cache-control'].includes('no-store'));
  await page.getByRole('link',{name:'Chat',exact:true}).first().click();await page.locator('.chat-workspace').waitFor();
  const cache=await page.evaluate(async()=>{
    const keys=await caches.keys(), urls=[];
    for(const key of keys)for(const request of await(await caches.open(key)).keys())urls.push(new URL(request.url).pathname);
    return {keys,urls};
  });
  assert.deepEqual(cache.urls.sort(),['/icon.svg','/offline-retry.js','/offline.html'].sort());
  await context.setOffline(true);await page.goto('http://127.0.0.1:3300/dashboard');
  await page.getByRole('heading',{name:'Vamos reconectar?',exact:true}).waitFor();
  await context.setOffline(false);await page.getByRole('button',{name:'Tentar novamente',exact:true}).click();await page.locator('.overview-workspace').waitFor();
  await context.setOffline(true);await page.goto('http://127.0.0.1:3300/dashboard/notas?offline-check=1');
  await page.getByRole('heading',{name:'Vamos reconectar?',exact:true}).waitFor();
  assert.equal(await page.getByText('Ana Teste',{exact:true}).count(),0);
  await page.screenshot({path:output+'/offline.png'});
  await context.setOffline(false);await page.getByRole('button',{name:'Tentar novamente',exact:true}).click();await page.locator('.notes-workspace').waitFor();
  assert.deepEqual(sandbox.blocked,[]);
  const report={status:'PASS MOCK',checks:['Production worker registered and controlled the page','Only three public fallback assets were cached','Authenticated routes and API data absent from CacheStorage','Offline launch of the previously visited start URL rendered the reconnect screen','Offline deep link rendered the public reconnect screen','Reconnect button returned to the original route after network restoration','Worker response uses no-store'],cache};
  fs.writeFileSync(output+'/offline-results.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally{await browser.close();}
