import assert from 'node:assert/strict';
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
  await click(); await wait('Terminal collapsed',collapsed); await closed(first);
  await click(); await wait('Terminal reopened',rendered);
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
  await click(); await wait('Exited terminal collapsed',collapsed);
  await click(); await wait('New shell after normal exit',rendered);
  const third=await getId(); assert.match(third,/^terminal-\d+$/);
  assert.notEqual(third,first); assert.notEqual(third,second);
  await closed(second);
  assert.ok(await encodingProbe('AFTER_EXIT'), 'New session encoding is not UTF-8');
  await paste("[Console]::WriteLine(('RV_EXIT_'+'RECOVERED'))"); await enter();
  await wait('New shell executes command',lineSeen('RV_EXIT_RECOVERED'));
  assert.equal(await getId(),third,'Unexpected session change');
  assert.equal(await main.evaluate(`document.querySelectorAll('.rv-terminal-host .xterm').length`),1,'Duplicate renderer after exit');
  console.log('PASS: Reopen after normal shell exit creates a fresh UTF-8 session and executes commands');
  await click(); await wait('Terminal closed after test',collapsed); await closed(third);
  console.log('PASS: Terminal hide and reopen without duplicate renderer; native sessions closed');
}
