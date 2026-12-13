import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,unlinkSync,mkdirSync,mkdtempSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {homedir} from 'node:os';
import {randomUUID} from 'node:crypto';
assert.equal(process.platform,'win32','Windows-only regression benchmark');
const base=join(homedir(),'Project-Backups','RV-Performance-Reports');mkdirSync(base,{recursive:true});
const dir=mkdtempSync(join(base,'Phase05.2.4-'));
// Reuse the verified lifecycle runner; modify only disposable copies.
const original=readFileSync('scripts/run-lifecycle.mjs','utf8');
let source=original;
const anchor='  lifecycleSave(perfResults,{targetMs:startupTargetMs,readyMs:startupReadyMs});';
assert.equal(source.split(anchor).length,2,'Lifecycle anchor mismatch');
source=source.replace(anchor,`  for(let cycle=1;cycle<=5;cycle++){
    const start=performance.now();
    await click('Mobile');await click('Native Preview');await idle();
    const [target]=await pages(1);await viewport(target,393,852);await policy('Mobile',true);
    await perfRecord(perfResults,'cycle-'+cycle+'-open',app.pid,performance.now()-start);
    closePreview('Mobile');await pages(0);
    await until('Cycle '+cycle+' native close',()=>nativeWindows(app.pid).length===0);
    await perfRecord(perfResults,'cycle-'+cycle+'-closed',app.pid);
  }
  console.log('PASS: Five repeated native preview open/close cycles');
  lifecycleSave(perfResults,{targetMs:startupTargetMs,readyMs:startupReadyMs});
  writeFileSync(process.env.RV_REGRESSION_SAMPLE,JSON.stringify({startup:{targetMs:startupTargetMs,readyMs:startupReadyMs},results:perfResults},null,2));`);
// Generated runtime already imports writeFileSync. For short runs, execute only startup and cleanup.
const marker='// Explicit metadata: do not label this report as the original baseline.';
assert.equal(source.split(marker).length,2);
source=source.replace(marker,`if(process.env.RV_REGRESSION_SHORT==='1'){
  const begin="  // Real React UI with controlled history fixture; native folder dialog is not exercised.";
  const end="  console.log('ALL WINDOWS RUNTIME TESTS PASSED');";
  const a=source.indexOf(begin),b=source.indexOf(end);
  assert(a>=0&&b>a,'Startup-only anchors missing');
  source=source.slice(0,a)+"  writeFileSync(process.env.RV_REGRESSION_SAMPLE,JSON.stringify({startup:{targetMs:startupTargetMs,readyMs:startupReadyMs},results:perfResults},null,2));\\n  console.log('PASS: Independent startup sample');\\n"+source.slice(b+end.length);
}
`+marker);
const runner=resolve('scripts/.regression-'+randomUUID()+'.mjs');
writeFileSync(runner,source,{flag:'wx'});
try{
 const check=spawnSync(process.execPath,['--check',runner],{stdio:'inherit'});assert.equal(check.status,0);
 const runs=[];
 for(let i=1;i<=3;i++){
  const path=join(dir,'run-'+i+'.json');
  const r=spawnSync(process.execPath,[runner],{stdio:'inherit',env:{...process.env,RV_REGRESSION_SAMPLE:path,RV_REGRESSION_SHORT:i===1?'0':'1'}});
  assert.equal(r.status,0,r.error?.message||'Regression run '+i+' failed');
  runs.push(JSON.parse(readFileSync(path,'utf8')));
 }
 const closed=runs[0].results.filter(x=>/^cycle-\d+-closed$/.test(x.label));assert.equal(closed.length,5);
 const times=runs.map(x=>x.startup.readyMs).sort((a,b)=>a-b);
 const delta={workingSetMiB:closed[4].workingSetMiB-closed[0].workingSetMiB,privateMiB:closed[4].privateMiB-closed[0].privateMiB,processCount:closed[4].processCount-closed[0].processCount};
 const report={phase:'05.2.4',baseline:'38b26680a5af93b734bf61c63cd4d63f0acf01a3',createdAt:new Date().toISOString(),method:'One full debug regression with five additional mobile open/close cycles; two independent startup-only runs; fresh test profiles; CDP readiness includes harness overhead; process-tree memory samples, not proof of leaks; no performance thresholds.',startupMs:{min:times[0],median:times[1],max:times[2]},closedCycleDelta:delta,runs};
 writeFileSync(join(dir,'report.json'),JSON.stringify(report,null,2));
 console.log('STARTUP MEDIAN: '+times[1].toFixed(2)+' ms | range '+times[0].toFixed(2)+' - '+times[2].toFixed(2)+' ms');
 console.log('CLOSED CYCLE DELTA (5 vs 1): RAM '+delta.workingSetMiB.toFixed(2)+' MiB | private '+delta.privateMiB.toFixed(2)+' MiB | processes '+delta.processCount);
 console.log('Regression report: '+join(dir,'report.json'));
}finally{unlinkSync(runner);}
