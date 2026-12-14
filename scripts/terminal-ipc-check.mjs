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
  async function invoke(client, command, args) {
    return client.evaluate(`(async()=>{const bridge=window.__TAURI_INTERNALS__;if(typeof bridge?.invoke!=='function')return {kind:'unavailable'};try{return {kind:'allowed',value:(await bridge.invoke(${JSON.stringify(command)},${JSON.stringify(args)}))??null}}catch(e){return {kind:'rejected',reason:String(e)}}})()`);
  }
  const call=(command,args)=>invoke(main,command,args);
  const reject=async(command,args,pattern)=>{const r=await call(command,args);assert.equal(r.kind,'rejected');assert.match(r.reason,pattern);};
  await reject('terminal_create',{rows:0,cols:80},/Terminal dimensions/);
  await reject('terminal_status',{sessionId:'missing'},/Unknown terminal session/);
  let id, secondId;
  try {
    const created=await call('terminal_create',{rows:24,cols:80});
    assert.equal(created.kind,'allowed',JSON.stringify(created));
    id=created.value;
    assert.match(id,/^terminal-\d+$/);
    assert.deepEqual(await call('terminal_status',{sessionId:id}),{kind:'allowed',value:null});
    const extra=await call('terminal_create',{rows:30,cols:100});
    assert.equal(extra.kind,'allowed',JSON.stringify(extra));
    secondId=extra.value;
    assert.match(secondId,/^terminal-\d+$/);
    assert.notEqual(secondId,id);
    assert.deepEqual(await call('terminal_status',{sessionId:secondId}),{kind:'allowed',value:null});
    await reject('terminal_create',{rows:24,cols:80},/session limit reached/);
    assert.equal((await call('terminal_resize',{sessionId:secondId,rows:35,cols:110})).kind,'allowed');
    assert.deepEqual(await call('terminal_status',{sessionId:id}),{kind:'allowed',value:null});
    assert.equal((await call('terminal_close',{sessionId:secondId})).kind,'allowed');
    await reject('terminal_status',{sessionId:secondId},/Unknown terminal session/);
    secondId=undefined;
    assert.deepEqual(await call('terminal_status',{sessionId:id}),{kind:'allowed',value:null});
    const replacement=await call('terminal_create',{rows:24,cols:80});
    assert.equal(replacement.kind,'allowed',JSON.stringify(replacement));
    secondId=replacement.value;
    assert.notEqual(secondId,id);
    assert.notEqual(secondId,extra.value);
    assert.equal((await call('terminal_close',{sessionId:secondId})).kind,'allowed');
    secondId=undefined;
    console.log('PASS: Two native sessions, capacity limit, independent close and slot reuse');
    await reject('terminal_resize',{sessionId:id,rows:501,cols:80},/Terminal dimensions/);
    await reject('terminal_close',{sessionId:'missing'},/Unknown terminal session/);
    assert.equal((await call('terminal_resize',{sessionId:id,rows:40,cols:120})).kind,'allowed');
    await reject('terminal_read',{sessionId:'missing'},/Unknown terminal session/);
    let bytes=[];
    const deadline=Date.now()+10000;
    while(Date.now()<deadline && !bytes.length) {
      const r=await call('terminal_read',{sessionId:id});
      assert.equal(r.kind,'allowed',JSON.stringify(r));
      assert(Array.isArray(r.value.bytes));
      assert(r.value.bytes.length<=16384);
      assert(r.value.bytes.every(b=>Number.isInteger(b)&&b>=0&&b<=255));
      assert.equal(r.value.dropped,0);
      assert.equal(r.value.error,null);
      bytes.push(...r.value.bytes);
      if(!bytes.length) await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert(bytes.length>0,'Expected native shell startup output');
    console.log('PASS: Terminal native startup output delivered as bounded raw bytes');
    // Check every registered lifecycle API against the remote preview while a real session exists.
    for(const [command,args] of [
      ['terminal_create',{rows:24,cols:80}],
      ['terminal_status',{sessionId:id}],
      ['terminal_resize',{sessionId:id,rows:24,cols:80}],
      ['terminal_read',{sessionId:id}],
      ['terminal_write',{sessionId:id,bytes:[13]}],
      ['terminal_close',{sessionId:id}]
    ]) {
      const remoteResult=await invoke(restricted,command,args);
      assert(['rejected','unavailable'].includes(remoteResult.kind),`Remote ${command} unexpectedly allowed`);
      if(remoteResult.kind==='rejected') assert(!/already exists|Unknown terminal session|Terminal dimensions|busy/.test(remoteResult.reason),`Remote ${command} reached session logic: ${remoteResult.reason}`);
    }
    await reject('terminal_write',{sessionId:'missing',bytes:[13]},/Unknown terminal session/);
    await reject('terminal_write',{sessionId:id,bytes:[]},/Terminal input must contain/);
    await reject('terminal_write',{sessionId:id,bytes:Array(4097).fill(65)},/Terminal input must contain/);
    const write=async data=>{
      const r=await call('terminal_write',{sessionId:id,bytes:Array.from(Buffer.from(data,'utf8'))});
      assert.equal(r.kind,'allowed',JSON.stringify(r));
    };
    // Test harness acts as a minimal emulator; production xterm must answer DSR itself.
    let stream=Buffer.from(bytes), scanned=0, replies=0, sent=false, found=false;
    const begin=Date.now(), marker=Buffer.from('RV_IPC_'+'ROUNDTRIP_OK');
    const query=Buffer.from('\x1b[6n');
    while(Date.now()-begin<25000) {
      let pos;
      while((pos=stream.indexOf(query,scanned))!==-1) {
        scanned=pos+query.length;
        assert(++replies<=32,'Excessive DSR requests');
        await write('\x1b[1;1R');
      }
      scanned=Math.max(scanned,stream.length-query.length+1);
      if(sent && stream.includes(marker)) {found=true;break;}
      if(!sent && Date.now()-begin>=3000) {
        // The complete marker is absent from echoed command text.
        await write("[Console]::WriteLine(('RV_IPC_' + 'ROUNDTRIP_OK'))\r");
        sent=true;
      }
      const r=await call('terminal_read',{sessionId:id});
      assert.equal(r.kind,'allowed',JSON.stringify(r));
      assert.equal(r.value.dropped,0);
      assert.equal(r.value.error,null);
      assert.equal(r.value.eof,false);
      stream=Buffer.concat([stream,Buffer.from(r.value.bytes)]);
      assert(stream.length<=262144,'Test output exceeded limit');
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    assert(found,`Native shell roundtrip timed out; DSR replies: ${replies}; output: ${JSON.stringify(stream.toString('utf8').slice(-1500))}`);
    console.log('PASS: Terminal input validation, ConPTY response and native IPC roundtrip');
    assert.deepEqual(await call('terminal_status',{sessionId:id}),{kind:'allowed',value:null});
    const closed=await call('terminal_close',{sessionId:id});
    assert.equal(closed.kind,'allowed',JSON.stringify(closed));
    assert(Number.isInteger(closed.value));
    await reject('terminal_status',{sessionId:id},/Unknown terminal session/);
    await reject('terminal_close',{sessionId:id},/Unknown terminal session/);
    const previous=id; id=undefined;
    const reopened=await call('terminal_create',{rows:24,cols:80});
    assert.equal(reopened.kind,'allowed',JSON.stringify(reopened));
    id=reopened.value;
    assert.notEqual(id,previous);
    await reject('terminal_close',{sessionId:previous},/Unknown terminal session/);
    assert.equal((await call('terminal_close',{sessionId:id})).kind,'allowed');
    id=undefined;
    console.log('PASS: Terminal session create/status/resize/close, stale IDs and remote IPC blocked');
  } finally {
    if(secondId) await call('terminal_close',{sessionId:secondId});
    if(id) await call('terminal_close',{sessionId:id});
  }

}
