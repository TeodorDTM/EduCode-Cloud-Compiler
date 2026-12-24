'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {Duplex, PassThrough} = require('node:stream');
const {once} = require('node:events');
const {fixture,cid} = require('./sandbox-fixture.cjs');

test('web source and dependency graph cannot reach either privileged socket or import a daemon client',()=>{
    for (const dir of ['backend','shared']) {
        for (const name of fs.readdirSync(dir,{recursive:true})) {
            if (!/\.(?:[cm]?[jt]sx?|py|sh|json)$/.test(name)) continue;
            assert.doesNotMatch(fs.readFileSync(dir+'/'+name,'utf8'),
                /dockerode|docker-modem|docker\.sock|educode-verify\.sock|DOCKER_(?:HOST|CERT_PATH|CONFIG)|\/manager\/|\/containers\/|\/exec\//i,name);
        }
    }
    assert.doesNotMatch(fs.readFileSync('package-lock.json','utf8'),/dockerode|docker-modem/);
});

// Two bounded in-memory channels. No listeners, real Unix sockets or daemon.
function pair() {
    const input=new PassThrough(), output=new PassThrough();
    const client=Duplex.from({readable:output,writable:input});
    const server=Duplex.from({readable:input,writable:output});
    for (const s of [client,server]) s.on('error',()=>{});
    return {client,server};
}
const peer={uid:102,gid:103,pid:42};
const path='/home/student/workspace/Test/main.py';
function harness(options={}) {
    const f=fixture(options.status,options.timeout);
    const audit=[];
    const manager=require('../manager/server').createManager({
        journal:{begin:async()=>({token:'a'.repeat(32)}),end:async()=>{},pending:()=>[]},
        runtime:f.runtime, identity:peer, credentials:()=>peer, audit:row=>audit.push(row), ...options
    });
    function connect() {
        const {server,client}=pair();
        manager(server);
        return client;
    }
    const client=require('../backend/services/containerRuntime').createClient(connect);
    return {...f,client,connect,audit,gate:f.audit};
}
const wait=()=>new Promise(resolve=>setImmediate(resolve));
async function deny(f,request,code) {
    const s=f.connect();
    s.write(typeof request==='string'?request:JSON.stringify(request)+'\n');
    const [frame]=await once(s,'data');
    assert.match(frame.toString(),new RegExp(code));
    s.destroy();
    await wait();
    assert.equal(f.audit.at(-1).reason,code);
}
test('peer uid, gid and pid are kernel evidence, never JSON fields',async()=>{
    for (const bad of [null,{...peer,uid:0},{...peer,gid:9},{...peer,pid:0}]) {
        const f=harness({credentials:()=>bad});
        await deny(f,{op:'open',student:'7'},'BAD_PEER');
        assert.equal(f.calls.length,0);
    }
});
test('unknown operations, malformed fields, path traversal and oversized requests never dispatch',async()=>{
    const f=harness();
    for (const op of ['exec','docker','__proto__','constructor','SECRET']) await deny(f,{op,student:'7'},'UNKNOWN_OPERATION');
    for (const field of ['Cmd','User','Env','image','mounts','runtime','flags','peer','__proto__'])
        await deny(f,{op:'terminal',student:'7',path,[field]:'SECRET'},'INVALID_REQUEST');
    for (const student of [7,{},['7'],'0','07','7\n','1'.repeat(33)]) await deny(f,{student,op:'open'},'INVALID_REQUEST');
    for (const input of [{op:'read',path:'/a/../b'},{op:'run',path,lang:'c'},{op:'build',path,lang:'cpp'},
        {op:'write',path,size:-1},{op:'upload',path,size:150*1024**2+1},{op:'open',expected:'bad'},
        {op:'resume',session:'bad'},{op:'delete',path:'/home/student'},{op:'copy',path,destination:path+'/a'}])
        await deny(f,{student:'7',...input},'INVALID_REQUEST');
    await deny(f,'{bad\n','INVALID_REQUEST');
    await deny(f,'x'.repeat(32769),'TOO_LARGE');
    assert.equal(f.calls.length,0);
    assert.doesNotMatch(JSON.stringify(f.audit),/SECRET|main.py/);
});
test('owner and host failures including timeouts deny at the manager before start or exec',async()=>{
    for (const status of ['created','running']) for (const failure of ['owner','runtime','timeout','quota','sentry','egress']) {
        const f=harness({status,timeout:40});
        if (failure==='owner') f.config.Labels['educode.student']='8';
        else if (failure==='runtime') f.host.Runtime='runc';
        else if (failure==='timeout') f.mocks.acquire=()=>new Promise(()=>{});
        else f.proof.failure=failure;
        await assert.rejects(status==='created'?f.client.open(7):f.client.run(7,{op:'run',path,lang:'python'}),
            {code:'SANDBOX_UNVERIFIED'});
        assert.equal(f.count('start')+f.count('exec'),0);
        if(failure==='owner') assert.equal(f.count('stop'),0);
    }
});
test('no legacy deletion or mismatched deletion proof',async()=>{
    for(const result of [{legacy:true},{student:'8',deleted:true},{failure:'host',deleted:true},{deleted:true}]) {
        const f=harness();
        f.mocks.acquire=async(action,student)=>{
            assert.equal(action,'delete');assert.equal(student,'7');
            return {proof:{v:1,student,...result},release(){}};
        };
        if (Object.keys(result).length===1 && result.deleted) assert.equal(await f.client.remove(7),true);
        else await assert.rejects(f.client.remove(7),{code:'SANDBOX_UNVERIFIED'});
    }
});
test('manager limits active operations and rate even for authenticated peers',async()=>{
    const f=harness({maxActive:1,rate:2});
    const {stream}=await f.client.run(7,{op:'terminal',path:'/tmp'});
    await deny(f,{student:'7',op:'open'},'BUSY');
    stream.destroy();
    await wait();await wait();
    assert.equal(f.streams[0].destroyed,true);
    assert.equal(await f.client.open(7),cid);
    await deny(f,{student:'7',op:'open'},'RATE_LIMIT');
});
test('terminal resume binds the opaque session to its owner and live generation',async()=>{
    const f=harness();
    const {stream}=await f.client.run(7,{op:'terminal',path:'/tmp'});
    await f.client.reattach(7,stream);
    await assert.rejects(f.client.reattach(8,stream));
    assert.equal(f.count('check'),2);
    f.info.State.Pid++;
    await assert.rejects(f.client.reattach(7,stream),{code:'SANDBOX_UNVERIFIED'});
    assert.equal(f.count('check'),3);
    stream.destroy();
});
test('down or silent manager fails clearly with no retry or fallback',async()=>{
    for (const silent of [true,false]) {
        let calls=0;
        const client=require('../backend/services/containerRuntime').createClient(()=>{
            calls++;
            const {client}=pair();
            if(!silent) setImmediate(()=>client.destroy(Error('SECRET')));
            return client;
        },30);
        await assert.rejects(client.open(7),{code:'MANAGER_UNAVAILABLE',message:/indisponibil/});
        assert.equal(calls,1);
    }
});

function mux(tag,text) {
    const data=Buffer.from(text), header=Buffer.alloc(8);
    header[0]=tag;header.writeUInt32BE(data.length,4);
    return Buffer.concat([header,data]);
}
function guest(f,reader) {
    f.mocks.stream=spec=>{
        const stream=new Duplex({read(){},write(data,enc,done){reader(stream,spec,data);done();}});
        if(!spec.AttachStdin) setImmediate(()=>reader(stream,spec));
        return stream;
    };
}
function useClient(t,f) {
    const {runtime}=require('../backend/services/containerRuntime');
    for (const key of ['run','open','reattach']) t.mock.method(runtime,key,f.client[key]);
    return require('../backend/services/dockerService');
}
test('Workspace through manager opens, reads, edits, builds and runs interactively',async t=>{
    const f=harness(), service=useClient(t,f);
    const events=[], inputs=[];
    guest(f,(stream,spec,data)=>{
        assert.equal(spec.User,'student');assert.equal(spec.Privileged,false);
        if(data) inputs.push(data.toString());
        if (spec.Cmd[0]==='python3' && spec.AttachStdin) {
            if (data.toString().startsWith('{') && JSON.parse(data).operation==='write') return;
            stream.push(mux(1,'{"success":true,"content":"print(1)","version":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}'));
        } else if(spec.AttachStdin) {
            const out=mux(1,'42\n');
            stream.push(out.subarray(0,3));stream.push(out.subarray(3));stream.push(mux(2,'err'));
        }
        stream.push(null);
    });
    assert.equal(await service.createContainerForUser(7,cid),cid);
    assert.equal(await service.readWorkspaceFile(7,path),'print(1)');
    await service.writeWorkspaceFile(7,path,'print(2)','a'.repeat(64));
    assert.ok(inputs.includes('print(2)'));
    const stream=await service.runCodeInteractive(7,'Test',null,'python',{emit:(...e)=>events.push(e)},path);
    stream.write('hello\n');
    await once(stream,'close');
    await wait();
    assert.ok(inputs.includes('hello\n'));
    assert.deepEqual(events.map(([name])=>name),['run-build','run-output','run-output','run-finished']);
    assert.equal(events[1][1].text,'42\n');
    assert.equal(events[2][1].type,'stderr');
    assert.equal(events[3][1].exitCode,0);
    assert.equal(f.count('launch'),6);
    assert.equal(f.count('check'),7);
    assert.doesNotMatch(JSON.stringify(f.audit),/print|hello|main.py/);
});
test('all fixed jobs including Explorer, clangd, diagnostics and installation cross the same gate',async()=>{
    const f=harness();
    const id='12345678-1234-4abc-9abc-123456789012';
    const jobs=[
        {op:'init',expected:cid},{op:'mkdirWorkspace',path:'/home/student/workspace/A'},
        ...['read','inspect','binary','snippet','list','mkdir','delete','language','terminal','projectInspect','projectList'].map(op=>({op,path})),
        {op:'write',path,size:0,baseVersion:'a'.repeat(64)},
        ...['create','upload'].map(op=>({op,path,size:0})),
        ...['rename','copy'].map(op=>({op,path,destination:'/other'})),
        {op:'projectCreate',path,name:'Demo',fileName:'main.cpp',size:0},{op:'projectMkdir',path,name:'X'},
        {op:'build',path,lang:'python',size:0},{op:'build',path:'/a.cpp',lang:'cpp',artifact:id},
        {op:'run',path:'/a.cpp',lang:'cpp',artifact:id},{op:'install'}
    ];
    guest(f,()=>{});
    for (const job of jobs) {
        const {stream,inspect}=await f.client.run(7,job);
        const ended=once(stream,'end');
        stream.resume();
        f.streams.at(-1).push(null);
        await ended;
        assert.equal((await inspect()).ExitCode,0);
        stream.destroy();
        await wait();
    }
    assert.equal(f.count('launch'),jobs.length);
    assert.equal(f.count('check'),jobs.length);
    assert.equal(f.audit.length,jobs.length);
    assert.ok(f.audit.every(e=>e.student==='7' && e.operation && e.result==='allow' && Number.isFinite(Date.parse(e.timestamp))));
});
test('stalled and excessive output tear down only their stream, then release capacity',async()=>{
    for (const stalled of [true,false]) {
        const f=harness({streamMs:100,maxActive:1});
        const {stream}=await f.client.run(7,{op:'terminal',path:'/tmp'});
        const failed=once(stream,'error');
        stream.resume();
        if (!stalled) f.streams[0].write(Buffer.alloc(17*1024**2));
        const [error]=await failed;
        assert.equal(error.code,stalled?'TIMEOUT':'TOO_LARGE');
        await wait();
        assert.equal(f.streams[0].destroyed,true);
        assert.equal(await f.client.open(7),cid);
    }
});

test('slow readers bound buffered terminal output and later receive all bytes',async()=>{
    const f=harness({streamMs:3000});
    const {stream}=await f.client.run(7,{op:'terminal',path:'/tmp'});
    const raw=f.streams[0];
    const chunk=Buffer.alloc(65536,0x71);
    let writes=0;
    function produce() {
        while (writes<64) {
            writes++;
            if (!raw.write(chunk)) return raw.once('drain',produce);
        }
        raw.end();
    }
    produce();
    for(let i=0;i<20;i++) await wait();
    assert.ok(writes<64);
    let received=0;
    for await (const data of stream) received+=data.length;
    assert.equal(received,64*chunk.length);
    assert.equal(f.audit.at(-1).result,'allow');
});

test('disconnect during verification cancels launch and keeps the slot until cleanup',async()=>{
    const f=harness({maxActive:1});
    let stop;
    f.mocks.stop=()=>new Promise(resolve=>{stop=resolve;});
    f.mocks.inspect=()=>new Promise(()=>{});
    const socket=f.connect();
    socket.write(JSON.stringify({student:'7',op:'terminal',path:'/tmp'})+'\n');
    await wait();
    socket.destroy();
    await wait();await wait();
    assert.equal(f.count('stop'),1);
    try {
        await deny(f,{student:'7',op:'open'},'BUSY');
    } finally {stop();}
    await wait();
    assert.equal(f.count('launch'),0);
});

test('a stream that loses its manager reports the outage before closing the terminal',async t=>{
    const f=harness();
    const TerminalSessions=require('../backend/services/terminalSessions');
    const events=[];
    const sessions=new TerminalSessions(async()=> (await f.client.run(7,{op:'terminal',path:'/tmp'})).stream);
    const handle=await sessions.attach(7,'shell',0,{emit:(...args)=>events.push(args)});
    const error=once(handle.entry.stream,'error');
    handle.entry.stream.destroy(new (require('../shared/protocol').SandboxError)('MANAGER_UNAVAILABLE'));
    await error;
    assert.match(events.find(([name])=>name==='terminal-output')?.[1]||'',/indisponibil/);
    assert.equal(sessions.sessions.size,0);
});
test('cold login double-checks Sentry, then verifies each subsequent exec through the client',async()=>{
    const f=harness({status:'created'});
    assert.equal(await f.client.open(7),cid);
    assert.equal(f.count('live'),1);
    assert.equal(f.count('launch'),1);
    f.proof.sentry=false;
    await assert.rejects(f.client.run(7,{op:'init',expected:cid}),{code:'SANDBOX_UNVERIFIED'});
    assert.equal(f.count('launch'),1);
    assert.equal(f.count('stop'),1);
});

test('lifecycle accepts only exact operations and owner-matched acknowledgments, never an open',async()=>{
    const f=harness();
    const seen=[];
    f.runtime.lifecycle=async(op,student)=>{seen.push([op,student]);return true;};
    for(const op of require('../shared/lifecycle')){
        await deny(f,{op,student:'7',path:'/home/student'},'INVALID_REQUEST');
        assert.equal(await f.client.run(7,{op}),true);
        assert.deepEqual(seen.at(-1),[op,'7']);
    }
    assert.equal(f.calls.length,0);
    const runtime=require('../manager/containerRuntime').createRuntime({},{
        acquire:async()=>({proof:{student:'8',v:1,action:'holdAccount'},release(){}})
    },()=>{});
    await assert.rejects(runtime.lifecycle('holdAccount','7'));
    await assert.rejects(runtime.lifecycle('open','7'));
});
