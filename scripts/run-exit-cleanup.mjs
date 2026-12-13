import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
assert.equal(process.platform,'win32');
let source=readFileSync('scripts/runtime.test.mjs','utf8');
const anchor="  console.log('ALL WINDOWS RUNTIME TESTS PASSED');";
assert.equal(source.split(anchor).length,2,'Unexpected runtime source');
const snippet=String.raw`
  // Close previews first; normal main window close must terminate the app.
  for(const device of ['Mobile','Tablet','Desktop']) {
    const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',resolve('scripts/preview-close-probe.ps1'),String(app.pid),device],{encoding:'utf8',timeout:15000,windowsHide:true});
    assert.equal(r.status,0,r.stderr||r.error?.message);
  }
  await pages(0);
  await until('Native previews closed',()=>nativeWindows(app.pid).length===0);
  const pidFile=join(projectFixture,'exit-child.json');
  const exitConfig=join(projectFixture,'vite.config.mjs');
  // The fixture child self-terminates if cleanup fails; no unrelated process is killed.
  writeFileSync(exitConfig, 'import {spawn} from "node:child_process"; import {writeFileSync} from "node:fs"; export default {plugins:[{name:"rv-exit-child",configureServer(){const child=spawn(process.execPath,["-e","setTimeout(()=>process.exit(0),120000)"],{stdio:"ignore",windowsHide:true});child.unref();writeFileSync('+JSON.stringify(pidFile)+',JSON.stringify({parent:process.pid,child:child.pid}));}}]};');
  const sentinel=launch(process.execPath,['-e','setTimeout(()=>process.exit(0),120000)'],{windowsHide:true});
  const alive=pid=>{try{process.kill(pid,0);return true;}catch(e){if(e.code==='ESRCH')return false;throw e;}};
  await until('Unrelated test process running',()=>sentinel.pid&&alive(sentinel.pid));
  serverMain=main;
  const exitAddress=await main.evaluate("window.__TAURI_INTERNALS__.invoke('start_dev_server',"+JSON.stringify({folder:projectFixture})+")");
  assert((await fetch(exitAddress,{signal:AbortSignal.timeout(5000)})).ok);
  const owned=await until('Fixture child PID',()=>existsSync(pidFile)&&JSON.parse(readFileSync(pidFile,'utf8')));
  assert(Number.isSafeInteger(owned.parent)&&Number.isSafeInteger(owned.child)&&owned.parent!==owned.child);
  assert(alive(owned.parent)&&alive(owned.child),'Fixture processes must be alive before exit');
  const close=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',resolve('scripts/app-close-probe.ps1'),String(app.pid)],{encoding:'utf8',timeout:15000,windowsHide:true});
  assert.equal(close.status,0,close.stderr||close.error?.message);
  // Do not invoke stop_dev_server after requesting normal app exit.
  serverMain=null;
  await until('Normal app exit',()=>app.exitCode!==null,30000);
  assert.equal(app.exitCode,0,'App exit code');
  await until('Exit closes server port',()=>portClosed(exitAddress));
  await until('Owned Vite and fixture child exited',()=>!alive(owned.parent)&&!alive(owned.child));
  assert(alive(sentinel.pid),'Unrelated test process was terminated');
  console.log('PASS: Normal app exit closes Vite port and owned child; unrelated process survives');
`;
source=source.replace(anchor,()=>snippet+'\n'+anchor);
const target=resolve('scripts/.exit-cleanup-'+randomUUID()+'.mjs');
writeFileSync(target,source,{flag:'wx'});
try {
  assert.equal(spawnSync(process.execPath,['--check',target],{stdio:'inherit'}).status,0);
  const run=spawnSync(process.execPath,[target],{stdio:'inherit'});
  assert.equal(run.status,0,run.error?.message||'Exit cleanup runtime failed');
} finally {unlinkSync(target);}
