import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
const runs=[
  ['navigation-performance-tests.mjs'],
  ['chat-presence-overview-tests.mjs'],
  ['chat-message-delivery-tests.mjs'],
  ['chat-notification-center-tests.mjs'],
  ['settings-refinement-tests.mjs'],
  ['workspace-refinement-tests.mjs'],
  ['phase-3-flows.mjs','notes'],
  ['phase-3-flows.mjs','agenda'],
  ['phase-3-flows.mjs','login'],
];
const results=[];
for(const [file,...args] of runs){
  const run=spawnSync(process.execPath,['scripts/'+file,...args],{stdio:'inherit',env:{...process.env,DOO_TEST_ENGINE:'chromium',DOO_TEST_FILTER:''}});
  results.push({script:file,args,exitCode:run.status,error:run.error?.message});
}
fs.writeFileSync('docs/navigation-performance/regression-runs.json',JSON.stringify(results,null,2));
if(results.some(r=>r.exitCode!==0))process.exitCode=1;
