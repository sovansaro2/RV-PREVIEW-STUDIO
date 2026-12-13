import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { instrument } from './performance-baseline.mjs';
assert.equal(process.platform,'win32','Windows-only benchmark');
const target=resolve('scripts/.performance-'+randomUUID()+'.mjs');
const source=instrument(readFileSync('scripts/runtime.test.mjs','utf8'));
writeFileSync(target,source,{flag:'wx'});
try{
  const syntax=spawnSync(process.execPath,['--check',target],{stdio:'inherit'});assert.equal(syntax.status,0,'Instrumented syntax check failed');
  const run=spawnSync(process.execPath,[target],{stdio:'inherit'});assert.equal(run.status,0,run.error?.message||'Performance/runtime check failed');
}finally{unlinkSync(target);}
