import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
assert.equal(process.platform,'win32');
const root=join(homedir(),'Project-Backups','RV-Functional-Reports');
mkdirSync(root,{recursive:true});
const dir=mkdtempSync(join(root,'Phase05.5.1-'));
const report={phase:'05.5.1',baseline:'306b60bfce8bea3671c1be646c2ff4f003c837a3',createdAt:new Date().toISOString(),checks:[],status:'failed'};
function run(name,args,required){
  const result=spawnSync(process.execPath,args,{encoding:'utf8',maxBuffer:16*1024*1024});
  const output=(result.stdout||'')+'\n'+(result.stderr||'');
  process.stdout.write(output);
  writeFileSync(join(dir,name+'.log'),output);
  const missing=required.filter(marker=>!output.includes(marker));
  report.checks.push({name,exitCode:result.status,missing});
  assert.equal(result.status,0,result.error?.message||name+' failed');
  assert.deepEqual(missing,[],name+' missing required checks');
}
try {
  run('security',['scripts/security-audit.mjs'],['PASS: Main-only capability configuration','PASS: Server command guards']);
  run('build-unit',['scripts/test-all.mjs'],['26 passed; 0 failed','ALL BUILD AND UNIT TESTS PASSED']);
  run('runtime',['scripts/run-exit-cleanup.mjs'],[
    'PASS: Automatic launch and main UI','PASS: Responsive UI 1280x800','PASS: Responsive UI 900x650','PASS: Responsive UI 760x520',
    'PASS: Recent Projects pin order and persistence','PASS: Recent Projects reopen, unpin and remove',
    'PASS: Declined project trust leaves server stopped','PASS: Missing package UI recovery','PASS: Vite startup failure',
    'PASS: Duplicate server start rejected','PASS: Start server through UI','PASS: Unexpected Vite exit detected','PASS: Stop and restart server through UI',
    'PASS: Invalid URL and corrected URL Retry','PASS: Unreachable server preserves preview',
    'PASS: Mobile rendering','PASS: Native preview server IPC restricted','PASS: Tablet rendering','PASS: Native split positions',
    'PASS: All three native pages actually reloaded','PASS: Mobile PNG capture','PASS: Tablet PNG capture','PASS: Desktop PNG capture',
    'PASS: Existing PNG files protected','PASS: Screenshot UI, native Save As and fixture pixel content','PASS: Three repeated native Mobile screenshots',
    'PASS: Unicode PNG path','PASS: Native Save As cancellation','PASS: Normal app exit closes Vite port and owned child','ALL WINDOWS RUNTIME TESTS PASSED']);
  report.status='passed';
  console.log('PHASE 05.5.1 FUNCTIONAL REGRESSION PASSED');
} finally {
  writeFileSync(join(dir,'report.json'),JSON.stringify(report,null,2));
  console.log('Functional report: '+join(dir,'report.json'));
}
