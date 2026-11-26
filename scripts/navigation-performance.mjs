import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import playwrightPath from './playwright-path.mjs';
import { createSandbox } from './phase-3-sandbox.mjs';
const { chromium } = await import(pathToFileURL(path.join(playwrightPath,'index.mjs')).href);
const browser=await chromium.launch({channel:'chrome',headless:true});
const context=await browser.newContext({viewport:{width:1440,height:960},timezoneId:'America/Sao_Paulo'});
const sandbox=createSandbox();await sandbox.attach(context);
const page=await context.newPage();page.setDefaultTimeout(30000);
const errors=[],requests=[];page.on('pageerror',e=>errors.push(e.message));
await page.route('**/rest/v1/**',async route=>{
  const req=route.request();const url=new URL(req.url());
  requests.push({table:url.pathname.split('/').at(-1),method:req.method(),select:url.searchParams.get('select'),at:Date.now()});
  if(req.method()==='GET'||req.method()==='HEAD')await new Promise(r=>setTimeout(r,220));
  await route.fallback();
});
const output='docs/navigation-performance';fs.mkdirSync(output,{recursive:true});
const start=performance.now();await page.goto('http://127.0.0.1:3300/dashboard');await page.locator('.overview-workspace').waitFor();
const initialReadyMs=Math.round(performance.now()-start),initialRequests=requests.length;
const samples=[];
for(const name of ['Chat','Configurações','Chat','Visão Geral','Chat','Visão Geral','Configurações','Visão Geral']){
  const before=requests.length,t=performance.now();
  await page.getByRole('link',{name,exact:true}).first().click();
  const selector=name==='Chat'?'.chat-workspace':name==='Configurações'?'.settings-workspace':'.overview-workspace';
  await page.locator(selector).waitFor();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const readyMs=Math.round(performance.now()-t);
  await page.waitForTimeout(500);
  samples.push({tab:name,readyMs,requests:requests.slice(before).length});
}
const idleStart=requests.length;await page.waitForTimeout(17000);
const idleRequests=requests.slice(idleStart).filter(r=>r.method==='GET');
const focusStart=requests.length;await page.evaluate(()=>{for(let i=0;i<5;i++){window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));}});await page.waitForTimeout(1200);
assert.deepEqual(errors,[]);assert.deepEqual(sandbox.blocked,[]);
const report={stage:process.env.DOO_PERF_STAGE||'after',environment:'Chromium, production build, mocked Supabase, fixed 220ms delay per read; local asset transfer',initialReadyMs,initialRequests,samples,idleReadsIn17s:idleRequests.length,idleReadsByTable:Object.fromEntries([...new Set(idleRequests.map(r=>r.table))].map(t=>[t,idleRequests.filter(r=>r.table===t).length])),focusBurstReads:requests.slice(focusStart).filter(r=>r.method==='GET').length,totalRequests:requests.length,errors};
fs.writeFileSync(output+'/'+report.stage+'.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
await browser.close();
