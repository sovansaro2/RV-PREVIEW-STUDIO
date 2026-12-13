import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

export async function visualCheck(main) {
  const base=join(homedir(),'Project-Backups','RV-Visual-Reports');
  mkdirSync(base,{recursive:true});
  const dir=mkdtempSync(join(base,'Phase04.6.4-'));
  const report=[];
  try {
    for(const [width,height] of [[1280,800],[900,650],[760,520]]) {
      await main.command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
      for(const mode of ['Mobile','Tablet','Desktop','Split']) {
        await main.evaluate(`(()=>{const b=[...document.querySelectorAll('nav button')].find(b=>b.textContent.trim()===${JSON.stringify(mode)});if(!b||b.disabled)throw Error('Mode unavailable');b.click();return true})()`);
        await sleep(350);
        const state=await main.evaluate(`(()=>{const app=document.querySelector('.app');const ws=document.querySelector('.workspace');const box=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom}};return {width:innerWidth,height:innerHeight,overflow:app.scrollWidth-app.clientWidth,workspace:box(ws),controls:[...document.querySelectorAll('.brand button,.address input,.address button,nav button,nav select')].map(e=>({name:e.getAttribute('aria-label')||e.textContent.trim(),...box(e)})),previews:[...ws.querySelectorAll('.preview')].map(e=>({panel:box(e),device:box(e.querySelector('.device-wrap'))}))}})()`);
        const entry={mode,width,height,state};report.push(entry);
        const shot=await main.command('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,fromSurface:true});
        const png=Buffer.from(shot.data,'base64');assert(png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));writeFileSync(join(dir,`${width}x${height}-${mode}.png`),png);
        assert.equal(state.width,width);assert.equal(state.height,height);
        assert(state.overflow<=2,`Horizontal overflow: ${width} ${mode}`);
        assert(state.workspace.h>=178&&state.workspace.w>0,`Workspace collapsed: ${width} ${mode}`);
        for(const c of state.controls)assert(c.w>0&&c.h>0&&c.x>=-1&&c.right<=width+1&&c.y>=-1&&c.bottom<=height+1,`Control clipped: ${c.name} at ${width} ${mode}`);
        assert.equal(state.previews.length,mode==='Split'?2:1);
        for(const {panel,device} of state.previews)assert(device.w>0&&device.h>0&&device.x>=panel.x-2&&device.right<=panel.right+2&&device.y>=panel.y-2&&device.bottom<=panel.bottom+2,`Preview clipped: ${width} ${mode}`);
        entry.pass=true;
      }
      console.log(`PASS: Responsive UI ${width}x${height}, four modes`);
    }
  } finally {
    writeFileSync(join(dir,'report.json'),JSON.stringify({method:'WebView2 CDP emulated CSS viewport, not native window resizing',results:report},null,2));
    console.log('Visual report: '+dir);
    await main.command('Emulation.clearDeviceMetricsOverride');
    await main.evaluate(`document.querySelector('nav button').click();true`);
  }
}
