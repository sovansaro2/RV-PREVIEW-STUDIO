import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
const read=p=>readFileSync(p,'utf8').replace(/^\uFEFF/,'');
const json=p=>JSON.parse(read(p));
const dir='src-tauri/capabilities';
assert.deepEqual(readdirSync(dir).sort(),['default.json'],'Unexpected capability files');
const cap=json(`${dir}/default.json`);
assert.deepEqual(cap.windows,['main']);
assert.ok(!cap.remote && !cap.webviews && cap.local!==false,'Unexpected capability scope');
assert.deepEqual([...cap.permissions].sort(),['core:default','dialog:allow-open','dialog:allow-save'].sort());
const cfg=json('src-tauri/tauri.conf.json');
assert.equal(cfg.build.devUrl,'http://127.0.0.1:1420');
assert.equal(cfg.app.security.csp,"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-src http: https:; connect-src 'self' ws://127.0.0.1:1420");
assert.ok(!cfg.app.security.dangerousDisableAssetCspModification);
console.log('PASS: Main-only capability configuration and expected CSP');
const server=read('src-tauri/src/dev_server.rs');
for(const command of ['start_dev_server','stop_dev_server','dev_server_status']) {
  assert.match(server,new RegExp(`pub (?:async )?fn ${command}\\([^\\n]*window: tauri::WebviewWindow[^\\n]*\\{\\s*require_main\\(window.label\\(\\)\\)\\?;`),command);
}
assert.match(server,/\.args\(\["--host", "127\.0\.0\.1",/);
assert.match(server,/Command::new\("node"\)/);
assert.match(read('src/main.tsx'),/window\.confirm\('Start Vite in this trusted project\?/);
console.log('PASS: Server command guards, loopback host and trust confirmation (source checks)');
console.log('NOTE: Static checks are not penetration tests; remote IPC and process exit require separate runtime verification.');
