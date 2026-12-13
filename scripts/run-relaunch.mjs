import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createConnection } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolve } from 'node:path';

// Windows full process relaunch test; isolated profile and local fixture only.
if (process.platform !== 'win32') { console.error('Runtime test currently supports Windows only.'); process.exit(2); }
const children = [], sockets = new Set();
let app, profile, fixtureRoot, main;
async function until(label, fn, ms = 20000) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch(e) { last = e; }
    await sleep(250);
  }
  throw new Error(`${label} timed out${last ? ': '+last.message : ''}`);
}
async function listen(s, port=0) { s.listen(port,'127.0.0.1'); await once(s,'listening'); return s.address().port; }
async function freePort(port=0) { const s=createServer(); const p=await listen(s,port); await new Promise(r=>s.close(r)); return p; }
function launch(cmd,args,opts={}) {
  const p=spawn(cmd,args,{stdio:'inherit',...opts}); children.push(p);
  p.on('error',e=>console.error('Launch error:',e.message)); return p;
}
async function json(url) { const r=await fetch(url,{signal:AbortSignal.timeout(1500)}); if(!r.ok) throw Error(`HTTP ${r.status}`); return r.json(); }
async function connect(target) {
  const ws=new WebSocket(target.webSocketDebuggerUrl); sockets.add(ws);
  await new Promise((ok,no)=>{const t=setTimeout(()=>no(Error('CDP connect timeout')),3000); ws.addEventListener('open',()=>{clearTimeout(t);ok()},{once:true});ws.addEventListener('error',()=>{clearTimeout(t);no(Error('CDP connection failed'))},{once:true});});
  let id=0;
  async function evaluate(expression) {
    const n=++id;
    return new Promise((ok,no)=>{ const finish=()=>{clearTimeout(timer);ws.removeEventListener('message',receive)}; const receive=e=>{const m=JSON.parse(e.data);if(m.id!==n)return;finish();if(m.error||m.result?.exceptionDetails)no(Error(JSON.stringify(m.error||m.result.exceptionDetails)));else ok(m.result.result.value);}; const timer=setTimeout(()=>{finish();no(Error('CDP evaluate timeout'))},4000);ws.addEventListener('message',receive);ws.send(JSON.stringify({id:n,method:'Runtime.evaluate',params:{expression,returnByValue:true,awaitPromise:true}})); });
  }
  return { evaluate, close(){ws.close();sockets.delete(ws)} };
}
const key='rv-preview-studio.recent.v1';
const origin='http://127.0.0.1:1420';
const exe=resolve('src-tauri/target/debug/rv-preview-studio.exe');
async function portClosed(address){return new Promise(ok=>{const sock=createConnection({host:'127.0.0.1',port:Number(new URL(address).port)});sock.once('connect',()=>{sock.destroy();ok(false)});sock.once('error',e=>{sock.destroy();ok(e.code==='ECONNREFUSED')});sock.setTimeout(1000,()=>{sock.destroy();ok(false)});});}
async function startApp(){
  const debug=await freePort();
  app=launch(exe,[],{env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:profile,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:`--remote-debugging-port=${debug} --remote-debugging-address=127.0.0.1`}});
  const target=await until('Main WebView',async()=> (await json(`http://127.0.0.1:${debug}/json/list`)).find(t=>t.type==='page'&&t.url.startsWith(origin)));
  main=await connect(target);
  await until('Main UI',()=>main.evaluate(`!!document.querySelector('button.history-toggle')`));
  // Verify the random profile appears in the browser command line before modifying storage.
  const probe=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$p=$env:RV_TEST_PROFILE; if (!(Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | Where-Object {$_.CommandLine -and $_.CommandLine.Contains($p)})) {exit 1}"],{env:{...process.env,RV_TEST_PROFILE:profile},windowsHide:true,timeout:15000,encoding:'utf8'});
  assert.equal(probe.status,0,'Temporary WebView profile not confirmed: '+(probe.stderr||''));
}
async function closeApp(){
  const close=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',resolve('scripts/app-close-probe.ps1'),String(app.pid)],{encoding:'utf8',timeout:15000,windowsHide:true});
  assert.equal(close.status,0,close.stderr||close.error?.message);
  await until('Normal app process exit',()=>app.exitCode!==null,30000);
  assert.equal(app.exitCode,0);
  main.close();main=null;
}
async function click(selector){await main.evaluate(`(()=>{const b=document.querySelector(${JSON.stringify(selector)});if(!b||b.disabled)throw Error('Control unavailable');b.click();return true})()`);}
async function history(){return main.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(key)})||'[]')`);}
async function reopen(path){
  await main.evaluate(`(()=>{const b=[...document.querySelectorAll('.recent-row button')].find(b=>b.title===${JSON.stringify(path)});if(!b||b.disabled)throw Error('Project unavailable');b.click();return true})()`);
  await until('Project reopened',()=>main.evaluate(`document.querySelector('.project-bar span')?.title===${JSON.stringify(path)}`));
}
async function startServer(){
  await main.evaluate(`window.confirm=m=>{if(m!=='Start Vite in this trusted project? Its configuration and plugins may execute code.')throw Error('Unexpected prompt');return true};true`);
  await main.evaluate(`(()=>{const b=[...document.querySelectorAll('.project-bar button')].find(b=>b.textContent==='Start'&&!b.disabled);if(!b)throw Error('Start unavailable');b.click();return true})()`);
  const address=await until('Server reachable',async()=>{const s=await main.evaluate(`({status:document.querySelector('.project-bar [role="status"]')?.textContent,url:document.querySelector('input[aria-label="Project URL"]')?.value})`);return s.status?.startsWith('Server reachable')&&s.url?.startsWith('http://127.0.0.1:')?s.url:null},40000);
  const response=await fetch(address,{signal:AbortSignal.timeout(5000)});assert(response.ok);assert((await response.text()).includes('RV RELAUNCH FIXTURE'));
  return address;
}
try {
  const existing=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',"if(Get-Process -Name 'rv-preview-studio' -ErrorAction SilentlyContinue){exit 1}"],{windowsHide:true});
  assert.equal(existing.status,0,'Close RV Preview Studio first');
  await freePort(1420);assert(existsSync(exe),'Run test:all first');
  profile=mkdtempSync(join(tmpdir(),'rv-relaunch-profile-'));
  fixtureRoot=mkdtempSync(join(tmpdir(),'rv-relaunch-projects-'));
  const a=join(fixtureRoot,'Project Alpha'),b=join(fixtureRoot,'Project Beta');
  const {mkdirSync}=await import('node:fs');mkdirSync(a);mkdirSync(b);
  writeFileSync(join(b,'package.json'),JSON.stringify({name:'rv-relaunch-fixture',private:true,type:'module'}));
  writeFileSync(join(b,'index.html'),'<!doctype html><title>RV Relaunch</title>RV RELAUNCH FIXTURE');
  symlinkSync(resolve('node_modules'),join(b,'node_modules'),'junction');
  launch(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','1420','--strictPort']);
  await until('Vite',async()=> (await fetch(origin,{signal:AbortSignal.timeout(1000)})).ok);
  await startApp();
  assert.deepEqual(await history(),[],'Expected fresh isolated history; refusing to change storage');
  await main.evaluate(`localStorage.setItem(${JSON.stringify(key)},${JSON.stringify(JSON.stringify([{path:a,pinned:false,used:2},{path:b,pinned:false,used:1}]))});setTimeout(()=>location.reload(),50);true`);
  await sleep(1000);await until('History UI',()=>main.evaluate(`!!document.querySelector('button.history-toggle')`));
  await click('button.history-toggle');await until('Seed rows',()=>main.evaluate(`document.querySelectorAll('.recent-row').length===2`));
  await click('button[aria-label="Pin Project Beta"]');
  await until('Pinned history saved',async()=>{const h=await history();return h[0]?.path===b&&h[0]?.pinned===true});
  await reopen(b);const address=await startServer();
  const expected=await history();assert.equal(expected.length,2);assert.equal(expected[0].path,b);assert.equal(expected[0].pinned,true);
  console.log('PASS: Recent project pinned and reopened before normal exit');
  const firstPid=app.pid;await closeApp();await until('Server port closed',()=>portClosed(address));
  console.log('PASS: First app process exits and server port closes');
  await startApp();assert.notEqual(app.pid,firstPid,'Expected a new app process');
  assert.deepEqual(await history(),expected,'History changed after full relaunch');
  assert.equal(await main.evaluate(`window.__TAURI_INTERNALS__.invoke('dev_server_status')`),false);
  await click('button.history-toggle');
  await until('Restored pin UI',()=>main.evaluate(`document.querySelectorAll('.recent-row').length===2&&document.querySelector('.recent-row button')?.textContent.trim()==='Project Beta'&&!!document.querySelector('button[aria-label="Unpin Project Beta"][aria-pressed="true"]')`));
  console.log('PASS: Recent and pinned projects persist across full process relaunch');
  await reopen(b);const second=await startServer();
  console.log('PASS: Reopened project starts a working server after relaunch');
  await closeApp();await until('Second server port closed',()=>portClosed(second));
  console.log('PASS: Second normal exit closes server port');
} catch(e){console.error('RELAUNCH FAIL:',e);process.exitCode=1;}
finally {
  if(main&&app?.exitCode===null){try{await main.evaluate(`window.__TAURI_INTERNALS__.invoke('stop_dev_server')`)}catch(e){console.error('Server cleanup:',e.message);process.exitCode=1;}}
  for(const ws of sockets)ws.close();
  for(const child of children.reverse()){if(child.pid&&child.exitCode===null)spawnSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore',timeout:10000});}
  if(fixtureRoot){try{const junction=join(fixtureRoot,'Project Beta','node_modules');if(existsSync(junction))rmSync(junction);rmSync(fixtureRoot,{recursive:true,force:true,maxRetries:5,retryDelay:300});}catch(e){console.error('Fixture cleanup:',e.message);process.exitCode=1;}}
  if(profile){try{rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:300});}catch(e){console.error('Profile cleanup:',e.message);process.exitCode=1;}}
}
if(!process.exitCode)console.log('PHASE 05.5.2 RELAUNCH TESTS PASSED');
