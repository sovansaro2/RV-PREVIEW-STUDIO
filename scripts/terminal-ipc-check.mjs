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
    // Two independently running shells; interleave reads and writes without assuming concurrent IPC never reports busy.
    const peers=[{id,stream:Buffer.alloc(0),scan:0,replies:0},{id:secondId,stream:Buffer.alloc(0),scan:0,replies:0}];
    const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const send=async(p,text)=>{
      const r=await call('terminal_write',{sessionId:p.id,bytes:Array.from(Buffer.from(text,'utf8'))});
      assert.equal(r.kind,'allowed',JSON.stringify(r));
    };
    const dsr=Buffer.from('\x1b[6n');
    async function pump(p) {
      const r=await call('terminal_read',{sessionId:p.id});
      assert.equal(r.kind,'allowed',JSON.stringify(r));
      assert.equal(r.value.dropped,0); assert.equal(r.value.error,null); assert.equal(r.value.eof,false);
      p.stream=Buffer.concat([p.stream,Buffer.from(r.value.bytes)]);
      assert(p.stream.length<=262144,'Isolation test stream exceeded limit');
      let pos;
      while((pos=p.stream.indexOf(dsr,p.scan))!==-1) {
        p.scan=pos+dsr.length; assert(++p.replies<=64,'Excessive DSR requests');
        await send(p,'\x1b[1;1R');
      }
      p.scan=Math.max(p.scan,p.stream.length-dsr.length+1);
    }
    async function until(label, predicate, active=peers, timeout=25000) {
      const end=Date.now()+timeout;
      while(Date.now()<end) {
        for(const p of active) await pump(p);
        if(predicate()) return;
        await delay(50);
      }
      assert.fail(`${label}: ${JSON.stringify(active.map(p=>p.stream.toString('utf8').slice(-1500)))}`);
    }
    const [a,b]=peers;
    const has=(p,marker)=>p.stream.includes(Buffer.from(marker));
    const readyAt=Date.now()+3000;
    await until('Both startup streams',()=>Date.now()>=readyAt && peers.every(p=>p.stream.length>0));
    await send(a,"[Console]::WriteLine(('RV_ISO_'+'A_READY'))\r");
    await send(b,"[Console]::WriteLine(('RV_ISO_'+'B_READY'))\r");
    await until('Independent command output',()=>has(a,'RV_ISO_A_READY')&&has(b,'RV_ISO_B_READY'));
    assert(!has(a,'RV_ISO_B_READY')); assert(!has(b,'RV_ISO_A_READY'));
    console.log('PASS: Independent two-session input and output streams');
    // Keep A busy while B runs commands, then interrupt A without touching B.
    await send(a,"[Console]::WriteLine(('RV_ISO_'+'A_SLEEP')); Start-Sleep -Seconds 60; [Console]::WriteLine(('RV_ISO_'+'A_FINISHED'))\r");
    await until('A foreground command started',()=>has(a,'RV_ISO_A_SLEEP'));
    await delay(300);
    await send(b,"[Console]::WriteLine(('RV_ISO_'+'B_WHILE_A'))\r");
    await until('B executes while A sleeps',()=>has(b,'RV_ISO_B_WHILE_A'));
    assert(!has(a,'RV_ISO_A_FINISHED')); assert(!has(a,'RV_ISO_B_WHILE_A'));
    await send(a,'\x03');
    await delay(500);
    await send(a,"[Console]::WriteLine(('RV_ISO_'+'A_RECOVERED'))\r");
    await send(b,"[Console]::WriteLine(('RV_ISO_'+'B_UNINTERRUPTED'))\r");
    await until('Interrupt isolation',()=>has(a,'RV_ISO_A_RECOVERED')&&has(b,'RV_ISO_B_UNINTERRUPTED'));
    assert(!has(a,'RV_ISO_A_FINISHED')); assert(!has(b,'RV_ISO_A_RECOVERED')); assert(!has(a,'RV_ISO_B_UNINTERRUPTED'));
    console.log('PASS: Concurrent shell execution and Ctrl+C isolation');
    assert.equal((await call('terminal_resize',{sessionId:a.id,rows:26,cols:90})).kind,'allowed');
    assert.equal((await call('terminal_resize',{sessionId:b.id,rows:32,cols:105})).kind,'allowed');
    await delay(500);
    for(const p of peers) await send(p,"[Console]::WriteLine(('RV_ISO_'+'SIZE:')+[Console]::WindowWidth+'x'+[Console]::WindowHeight)\r");
    await until('Independent native dimensions',()=>has(a,'RV_ISO_SIZE:90x26')&&has(b,'RV_ISO_SIZE:105x32'));
    assert(!has(a,'RV_ISO_SIZE:105x32')); assert(!has(b,'RV_ISO_SIZE:90x26'));
    console.log('PASS: Independent native console resize');
    // Simultaneous read-only IPC requests may legitimately receive explicit busy responses.
    let busyCount=0;
    for(let i=0;i<10;i++) {
      const results=await main.evaluate(`(async()=>Promise.all(${JSON.stringify(peers.map(p=>p.id))}.map(async sessionId=>{try{return {kind:'allowed',value:(await window.__TAURI_INTERNALS__.invoke('terminal_status',{sessionId}))??null}}catch(e){return {kind:'rejected',reason:String(e)}}})))()`);
      assert.equal(results.length,2);
      for(let j=0;j<2;j++) {
        if(results[j].kind==='rejected') {
          assert.match(results[j].reason,/Terminal session busy or unavailable/); busyCount++;
          assert.deepEqual(await call('terminal_status',{sessionId:peers[j].id}),{kind:'allowed',value:null});
        } else assert.deepEqual(results[j],{kind:'allowed',value:null});
      }
    }
    console.log(`PASS: Concurrent status IPC with explicit busy handling (${busyCount}/20 busy responses)`);
    assert.equal((await call('terminal_resize',{sessionId:secondId,rows:35,cols:110})).kind,'allowed');
    assert.deepEqual(await call('terminal_status',{sessionId:id}),{kind:'allowed',value:null});
    assert.equal((await call('terminal_close',{sessionId:secondId})).kind,'allowed');
    await reject('terminal_status',{sessionId:secondId},/Unknown terminal session/);
    secondId=undefined;
    await send(a,"[Console]::WriteLine(('RV_ISO_'+'A_AFTER_CLOSE'))\r");
    await until('A survives B close',()=>has(a,'RV_ISO_A_AFTER_CLOSE'),[a]);
    console.log('PASS: Closing one session preserves command execution in the other');
    assert.deepEqual(await call('terminal_status',{sessionId:id}),{kind:'allowed',value:null});
    const replacement=await call('terminal_create',{rows:24,cols:80});
    assert.equal(replacement.kind,'allowed',JSON.stringify(replacement));
    secondId=replacement.value;
    assert.notEqual(secondId,id);
    assert.notEqual(secondId,extra.value);
    assert.equal((await call('terminal_close',{sessionId:secondId})).kind,'allowed');
    secondId=undefined;
    console.log('PASS: Two native sessions, capacity limit, independent close and slot reuse');
    assert.equal((await call('terminal_close',{sessionId:id})).kind,'allowed');
    id=undefined;
    const fresh=await call('terminal_create',{rows:24,cols:80});
    assert.equal(fresh.kind,'allowed',JSON.stringify(fresh));
    id=fresh.value;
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
