import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, Socket } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

export async function terminalRendererCheck(main) {
  const button = '.rv-terminal-bar button';
  const click = () => main.evaluate(`(()=>{const b=document.querySelector('${button}');if(!b)throw Error('Terminal toggle missing');b.click();return true})()`);
  async function wait(label, expression, ms=25000) {
    const end = Date.now()+ms;
    while(Date.now()<end) { if(await main.evaluate(expression)) return; await sleep(150); }
    const status=await main.evaluate(`document.querySelector('.rv-terminal-status')?.textContent ?? ''`);
    const visible=await main.evaluate(`Array.from(document.querySelectorAll('.rv-terminal-host .xterm-rows > div'),e=>e.textContent.trim())`);
    console.log('Terminal rows at timeout:', JSON.stringify(visible));
    throw Error(label+' timed out: '+status);
  }
  const collapsed = `document.querySelector('${button}')?.getAttribute('aria-expanded')==='false'&&!document.querySelector('.rv-terminal-host')`;
  const hidden = `document.querySelector('${button}')?.getAttribute('aria-expanded')==='false'&&document.querySelector('#rv-terminal-content')?.hidden===true`;
  async function endSessions() {
    await main.evaluate(`document.querySelector('[aria-label="End terminal sessions"]').click()`);
    await wait('End confirmation',`!!document.querySelector('[aria-label="Confirm end terminal sessions"]')`);
    await main.evaluate(`Array.from(document.querySelectorAll('[aria-label="Confirm end terminal sessions"] button')).find(b=>b.textContent==='End Sessions').click()`);
  }
  const rendered = `(()=>{const h=document.querySelector('.rv-terminal-host');const s=document.querySelector('.rv-terminal-status span:last-child');const rows=h?.querySelector('.xterm-rows');const m=s?.textContent.match(/^(\\d+)\\s*×\\s*(\\d+)$/);return !!(h&&h.clientWidth>0&&h.clientHeight>0&&/PS[^>]*>/.test(rows?.textContent||'')&&document.querySelector('.rv-terminal-status [role=status]')?.textContent==='Connected'&&m&&Number(m[1])>0&&Number(m[2])>0)})()`;
  const getId=()=>main.evaluate(`document.querySelector('.rv-terminal-status')?.dataset.sessionId`);
  async function closed(id) {
    await wait('Native session closed',`(async()=>{try{await window.__TAURI_INTERNALS__.invoke('terminal_status',{sessionId:${JSON.stringify(id)}});return false}catch(e){return /Unknown terminal session/.test(String(e))}})()`);
  }
  assert.equal(await main.evaluate(collapsed),true,'Terminal must start collapsed');
  assert.equal(await main.evaluate(`performance.getEntriesByType('resource').some(e=>new URL(e.name).pathname.endsWith('/src/TerminalRenderer.tsx'))`),false,'Renderer loaded before opening');
  await click(); await wait('Real PowerShell prompt and fit',rendered);
  let first=await getId(); assert.match(first,/^terminal-\d+$/);
  assert.equal(await main.evaluate(`performance.getEntriesByType('resource').some(e=>new URL(e.name).pathname.endsWith('/src/TerminalRenderer.tsx'))`),true,'Lazy renderer request missing');
  console.log('PASS: Terminal lazy load, real PowerShell prompt, xterm cursor response and fitted dimensions');
  const command="[Console]::WriteLine(('RV_UI_' + 'ROUNDTRIP_OK'))";
  // Exercise the actual xterm paste path and key handler, not direct IPC input.
  await main.evaluate(`(()=>{const t=document.querySelector('.rv-terminal-host textarea');if(!t)throw Error('xterm input missing');t.focus();const d=new DataTransfer();d.setData('text/plain',${JSON.stringify(command)});t.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}));return true})()`);
  await main.evaluate(`(()=>{const t=document.querySelector('.rv-terminal-host textarea');const e=new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true});Object.defineProperty(e,'keyCode',{get:()=>13});Object.defineProperty(e,'which',{get:()=>13});t.dispatchEvent(e);return true})()`);
  await wait('Renderer command output',`document.querySelector('.rv-terminal-host .xterm-rows')?.textContent.includes('RV_UI_ROUNDTRIP_OK')`);
  console.log('PASS: xterm paste and Enter reach native shell; actual command output rendered');
  // Both tab renderers retain independent native sessions while hidden.
  const paneId = slot => main.evaluate(`document.querySelector('#rv-pane-${slot} .rv-terminal-status')?.dataset.sessionId`);
  const paneLine = (slot, marker) => `Array.from(document.querySelectorAll('#rv-pane-${slot} .xterm-rows > div'),e=>e.textContent.trim()).includes(${JSON.stringify(marker)})`;
  const paneReady = slot => `(()=>{const p=document.querySelector('#rv-pane-${slot}');return !!(p&&!p.hidden&&p.querySelector('.rv-terminal-host')?.clientWidth>0&&p.querySelector('.rv-terminal-status [role=status]')?.textContent==='Connected'&&/PS[^>]*>/.test(p.querySelector('.xterm-rows')?.textContent||''))})()`;
  async function tabCommand(slot, command) {
    await main.evaluate(`(()=>{const t=document.querySelector('#rv-pane-${slot} textarea');if(!t)throw Error('Missing tab input');t.focus();const d=new DataTransfer();d.setData('text/plain',${JSON.stringify(command)});t.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}));const e=new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true});Object.defineProperty(e,'keyCode',{get:()=>13});Object.defineProperty(e,'which',{get:()=>13});t.dispatchEvent(e);return true})()`);
  }
  assert.equal(await main.evaluate(`document.querySelectorAll('.rv-terminal-tabs [role=tab]').length`),2);
  assert.equal(await main.evaluate(`document.querySelector('#rv-tab-development').getAttribute('aria-selected')`),'true');
  await wait('Default background Server connected',`document.querySelector('#rv-pane-server .rv-terminal-status [role=status]')?.textContent==='Connected'`);
  assert.equal(await main.evaluate(`document.querySelector('#rv-pane-server').hidden`),true);
  assert.equal(await main.evaluate(`document.activeElement===document.querySelector('#rv-pane-development textarea')`),true);
  const defaultServerId=await paneId('server');
  assert.match(defaultServerId,/^terminal-\d+$/);
  console.log('PASS: Two default tabs and live background Server; Development initially active');
  await main.evaluate(`document.querySelector('#rv-tab-server').click()`);
  await wait('Server native shell ready',paneReady('server'));
  const serverId=await paneId('server'); assert.equal(serverId,defaultServerId); assert.match(serverId,/^terminal-\d+$/); assert.notEqual(serverId,first);
  assert.equal(await paneId('development'),first);
  assert.equal(await main.evaluate(`document.querySelectorAll('.rv-terminal-host .xterm').length`),2);
  await tabCommand('server',"[Console]::WriteLine(('RV_TAB_'+'SERVER')); Start-Sleep -Seconds 3; [Console]::WriteLine(('RV_TAB_'+'BACKGROUND'))");
  await wait('Server output',paneLine('server','RV_TAB_SERVER'));
  await main.evaluate(`document.querySelector('#rv-tab-development').click()`);
  await wait('Development visible',paneReady('development'));
  await tabCommand('development',"[Console]::WriteLine(('RV_TAB_'+'DEV'))");
  await wait('Development output',paneLine('development','RV_TAB_DEV'));
  assert.equal(await main.evaluate(paneLine('development','RV_TAB_SERVER')),false);
  await sleep(3500);
  await main.evaluate(`document.querySelector('#rv-tab-server').click()`);
  await wait('Server background output retained',paneLine('server','RV_TAB_BACKGROUND'));
  assert.equal(await main.evaluate(paneLine('server','RV_TAB_DEV')),false);
  assert.equal(await paneId('server'),serverId); assert.equal(await paneId('development'),first);
  await main.evaluate(`document.querySelector('[aria-label="Remove Server tab"]').click()`);
  const confirmGroup = '.rv-terminal-confirm';
  const confirmButton = label => main.evaluate(`Array.from(document.querySelectorAll('.rv-terminal-confirm button')).find(b=>b.textContent===${JSON.stringify(label)}).click()`);
  await wait('Close confirmation visible',`!!document.querySelector('${confirmGroup}')`);
  await confirmButton('Cancel');
  assert.equal(await paneId('server'),serverId);
  await tabCommand('server',"[Console]::WriteLine(('RV_CLOSE_'+'CANCEL_OK'))");
  await wait('Cancelled close keeps shell usable',paneLine('server','RV_CLOSE_CANCEL_OK'));
  await main.evaluate(`document.querySelector('[aria-label="Remove Server tab"]').click()`);
  await confirmButton('Close Server');
  await wait('Development fallback after removal',rendered); await closed(serverId);
  assert.equal(await getId(),first);
  assert.equal(await main.evaluate(`document.querySelectorAll('.rv-terminal-host .xterm').length`),1);
  console.log('PASS: Two live renderers, independent output, background execution, retained IDs and Server cleanup');
  // Reopen, start a foreground command, and close the inactive Server tab.
  await main.evaluate(`document.querySelector('[aria-label="Add Server tab"]').click()`);
  await wait('Reopened Server ready',paneReady('server'));
  const reopenedServer=await paneId('server'); assert.notEqual(reopenedServer,serverId);
  await wait('Server focus',`document.activeElement===document.querySelector('#rv-pane-server textarea')`);
  await tabCommand('server',"[Console]::WriteLine(('RV_CLOSE_'+'RUNNING')); Start-Sleep -Seconds 60");
  await wait('Server running command',paneLine('server','RV_CLOSE_RUNNING'));
  await main.evaluate(`document.querySelector('#rv-tab-development').click()`);
  await wait('Development focus',`document.activeElement===document.querySelector('#rv-pane-development textarea')`);
  await main.evaluate(`document.querySelector('[aria-label="Remove Server tab"]').click()`);
  await wait('Inactive close confirmation',`!!document.querySelector('${confirmGroup}')`);
  await confirmButton('Cancel');
  assert.equal(await paneId('server'),reopenedServer);
  assert.equal(await paneId('development'),first);
  await main.evaluate(`document.querySelector('[aria-label="Remove Server tab"]').click()`);
  await confirmButton('Close Server');
  await closed(reopenedServer);
  assert.equal(await paneId('development'),first);
  await tabCommand('development',"[Console]::WriteLine(('RV_CLOSE_'+'DEV_OK'))");
  await wait('Development survives inactive close',paneLine('development','RV_CLOSE_DEV_OK'));
  console.log('PASS: Active and inactive Server close confirmation, cancel, focus, reopen and isolated cleanup');


  async function openDefaultAndCloseServer(label) {
    await click(); await wait(label,rendered);
    await wait('Default Server connected on reopen',`document.querySelector('#rv-pane-server .rv-terminal-status [role=status]')?.textContent==='Connected'`);
    const id=await paneId('server'); assert.match(id,/^terminal-\d+$/);
    assert.equal(await main.evaluate(`document.querySelector('#rv-tab-development').getAttribute('aria-selected')`),'true');
    await main.evaluate(`document.querySelector('[aria-label="Remove Server tab"]').click()`);
    await confirmButton('Close Server'); await closed(id);
    assert.equal(await main.evaluate(`document.querySelectorAll('.rv-terminal-host .xterm').length`),1);
  }
  // Hide must retain both shells, active tab and background output.
  await main.evaluate(`document.querySelector('[aria-label="Add Server tab"]').click()`);
  await wait('Server ready before hide',paneReady('server'));
  const panelServer=await paneId('server');
  await tabCommand('server',"[Console]::WriteLine(('RV_HIDE_'+'BEFORE')); Start-Sleep -Seconds 3; [Console]::WriteLine(('RV_HIDE_'+'AFTER'))");
  await wait('Before hide marker',paneLine('server','RV_HIDE_BEFORE'));
  await click(); await wait('Panel hidden',hidden);
  assert.equal(await paneId('development'),first); assert.equal(await paneId('server'),panelServer);
  await sleep(3500);
  await click(); await wait('Server restored after hide',paneReady('server'));
  await wait('Background output after hide',paneLine('server','RV_HIDE_AFTER'));
  assert.equal(await main.evaluate(paneLine('server','RV_HIDE_BEFORE')),true);
  assert.equal(await paneId('server'),panelServer); assert.equal(await paneId('development'),first);
  assert.equal(await main.evaluate(`document.querySelector('#rv-tab-server').getAttribute('aria-selected')`),'true');
  assert.equal(await main.evaluate(`document.querySelectorAll('.rv-terminal-host .xterm').length`),2);
  await main.evaluate(`document.querySelector('[aria-label="End terminal sessions"]').click()`);
  await main.evaluate(`Array.from(document.querySelectorAll('[aria-label="Confirm end terminal sessions"] button')).find(b=>b.textContent==='Cancel').click()`);
  assert.equal(await paneId('server'),panelServer); assert.equal(await paneId('development'),first);
  console.log('PASS: Hide/show retains both session IDs, active tab, output and background execution; cancel End preserves sessions');

  // Real Git + Vite workflow: isolated fixture, installed CLI, loopback only.
  const projectRoot=fileURLToPath(new URL('../',import.meta.url));
  const viteCli=join(projectRoot,'node_modules','vite','bin','vite.js');
  assert.ok(existsSync(viteCli),'Installed Vite CLI missing');
  const fixture=mkdtempSync(join(tmpdir(),'rv-terminal-vite-'));
  const fixtureMarker='RV_TERMINAL_VITE_'+Date.now();
  const psQuote=value=>"'"+String(value).replaceAll("'","''")+"'";
  const port=await new Promise((resolve,reject)=>{
    const listener=createServer(); listener.once('error',reject);
    listener.listen(0,'127.0.0.1',()=>{const port=listener.address().port;listener.close(e=>e?reject(e):resolve(port));});
  });
  const url='http://127.0.0.1:'+port+'/';
  async function httpReady() {
    try {const response=await fetch(url,{signal:AbortSignal.timeout(1500)});return response.ok&&(await response.text()).includes(fixtureMarker);}catch{return false;}
  }
  async function portClosed() {
    return await new Promise((resolve)=>{
      const socket=new Socket();
      socket.setTimeout(1000);socket.once('connect',()=>{socket.destroy();resolve(false);});
      socket.once('timeout',()=>{socket.destroy();resolve(false);});
      socket.once('error',e=>{socket.destroy();resolve(e.code==='ECONNREFUSED');});
      socket.connect(port,'127.0.0.1');
    });
  }
  async function untilNode(label,fn,ms=25000) {
    const deadline=Date.now()+ms;
    while(Date.now()<deadline){if(await fn())return;await sleep(150);}
    throw Error(label+' timed out');
  }
  async function tabKey(slot,key,code,keyCode,ctrlKey=false) {
    await main.evaluate(`(()=>{const t=document.querySelector('#rv-pane-${slot} textarea');if(!t)throw Error('Missing tab input');t.focus();const e=new KeyboardEvent('keydown',${JSON.stringify({key,code,bubbles:true,cancelable:true,ctrlKey})});Object.defineProperty(e,'keyCode',{get:()=>${keyCode}});Object.defineProperty(e,'which',{get:()=>${keyCode}});t.dispatchEvent(e);return true})()`);
  }
  // A running foreground process has no PowerShell prompt. Selection must not require one.
  const paneSelected=slot=>`(()=>{const p=document.querySelector('#rv-pane-${slot}');const t=document.querySelector('#rv-tab-${slot}');const c=document.querySelector('#rv-terminal-content');const s=p?.querySelector('.rv-terminal-status');return !!(c&&!c.hidden&&p&&!p.hidden&&t?.getAttribute('aria-selected')==='true'&&p.querySelector('.rv-terminal-host')?.clientWidth>0&&p.querySelector('.rv-terminal-host')?.clientHeight>0&&s?.dataset.sessionId&&s.querySelector('[role=status]')?.textContent==='Connected')})()`;
  const selectTab=async slot=>{await main.evaluate(`document.querySelector('#rv-tab-${slot}').click()`);await wait(slot+' selected',paneSelected(slot));};
  const gitMarker='RV_GIT_REAL_OK';
  const gitCommand="git -C "+psQuote(projectRoot)+" status --short; if ($LASTEXITCODE -eq 0) { [Console]::WriteLine(('RV_GIT_'+'REAL_OK')) }";
  const countGit=()=>main.evaluate(`Array.from(document.querySelectorAll('#rv-pane-development .xterm-rows > div'),e=>e.textContent.trim()).filter(s=>s===${JSON.stringify(gitMarker)}).length`);
  let launched=false;
  try {
    writeFileSync(join(fixture,'index.html'),'<!doctype html><html><body>'+fixtureMarker+'</body></html>');
    assert.ok(await portClosed(),'Reserved fixture port already occupied');
    await selectTab('server'); await wait('Server prompt before Vite',paneReady('server'));
    await tabCommand('server','& '+psQuote(process.execPath)+' '+psQuote(viteCli)+' '+psQuote(fixture)+' --host 127.0.0.1 --port '+port+' --strictPort');
    launched=true;
    await untilNode('Real Vite HTTP fixture',httpReady,30000);
    await selectTab('development');
    await tabCommand('development',gitCommand);
    await wait('Git status success',paneLine('development',gitMarker));
    assert.ok(await httpReady(),'Vite stopped while Git ran');
    const before=await countGit();
    await click(); await wait('Real workflow hidden',hidden);
    await sleep(800); assert.ok(await httpReady(),'Vite stopped while panel hidden');
    assert.equal(await paneId('development'),first); assert.equal(await paneId('server'),panelServer);
    await click(); await wait('Development restored',paneReady('development'));
    assert.equal(await main.evaluate(`document.querySelector('#rv-tab-development').getAttribute('aria-selected')`),'true');
    await tabKey('development','ArrowUp','ArrowUp',38); await tabKey('development','Enter','Enter',13);
    await wait('Git history after hide/show',`Array.from(document.querySelectorAll('#rv-pane-development .xterm-rows > div'),e=>e.textContent.trim()).filter(s=>s===${JSON.stringify(gitMarker)}).length>${before}`);
    for(let i=0;i<3;i++) {
      await selectTab('server'); await selectTab('development');
      assert.equal(await paneId('development'),first); assert.equal(await paneId('server'),panelServer);
      assert.ok(await httpReady(),'Vite stopped on tab switch');
    }
    console.log('PASS: Real Vite HTTP, concurrent Git, hide/show history replay and three retained tab switches');
    await selectTab('server'); await tabKey('server','c','KeyC',67,true);
    await untilNode('Vite port released by Ctrl+C',portClosed,20000);
    await wait('Server prompt after Ctrl+C',paneReady('server'));
    await tabCommand('server',"[Console]::WriteLine(('RV_VITE_'+'STOPPED'))");
    await wait('Server shell recovered',paneLine('server','RV_VITE_STOPPED'));
    launched=false;
    await selectTab('development');
    await tabCommand('development',"[Console]::WriteLine(('RV_GIT_'+'SURVIVED'))");
    await wait('Development unaffected by Server Ctrl+C',paneLine('development','RV_GIT_SURVIVED'));
    assert.equal(await paneId('development'),first); assert.equal(await paneId('server'),panelServer);
    console.log('PASS: Server Ctrl+C releases Vite port; both shells remain usable');
  } finally {
    // Only signal this fixture's Server shell; never kill unrelated Node processes.
    if(launched){try{if(!(await portClosed())){await selectTab('server');assert.equal(await paneId('server'),panelServer);await tabKey('server','c','KeyC',67,true);await untilNode('Fixture cleanup port release',portClosed,10000);}}catch(e){console.error('Vite fixture cleanup:',e.message);}}
    rmSync(fixture,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  }

  await endSessions(); await wait('Both renderers removed',collapsed);
  await closed(first); await closed(panelServer);
  await openDefaultAndCloseServer('Default tabs restored after End');
  first=await getId();
  console.log('PASS: Explicit End releases both sessions; reopen restores default tabs');

  // Send keys through the same xterm textarea handler used by the roundtrip above.
  async function key(key, code, keyCode, ctrlKey=false) {
    await main.evaluate(`(()=>{const t=document.querySelector('.rv-terminal-host textarea');if(!t)throw Error('xterm input missing');t.focus();const e=new KeyboardEvent('keydown',${JSON.stringify({key,code,bubbles:true,cancelable:true,ctrlKey})});Object.defineProperty(e,'keyCode',{get:()=>${keyCode}});Object.defineProperty(e,'which',{get:()=>${keyCode}});t.dispatchEvent(e);return true})()`);
  }
  async function paste(text) {
    await main.evaluate(`(()=>{const t=document.querySelector('.rv-terminal-host textarea');t.focus();const d=new DataTransfer();d.setData('text/plain',${JSON.stringify(text)});t.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}));return true})()`);
  }
  const rows = () => main.evaluate(`Array.from(document.querySelectorAll('.rv-terminal-host .xterm-rows > div'),e=>e.textContent.trim())`);
  const lineSeen = marker => `Array.from(document.querySelectorAll('.rv-terminal-host .xterm-rows > div'),e=>e.textContent.trim()).includes(${JSON.stringify(marker)})`;
  const enter=()=>key('Enter','Enter',13);
  // Record the actual values rather than timing out on the expected values.
  async function encodingProbe(stage) {
    const prefix = 'RV_CP_' + stage + ':';
    const command = "[Console]::WriteLine(('RV_CP_'+'" + stage + ":')+([Console]::InputEncoding.CodePage.ToString())+':'+([Console]::OutputEncoding.CodePage.ToString())+':'+($OutputEncoding.CodePage.ToString()))";
    await paste(command); await enter();
    const pattern = '^' + prefix + '[0-9]+:[0-9]+:[0-9]+$';
    try {
      await wait('Encoding report '+stage, `Array.from(document.querySelectorAll('.rv-terminal-host .xterm-rows > div'),e=>e.textContent.trim()).some(s=>new RegExp(${JSON.stringify(pattern)}).test(s))`, 12000);
    } catch (e) {
      console.log('Encoding diagnostic rows '+stage+':', JSON.stringify(await rows()));
      throw e;
    }
    const actual = (await rows()).find(s=>new RegExp(pattern).test(s));
    console.log('ENCODING '+stage+': '+actual);
    return actual === prefix+'65001:65001:65001';
  }
  const initialEncodingOK = await encodingProbe('INITIAL');

  await paste("[Console]::WriteLine(('RV_KEY_' + 'EDIT_OK'))x");
  await key('Backspace','Backspace',8);
  await enter();
  await wait('Backspace edited command output',lineSeen('RV_KEY_EDIT_OK'));
  console.log('PASS: Backspace edits native shell command');
  await paste("[Console]::WriteLine(('RV_HIST_' + 'A_OK'))"); await enter();
  await wait('History A output',lineSeen('RV_HIST_A_OK'));
  await paste("[Console]::WriteLine(('RV_HIST_' + 'B_OK'))"); await enter();
  await wait('History B output',lineSeen('RV_HIST_B_OK'));
  // Last command B, previous A, then forward B. Verify actual repeated output.
  const prior=(await rows()).filter(x=>x==='RV_HIST_B_OK').length;
  await key('ArrowUp','ArrowUp',38); await key('ArrowUp','ArrowUp',38); await key('ArrowDown','ArrowDown',40); await enter();
  await wait('History replay output',`Array.from(document.querySelectorAll('.rv-terminal-host .xterm-rows > div'),e=>e.textContent.trim()).filter(x=>x==='RV_HIST_B_OK').length>${prior}`);
  console.log('PASS: Command history Up/Down and replay');
  // A long-running foreground pipeline must be interrupted before its end marker.
  await paste("[Console]::WriteLine(('RV_INT_' + 'START')); Start-Sleep -Seconds 60; [Console]::WriteLine(('RV_INT_' + 'END'))"); await enter();
  await wait('Interrupt fixture started',lineSeen('RV_INT_START'));
  await key('c','KeyC',67,true);
  await sleep(500);
  await paste("[Console]::WriteLine(('RV_INT_' + 'RECOVERED'))"); await enter();
  await wait('Ctrl+C returns control to shell',lineSeen('RV_INT_RECOVERED'),12000);
  assert.equal((await rows()).includes('RV_INT_END'),false,'Interrupted command completed unexpectedly');
  console.log('PASS: Ctrl+C interrupts foreground command and shell remains usable');
  const afterInterruptEncodingOK = await encodingProbe('AFTER_INTERRUPT');


  // Verify Unicode input independently of font shaping by emitting UTF-16 code units.
  const khmer = 'ភាសាខ្មែរ';
  const mixed = 'RV ' + khmer + ' OK';
  const codes = Array.from(mixed, c => c.charCodeAt(0)).join(',');
  await paste("[Console]::WriteLine(('RV_U_'+'C:')+(([int[]][char[]]'"+mixed+"') -join ','))"); await enter();
  // Long code-unit lines can wrap in narrow terminal viewports; join rows without padding.
  await wait('Khmer input code units',`Array.from(document.querySelectorAll('.rv-terminal-host .xterm-rows > div'),e=>e.textContent.trim()).join('').includes(${JSON.stringify('RV_U_C:'+codes)})`);
  console.log('PASS: Khmer and English input code units preserved through xterm and native shell');
  const afterUnicodeEncodingOK = await encodingProbe('AFTER_UNICODE_INPUT');
  assert.ok(initialEncodingOK && afterInterruptEncodingOK && afterUnicodeEncodingOK,
    'Automatic UTF-8 verification failed; inspect INITIAL, AFTER_INTERRUPT and AFTER_UNICODE_INPUT reports (input:output:PowerShell pipeline)');
  console.log('PASS: Automatic UTF-8 startup code pages and encoding retained after interrupt and Unicode input');
  // Construct the output in PowerShell, avoiding a false match on the echoed command.
  const letters = 'កខគ';
  const unicodeOutput = 'RV:' + letters + ':OK';
  await paste("[Console]::WriteLine(('RV'+':')+(-join ([char[]](6016,6017,6018)))+':OK')"); await enter();
  await wait('Khmer output in renderer',lineSeen(unicodeOutput));
  console.log('PASS: Native Khmer and English output rendered in xterm DOM');

  const fitSize = () => main.evaluate(`(()=>{const m=document.querySelector('.rv-terminal-status span:last-child')?.textContent.match(/^(\\d+)\\s*×\\s*(\\d+)$/);return m?[Number(m[1]),Number(m[2])]:null})()`);
  const initialSize = await fitSize();
  assert.ok(initialSize?.every(n=>n>0),'Initial terminal dimensions missing');
  // Change the dock height and width without changing the app's persisted layout.
  const oldStyle = await main.evaluate(`(()=>{const e=document.querySelector('.rv-terminal-content');const old=e.getAttribute('style');e.style.height='300px';e.style.width='min(560px, 100%)';return old})()`);
  try {
    await wait('Terminal fitted size changed',`(()=>{const m=document.querySelector('.rv-terminal-status span:last-child')?.textContent.match(/^(\\d+)\\s*×\\s*(\\d+)$/);return !!m&&(Number(m[1])!==${initialSize[0]}||Number(m[2])!==${initialSize[1]})&&Number(m[1])>=25&&Number(m[2])>=4})()`);
    const resized = await fitSize();
    await sleep(700);
    // Verify the shell sees the new dimensions, not only the renderer label.
    await paste("[Console]::WriteLine(('RV_SZ_'+ 'NEW:')+[Console]::WindowWidth+'x'+[Console]::WindowHeight)"); await enter();
    await wait('Native console dimensions match fit',lineSeen('RV_SZ_NEW:'+resized[0]+'x'+resized[1]));
    assert.equal(await getId(),first,'Resize replaced the shell session');
    console.log('PASS: xterm fit and native PowerShell console dimensions match after resize');
  } finally {
    await main.evaluate(`(()=>{const e=document.querySelector('.rv-terminal-content');const old=${JSON.stringify(oldStyle)};if(old===null)e.removeAttribute('style');else e.setAttribute('style',old);return true})()`);
  }
  await wait('Original terminal size restored',`document.querySelector('.rv-terminal-status span:last-child')?.textContent===${JSON.stringify(initialSize[0]+' × '+initialSize[1])}`);
  await sleep(700);
  await paste("[Console]::WriteLine(('RV_SZ_'+ 'BACK:')+[Console]::WindowWidth+'x'+[Console]::WindowHeight)"); await enter();
  await wait('Native dimensions restored',lineSeen('RV_SZ_BACK:'+initialSize[0]+'x'+initialSize[1]));
  assert.equal(await getId(),first,'Restore replaced the shell session');
  console.log('PASS: Terminal resize restoration and same-session command execution');

  await main.evaluate(`(()=>{const t=document.querySelector('.rv-terminal-host textarea');const d=new DataTransfer();d.setData('text/plain','blocked\\r\\ncommand');const e=new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true});t.dispatchEvent(e);return e.defaultPrevented})()`).then(v=>assert.equal(v,true));
  await wait('Multiline paste rejected',`document.querySelector('.rv-terminal-status [role=status]')?.textContent.includes('Paste blocked')`);
  console.log('PASS: Multiline paste blocked');
  await endSessions(); await wait('Terminal collapsed',collapsed); await closed(first);
  await openDefaultAndCloseServer('Terminal reopened');
  const second=await getId(); assert.notEqual(second,first);
  assert.ok(await encodingProbe('REOPEN'), 'Reopened session encoding is not UTF-8');
  await paste("[Console]::WriteLine(('RV_RE_'+'OPEN:')+(-join ([char[]](6016,6017,6018)))+':OK')"); await enter();
  await wait('Reopened Khmer output',lineSeen('RV_RE_OPEN:កខគ:OK'));
  console.log('PASS: Reopened session retains automatic UTF-8 and Khmer output');
  assert.equal(await main.evaluate(`document.querySelectorAll('.rv-terminal-host .xterm').length`),1,'Duplicate terminal renderer');
  // Exercise a normal shell exit through xterm, then verify registry cleanup.
  await paste("[Console]::WriteLine(('RV_EXIT_'+'NORMAL_READY'))"); await enter();
  await wait('Normal exit fixture ready',lineSeen('RV_EXIT_NORMAL_READY'));
  await paste('exit 0'); await enter();
  await wait('Shell exit reported and session released',`document.querySelector('.rv-terminal-status [role=status]')?.textContent==='Shell exited' && document.querySelector('.rv-terminal-status')?.dataset.sessionId===''`,30000);
  await closed(second);
  console.log('PASS: Normal shell exit through xterm reports Shell exited and releases native session');
  await endSessions(); await wait('Exited terminal collapsed',collapsed);
  await openDefaultAndCloseServer('New shell after normal exit');
  const third=await getId(); assert.match(third,/^terminal-\d+$/);
  assert.notEqual(third,first); assert.notEqual(third,second);
  await closed(second);
  assert.ok(await encodingProbe('AFTER_EXIT'), 'New session encoding is not UTF-8');
  await paste("[Console]::WriteLine(('RV_EXIT_'+'RECOVERED'))"); await enter();
  await wait('New shell executes command',lineSeen('RV_EXIT_RECOVERED'));
  assert.equal(await getId(),third,'Unexpected session change');
  assert.equal(await main.evaluate(`document.querySelectorAll('.rv-terminal-host .xterm').length`),1,'Duplicate renderer after exit');
  console.log('PASS: Reopen after normal shell exit creates a fresh UTF-8 session and executes commands');
  // Read the actual fixture PID from shell output, never from a process-name lookup.
  async function shellPid(label) {
    const prefix = 'RV_PID_' + label + ':';
    await paste("[Console]::WriteLine(('RV_PID_'+'"+label+":')+$PID)"); await enter();
    const pattern = '^' + prefix + '[0-9]+$';
    await wait('Shell PID '+label, `Array.from(document.querySelectorAll('.rv-terminal-host .xterm-rows > div'),e=>e.textContent.trim()).some(s=>new RegExp(${JSON.stringify(pattern)}).test(s))`);
    const pid = Number((await rows()).find(s=>new RegExp(pattern).test(s)).slice(prefix.length));
    assert.ok(Number.isSafeInteger(pid) && pid > 0 && pid !== process.pid, 'Invalid fixture PID');
    return pid;
  }
  async function reaped(pid) {
    const end = Date.now()+10000;
    while (Date.now()<end) {
      try { process.kill(pid, 0); }
      catch (e) { if (e.code === 'ESRCH') return; throw e; }
      await sleep(100);
    }
    throw Error('Fixture shell PID still exists: '+pid);
  }
  async function staleRejected(id) {
    // No input is sent to the live session: use only an already-released ID.
    const results = await main.evaluate(`(async()=>{const id=${JSON.stringify(id)};const results=[];for(const [cmd,args] of [['terminal_write',{sessionId:id,bytes:[65]}],['terminal_resize',{sessionId:id,rows:24,cols:80}],['terminal_close',{sessionId:id}]]){let result='';for(let i=0;i<50;i++){try{await window.__TAURI_INTERNALS__.invoke(cmd,args);result='unexpected success';break}catch(e){result=String(e);if(!/busy or unavailable/.test(result))break;await new Promise(r=>setTimeout(r,40))}}results.push(result)}return results})()`);
    for (const result of results) assert.match(result,/Unknown terminal session/,'Stale ID was not rejected');
  }
  const killedPid = await shellPid('FORCED');
  // Only the test shell terminates itself. Do not kill by process name or kill other shells.
  await paste('Stop-Process -Id $PID -Force'); await enter();
  await wait('Unexpected shell exit and release',`document.querySelector('.rv-terminal-status [role=status]')?.textContent==='Shell exited' && document.querySelector('.rv-terminal-status')?.dataset.sessionId===''`,30000);
  await closed(third); await reaped(killedPid);
  console.log('PASS: Forced fixture shell termination detected, session released and PID reaped');
  await endSessions(); await wait('Unexpectedly exited terminal collapsed',collapsed);
  await openDefaultAndCloseServer('New shell after unexpected exit');
  const fourth=await getId(); assert.match(fourth,/^terminal-\d+$/);
  const seen=new Set([first,second,third]); assert.ok(!seen.has(fourth)); seen.add(fourth);
  await staleRejected(third);
  assert.ok(await encodingProbe('AFTER_FORCED_EXIT'),'Recovered shell encoding is not UTF-8');
  await paste("[Console]::WriteLine(('RV_FORCED_'+'RECOVERED'))"); await enter();
  await wait('Recovered shell output',lineSeen('RV_FORCED_RECOVERED'));
  assert.equal(await getId(),fourth);
  console.log('PASS: Unexpected exit recovery, UTF-8, and stale write/resize/close rejection');
  const fourthPid=await shellPid('RECOVERED');
  await endSessions(); await wait('Recovered terminal collapsed',collapsed); await closed(fourth); await reaped(fourthPid);
  for(let i=1;i<=3;i++) {
    await openDefaultAndCloseServer('Cycle '+i+' shell ready');
    const id=await getId(); assert.match(id,/^terminal-\d+$/); assert.ok(!seen.has(id),'Reused session ID'); seen.add(id);
    assert.equal(await main.evaluate(`document.querySelectorAll('.rv-terminal-host .xterm').length`),1,'Duplicate renderer');
    const pid=await shellPid('CYCLE_'+i);
    await endSessions(); await wait('Cycle '+i+' collapsed',collapsed); await closed(id); await reaped(pid);
    console.log('PASS: Terminal cycle '+i+' closed, stale session rejected and fixture PID reaped');
  }
  console.log('PASS: Three repeated UI session cycles without duplicate renderer or retained fixture shell PID');
  console.log('PASS: Explicit End and reopen without duplicate renderer; native sessions closed');
}
