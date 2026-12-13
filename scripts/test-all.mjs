import { spawnSync } from 'node:child_process';
const win = process.platform === 'win32';
const steps = [
 ['Recent projects',process.execPath,['--test','scripts/recent.test.mjs']],
 ['Project folder',process.execPath,['--test','scripts/project.test.mjs']],
 ['Device viewport',process.execPath,['--test','scripts/devices.test.mjs']],
 ['Refresh messages',process.execPath,['--test','scripts/refresh.test.mjs']],
 ['Connection messages',process.execPath,['--test','scripts/connection.test.mjs']],
 ['URL normalization',process.execPath,['--test','scripts/url.test.mjs']],
 ['Frontend build', win ? 'npm.cmd' : 'npm', ['run','build']],
 ['Rust unit tests','cargo',['test','--manifest-path','src-tauri/Cargo.toml']],
 ['Native build','cargo',['build','--manifest-path','src-tauri/Cargo.toml']],
 ['Git whitespace check','git',['diff','--check']]
];
let failed = false;
for (const [label,cmd,args] of steps) {
 console.log(`\n=== ${label} ===`);
 const r = spawnSync(cmd,args,{stdio:'inherit',shell:win && cmd==='npm.cmd'});
 const ok = !r.error && r.status===0;
 console.log(`${ok?'PASS':'FAIL'}: ${label}`);
 failed ||= !ok;
 if(r.error) console.error(r.error.message);
}
console.log('\nNative window / page rendering / UI interaction: NOT TESTED by this script.');
console.log(failed?'TESTS FAILED':'ALL BUILD AND UNIT TESTS PASSED');
process.exitCode=failed?1:0;
