import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,unlinkSync,mkdirSync,mkdtempSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {homedir,arch,release} from 'node:os';
import {randomUUID} from 'node:crypto';
import {instrument} from './performance-baseline.mjs';
assert.equal(process.platform,'win32','Windows-only lifecycle benchmark');
let source=instrument(readFileSync('scripts/runtime.test.mjs','utf8'));
function add(old,next){assert.equal(source.split(old).length,2,'Expected unique runtime anchor: '+old);source=source.replace(old,next);}
add('  const main=await connect(mainTarget);', '  const startupTargetMs=performance.now()-perfStart;\n  const main=await connect(mainTarget);');
add("  console.log('PASS: Automatic launch and main UI');", "  console.log('PASS: Automatic launch and main UI');\n  const startupReadyMs=performance.now()-perfStart;\n  console.log(`STARTUP: target ${startupTargetMs.toFixed(2)} ms | connect and UI ${(startupReadyMs-startupTargetMs).toFixed(2)} ms`);");
add('  perfSave(perfResults);',`  // Only close windows belonging to the test-launched application.
  function closePreview(device){
    const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',resolve('scripts/preview-close-probe.ps1'),String(app.pid),device],{encoding:'utf8',timeout:15000,windowsHide:true});
    assert.equal(r.status,0,[r.stdout,r.stderr,r.error?.message].filter(Boolean).join('\\n'));
  }
  await perfRecord(perfResults,'before-close-three-previews',app.pid);
  for(const device of ['Mobile','Tablet','Desktop']){
    closePreview(device);
    await until('Closed native '+device,()=>!nativeWindows(app.pid).some(w=>w.title.includes(' - '+device+' (')));
  }
  await pages(0);
  assert(await main.evaluate("!!document.querySelector('.address input')"),'Main UI lost');
  await perfRecord(perfResults,'after-close-all-previews',app.pid);
  console.log('PASS: Native preview windows and CDP targets closed');
  const reopenStart=performance.now();
  await click('Mobile');await click('Native Preview');await idle();
  const [reopened]=await pages(1);await viewport(reopened,393,852);await policy('Mobile',true);
  const reopenElapsed=performance.now()-reopenStart;
  await perfRecord(perfResults,'reopened-mobile',app.pid,reopenElapsed);
  closePreview('Mobile');await pages(0);
  await until('No native previews after reopen',()=>nativeWindows(app.pid).length===0);
  await perfRecord(perfResults,'after-second-close',app.pid);
  console.log('PASS: Mobile preview reopens and closes without duplicate targets');
  lifecycleSave(perfResults,{targetMs:startupTargetMs,readyMs:startupReadyMs});`);
// Explicit metadata: do not label this report as the original baseline.
source="import { lifecycleSave } from './lifecycle-report.mjs';\n"+source;
const target=resolve('scripts/.lifecycle-'+randomUUID()+'.mjs');
writeFileSync(target,source,{flag:'wx'});
try{
  const check=spawnSync(process.execPath,['--check',target],{stdio:'inherit'});assert.equal(check.status,0,'Instrumented syntax check failed');
  const run=spawnSync(process.execPath,[target],{stdio:'inherit'});assert.equal(run.status,0,run.error?.message||'Lifecycle runtime failed');
}finally{unlinkSync(target);}
