import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

export async function terminalRendererCheck(main) {
  const button = '.rv-terminal-bar button';
  const click = () => main.evaluate(`(()=>{const b=document.querySelector('${button}');if(!b)throw Error('Terminal toggle missing');b.click();return true})()`);
  async function wait(label, expression, ms=25000) {
    const end = Date.now()+ms;
    while(Date.now()<end) { if(await main.evaluate(expression)) return; await sleep(150); }
    const status=await main.evaluate(`document.querySelector('.rv-terminal-status')?.textContent ?? ''`);
    throw Error(label+' timed out: '+status);
  }
  const collapsed = `document.querySelector('${button}')?.getAttribute('aria-expanded')==='false'&&!document.querySelector('.rv-terminal-host')`;
  const rendered = `(()=>{const h=document.querySelector('.rv-terminal-host');const s=document.querySelector('.rv-terminal-status span:last-child');const rows=h?.querySelector('.xterm-rows');const m=s?.textContent.match(/^(\\d+)\\s*×\\s*(\\d+)$/);return !!(h&&h.clientWidth>0&&h.clientHeight>0&&/PS[^>]*>/.test(rows?.textContent||'')&&document.querySelector('.rv-terminal-status [role=status]')?.textContent==='Connected'&&m&&Number(m[1])>0&&Number(m[2])>0)})()`;
  const getId=()=>main.evaluate(`document.querySelector('.rv-terminal-status')?.dataset.sessionId`);
  async function closed(id) {
    await wait('Native session closed',`(async()=>{try{await window.__TAURI_INTERNALS__.invoke('terminal_status',{sessionId:${JSON.stringify(id)}});return false}catch(e){return /Unknown terminal session/.test(String(e))}})()`);
  }
  assert.equal(await main.evaluate(collapsed),true,'Terminal must start collapsed');
  assert.equal(await main.evaluate(`performance.getEntriesByType('resource').some(e=>new URL(e.name).pathname.endsWith('/src/TerminalRenderer.tsx'))`),false,'Renderer loaded before opening');
  await click(); await wait('Real PowerShell prompt and fit',rendered);
  const first=await getId(); assert.match(first,/^terminal-\d+$/);
  assert.equal(await main.evaluate(`performance.getEntriesByType('resource').some(e=>new URL(e.name).pathname.endsWith('/src/TerminalRenderer.tsx'))`),true,'Lazy renderer request missing');
  console.log('PASS: Terminal lazy load, real PowerShell prompt, xterm cursor response and fitted dimensions');
  const command="[Console]::WriteLine(('RV_UI_' + 'ROUNDTRIP_OK'))";
  // Exercise the actual xterm paste path and key handler, not direct IPC input.
  await main.evaluate(`(()=>{const t=document.querySelector('.rv-terminal-host textarea');if(!t)throw Error('xterm input missing');t.focus();const d=new DataTransfer();d.setData('text/plain',${JSON.stringify(command)});t.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}));return true})()`);
  await main.evaluate(`(()=>{const t=document.querySelector('.rv-terminal-host textarea');const e=new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true});Object.defineProperty(e,'keyCode',{get:()=>13});Object.defineProperty(e,'which',{get:()=>13});t.dispatchEvent(e);return true})()`);
  await wait('Renderer command output',`document.querySelector('.rv-terminal-host .xterm-rows')?.textContent.includes('RV_UI_ROUNDTRIP_OK')`);
  console.log('PASS: xterm paste and Enter reach native shell; actual command output rendered');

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

  await main.evaluate(`(()=>{const t=document.querySelector('.rv-terminal-host textarea');const d=new DataTransfer();d.setData('text/plain','blocked\\r\\ncommand');const e=new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true});t.dispatchEvent(e);return e.defaultPrevented})()`).then(v=>assert.equal(v,true));
  await wait('Multiline paste rejected',`document.querySelector('.rv-terminal-status [role=status]')?.textContent.includes('Paste blocked')`);
  console.log('PASS: Multiline paste blocked');
  await click(); await wait('Terminal collapsed',collapsed); await closed(first);
  await click(); await wait('Terminal reopened',rendered);
  const second=await getId(); assert.notEqual(second,first);
  assert.equal(await main.evaluate(`document.querySelectorAll('.rv-terminal-host .xterm').length`),1,'Duplicate terminal renderer');
  await click(); await wait('Terminal closed after test',collapsed); await closed(second);
  console.log('PASS: Terminal hide and reopen without duplicate renderer; native sessions closed');
}
