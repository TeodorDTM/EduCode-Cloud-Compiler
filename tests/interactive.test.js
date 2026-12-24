'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {fixture,until,mux,home}=require('./interactive-fixture.cjs');
const {SandboxError}=require('../shared/protocol');
const {setTimeout:delay}=require('node:timers/promises');
const text=w=>w.events.map(e=>e.data||'').join('');
const stop=(f,id,student=7)=>f.client.run(student,{op:'stopRun',id});
test('Stop from another tab keeps a control slot under global and per-student pressure',async()=>{
    for(const maxActive of [4,64]){
        const f=fixture({maxActive,streamMs:2000}),id=await f.reserve();
        const run=await f.watch(id);
        await run.wait('running');
        const streams=[];
        try {
            // The Run and its viewer occupy two slots. Each PTY and viewer
            // adds a pair. With clangd this is 3 global or 11 for one owner.
            if(maxActive===64)for(let i=0;i<4;i++){
                const shell=await f.watch(await f.reserve('terminal'),'terminal');
                await shell.wait('running');
            }
            const language=async()=>{
                const {stream}=await f.client.run(7,{op:'language',path:home});
                streams.push(stream);
            };
            await language();
            await assert.rejects(language(),{code:'BUSY'});
            await stop(f,id);
            assert.equal((await run.wait('killed')).reason,'STOP');
        } finally {
            for(const stream of streams)stream.destroy();
            await until(()=>!f.accept.health().pools.language.active);
            await f.client.run(7,{op:'forgetSessions'});
            await until(()=>!f.accept.health().sessions.active && !f.accept.health().runs.active);
        }
    }
});
test('start replay, takeover, ordered input, stop by ID from another tab and retained tail',async()=>{
    const f=fixture(),id=await f.reserve();
    const a=await f.watch(id);
    await a.wait('running');
    const job=f.jobs.at(-1);
    job.stream.push(mux('secret'));
    await until(()=>text(a));
    const b=await f.watch(id,'run',true,1);
    await b.wait('running');
    await a.wait('taken');
    assert.equal(text(b),'');
    for(const seq of [1,1,3,2])b.send({seq,data:String(seq)});
    await until(()=>f.inputs.includes('2'));
    assert.deepEqual(f.inputs.slice(-2),['1','2']);
    assert.equal(f.jobs.filter(j=>j.kind==='run').length,1);
    await stop(f,id,8);
    assert.equal(job.cleaned,0);
    await Promise.all([stop(f,id),stop(f,id)]);
    assert.equal((await b.wait('killed')).reason,'STOP');
    const c=await f.watch(id);
    await c.wait('killed');
    assert.equal(text(c),'secret');
    assert.equal(job.cleaned,1);
    assert.ok(f.audit.some(e=>e.event==='duplicate_start'));
    assert.ok(!JSON.stringify(f.audit).includes(id));
    assert.doesNotMatch(JSON.stringify(f.audit),/secret|main.py/);
});
test('disconnect covers queue and running worker, expiry consumes request forever',async()=>{
    const f=fixture({graceMs:45,retainMs:160}),id=await f.reserve(),other=await f.reserve();
    const a=await f.watch(id);
    await a.wait('running');
    const b=await f.watch(other);
    assert.equal((await b.wait('queued')).position,1);
    b.stream.destroy();
    await until(()=>f.accept.health().queued===0);
    a.stream.destroy();
    await until(()=>f.accept.health().runs.orphaned===1);
    await until(()=>f.accept.health().runs.expired===2);
    assert.equal((await (await f.watch(id,'run',false)).wait('killed')).reason,'DISCONNECTED');
    await delay(190);
    await (await f.watch(id)).wait('unknown');
    assert.equal(f.jobs.filter(j=>j.kind==='run').length,1);
});
test('finished offline, UTF-8 output and replay with rollover',async()=>{
    const f=fixture({tailBytes:6}),id=await f.reserve(),a=await f.watch(id);
    await a.wait('running');
    a.stream.destroy();
    const job=f.jobs.at(-1);
    job.code=7;
    job.stream.push(mux('erased'));
    for(const byte of Buffer.from('șapte'))job.stream.push(mux(Buffer.from([byte])));
    job.stream.push(null);
    await until(()=>job.cleaned);
    const b=await f.watch(id,'run',false);
    assert.equal((await b.wait('finished')).exitCode,7);
    assert.equal(text(b),'șapte');
    assert.equal(b.events.filter(e=>e.gap).length,1);
});
test('terminal survives replacement web client, rejects foreign owners and paths, reaps on idle',async()=>{
    const f=fixture({idleMs:250}),id=await f.reserve('terminal'),a=await f.watch(id,'terminal');
    await a.wait('running');
    const {stream}=f.jobs.at(-1);
    stream.push('first');
    await until(()=>text(a));
    a.stream.destroy();
    await until(()=>f.accept.health().sessions.detached===1);
    stream.push('second');
    for(const [owner,path] of [[8,home],[7,home+'/else']]) {
        const bad=await f.watch(id,'terminal',false,0,owner,path);
        await bad.wait('unknown');
        assert.equal(text(bad),'');
    }
    const b=await f.watch(id,'terminal',false,1);
    await until(()=>text(b));
    assert.equal(text(b),'second');
    b.send({cols:90,rows:30});
    b.send({seq:1,data:'\x03'});b.send({seq:1,data:'\x03'});
    await until(()=>f.sizes.length);
    assert.deepEqual(f.sizes,[[90,30]]);
    assert.equal((await b.wait('killed')).reason,'IDLE');
    assert.equal(f.inputs.filter(v=>v==='\x03').length,1);
    assert.equal(f.jobs.filter(j=>j.kind==='terminal').length,1);
    assert.equal(f.reaped.length,1);
    assert.equal(f.accept.health().sessions.expired,1);
});
test('verification denial precedes any replay',async()=>{
    const f=fixture(),id=await f.reserve(),a=await f.watch(id);
    await a.wait('running');
    f.jobs.at(-1).stream.push(mux('secret'));
    await until(()=>text(a));
    f.runtime.reattach=f.runtime.verify=async()=>{throw new SandboxError();};
    await assert.rejects(f.watch(id,'run',false),{code:'SANDBOX_UNVERIFIED'});
    await until(()=>f.jobs.at(-1).cleaned);
    assert.equal(f.accept.health().runs.active,0);
});
test('concurrent duplicate requests across web clients launch one pipeline',async()=>{
    const f=fixture(),id=await f.reserve();
    const [a,b]=await Promise.all([f.watch(id),f.watch(id)]);
    await until(()=>[a,b].some(w=>w.events.some(e=>e.state==='running')));
    assert.equal(f.jobs.length,3);
    await stop(f,id);
    await until(()=>f.jobs.at(-1).cleaned);
});
test('timeout, interrupted sandbox and output budget are terminal outcomes',async()=>{
    for(const [state,cause] of [['timed-out','TIMEOUT'],['interrupted','SANDBOX_RESTART'],['killed','OUTPUT_LIMIT']]){
        const f=fixture({streamMs:100}),id=await f.reserve(),a=await f.watch(id);
        await a.wait('starting');
        await a.wait('running');
        const job=f.jobs.at(-1);
        if(cause==='SANDBOX_RESTART')job.stream.destroy(new SandboxError(cause));
        if(cause==='OUTPUT_LIMIT')job.stream.push(mux('x'.repeat(17000)));
        assert.equal((await a.wait(state)).reason,cause);
        assert.equal(job.cleaned,1);
        await (await f.watch(id,'run',false)).wait(state);
    }
});
test('manager restart invalidates both namespaces including a delayed original start',async()=>{
    for(const kind of ['run','terminal']){
        const f=fixture(),id=await f.reserve(kind),a=await f.watch(id,kind);
        await a.wait('running');
        const restarted=fixture();
        for(const start of [false,true]){
            const b=await restarted.watch(id,kind,start);
            assert.equal((await b.wait('interrupted')).reason,'MANAGER_RESTART');
        }
        assert.equal(restarted.jobs.length,0);
        await f.client.run(7,{op:'forgetSessions'});
        await until(()=>f.accept.health().sessions.active+f.accept.health().runs.active===0);
    }
});
test('session count, closed schema, storm rejection and separated accounting',async()=>{
    const f=fixture();
    for(let i=0;i<4;i++){
        const a=await f.watch(await f.reserve('terminal'),'terminal');
        await a.wait('running');
    }
    const fifth=await f.reserve('terminal');
    await assert.rejects(f.watch(fifth,'terminal'),{code:'BUSY'});
    const id=await f.reserve();
    const run=await f.watch(id);
    await run.wait('running');
    for(const fields of [{after:-1},{id:'bad'},{privileged:true},{kind:'other'}])
        await assert.rejects(f.client.run(7,{op:'follow',kind:'run',id,after:0,...fields}),{code:'INVALID_REQUEST'});
    for(let i=0;i<24;i++)await (await f.watch('a'.repeat(64),'run',false)).wait('interrupted');
    await assert.rejects(f.watch(id,'run',false),{code:'RATE_LIMIT'});
    await stop(f,id);
    await run.wait('killed');
    assert.equal(f.accept.health().sessions.active,4);
    await f.client.run(7,{op:'forgetSessions'});
    await until(()=>!f.accept.health().sessions.active);
});
test('journal restores only pinned generation markers and cleanup failure blocks recovery',async t=>{
    const fs=require('node:fs'),{Journal}=require('../manager/publication');
    const dir=fs.mkdtempSync('/tmp/synq-shell-');
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const proof={student:'7',container:'a'.repeat(64),instance:'b'.repeat(32),started:'2026-01-01T00:00:00Z'};
    const j=new Journal(dir),row=j.markShell(proof);
    assert.deepEqual(j.markShell(proof),row);
    assert.throws(()=>j.markShell({...proof,instance:'d'.repeat(32)}));
    const a=fixture({journal:new Journal(dir)});
    a.runtime.reapShell=async()=>{throw Error();};
    await assert.rejects(a.accept.reapShells());
    const b=fixture({journal:new Journal(dir)});
    await b.accept.reapShells();
    assert.deepEqual(b.reaped,[row]);
    assert.deepEqual(fs.readdirSync(dir),[]);
});
test('live Run recheck refuses a changed worker profile before replay and retains cleanup',async()=>{
    const f=require('./sandbox-fixture.cjs').fixture();
    const p=require('../manager/jobs').job({op:'run',lang:'python',student:'7',path:home+'/main.py'});
    const result=await f.runtime.run('7',p.spec,{tier:'free',worker:p.limits,id:require('node:crypto').randomUUID()});
    await f.runtime.reattach('7',result.stream);
    f.mocks.workerInspect=info=>{info.HostConfig.Memory=0;};
    await assert.rejects(f.runtime.reattach('7',result.stream),{code:'SANDBOX_UNVERIFIED'});
    assert.equal(f.count('stop'),0);
    result.stream.destroy();
    await result.cleanup();
    assert.equal(f.workers.size,0);
});
test('PTY generation reaper refuses another owner and never stops a replacement',async()=>{
    const f=require('./sandbox-fixture.cjs').fixture();
    const row={student:'7',binding:f.info.Id,instance:f.proof.instance,started:f.info.State.StartedAt};
    await assert.rejects(f.runtime.reapShell({...row,student:'8'}));
    await f.runtime.reapShell({...row,started:'older'});
    assert.equal(f.count('stop'),0);
    f.mocks.stop=async()=>{f.info.State.Running=false;};
    assert.equal(await f.runtime.reapShell(row),true);
    assert.equal(f.count('stop'),1);
});
test('a replaced worker is interrupted, never reported as a successful exit',async()=>{
    const f=fixture(),launch=f.runtime.run;
    f.runtime.run=async(...args)=>{
        const job=await launch(...args);
        return {...job,alive:async()=>args[2].worker.kind!=='run'};
    };
    const a=await f.watch(await f.reserve());
    await a.wait('running');
    const job=f.jobs.at(-1);
    job.stream.push(null);
    assert.equal((await a.wait('interrupted')).reason,'SANDBOX_RESTART');
    assert.equal(job.cleaned,1);
});
test('cleanup after owner removal cancels detached shells and drops retained output',async()=>{
    const f=fixture({idleMs:500}),id=await f.reserve('terminal'),a=await f.watch(id,'terminal');
    await a.wait('running');
    a.stream.destroy();
    await until(()=>f.accept.health().sessions.detached);
    f.runtime.remove=async()=>true;
    assert.equal(await f.client.remove(7),true);
    assert.equal(f.reaped.length,1);
    assert.equal(f.accept.health().sessions.active,0);
    await (await f.watch(id,'terminal',false)).wait('unknown');
});
test('idle reason outlives scrollback and does not hold a terminal slot',async()=>{
    const f=fixture({idleMs:80,retainMs:30}),id=await f.reserve('terminal'),a=await f.watch(id,'terminal');
    await a.wait('running');
    f.jobs.at(-1).stream.push('history');
    await a.wait('killed');
    await delay(55);
    assert.equal(f.accept.health().pools.terminal.active,0);
    const b=await f.watch(id,'terminal',false);
    assert.equal((await b.wait('killed')).reason,'IDLE');
    assert.ok(b.events.some(e=>e.gap));
    assert.equal(text(b),'');
});
test('hold drains active Run and shell before acknowledgment and spares the witness',async()=>{
    const f=fixture();
    const run=await f.watch(await f.reserve());
    await run.wait('running');
    const terminal=await f.watch(await f.reserve('terminal'),'terminal');
    await terminal.wait('running');
    const other=await f.watch(await f.reserve('terminal',8),'terminal',true,0,8);
    await other.wait('running');
    const calls=[];
    f.runtime.lifecycle=async(op,id)=>{
        calls.push([op,id]);
        assert.equal(f.accept.health().runs.active,0);
        assert.equal(f.accept.health().sessions.active,1);
        return true;
    };
    assert.equal(await f.client.run(7,{op:'holdAccount'}),true);
    assert.deepEqual(calls,[['holdAccount','7']]);
    assert.deepEqual(f.reaped.map(e=>e.student),['7']);
    assert.ok(!other.stream.destroyed);
    await f.client.run(8,{op:'forgetSessions'});
});
