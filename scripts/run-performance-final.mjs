import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {homedir,arch,release} from 'node:os';
assert.equal(process.platform,'win32');
const root=join(homedir(),'Project-Backups','RV-Performance-Reports');
mkdirSync(root,{recursive:true});
const dir=mkdtempSync(join(root,'Phase05.5.3-'));
const report={phase:'05.5.3',baseline:'8190ff3e71b865f277f4ec25e3c97126a6fbe952',createdAt:new Date().toISOString(),platform:process.platform,architecture:arch(),osRelease:release(),node:process.version,status:'failed',checks:[],method:'Same debug regression benchmark as Phase 05.2.4: one full runtime run, five mobile open/close cycles and two independent startup-only runs. CDP readiness includes harness overhead. Summed process working sets may double-count shared memory. No performance thresholds; small sample cannot prove absence of leaks.'};
function run(name,args,markers){
 const r=spawnSync(process.execPath,args,{encoding:'utf8',maxBuffer:32*1024*1024});
 const out=(r.stdout||'')+'\n'+(r.stderr||'');
 process.stdout.write(out);writeFileSync(join(dir,name+'.log'),out);
 const missing=markers.filter(x=>!out.includes(x));
 report.checks.push({name,exitCode:r.status,missing});
 assert.equal(r.status,0,r.error?.message||name+' failed');assert.deepEqual(missing,[],name+' missing checks');
 return out;
}
try{
 run('build-unit',['scripts/test-all.mjs'],['26 passed; 0 failed','ALL BUILD AND UNIT TESTS PASSED']);
 const out=run('regression',['scripts/run-regression.mjs'],['PASS: Five repeated native preview open/close cycles','PASS: Native preview windows and CDP targets closed','PASS: Mobile preview reopens and closes without duplicate targets','PASS: Native preview server IPC restricted','PASS: Unicode PNG path','ALL WINDOWS RUNTIME TESTS PASSED']);
 const paths=[...out.matchAll(/^Regression report: (.+)$/gm)];assert.equal(paths.length,1,'Missing or ambiguous regression report');
 const path=resolve(paths[0][1].trim());assert.equal(dirname(dirname(path)),resolve(root));
 const current=JSON.parse(readFileSync(path,'utf8'));
 assert.equal(current.runs.length,3);assert.equal(current.runs[0].results.filter(x=>/^cycle-\d+-closed$/.test(x.label)).length,5);
 const reference={startupMedianMs:8561.50,closedCycleDelta:{workingSetMiB:1.76,privateMiB:1.42,processCount:0},source:'Phase 05.2.4 original verified measurements (previous terminal report)'};
 const median=current.startupMs.median;const delta=current.closedCycleDelta;
 assert([median,delta.workingSetMiB,delta.privateMiB,delta.processCount].every(Number.isFinite));
 const round=n=>Math.round(n*100)/100;
 report.reference=reference;report.rawReport=path;report.startupMs=current.startupMs;report.closedCycleDelta=delta;
 report.startupMedianChangePercent=round((median/reference.startupMedianMs-1)*100);
 report.closedCycleDeltaChange={workingSetMiB:round(delta.workingSetMiB-reference.closedCycleDelta.workingSetMiB),privateMiB:round(delta.privateMiB-reference.closedCycleDelta.privateMiB),processCount:delta.processCount-reference.closedCycleDelta.processCount};
 console.log('FINAL STARTUP MEDIAN: '+median+' ms | change '+report.startupMedianChangePercent+'% vs Phase 05.2.4');
 console.log('FINAL CLOSED CYCLE DELTA: RAM '+delta.workingSetMiB+' MiB | private '+delta.privateMiB+' MiB | processes '+delta.processCount);
 if(delta.processCount!==0)console.log('REVIEW: Closed-cycle process count changed; investigate before release.');
 report.status='passed';console.log('PHASE 05.5.3 BENCHMARK COMPLETED; review measured performance separately');
}finally{writeFileSync(join(dir,'report.json'),JSON.stringify(report,null,2));console.log('Final performance report: '+join(dir,'report.json'));}
