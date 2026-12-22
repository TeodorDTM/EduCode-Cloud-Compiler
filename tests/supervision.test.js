'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Duplex,PassThrough}=require('node:stream');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const {fixture}=require('./sandbox-fixture.cjs');
const {createManager}=require('../manager/server');
const {createClient}=require('../backend/services/containerRuntime');
const {Scheduler}=require('../manager/scheduler');
const {policy}=require('../manager/limits');

test('30 simultaneous students get turns before repeated submissions, with bounded queues',async()=>{
    const s=new Scheduler({run:1}), p=policy('run','free'),order=[];
    const submit=owner=>s.submit(owner,p,()=>{});
    const a=submit('1'),again=submit('1');
    assert.throws(()=>submit('1'),{code:'BUSY'});
    const others=Array.from({length:29},(_,i)=>submit(String(i+2)));
    for(const job of [a,again,...others]) job.ready.then(()=>order.push(job.student));
    assert.equal(s.health().queued,30);
    assert.equal(s.health().active,1);
    a.close('TIMEOUT');
    for (const job of others) {
        await delay(0);
        assert.equal(order.at(-1),job.student);
        job.close(null,0);
    }
    await again.ready;
    again.close('STOP');
    assert.equal(s.health().queued+s.health().active,0);
    assert.deepEqual(s.health().kills,{TIMEOUT:1,STOP:1});
});
test('global queue and active file limits, cancellation and separate terminal accounting',async()=>{
    const s=new Scheduler({run:1,file:3,queue:1});
    const submit=(id,op='run')=>s.submit(id,policy(op,'free'),()=>{});
    const a=submit('7'),b=submit('8');
    assert.throws(()=>submit('9'),{code:'BUSY'});
    b.close('DISCONNECTED');
    assert.equal(await b.ready,false);
    const files=[submit('7','read'),submit('7','upload')];
    const c=submit('7','delete');
    assert.equal(s.health().pools.file.active,2);
    assert.equal(s.health().pools.file.queued,1);
    const term=submit('7','terminal');
    for (const j of [a,term,c,...files]) j.close('STOP');
    assert.equal(s.health().pools.file.queued,0);
});
const path='/home/student/workspace/x.py';
const run={op:'run',path,lang:'python'};
function setup(overrides={}) {
    const f=fixture(),peer={uid:11,gid:12,pid:13},rows=[];
    const accept=createManager({identity:peer,credentials:()=>peer,audit:r=>rows.push(r),runtime:f.runtime,...overrides});
    const client=createClient(()=>{
        const up=new PassThrough(),down=new PassThrough();
        const server=Duplex.from({readable:up,writable:down});
        const client=Duplex.from({readable:down,writable:up});
        for (const s of [server,client]) s.on('error',()=>{});
        accept(server);
        return client;
    });
    return {...f,client,rows,accept};
}
function mux(text) {
    const b=Buffer.from(text),h=Buffer.alloc(8);
    h[0]=1;h.writeUInt32BE(b.length,4);
    return Buffer.concat([h,b]);
}
for (const reason of ['TIMEOUT','IDLE','STOP','DISCONNECTED','OUTPUT_LIMIT','SANDBOX_RESTART','EXIT','ERROR']) {
    test('run disposes its full worker exactly once on '+reason,async()=>{
        const f=setup({streamMs:reason==='TIMEOUT'?35:2000,watchMs:25,idleMs:reason==='IDLE'?30:0});
        const controller=new AbortController(),states=[];
        f.mocks.terminate=async()=>{throw Error('refused');};
        const {stream}=await f.client.run(7,run,undefined,{signal:controller.signal,onState:s=>states.push(s)});
        stream.resume();
        if(reason==='STOP') controller.abort('STOP');
        if(reason==='DISCONNECTED') stream.destroy();
        if(reason==='OUTPUT_LIMIT') f.streams[0].write(mux('z'.repeat(17000)));
        if(reason==='SANDBOX_RESTART') f.info.State.Pid++;
        if(reason==='EXIT') f.streams[0].end();
        if(reason==='ERROR') f.streams[0].destroy(Error('secret'));
        for(let i=0;i<100 && !f.rows.length;i++) await delay(5);
        assert.equal(f.count('kill'),1);
        assert.equal(f.workers.size,0);
        assert.equal(f.count('stop'),0);
        assert.equal(f.accept.health().active,0);
        const row=f.rows.at(-1);
        assert.equal(row.state,reason==='EXIT'?'finished':reason==='ERROR'?'failed':reason==='TIMEOUT'?'timed-out':'killed');
        assert.equal(row.reason,reason==='ERROR'?'SANDBOX_UNVERIFIED':reason);
        assert.match(row.id,/^[a-f0-9-]{36}$/);
        assert.deepEqual(states.map(s=>s.state).slice(0,2),['starting','running']);
        assert.doesNotMatch(JSON.stringify(f.rows),/secret|x\.py/);
    });
}
test('a descendant holding stdout open cannot keep a completed Run or its slot alive',async()=>{
    const f=setup({watchMs:10,streamMs:1000});
    const {stream,inspect}=await f.client.run(7,run);
    let output='';
    stream.on('data',chunk=>{output+=chunk;});
    const end=once(stream,'end');
    f.streams[0].write(mux('last line'));
    f.mocks.workerExecStatus=view=>Object.assign(view,{Running:false,ExitCode:7});
    await end;
    assert.equal(output,'last line');
    assert.equal((await inspect()).ExitCode,7);
    assert.equal(f.rows.at(-1).reason,'NONZERO_EXIT');
    assert.equal(f.workers.size,0);
    assert.equal(f.accept.health().active,0);
    assert.equal(f.count('remove'),1);
});
test('an exit observed on another exec cannot finish a Run successfully',async()=>{
    const f=setup({watchMs:10,streamMs:1000});
    const {stream}=await f.client.run(7,run);
    stream.resume();
    f.mocks.workerExecStatus=view=>Object.assign(view,{ID:'b'.repeat(64),Running:false,ExitCode:0});
    assert.equal((await once(stream,'error'))[0].code,'SANDBOX_UNVERIFIED');
    assert.equal(f.count('remove'),1);
    assert.equal(f.workers.size,0);
});
test('stop while queued never launches, repeat submissions are busy and subsequent run succeeds',async()=>{
    const f=setup();
    const first=await f.client.run(7,run);
    const controller=new AbortController();
    const second=f.client.run(7,run,undefined,{signal:controller.signal,onState:s=>{
        if (s.state==='queued') assert.equal(s.position,1);
    }});
    await delay(10);
    await assert.rejects(f.client.run(7,run),{code:'BUSY'});
    controller.abort('STOP');
    await assert.rejects(second,{code:'STOP'});
    first.stream.destroy();
    await delay(30);
    assert.equal(f.count('launch'),1);
    const next=await f.client.run(7,run);
    f.streams.at(-1).end();
    next.stream.resume();
    await once(next.stream,'end');
    assert.equal(f.workers.size,0);
});
test('stop during verification does not start a worker or close a valid shell',async()=>{
    const f=setup(),controller=new AbortController();
    const acquire=f.mocks.acquire;
    let entered;
    const pending=new Promise(resolve=>{entered=resolve;});
    f.mocks.acquire=(op,id)=>{
        if(op==='check') {entered();return new Promise(()=>{});}
        return acquire(op,id);
    };
    const attempt=f.client.run(7,run,undefined,{signal:controller.signal});
    await pending;
    controller.abort('STOP');
    await assert.rejects(attempt,{code:'STOP'});
    assert.equal(f.count('workerStart')+f.count('stop'),0);
    assert.equal(f.accept.health().active,0);
});
test('failed cleanup denies the result and prevents new workers',async()=>{
    const f=setup();
    const {stream}=await f.client.run(7,run);
    // Loss of daemon connectivity is modeled separately from a successful removal.
    f.mocks.remove=async()=>{throw Error('offline');};
    const failed=once(stream,'error');
    stream.resume();f.streams[0].end();
    assert.equal((await failed)[0].code,'CLEANUP_FAILED');
    assert.equal(f.accept.health().cleanupBlocked,true);
    await assert.rejects(f.client.run(7,run),{code:'CLEANUP_FAILED'});
    assert.equal(f.count('launch'),1);
});
test('file and build timers free the next slot even if an exec never ends',async()=>{
    for (const op of ['read','build']) {
        const f=setup({streamMs:40});
        f.mocks.stream=()=>new Duplex({read(){},write(data,enc,done){done();}});
        const q=op==='read'?{op,path}:{op,path,lang:'python'};
        const {stream}=await f.client.run(7,q);
        stream.resume();
        assert.equal((await once(stream,'error'))[0].code,'TIMEOUT');
        assert.equal(f.workers.size,0);
        const next=await f.client.run(7,q);
        f.streams.at(-1).push(null);
        next.stream.resume();
        await once(next.stream,'end');
        assert.equal(f.workers.size,0);
    }
});
test('manager enforces active plan on upload and refuses a change before dispatch',async()=>{
    const f=setup();
    const q={op:'upload',path,size:9*1024*1024};
    await assert.rejects(f.client.run(7,q),{code:'FILE_LIMIT'});
    const acquire=f.mocks.acquire;
    f.mocks.acquire=async(...args)=>{
        const lease=await acquire(...args);
        if(args[0]==='plan')lease.proof.activePlan='plus';
        return lease;
    };
    await assert.rejects(f.client.run(7,q),{code:'BUSY'});
    assert.equal(f.count('launch'),0);
});
test('artifacts are bounded, one-use and scoped to owner and path',()=>{
    const {Artifacts}=require('../manager/artifacts');
    const cache=new Artifacts();
    const r={student:'7',artifact:'x',path};
    assert.throws(()=>cache.save(r,Buffer.alloc(4*1024*1024+1)),{code:'BUSY'});
    cache.save(r,Buffer.from('x'),'binding');
    assert.throws(()=>cache.take({...r,student:'8'}));
    assert.equal(cache.take(r).binding,'binding');
    assert.throws(()=>cache.take(r));
    cache.save(r,Buffer.from('x'));
    assert.throws(()=>cache.take({...r,path:'/other'}));
    assert.equal(cache.bytes,0);
});
test('Stop in the Workspace scope reaches a queued build and disconnect releases file work',async()=>{
    const scope=require('../backend/services/operationScope');
    const {EventEmitter}=require('node:events');
    const f=setup(),control={},statuses=[];
    f.mocks.stream=()=>new Duplex({read(){},write(data,enc,done){done();}});
    const build={op:'build',path,lang:'python'};
    const active=await f.client.run(7,build);
    const queued=scope.interactive(control,{emit:(event,status)=>statuses.push(status)},
        ()=>f.client.run(7,build));
    await delay(10);
    assert.equal(statuses.at(-1).state,'queued');
    control.abort('STOP');
    await assert.rejects(queued,{code:'STOP'});
    active.stream.destroy();
    const res=new EventEmitter();
    let job;
    scope.httpScope(null,res,()=>{job=f.client.run(7,{op:'list',path:'/home/student'});});
    const {stream}=await job;
    stream.resume();
    const denied=once(stream,'error');
    res.emit('close');
    await denied;
    await delay(20);
    assert.equal(f.workers.size,0);
});
test('health is aggregate-only and reports ages and limit hits',async()=>{
    const f=setup();
    const {stream}=await f.client.run(7,run);
    await delay(10);
    const health=f.accept.health();
    assert.ok(health.oldestRunningMs>0);
    assert.doesNotMatch(JSON.stringify(health),/student|x\.py/);
    const err=once(stream,'error');
    stream.resume();
    f.streams[0].write(mux('x'.repeat(17000)));
    await err;
    assert.equal(f.accept.health().limits.OUTPUT_LIMIT,1);
});
test('disconnect releases a client paused on a full readable buffer',async t=>{
    const f=setup(),control=new AbortController();
    f.mocks.stream=()=>new Duplex({read(){},write(data,enc,done){done();}});
    const {stream}=await f.client.run(7,{op:'read',path},undefined,{signal:control.signal});
    t.after(()=>stream.destroy());
    f.streams[0].push(mux('x'.repeat(131072)));
    await delay(20);
    assert.ok(stream.readableLength>=stream.readableHighWaterMark);
    control.abort('DISCONNECTED');
    await delay(20);
    assert.equal(stream.destroyed,true);
    assert.equal(f.workers.size,0);
});
test('a cancelled upload no longer waits for drain on a closed connection',async()=>{
    const {frame,READY}=require('../shared/protocol');
    let header=true;
    const socket=new Duplex({read(){},write(data,encoding,callback){
        if (header) {header=false;this.push(frame(READY,{}));callback();}
    }});
    const client=createClient(()=>socket);
    const {stream}=await client.run(7,{op:'upload',path},Buffer.alloc(131072));
    await delay(10);
    assert.equal(socket.listenerCount('drain'),1);
    stream.destroy();
    await delay(10);
    assert.equal(socket.listenerCount('drain'),0);
});
test('malformed run input is refused before reaching the guest and next job still starts',async()=>{
    const f=setup();
    const {stream}=await f.client.run(7,run);
    const err=once(stream,'error');
    stream.write(Buffer.alloc(262145));
    assert.equal((await err)[0].code,'TOO_LARGE');
    assert.equal(f.workers.size,0);
    const other=await f.client.run(7,run);
    other.stream.destroy();
});
test('one student cannot fill the connection pool before plan selection',async()=>{
    const f=setup();
    let release;
    const wait=new Promise(resolve=>{release=resolve;});
    f.mocks.acquire=()=>wait;
    const attempts=Array.from({length:12},()=>f.client.run(7,run).catch(e=>e.code));
    await delay(10);
    await assert.rejects(f.client.run(7,run),{code:'BUSY'});
    release({proof:{},release(){}});
    assert.ok((await Promise.all(attempts)).every(code=>code==='SANDBOX_UNVERIFIED'));
    assert.equal(f.accept.health().active,0);
});
test('a terminal reattachment secret is independent of status frames and audit IDs',async()=>{
    const f=setup(),events=[];
    const {stream}=await f.client.run(7,{op:'terminal',path:'/tmp'},undefined,{onState:s=>events.push(s)});
    let session;
    const {job}=require('../manager/jobs');
    assert.throws(()=>job({op:'resume',student:'7',session:'not-a-uuid'}));
    // Capture the manager reply from a standalone, authenticated mock peer.
    const up=new PassThrough(),down=new PassThrough();
    const peer=Duplex.from({readable:up,writable:down});
    peer.on('error',()=>{});
    f.accept(peer);
    up.write(JSON.stringify({student:'7',op:'terminal',path:'/tmp'})+'\n');
    const {frames,READY,EXIT}=require('../shared/protocol');
    for await(const [tag,data] of frames(down)) {
        if(tag===READY) {
            session=JSON.parse(data).session;
            f.streams.at(-1).end();
        } else if(tag===EXIT) break;
        else events.push(JSON.parse(data));
    }
    assert.ok(session);
    assert.ok(!JSON.stringify([events,f.rows]).includes(session));
    stream.destroy();
});
