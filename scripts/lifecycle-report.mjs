import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {homedir,arch,release} from 'node:os';
export function lifecycleSave(results,startup){
 const base=join(homedir(),'Project-Backups','RV-Performance-Reports');mkdirSync(base,{recursive:true});
 const dir=mkdtempSync(join(base,'Phase05.2.3-'));
 const get=label=>results.find(r=>r.label===label);
 const before=get('before-close-three-previews'),after=get('after-close-all-previews');
 const delta={workingSetMiB:Math.round((after.workingSetMiB-before.workingSetMiB)*100)/100,privateMiB:Math.round((after.privateMiB-before.privateMiB)*100)/100,processCount:after.processCount-before.processCount};
 const report={phase:'05.2.3',baseline:'832f7ae427ee1a0b42fb2525b0cfa79f42044a18',platform:process.platform,architecture:arch(),osRelease:release(),node:process.version,createdAt:new Date().toISOString(),method:'Debug build; local fixture; CDP polling; app descendant process samples; working sets can double-count shared memory; detached processes excluded; one run; no RAM thresholds. Startup timings include harness overhead. Native close uses WM_CLOSE on test-owned windows only.',startup,deltaAfterClose:delta,results};
 writeFileSync(join(dir,'report.json'),JSON.stringify(report,null,2));
 console.log('LIFECYCLE DELTA after close: RAM '+delta.workingSetMiB+' MiB | private '+delta.privateMiB+' MiB | processes '+delta.processCount);
 console.log('Lifecycle report: '+join(dir,'report.json'));
}
