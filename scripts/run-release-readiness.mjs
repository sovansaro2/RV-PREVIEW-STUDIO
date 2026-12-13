import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,statSync,mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
assert.equal(process.platform,'win32');
const root=join(homedir(),'Project-Backups','RV-Release-Reports');
mkdirSync(root,{recursive:true});
const dir=mkdtempSync(join(root,'Phase05.5.4-'));
const report={phase:'05.5.4',baseline:'a629138209ec566dfe2613643c89aaa079daef8b',createdAt:new Date().toISOString(),status:'failed',checks:[],review:[],pending:['Production installer build and install/uninstall smoke test','Production runtime and performance','Signing and distribution','macOS verification','Force quit and crash cleanup','Full security penetration test']};
const read=p=>readFileSync(p,'utf8').replace(/^\uFEFF/,'');
const json=p=>JSON.parse(read(p));
function run(name,exe,args,required=[],strict=true){
 const r=spawnSync(exe,args,{encoding:'utf8',maxBuffer:32*1024*1024,timeout:300000});
 const out=(r.stdout||'')+'\n'+(r.stderr||'');
 writeFileSync(join(dir,name+'.log'),out);process.stdout.write(out);
 const missing=required.filter(x=>!out.includes(x));
 report.checks.push({name,exitCode:r.status,missing,error:r.error?.message??null});
 if(strict){assert.equal(r.status,0,r.error?.message||name+' failed');assert.deepEqual(missing,[],name+' missing checks');}
 return r;
}
try{
 const pkg=json('package.json'),cfg=json('src-tauri/tauri.conf.json'),cargo=read('src-tauri/Cargo.toml');
 assert.equal(pkg.name,'rv-preview-studio');assert.equal(pkg.version,'1.0.0');assert.equal(pkg.private,true);
 assert.equal(cfg.version,pkg.version);assert.equal(cfg.identifier,'com.rv.previewstudio');assert.equal(cfg.productName,'RV Preview Studio');
 assert.match(cargo,/\[package\][\s\S]*?^version\s*=\s*"1\.0\.0"/m);
 assert.equal(cfg.bundle.active,true);assert.ok(cfg.bundle.targets==='all'||(Array.isArray(cfg.bundle.targets)&&cfg.bundle.targets.includes('nsis'))||cfg.bundle.targets==='nsis');
 assert.equal(cfg.build.frontendDist,'../dist');assert.equal(cfg.build.beforeBuildCommand,'npm run build');
 assert.ok(cfg.bundle.icon.some(p=>p.endsWith('.ico')));
 for(const p of cfg.bundle.icon){assert.ok(statSync(join('src-tauri',p)).size>0,p);}
 const lock=json('package-lock.json');assert.equal(lock.version,pkg.version);assert.ok(statSync('src-tauri/Cargo.lock').size>0);
 report.metadata={name:cfg.productName,version:cfg.version,identifier:cfg.identifier,targets:cfg.bundle.targets,icons:cfg.bundle.icon};
 console.log('PASS: Version, application metadata, lockfiles and installer configuration (static)');
 run('security',process.execPath,['scripts/security-audit.mjs'],['PASS: Main-only capability configuration','PASS: Server command guards']);
 run('functional',process.execPath,['scripts/run-functional-final.mjs'],['PHASE 05.5.1 FUNCTIONAL REGRESSION PASSED']);
 run('relaunch',process.execPath,['scripts/run-relaunch.mjs'],['PHASE 05.5.2 RELAUNCH TESTS PASSED']);
 // Invoke npm via its JS entrypoint: no PowerShell execution-policy dependency.
 const npmPath=join(resolve(process.execPath,'..'),'node_modules','npm','bin','npm-cli.js');
 for(const [name,args] of [['npm-production',['--omit=dev']],['npm-all',[]]]){
  const r=run(name,process.execPath,[npmPath,'audit','--json',...args],[],false);
  try{
   const audit=JSON.parse(r.stdout);const counts=audit.metadata?.vulnerabilities;
   assert.ok(!audit.error&&counts&&Number.isInteger(counts.total));
   report[name]=counts;console.log('AUDIT '+name+': '+JSON.stringify(counts));
   if(counts.total>0)report.review.push(name+': '+counts.total+' reported vulnerabilities; review advisory details before release');
   if(r.status!==0&&counts.total===0)report.review.push(name+': nonzero audit exit');
  }catch{report.review.push(name+': audit unavailable or invalid response; see log');}
 }
 const auditTool=run('cargo-audit-version','cargo',['audit','--version'],[],false);
 if(auditTool.status===0){
  const r=run('cargo-audit','cargo',['audit','--file','src-tauri/Cargo.lock'],[],false);
  if(r.status!==0)report.review.push('Rust dependency audit reported findings or failed; see cargo-audit.log');
 }else report.review.push('cargo-audit unavailable; Rust advisory audit remains pending');
 report.status=report.review.length?'review-required':'prebuild-checks-passed';
 console.log('PHASE 05.5.4 PREBUILD CHECKS COMPLETED');
 console.log('READINESS STATUS: '+report.status);
 for(const x of report.review)console.log('REVIEW: '+x);
 console.log('NOTE: No installer was built and no dependencies were changed.');
}finally{writeFileSync(join(dir,'report.json'),JSON.stringify(report,null,2));console.log('Release report: '+join(dir,'report.json'));}
