import { terminalIpcCheck } from './terminal-ipc-check.mjs';
import { terminalRendererCheck } from './terminal-renderer-check.mjs';
import { visualCheck } from './visual-check.mjs';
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

// Windows WebView2 integration test. No external sites or persistent debug settings.
if (process.platform !== 'win32') { console.error('Runtime test currently supports Windows only.'); process.exit(2); }
const children = [], sockets = new Set();
let server, app, profile, historyBackup, historyMain, projectFixture, serverMain, requests = 0;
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
  async function command(method,params={}) {
    const n=++id;
    return new Promise((ok,no)=>{const finish=()=>{clearTimeout(timer);ws.removeEventListener('message',receive)};const receive=e=>{const m=JSON.parse(e.data);if(m.id!==n)return;finish();if(m.error)no(Error(JSON.stringify(m.error)));else ok(m.result);};const timer=setTimeout(()=>{finish();no(Error('CDP command timeout: '+method))},10000);ws.addEventListener('message',receive);ws.send(JSON.stringify({id:n,method,params}));});
  }
  return { evaluate, command, close(){ws.close();sockets.delete(ws)} };
}
function nativeWindows(pid) {
  const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',resolve('scripts/window-probe.ps1'),String(pid)],{encoding:'utf8',timeout:12000,windowsHide:true});
  if(r.status!==0)throw Error(r.stderr||r.error?.message||'Window probe failed');
  return JSON.parse(r.stdout.trim());
}
try {
  const existing=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',"if(Get-Process -Name 'rv-preview-studio' -ErrorAction SilentlyContinue){exit 1}"],{windowsHide:true});
  assert.equal(existing.status,0,'Close RV Preview Studio before testing');
  await freePort(1420);
  const debug=await freePort();
  const exe=resolve('src-tauri/target/debug/rv-preview-studio.exe');
  assert(existsSync(exe),'Native executable missing; run test:all first');
  server=createServer((req,res)=>{ const id=++requests; res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>RV Runtime Fixture</title><body style="background:#2468ac" data-load="${id}">RV RUNTIME FIXTURE</body>`); });
  const port=await listen(server); const fixture=`http://127.0.0.1:${port}/fixture`;
  launch(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','1420','--strictPort']);
  await until('Vite',async()=> (await fetch('http://127.0.0.1:1420',{signal:AbortSignal.timeout(1000)})).ok);
  profile=mkdtempSync(join(tmpdir(),'rv-webview-test-'));
  app=launch(exe,[],{env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:profile,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:`--remote-debugging-port=${debug} --remote-debugging-address=127.0.0.1`}});
  const targets=()=>json(`http://127.0.0.1:${debug}/json/list`);
  const mainTarget=await until('Main WebView',async()=> (await targets()).find(t=>t.type==='page'&&t.url.startsWith('http://127.0.0.1:1420')));
  const main=await connect(mainTarget);
  await until('Main UI',()=>main.evaluate(`!!document.querySelector('input[aria-label="Project URL"]')`));
  console.log('PASS: Automatic launch and main UI');
  await terminalRendererCheck(main);
  await visualCheck(main);
  // Real React UI with controlled history fixture; native folder dialog is not exercised.
  const historyKey='rv-preview-studio.recent.v1';
  const pathA='C:\\RV-Test\\Project Alpha', pathB='C:\\RV-Test\\Project Beta';
  historyMain=main;
  historyBackup=await main.evaluate(`localStorage.getItem(${JSON.stringify(historyKey)})`);
  await main.evaluate(`localStorage.setItem(${JSON.stringify(historyKey)},${JSON.stringify(JSON.stringify([{path:pathA,pinned:false,used:2},{path:pathB,pinned:false,used:1}]))});true`);
  await main.evaluate(`setTimeout(()=>location.reload(),50);true`);
  await sleep(1000);
  await until('Reloaded main UI',()=>main.evaluate(`!!document.querySelector('button.history-toggle')`));
  async function historyClick(selector){await main.evaluate(`(()=>{const b=document.querySelector(${JSON.stringify(selector)});if(!b||b.disabled)throw Error('History control unavailable: '+${JSON.stringify(selector)});b.click();return true})()`);}
  async function historyText(text){await main.evaluate(`(()=>{const b=[...document.querySelectorAll('.recent-panel button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b||b.disabled)throw Error('History button unavailable');b.click();return true})()`);}
  async function historyState(){return main.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(historyKey)})||'[]')`);}
  await historyClick('button.history-toggle');
  await until('Seed history visible',()=>main.evaluate(`document.querySelectorAll('.recent-row').length===2`));
  await historyClick('button[aria-label="Pin Project Beta"]');
  await until('Pin persisted',async()=>{const h=await historyState();return h[0]?.path===pathB&&h[0]?.pinned===true});
  assert.equal(await main.evaluate(`document.querySelector('.recent-row button').textContent.trim()`),'Project Beta');
  await main.evaluate(`setTimeout(()=>location.reload(),50);true`);await sleep(1000);
  await until('Reloaded history UI',()=>main.evaluate(`!!document.querySelector('button.history-toggle')&&!document.querySelector('.recent-panel')`));
  await historyClick('button.history-toggle');
  await until('Pin survives reload',()=>main.evaluate(`!!document.querySelector('button[aria-label="Unpin Project Beta"][aria-pressed="true"]')`));
  console.log('PASS: Recent Projects pin order and persistence after page reload');
  await historyClick('button[aria-label="Unpin Project Beta"]');
  await until('Unpin persisted',async()=>{const h=await historyState();return h.find(x=>x.path===pathB)?.pinned===false});
  await historyText('Project Beta');
  await until('Reopen selected project',()=>main.evaluate(`document.querySelector('.project-bar span')?.textContent==='Project Beta'&&!document.querySelector('.recent-panel')`));
  await until('Reopen updates history',async()=> (await historyState())[0]?.path===pathB);
  assert.equal(await main.evaluate(`document.querySelector('.project-bar [role="status"]').textContent`),'');
  await historyClick('button.history-toggle');
  await historyClick('button[aria-label="Remove Project Alpha"]');
  await until('Remove persisted',async()=>{const h=await historyState();return h.length===1&&h[0].path===pathB});
  assert.equal(await main.evaluate(`document.querySelectorAll('.recent-row').length`),1);
  console.log('PASS: Recent Projects reopen, unpin and remove through UI');
  // Isolated trusted Vite fixture; no package install or user project execution.
  projectFixture=mkdtempSync(join(tmpdir(),'rv-vite-fixture-'));
  const fixtureName=projectFixture.split(/[\\/]/).pop();
  const token='rv-server-'+Date.now();
  writeFileSync(join(projectFixture,'package.json'),JSON.stringify({name:'rv-runtime-fixture',private:true,type:'module'}));
  symlinkSync(resolve('node_modules'),join(projectFixture,'node_modules'),'junction');
  writeFileSync(join(projectFixture,'index.html'),`<!doctype html><meta charset="utf-8"><title>RV Server Fixture</title><body>RV SERVER FIXTURE<script>parent.postMessage(${JSON.stringify(token)},'http://127.0.0.1:1420')</script></body>`);
  await main.evaluate(`localStorage.setItem(${JSON.stringify(historyKey)},${JSON.stringify(JSON.stringify([{path:projectFixture,pinned:false,used:1}]))});setTimeout(()=>location.reload(),50);true`);
  await sleep(1000);
  await until('Server fixture history UI',()=>main.evaluate(`!!document.querySelector('button.history-toggle')&&!document.querySelector('.project-bar')`));
  await historyClick('button.history-toggle');
  await until('Server fixture listed',()=>main.evaluate(`document.querySelector('.recent-row button')?.textContent.trim()===${JSON.stringify(fixtureName)}`));
  await historyText(fixtureName);
  await until('Fixture selected',()=>main.evaluate(`document.querySelector('.project-bar span')?.title===${JSON.stringify(projectFixture)}`));
  serverMain=main;
  // Override only the expected consent prompt in this temporary test session.
  await main.evaluate(`(()=>{window.__rvOriginalConfirm=window.confirm;window.confirm=message=>{if(message==='Start Vite in this trusted project? Its configuration and plugins may execute code.')return true;throw Error('Unexpected confirmation: '+message)};window.__rvServerMessages=[];window.addEventListener('message',e=>{if(e.data===${JSON.stringify(token)}&&[...document.querySelectorAll('iframe')].some(f=>f.contentWindow===e.source&&new URL(f.src).origin===e.origin))window.__rvServerMessages.push(e.origin)});return true})()`);
  async function serverButton(text){return main.evaluate(`(()=>{const b=[...document.querySelectorAll('.project-bar button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b||b.disabled)throw Error('Server button unavailable');b.click();return true})()`);}
  async function serverStart(){
    await main.evaluate(`window.__rvServerMessages=[];true`);
    await serverButton('Start');
    const address=await until('Start UI and automatic URL',async()=>{
      const state=await main.evaluate(`({status:document.querySelector('.project-bar [role="status"]')?.textContent,url:document.querySelector('input[aria-label="Project URL"]')?.value,error:document.querySelector('[role="alert"]')?.textContent})`);
      if(state.error)throw Error(state.error);
      return state.status?.startsWith('Server reachable')&&/^http:\/\/127\.0\.0\.1:\d+$/.test(state.url)&&state.status.includes(state.url)?state.url:null;
    },40000);
    const response=await fetch(address,{signal:AbortSignal.timeout(5000)});assert(response.ok,'Server HTTP failed');assert((await response.text()).includes('RV SERVER FIXTURE'),'Unexpected server response');
    await until('Actual iframe script executed',()=>main.evaluate(`window.__rvServerMessages.includes(${JSON.stringify(address)})`));
    return address;
  }
  async function portClosed(address){const port=Number(new URL(address).port);return new Promise(resolve=>{const sock=createConnection({host:'127.0.0.1',port});sock.once('connect',()=>{sock.destroy();resolve(false)});sock.once('error',e=>{sock.destroy();resolve(e.code==='ECONNREFUSED')});sock.setTimeout(1000,()=>{sock.destroy();resolve(false)});});}
  async function serverStop(address){await serverButton('Stop');await until('Stop UI',()=>main.evaluate(`document.querySelector('.project-bar [role="status"]')?.textContent==='Server stopped'&&[...document.querySelectorAll('.project-bar button')].some(b=>b.textContent==='Start'&&!b.disabled)`));await until('Server port closed',()=>portClosed(address));assert.equal(await main.evaluate(`window.__TAURI_INTERNALS__.invoke('dev_server_status')`),false);}
  // Failure cases use only the isolated test fixture, never a real project.
  // Declining trust must leave the server stopped and the UI available.
  await main.evaluate(`window.__rvDenied=0;window.__rvAllowConfirm=window.confirm;window.confirm=m=>{if(m!=='Start Vite in this trusted project? Its configuration and plugins may execute code.')throw Error('Unexpected prompt');window.__rvDenied++;return false};true`);
  try {
    await serverButton('Start');
    assert.equal(await main.evaluate('window.__rvDenied'),1);
    await sleep(500);
    assert.equal(await main.evaluate(`window.__TAURI_INTERNALS__.invoke('dev_server_status')`),false);
    assert(await main.evaluate(`[...document.querySelectorAll('.project-bar button')].some(b=>b.textContent==='Start'&&!b.disabled)`));
  } finally {await main.evaluate('window.confirm=window.__rvAllowConfirm;delete window.__rvAllowConfirm;delete window.__rvDenied;true');}
  console.log('PASS: Declined project trust leaves server stopped');

  const packagePath=join(projectFixture,'package.json');
  const packageBytes=readFileSync(packagePath);
  rmSync(packagePath);
  try {
    await serverButton('Start');
    await until('Missing package error and recovery controls',()=>main.evaluate(`document.querySelector('[role="alert"]')?.textContent.includes('package.json')&&[...document.querySelectorAll('.project-bar button')].some(b=>b.textContent==='Start'&&!b.disabled)`));
    assert.equal(await main.evaluate(`window.__TAURI_INTERNALS__.invoke('dev_server_status')`),false);
  } finally {writeFileSync(packagePath,packageBytes);}
  const missingVite=mkdtempSync(join(tmpdir(),'rv-no-vite-'));
  try {
    writeFileSync(join(missingVite,'package.json'),'{}');
    await assert.rejects(main.evaluate(`window.__TAURI_INTERNALS__.invoke('start_dev_server',{folder:${JSON.stringify(missingVite)}})`),/Vite is not installed/);
    assert.equal(await main.evaluate(`window.__TAURI_INTERNALS__.invoke('dev_server_status')`),false);
  } finally {rmSync(missingVite,{recursive:true,force:true});}
  console.log('PASS: Missing package UI recovery and missing Vite backend rejection');
  // Controlled fixture-only startup failure, followed by repair.
  const configPath=join(projectFixture,'vite.config.mjs');
  writeFileSync(configPath,'throw new Error("RV intentional startup failure");');
  try {
    await serverButton('Start');
    await until('Vite startup failure visible',()=>main.evaluate(`document.querySelector('[role="alert"]')?.textContent.includes('Vite exited')&&[...document.querySelectorAll('.project-bar button')].some(b=>b.textContent==='Start'&&!b.disabled)`),40000);
    assert.equal(await main.evaluate(`window.__TAURI_INTERNALS__.invoke('dev_server_status')`),false);
  } finally {rmSync(configPath,{force:true});}
  console.log('PASS: Vite startup failure leaves Start available');

  const firstAddress=await serverStart();
  await assert.rejects(main.evaluate(`window.__TAURI_INTERNALS__.invoke('start_dev_server',{folder:${JSON.stringify(projectFixture)}})`),/Stop the current server first/);
  assert.equal(await main.evaluate(`window.__TAURI_INTERNALS__.invoke('dev_server_status')`),true);
  assert((await fetch(firstAddress,{signal:AbortSignal.timeout(5000)})).ok,'Duplicate start disrupted running server');
  console.log('PASS: Duplicate server start rejected without disrupting active server');

  console.log('PASS: Start server through UI, automatic URL and actual web preview rendering');
  await serverStop(firstAddress);
  const secondAddress=await serverStart();await serverStop(secondAddress);
  // Test an unexpected exit via a private route in a temporary fixture config.
  const exitRoute='/__rv_exit_'+Date.now();
  writeFileSync(configPath,`export default {plugins:[{name:'rv-test-exit',configureServer(server){server.middlewares.use(${JSON.stringify(exitRoute)},(req,res)=>{res.end('fixture exit');setTimeout(()=>process.exit(23),100);});}}]};`);
  try {
    const exitAddress=await serverStart();
    assert.equal(await (await fetch(exitAddress+exitRoute,{signal:AbortSignal.timeout(5000)})).text(),'fixture exit');
    await until('Unexpected exit closes port',()=>portClosed(exitAddress));
    await until('Unexpected exit UI',()=>main.evaluate(`document.querySelector('.project-bar [role="status"]')?.textContent==='Server exited'&&[...document.querySelectorAll('.project-bar button')].some(b=>b.textContent==='Start'&&!b.disabled)`));
    assert.equal(await main.evaluate(`window.__TAURI_INTERNALS__.invoke('dev_server_status')`),false);
  } finally {rmSync(configPath,{force:true});}
  const recoveredAddress=await serverStart();await serverStop(recoveredAddress);
  console.log('PASS: Unexpected Vite exit detected and UI restart succeeds');

  await main.evaluate(`window.confirm=window.__rvOriginalConfirm;delete window.__rvOriginalConfirm;true`);
  serverMain=null;
  console.log('PASS: Stop and restart server through UI, closed listening ports and backend status');
  // Restore the original storage even if the WebView ignored the temporary profile setting.
  await main.evaluate(`(()=>{const v=${JSON.stringify(historyBackup)};if(v===null)localStorage.removeItem(${JSON.stringify(historyKey)});else localStorage.setItem(${JSON.stringify(historyKey)},v);return true})()`);
  historyMain=null;
  await main.evaluate(`setTimeout(()=>location.reload(),50);true`);await sleep(1000);
  await until('Clean main UI',()=>main.evaluate(`!!document.querySelector('input[aria-label="Project URL"]')&&!document.querySelector('.project-bar')`));
  // Exercise real UI errors and recovery using only local fixture servers.
  async function connectionDraft(value){await main.evaluate(`(()=>{const e=document.querySelector('input[aria-label="Project URL"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);}
  async function connectionClick(text){await main.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b||b.disabled)throw Error('Connection control unavailable');b.click();return true})()`);}
  async function connectionFailure(pattern){await until('Connection failure visible',async()=>{const s=await main.evaluate(`({error:document.querySelector('[role="alert"]')?.textContent||'',idle:!document.querySelector('input[aria-label="Project URL"]').disabled})`);return s.idle&&pattern.test(s.error)});}
  async function connectionReady(address){await until('Recovered web preview',()=>main.evaluate(`!document.querySelector('[role="alert"]')&&!document.querySelector('input[aria-label="Project URL"]').disabled&&[...document.querySelectorAll('.workspace iframe')].length>0&&[...document.querySelectorAll('.workspace iframe')].every(f=>new URL(f.src).href===${JSON.stringify(new URL(address).href)})`));}
  await connectionDraft('http://localhost:99999');await connectionClick('Open URL');
  await connectionFailure(/Enter a valid HTTP or HTTPS URL/);
  assert.equal(await main.evaluate(`document.querySelectorAll('.workspace iframe').length`),0);
  await connectionDraft(fixture);await connectionClick('Retry');await connectionReady(fixture);
  console.log('PASS: Invalid URL and corrected URL Retry through UI');
  const recoveryPort=await freePort();const recoveryUrl=`http://127.0.0.1:${recoveryPort}/`;
  const recoveryToken='rv-recovery-'+Date.now();
  let recoveryServer;
  try {
    await main.evaluate(`window.__rvRetainedFrames=[...document.querySelectorAll('.workspace iframe')];window.__rvRecovered=false;window.addEventListener('message',e=>{if(e.data===${JSON.stringify(recoveryToken)}&&e.origin===${JSON.stringify(new URL(recoveryUrl).origin)}&&[...document.querySelectorAll('.workspace iframe')].some(f=>f.contentWindow===e.source))window.__rvRecovered=true});true`);
    await connectionDraft(recoveryUrl);await connectionClick('Open URL');await connectionFailure(/Local server is not reachable/);
    assert(await main.evaluate(`window.__rvRetainedFrames.length>0&&window.__rvRetainedFrames.every(f=>f.isConnected&&f.src===${JSON.stringify(fixture)})`),'Previous preview was replaced on failure');
    recoveryServer=createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});res.end(`<script>parent.postMessage(${JSON.stringify(recoveryToken)},'http://127.0.0.1:1420')</script>`)});
    await listen(recoveryServer,recoveryPort);
    await connectionClick('Retry');await connectionReady(recoveryUrl);
    await until('Recovered page script executed',()=>main.evaluate('window.__rvRecovered===true'));
    console.log('PASS: Unreachable server preserves preview and Retry renders recovered server');
  } finally {if(recoveryServer){recoveryServer.closeAllConnections();await new Promise(r=>recoveryServer.close(r));}}
  await main.evaluate(`setTimeout(()=>location.reload(),50);true`);await sleep(1000);
  await until('Reset main UI after connection tests',()=>main.evaluate(`!!document.querySelector('input[aria-label="Project URL"]')&&!document.querySelector('.workspace iframe')&&!document.querySelector('[role="alert"]')`));


  await main.evaluate(`(()=>{const e=document.querySelector('input[aria-label="Project URL"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(fixture)});e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
  async function click(text){await main.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b||b.disabled)throw Error('Button unavailable');b.click();return true})()`);}
  async function idle(){await until('UI idle',()=>main.evaluate(`!document.querySelector('input[aria-label="Project URL"]').disabled`)); const error=await main.evaluate(`document.querySelector('[role="alert"]')?.textContent||''`);assert(!error,error);}
  async function pages(count){return until('Fixture targets',async()=>{const t=(await targets()).filter(t=>t.type==='page'&&t.url===fixture);return t.length===count?t:null;});}
  async function measure(t){ const c=await connect(t);try{return await until('Fixture render',()=>c.evaluate(`document.body?.dataset.load ? {w:innerWidth,h:innerHeight,load:Number(document.body.dataset.load),text:document.body.textContent}:null`));}finally{c.close();} }
  async function policy(device,locked){const w=await until(device+' native window',()=>nativeWindows(app.pid).find(w=>w.title.includes(' - '+device+' (')));assert.equal(w.resizable,!locked,device+' resize style');assert.equal(w.maximizable,!locked,device+' maximize style');return w;}
  async function viewport(t,w,h){const p=await measure(t);console.log(`Measured CSS viewport: ${p.w}x${p.h}; expected ${w}x${h}`);assert(Math.abs(p.w-w)<=3&&Math.abs(p.h-h)<=3,'CSS viewport mismatch');assert.equal(p.text,'RV RUNTIME FIXTURE');return p;}
  await click('Mobile');await click('Native Preview');await idle(); const [mobile]=await pages(1);await viewport(mobile,393,852);await policy('Mobile',true);console.log('PASS: Mobile rendering, CSS viewport and native resize/maximize styles');
  // Use only the local fixture as the untrusted preview origin.
  const restricted=await connect(mobile);
  const command=(name,args={})=>main.evaluate(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(name)},${JSON.stringify(args)})`);
  async function rejected(name,args={}) {
    const result=await restricted.evaluate(`(async()=>{const bridge=window.__TAURI_INTERNALS__;if(typeof bridge?.invoke!=='function')return {kind:'unavailable'};try{await bridge.invoke(${JSON.stringify(name)},${JSON.stringify(args)});return {kind:'allowed'}}catch(e){return {kind:'rejected',reason:String(e)}}})()`);
    assert(['unavailable','rejected'].includes(result?.kind),'Remote command unexpectedly succeeded: '+name);
    console.log('Remote IPC '+name+': '+result.kind+(result.reason?' ('+result.reason+')':''));
  }
  try {
    await terminalIpcCheck(main, restricted);
    assert.equal(await command('dev_server_status'),false);
    // Valid fixture arguments; no active server to mask an unauthorized start.
    serverMain=main;
    await rejected('start_dev_server',{folder:projectFixture});
    assert.equal(await command('dev_server_status'),false,'Remote start changed server state');
    const activeAddress=await command('start_dev_server',{folder:projectFixture});
    assert((await fetch(activeAddress,{signal:AbortSignal.timeout(5000)})).ok);
    await rejected('dev_server_status');
    await rejected('stop_dev_server');
    assert.equal(await command('dev_server_status'),true,'Remote stop changed server state');
    assert((await fetch(activeAddress,{signal:AbortSignal.timeout(5000)})).ok);
    await command('stop_dev_server');
    await until('Security fixture port closed',()=>portClosed(activeAddress));
    serverMain=null;
  } finally {restricted.close();}
  console.log('PASS: Native preview server IPC restricted; authorized main commands remain functional');

  await click('Tablet');await click('Native Preview');await idle();const tablet=(await pages(2)).find(t=>t.id!==mobile.id);await viewport(tablet,820,1180);await policy('Tablet',true);console.log('PASS: Tablet rendering, CSS viewport and native styles');
  await click('Split');await click('Native Split');await idle();const split=await pages(3);const desktop=split.find(t=>t.id!==mobile.id&&t.id!==tablet.id);assert(desktop,'Desktop target missing');await viewport(desktop,1920,1080);await viewport(mobile,393,852);const l=await policy('Desktop',false),r=await policy('Mobile',true);assert(l.right<=r.left+2,'Split windows overlap');console.log('PASS: Native split positions and desktop resize style');
  const before=new Map();for(const t of split)before.set(t.id,(await measure(t)).load);
  await main.evaluate(`(()=>{const b=document.querySelector('button[title="Refresh all open previews"]');if(!b||b.disabled)throw Error('Refresh unavailable');b.click();return true})()`);await idle();
  for(const t of split)await until('Reload '+t.id,async()=> (await measure(t)).load!==before.get(t.id));
  console.log('PASS: All three native pages actually reloaded');
  const captureDir=mkdtempSync(join(tmpdir(),'rv-capture-'));
  try {
    for(const device of ['Mobile','Tablet','Desktop']) {
      const path=join(captureDir,device+'.png');
      const result=await main.evaluate(`window.__TAURI_INTERNALS__.invoke('capture_preview_png',${JSON.stringify({device,path})})`);
      const png=readFileSync(path);assert(png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),'Invalid PNG signature');
      const w=png.readUInt32BE(16),h=png.readUInt32BE(20);assert(w>0&&h>0);assert(result.includes(`${w} × ${h}`),'PNG dimensions mismatch');
      const original=Buffer.from(png);
      await assert.rejects(main.evaluate(`window.__TAURI_INTERNALS__.invoke('capture_preview_png',${JSON.stringify({device,path})})`));
      assert(readFileSync(path).equals(original),'Existing PNG was modified');
      console.log(`PASS: ${device} PNG capture ${w}x${h}`);
    }
    console.log('PASS: Existing PNG files protected from overwrite');
    await click('Mobile');
    const uiPath=join(captureDir,'ui-save.png');
    function dialog(action,path='') {
      const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',resolve('scripts/save-dialog-probe.ps1'),String(app.pid),action,path],{encoding:'utf8',timeout:25000,windowsHide:true});
      assert.equal(r.status,0,([r.stdout,r.stderr,r.error?.message].filter(Boolean).join('\n')||'Save dialog automation failed'));
    }
    await click('Screenshot');dialog('save',uiPath);
    await until('Screenshot UI saved',()=>main.evaluate(`document.querySelector('.capture-info')?.textContent.startsWith('PNG saved')`));
    assert(existsSync(uiPath),'Save As did not create PNG');
    const uiPng=readFileSync(uiPath);assert(uiPng.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),'Invalid UI PNG');
    try {
      dialog('pixel',uiPath);
    } catch(error) {
      const {cpSync,mkdirSync,mkdtempSync}=await import('node:fs');
      const {homedir}=await import('node:os');

      const root=join(homedir(),'Project-Backups','RV-Capture-Diagnostics');
      mkdirSync(root,{recursive:true});
      const output=mkdtempSync(join(root,'Phase05.2.4-'));

      cpSync(captureDir,output,{recursive:true});

      writeFileSync(join(output,'diagnostic.json'),JSON.stringify({
        error:error.message,
        createdAt:new Date().toISOString()
      },null,2));

      console.error('Screenshot diagnostics saved: '+output);
      throw error;
    }
    console.log('PASS: Screenshot UI, native Save As and fixture pixel content');
    for(let i=1;i<=3;i++) {
      const path=join(captureDir,`repeat-mobile-${i}.png`);
      await main.evaluate(`window.__TAURI_INTERNALS__.invoke('capture_preview_png',${JSON.stringify({device:'Mobile',path})})`);
      try {dialog('pixel',path);} catch(error) {
        const {cpSync,mkdirSync,mkdtempSync}=await import('node:fs');
        const {homedir}=await import('node:os');
        const root=join(homedir(),'Project-Backups','RV-Capture-Diagnostics');
        mkdirSync(root,{recursive:true});
        const output=mkdtempSync(join(root,'Phase05.3.3-'));
        cpSync(captureDir,output,{recursive:true});
        console.error('Screenshot diagnostics saved: '+output);
        throw error;
      }
    }
    console.log('PASS: Three repeated native Mobile screenshots with pixel validation');
    const pathCapture=path=>main.evaluate(`window.__TAURI_INTERNALS__.invoke('capture_preview_png',${JSON.stringify({device:'Mobile',path})})`);
    const unicodePath=join(captureDir,'រូបភាព.PNG');
    await pathCapture(unicodePath);
    dialog('pixel',unicodePath);
    for(const badPath of ['relative.png',join(captureDir,'invalid.jpg'),captureDir+'\\folder\\..\\invalid.png',join(captureDir,'stream.txt:bad.png')]) {
      await assert.rejects(()=>pathCapture(badPath),/absolute PNG filename|parent-directory segments|Alternate data stream/);
    }
    assert(!existsSync(join(captureDir,'invalid.jpg')));
    assert(!existsSync(join(captureDir,'invalid.png')));
    assert(!existsSync(join(captureDir,'stream.txt')));
    console.log('PASS: Unicode PNG path and invalid screenshot path rejection');


    await click('Screenshot');dialog('cancel');
    await until('Cancel restores button',()=>main.evaluate(`[...document.querySelectorAll('button')].some(b=>b.textContent==='Screenshot'&&!b.disabled)`));
    assert.equal(await main.evaluate(`document.querySelector('.capture-info')?.textContent||''`),'');
    assert(readFileSync(uiPath).equals(uiPng),'Cancel modified saved PNG');
    console.log('PASS: Native Save As cancellation');
  } finally {rmSync(captureDir,{recursive:true,force:true});}
  console.log('ALL WINDOWS RUNTIME TESTS PASSED');
} catch(e){console.error('RUNTIME FAIL:',e.message);process.exitCode=1;}
finally {if(serverMain){try{await serverMain.evaluate(`window.__TAURI_INTERNALS__.invoke('stop_dev_server')`);}catch(e){console.error('Server stop cleanup failed:',e.message);process.exitCode=1;}}if(historyMain){try{await historyMain.evaluate(`(()=>{const v=${JSON.stringify(historyBackup)};if(v===null)localStorage.removeItem('rv-preview-studio.recent.v1');else localStorage.setItem('rv-preview-studio.recent.v1',v);return true})()`);}catch(e){console.error('History restore failed:',e.message);process.exitCode=1;}}for(const ws of sockets)ws.close();for(const p of children.reverse()){if(p.pid&&p.exitCode===null){spawnSync('taskkill.exe',['/PID',String(p.pid),'/T','/F'],{windowsHide:true,stdio:'ignore',timeout:10000});}}if(server){server.closeAllConnections();server.close();}if(projectFixture){try{rmSync(projectFixture,{recursive:true,force:true,maxRetries:5,retryDelay:300});}catch(e){console.error("Fixture cleanup failed:",e.message);process.exitCode=1;}}if(profile){try{rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:300});}catch(e){console.error("Temporary test profile cleanup failed:",e.message);process.exitCode=1;}}}
