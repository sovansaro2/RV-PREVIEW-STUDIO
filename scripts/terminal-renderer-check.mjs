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
