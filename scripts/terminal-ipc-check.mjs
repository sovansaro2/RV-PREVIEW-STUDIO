import assert from 'node:assert/strict';
export async function terminalIpcCheck(main, restricted) {
  async function probe(client, args) {
    return client.evaluate(`(async()=>{const bridge=window.__TAURI_INTERNALS__;if(typeof bridge?.invoke!=='function')return {kind:'unavailable'};try{return {kind:'allowed',value:await bridge.invoke('terminal_ipc_probe',${JSON.stringify(args)})}}catch(e){return {kind:'rejected',reason:String(e)}}})()`);
  }
  assert.deepEqual(await probe(main,{rows:24,cols:80}),{kind:'allowed',value:true});
  for (const args of [{rows:0,cols:80},{rows:24,cols:501}]) {
    const result=await probe(main,args);
    assert.equal(result.kind,'rejected');
    assert.match(result.reason,/Terminal dimensions must be between 1 and 500/);
  }
  const remote=await probe(restricted,{rows:24,cols:80});
  assert(['rejected','unavailable'].includes(remote?.kind),'Remote terminal IPC unexpectedly allowed');
  console.log('PASS: Terminal IPC authorized main, invalid dimensions rejected, remote preview blocked');
}
