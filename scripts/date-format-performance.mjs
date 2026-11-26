import fs from 'node:fs';
import assert from 'node:assert/strict';
import ts from 'typescript';
const source=fs.readFileSync('app/lib/serverClock.ts','utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const clock=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));
const dates=['2026-11-25T01:05:00Z','2026-11-25T16:42:00Z','2026-01-01T02:59:00Z'];
const actual=dates.map(d=>({date:clock.formatPortalDate(d),time:clock.formatPortalTime(d),key:clock.portalDayKey(d)}));
assert.deepEqual(actual,[{date:'24/11/2026',time:'22:05',key:'2026-11-24'},{date:'25/11/2026',time:'13:42',key:'2026-11-25'},{date:'31/12/2025',time:'23:59',key:'2025-12-31'}]);
for(const fn of [clock.formatPortalDate,clock.formatPortalTime,clock.portalDayKey])assert.equal(fn('invalid-date'),'');
const start=performance.now();for(let i=0;i<2000;i++){const d=dates[i%dates.length];clock.formatPortalDate(d);clock.formatPortalTime(d);clock.portalDayKey(d);}
const report={stage:process.env.DOO_PERF_STAGE||'after',operations:6000,elapsedMs:Math.round(performance.now()-start),correctness:'valid, invalid, and midnight boundaries in America/Sao_Paulo passed',output:actual};
fs.mkdirSync('docs/navigation-performance',{recursive:true});fs.writeFileSync('docs/navigation-performance/dates-'+report.stage+'.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
