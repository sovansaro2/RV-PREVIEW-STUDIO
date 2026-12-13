import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

export async function terminalRendererCheck(main) {
  const button = '.rv-terminal-bar button';
  const click = () => main.evaluate(`(()=>{const b=document.querySelector('${button}');if(!b)throw Error('Terminal toggle missing');b.click();return true})()`);
  async function wait(label, expression) {
    const end = Date.now()+15000;
    while(Date.now()<end) { if(await main.evaluate(expression)) return; await sleep(150); }
    throw Error(label+' timed out');
  }
  const collapsed = `document.querySelector('${button}')?.getAttribute('aria-expanded')==='false'&&!document.querySelector('.rv-terminal-host')`;
  const rendered = `(()=>{const h=document.querySelector('.rv-terminal-host');const s=document.querySelector('.rv-terminal-status span');const rows=h?.querySelector('.xterm-rows');const m=s?.textContent.match(/^(\\d+)\\s*×\\s*(\\d+)$/);return !!(h&&h.clientWidth>0&&h.clientHeight>0&&rows?.textContent.includes('RV Terminal')&&rows.textContent.includes('Renderer preview - shell not connected.')&&m&&Number(m[1])>0&&Number(m[2])>0)})()`;
  assert.equal(await main.evaluate(collapsed),true,'Terminal must start collapsed');
  assert.equal(await main.evaluate(`performance.getEntriesByType('resource').some(e=>new URL(e.name).pathname.endsWith('/src/TerminalRenderer.tsx'))`),false,'Renderer loaded before opening');
  await click(); await wait('Terminal renderer and fit',rendered);
  assert.equal(await main.evaluate(`performance.getEntriesByType('resource').some(e=>new URL(e.name).pathname.endsWith('/src/TerminalRenderer.tsx'))`),true,'Lazy renderer request missing');
  console.log('PASS: Terminal lazy load, renderer text and positive fitted dimensions');
  await click(); await wait('Terminal collapsed',collapsed);
  await click(); await wait('Terminal reopened',rendered);
  assert.equal(await main.evaluate(`document.querySelectorAll('.rv-terminal-host .xterm').length`),1,'Duplicate terminal renderer');
  await click(); await wait('Terminal closed after test',collapsed);
  console.log('PASS: Terminal hide and reopen without duplicate renderer');
}
