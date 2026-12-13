import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir, release, arch } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

const mib=n=>Math.round(n/1048576*100)/100;
const round=n=>Math.round(n*100)/100;
const sum=(rows,key)=>rows.reduce((n,p)=>n+p[key],0);
export function snapshot(pid){
  const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',resolve('scripts/performance-probe.ps1'),String(pid)],{encoding:'utf8',timeout:20000,windowsHide:true});
  assert.equal(r.status,0,[r.stdout,r.stderr,r.error?.message].filter(Boolean).join('\n'));
  const s=JSON.parse(r.stdout.trim());
  assert(Array.isArray(s.processes)&&s.processes.some(p=>p.pid===pid),'Incomplete process sample');
  return {...s,workingSetMiB:mib(sum(s.processes,'workingSet')),privateMiB:mib(sum(s.processes,'privateBytes'))};
}
export async function record(report,label,pid,elapsedMs=null){
  const first=snapshot(pid); await sleep(3000); const last=snapshot(pid);
  const old=new Map(first.processes.map(p=>[`${p.pid}:${p.start}`,p]));
  const same=last.processes.filter(p=>old.has(`${p.pid}:${p.start}`));
  const seconds=(last.timestamp-first.timestamp)/1000;
  assert(seconds>0&&last.logicalProcessors>0);
  const cpu=same.reduce((n,p)=>n+Math.max(0,p.cpuSeconds-old.get(`${p.pid}:${p.start}`).cpuSeconds),0);
  const stable=same.length===first.processes.length&&same.length===last.processes.length;
  const entry={label,elapsedMs:elapsedMs===null?null:round(elapsedMs),sampleSeconds:seconds,workingSetMiB:last.workingSetMiB,privateMiB:last.privateMiB,processCount:last.processes.length,cpuPercentOfMachine:stable?round(cpu/seconds/last.logicalProcessors*100):null,processSetStable:stable,first,last};
  report.push(entry);
  console.log(`PERF: ${label} | ${entry.elapsedMs??'n/a'} ms | RAM ${entry.workingSetMiB} MiB | private ${entry.privateMiB} MiB | CPU ${entry.cpuPercentOfMachine??'n/a (process churn)'}% | ${entry.processCount} processes`);
}
export function saveReport(results){
  const base=join(homedir(),'Project-Backups','RV-Performance-Reports'); mkdirSync(base,{recursive:true});
  const dir=mkdtempSync(join(base,'Phase05.2.1-'));
  const report={phase:'05.2.1',baseline:'146ec1549f60e5bff3b71c04ea98249ebe6cb484',platform:process.platform,architecture:arch(),osRelease:release(),node:process.version,createdAt:new Date().toISOString(),method:'Debug app, local fixture, CDP polling; cumulative app descendant process samples; summed working sets can double-count shared memory; detached processes and sibling test/Vite processes excluded; CPU normalized by logical processor count; one run, no performance thresholds.',results};
  writeFileSync(join(dir,'report.json'),JSON.stringify(report,null,2));console.log('Performance report: '+join(dir,'report.json'));
}
// Instrument a disposable copy, leaving verified runtime and dialog scripts unchanged.
export function instrument(source){
  function add(old,next){assert.equal(source.split(old).length,2,'Expected unique runtime anchor: '+old);source=source.replace(old,next);}
  add('  app=launch(exe,','  const perfStart=performance.now();\n  app=launch(exe,');
  add("  console.log('PASS: Automatic launch and main UI');","  console.log('PASS: Automatic launch and main UI');\n  await perfRecord(perfResults,'startup-main',app.pid,performance.now()-perfStart);");
  add("  await click('Mobile');await click('Native Preview');","  const mobileStart=performance.now();\n  await click('Mobile');await click('Native Preview');");
  add("await viewport(mobile,393,852);await policy('Mobile',true);","await viewport(mobile,393,852);const mobileElapsed=performance.now()-mobileStart;await policy('Mobile',true);await perfRecord(perfResults,'mobile-one-preview',app.pid,mobileElapsed);");
  add("  await click('Tablet');await click('Native Preview');","  const tabletStart=performance.now();\n  await click('Tablet');await click('Native Preview');");
  add("await viewport(tablet,820,1180);await policy('Tablet',true);","await viewport(tablet,820,1180);const tabletElapsed=performance.now()-tabletStart;await policy('Tablet',true);await perfRecord(perfResults,'tablet-plus-mobile',app.pid,tabletElapsed);");
  add("  await click('Split');await click('Native Split');","  const splitStart=performance.now();\n  await click('Split');await click('Native Split');");
  add("await viewport(desktop,1920,1080);await viewport(mobile,393,852);","await viewport(desktop,1920,1080);await viewport(mobile,393,852);const splitElapsed=performance.now()-splitStart;await perfRecord(perfResults,'split-plus-tablet-three-previews',app.pid,splitElapsed);");
  add("  await main.evaluate(`(()=>{const b=document.querySelector('button[title=\"Refresh all open previews\"]');","  const reloadStart=performance.now();\n  await main.evaluate(`(()=>{const b=document.querySelector('button[title=\"Refresh all open previews\"]');");
  add("  console.log('PASS: All three native pages actually reloaded');","  console.log('PASS: All three native pages actually reloaded');\n  await perfRecord(perfResults,'reload-three-previews',app.pid,performance.now()-reloadStart);");
  add("  console.log('ALL WINDOWS RUNTIME TESTS PASSED');","  perfSave(perfResults);\n  console.log('ALL WINDOWS RUNTIME TESTS PASSED');");
  return "import {record as perfRecord,saveReport as perfSave} from './performance-baseline.mjs';\nconst perfResults=[];\n"+source;
}
