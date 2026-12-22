'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {fixture, cid, eid} = require('./sandbox-fixture.cjs');
const command = {User:'student', Cmd:['python3','main.py']};

const refused = {code:'SANDBOX_UNVERIFIED', message:'Mediul de lucru nu a putut fi verificat.'};

for (const status of ['created','exited','running']) {
    test('open '+status+' pins the inspected ID and verifies before use', async () => {
        const f = fixture(status);
        assert.equal(await f.runtime.open(7),cid);
        assert.equal(f.count('start'),status==='running'?0:1);
        assert.equal(f.count('prepare'),1);
        if (status!=='running') {
            assert.ok(f.calls.findIndex(([op])=>op==='inspect') < f.calls.findIndex(([op])=>op==='start'));
            assert.equal(f.count('live'),1);
            assert.equal(f.calls.find(([key])=>key==='exec')[2][0],'sudo');
        }
        await f.runtime.run(7,command);
        assert.equal(f.count('exec'),status==='running'?1:2);
        assert.equal(f.count('launch'),f.count('exec'));
        assert.equal(f.count('release'),f.count('prepare')+f.count('check')+f.count('live'));
        assert.ok(f.audit.length>=2);
        for (const row of f.audit) {
            assert.equal(row.student,'7');assert.equal(row.container,cid);
            assert.equal(row.result,'allow');assert.deepEqual(row.failedChecks,[]);
            assert.ok(Number.isFinite(Date.parse(row.timestamp)));
        }
    });
}

const mutations = {
    owner: f=>f.config.Labels['educode.student']='8',
    managed: f=>delete f.config.Labels['educode.managed'],
    instance: f=>f.config.Labels['educode.instance']='0'.repeat(32),
    plan: f=>f.config.Labels['educode.plan']='pro',
    image: f=>f.info.Image='sha256:'+'2'.repeat(64),
    id: f=>f.info.Id='f'.repeat(64),
    rename: f=>f.info.Name='/edu_8',
    user: f=>f.config.User='root',
    path: f=>f.info.Path='/bin/bash',
    arguments: f=>f.info.Args=['-c','bad'],
    init: f=>f.config.Cmd=['/bin/bash'],
    entrypoint: f=>f.config.Entrypoint=['sh'],
    healthcheck: f=>f.config.Healthcheck={Test:['CMD','bad']},
    runtime: f=>f.host.Runtime='runc',
    missingRuntime: f=>delete f.host.Runtime,
    privileged: f=>f.host.Privileged=true,
    missingPrivilege: f=>delete f.host.Privileged,
    capabilities: f=>f.host.CapAdd=['SYS_ADMIN'],
    drop: f=>f.host.CapDrop=['unknown'],
    security: f=>f.host.SecurityOpt=['seccomp=unconfined'],
    apparmor: f=>f.host.SecurityOpt=['apparmor:unconfined'],
    restart: f=>f.host.RestartPolicy.Name='always',
    remove: f=>f.host.AutoRemove=true,
    bind: f=>f.host.Binds=['/var/run/docker.sock:/docker.sock'],
    socket: f=>f.info.Mounts[0].Source='/run/docker.sock',
    mount: f=>f.host.Mounts.push({Type:'bind',Source:'/'}),
    extraEffective: f=>f.info.Mounts.push({Type:'volume'}),
    foreignHome: f=>f.host.Mounts[0].Source='/srv/educode/students/8/home',
    destination: f=>f.info.Mounts[0].Destination='/etc',
    propagation: f=>f.info.Mounts[0].Propagation='shared',
    requestedPropagation: f=>f.host.Mounts[0].BindOptions.Propagation='shared',
    volumes: f=>f.host.VolumesFrom=['other'],
    tmpfs: f=>f.host.Tmpfs={'/tmp':'rw'},
    devices: f=>f.host.Devices=[{}],
    deviceRules: f=>f.host.DeviceCgroupRules=['a *:* rwm'],
    requests: f=>f.host.DeviceRequests=[{}],
    ports: f=>f.host.PortBindings={'22/tcp':[{}]},
    publish: f=>f.host.PublishAllPorts=true,
    network: f=>f.host.NetworkMode='host',
    anotherNetwork: f=>f.info.NetworkSettings.Networks.other={},
    missingNetwork: f=>f.info.NetworkSettings.Networks={},
    wrongNetworkId: f=>f.info.NetworkSettings.Networks['educode-user-7'].NetworkID=eid,
    sharedBridge: f=>f.network.Containers[eid]={},
    bridgeId: f=>f.network.Id=eid,
    bridgeOwner: f=>f.network.Labels['educode.student']='8',
    bridgeInstance: f=>delete f.network.Labels['educode.instance'],
    ipv6: f=>f.network.EnableIPv6=true,
    driver: f=>f.network.Driver='host',
    icc: f=>f.network.Options={},
    cpu: f=>delete f.host.CpuQuota,
    period: f=>f.host.CpuPeriod=50000,
    memory: f=>f.host.Memory=0,
    swap: f=>f.host.MemorySwap=-1,
    pids: f=>f.host.PidsLimit=0,
    nofile: f=>f.host.Ulimits[0].Hard=65536,
    size: f=>f.host.StorageOpt.size='1G',
    storage: f=>delete f.host.StorageOpt,
    logs: f=>f.host.LogConfig.Type='json-file',
    proof: f=>delete f.proof.verified,
    paused: f=>f.info.State.Paused=true,
    dns: f=>f.host.Dns=['127.0.0.1'],
    ambiguous: f=>f.proof.failure='quota',
    ipcmissing: f=>f.host.IpcMode='',
    malformedTimestamp: f=>f.info.State.StartedAt='1',
    orphanedNetwork: f=>delete f.network.Containers,
    missingBindings: f=>delete f.host.Mounts,
    injectedHosts: f=>f.host.ExtraHosts=['host:host-gateway']
};
for (const key of ['PidMode','IpcMode','UTSMode','UsernsMode','CgroupnsMode']) {
    mutations[key]=f=>f.host[key]='host';
    mutations[key+' shared']=f=>f.host[key]='container:peer';
}
for (const [label,mutate] of Object.entries(mutations)) {
    test('deny before start and before exec · '+label,async()=>{
        for (const status of ['created','exited','running']) {
            const f=fixture(status); mutate(f);
            const attempt=status==='running'?f.runtime.run(7,command):f.runtime.open(7);
            await assert.rejects(attempt,refused);
            for(const op of ['start','exec','launch'])assert.equal(f.count(op),0);
            assert.equal(f.audit.length,1);
            assert.equal(f.audit[0].result,'deny');
            assert.ok(f.audit[0].failedChecks.length);
        }
    });
}

test('bad live proof after cold start stops exact container without any exec',async()=>{
    const f=fixture('exited'); f.proof.sentry=false;
    await assert.rejects(f.runtime.open(7),refused);
    assert.equal(f.count('start'),1);assert.equal(f.count('exec'),0);assert.equal(f.count('stop'),1);
    assert.equal(f.audit.at(-1).result,'deny');
});
test('a stopped container cannot be started by an exec or attach',async()=>{
    const f=fixture('exited');
    await assert.rejects(f.runtime.run(7,command),refused);
    assert.equal(f.count('start'),0);assert.equal(f.count('exec'),0);
});
test('wrong saved container never provisions a replacement or starts by name',async()=>{
    const f=fixture('created');
    await assert.rejects(f.runtime.open(7,eid),refused);
    assert.equal(f.count('prepare'),0);assert.equal(f.count('start'),0);
});
test('no cache across exec, restart, recreate or terminal reuse', async()=>{
    const f=fixture();
    const {stream}=await f.runtime.run(7,command);
    await f.runtime.reattach(7,stream);
    assert.equal(f.count('check'),2);
    f.info.State.Pid++;
    await assert.rejects(f.runtime.reattach(7,stream),refused);
    f.host.Privileged=true;
    await assert.rejects(f.runtime.run(7,command),refused);
    assert.equal(f.count('check'),4);assert.equal(f.count('launch'),1);
});
for (const change of ['restart','config','recreate','network']) {
    test('reject '+change+' between exec creation and launch',async()=>{
        const f=fixture();
        f.mocks.exec=async()=>{
            if(change==='restart') f.info.State.StartedAt='2026-12-01T10:00:01Z';
            if(change==='config') f.host.Memory=0;
            if(change==='recreate') f.info.Id=eid;
            if(change==='network') f.network.Containers[eid]={};
        };
        await assert.rejects(f.runtime.run(7,command),refused);
        assert.equal(f.count('exec'),1);assert.equal(f.count('launch'),0);assert.equal(f.count('stop'),1);
    });
}
test('invalid owners never reach either socket',async()=>{
    const f=fixture();
    for(const id of [null,0,'07','7\n','zz-test-1',{},['7']]) await assert.rejects(f.runtime.open(id),refused);
    assert.equal(f.calls.length,0);
});
test('Docker unavailable, malformed reply, failed stop and timeouts are bounded and redacted',async()=>{
    for(const problem of ['inspect','timeout','bad','start','exec','launch','acquire']) {
        const f=fixture(problem==='start'?'created':'running',30);
        const fail=async()=>{throw Error('SECRET /srv/private code');};
        f.mocks.stop=fail;
        if(problem==='timeout') f.mocks.inspect=()=>new Promise(()=>{});
        else if(problem==='bad') f.mocks.inspect=async()=>null;
        else f.mocks[problem]=fail;
        await assert.rejects(problem==='start'?f.runtime.open(7):f.runtime.run(7,command),refused);
        assert.equal(f.audit.at(-1).result,'deny');
        assert.doesNotMatch(JSON.stringify(f.audit),/SECRET|private|main\.py/);
        if(problem!=='acquire')assert.equal(f.count('stop'),1);
    }
});
test('delayed inspect completion cannot start a container after timeout',async()=>{
    const f=fixture('created',20);
    let resolve;
    f.mocks.inspect=()=>new Promise(r=>resolve=r);
    await assert.rejects(f.runtime.open(7),refused);
    resolve(f.info);
    await new Promise(r=>setImmediate(r));
    assert.equal(f.count('start'),0);
});
test('all backend Docker start/exec calls stay inside the verifier',()=>{
    const root=path.join(__dirname,'../backend');
    const files=fs.readdirSync(root,{recursive:true}).filter(file=>/\.(?:[cm]?[jt]s|py|sh)$/.test(file));
    const bypass=/(?:\.\s*(?:exec|start|attach|restart|unpause|runContainer|createContainer|getContainer)\s*\(|\[\s*['"](?:exec|start|attach|restart)['"]\s*\]|dockerode|docker-modem|docker\.sock|child_process|docker\s*\.\s*(?:run|createService)\s*\(|['"]docker['"]|\/containers\/|\/exec\/|docker\s+(?:exec|start|run|restart|attach)\b)/g;
    files.push('../manager/containerRuntime.js','../manager/server.js','../manager/jobs.js','../manager/sandboxHost.js','../manager/sandboxPolicy.js');
    for(const file of files) {
        const code=fs.readFileSync(path.join(root,file),'utf8');
        if(file==='../manager/containerRuntime.js') {
            const dispatch=code.match(/async function ensureSandboxVerified\b[^]*?\n    \}/)?.[0];
            assert.ok(dispatch);
            assert.deepEqual(dispatch.match(/\.(?:exec|start)\(/g),['.start(','.exec(','.start(']);
            assert.doesNotMatch(code.replace(dispatch,''),/\.\s*(?:exec|start|attach|restart|unpause|run|createContainer)\s*\(|\[\s*['"](?:exec|start|attach|restart)['"]\s*\]|child_process/);
        } else {
            const allowed={
                'services/languageServer.js':['.start('],'services/terminalSessions.js':['.start('],
                'server.js':['.attach(']};
            assert.deepEqual(code.match(bypass)||[],allowed[file]||[],file);
        }
    }
});

test('denied terminal reattach closes detached shell before replay',async()=>{
    const f=fixture(), TerminalSessions=require('../backend/services/terminalSessions');
    const sessions=new TerminalSessions(async()=> (await f.runtime.run(7,command)).stream,f.runtime.reattach);
    const socket={emit(){}},replayed=[];
    const handle=await sessions.attach(7,'id',0,socket);
    sessions.detach(handle,socket);
    handle.entry.stream.write('private');
    f.host.CapAdd=['SYS_ADMIN'];
    await assert.rejects(sessions.attach(7,'id',0,{emit:(...args)=>replayed.push(args)}),refused);
    assert.deepEqual(replayed,[]);
    assert.equal(sessions.sessions.size,0);
    assert.equal(f.count('stop'),1);
});
test('Workspace and admin entry points refuse through the same gate before guest I/O', async t=>{
    const {runtime}=require('../backend/services/containerRuntime');
    t.mock.method(require('node:http'),'request',()=>assert.fail('unverified Docker access'));
    const service=require('../backend/services/dockerService');
    const f=fixture();
    f.host.Privileged=true;
    t.mock.method(runtime,'run',(owner,request,body)=>{
        const {spec}=require('../manager/jobs').job({...JSON.parse(JSON.stringify(request)),student:String(owner),...(body==null?{}:{size:Buffer.byteLength(body)})});
        return f.runtime.run(owner,spec,{},request.expected);
    });
    t.mock.method(runtime,'open',f.runtime.open);
    const file='/home/student/workspace/Test/main.py';
    const calls=[
        ()=>service.createContainerForUser(7),
        ()=>service.getContainerStream(7,'','/home/student/workspace'),
        ()=>service.startLanguageServer(7,'/home/student/workspace'),
        ()=>service.runCodeInteractive(7,'Test',null,'python',{},file),
        ()=>service.checkSyntaxInContainer(7,'Test',null,'python',file),
        ()=>service.listFilesInContainer(7,'/home/student'),
        ()=>service.readWorkspaceFile(7,file),
        ()=>service.writeWorkspaceFile(7,file,'abc','a'.repeat(64)),
        ()=>service.setupProjectInContainer(7,'Test','cpp'),
        ()=>require('../backend/scripts/installLanguageTools').installLanguageTools(7)
    ];
    for (const call of calls) await assert.rejects(call,refused);
    assert.equal(f.audit.length,calls.length);
    assert.equal(f.count('exec'),0);
    await assert.rejects(require('../backend/scripts/migrateSudoRuntime').migrate({},7),/migration/i);
});

test('production emits safe errors for terminal and Run, then finishes Run',async()=>{
    const source=fs.readFileSync(require.resolve('../backend/server'),'utf8');
    const on={}, events=[];
    const {SandboxError}=require('../backend/services/containerRuntime');
    const fail=async()=>{throw new SandboxError();};
    const socket={data:{user:{userId:7}},on:(name,fn)=>on[name]=fn,use(){},
        emit:(...values)=>events.push(values)};
    const io={on:(name,fn)=>fn(socket)};
    const code=source.slice(source.indexOf("io.on('connection'"),source.indexOf("security.events.on('revoke'"));
    require('node:vm').runInNewContext(code,{io,require:()=>({attachLanguageSocket(){}}),
        setInterval:()=>({unref(){}}),security:{limit:async()=>false},
        terminalSessions:{detach(){},attach:fail},runCodeInteractive:fail,
        process:{env:{NODE_ENV:'production'}},SandboxError});
    await on['start-terminal-session']({terminalId:'id'});
    await on['run-code-interactive']({});
    assert.equal(events[0][0],'terminal-output');
    assert.ok(events[0][1].includes(refused.message));
    assert.equal(events[1][0],'run-output');
    assert.ok(events[1][1].text.includes(refused.message));
    assert.equal(events[2][0],'run-finished');
});

test('only the static image init runs before live verification',()=>{
    const image=fs.readFileSync(path.join(__dirname,'../docker/Dockerfile'),'utf8');
    assert.match(image,/-static\b.*-o \/educode-init\b/);
    assert.match(image,/^CMD \["\/educode-init"\]$/m);
    assert.doesNotMatch(image,/^(ENTRYPOINT|HEALTHCHECK) /m);
});

test('loss of the host verifier immediately after start stops the pinned ID',async()=>{
    const f=fixture('created');
    const acquire=f.mocks.acquire;
    f.mocks.acquire=(action,id)=>action==='prepare'?acquire(action,id):Promise.reject(Error('offline'));
    await assert.rejects(f.runtime.open(7),refused);
    assert.equal(f.count('stop'),1);
    assert.equal(f.audit.at(-1).container,cid);
    assert.equal(f.count('exec'),0);
});

test('missing or malformed capability/security evidence is not a default',async()=>{
    for(const key of ['CapDrop','CapAdd','SecurityOpt']) {
        for(const value of [undefined,{}]) {
            const f=fixture('created');
            f.host[key]=value;
            await assert.rejects(f.runtime.open(7),refused);
            assert.equal(f.count('start'),0);
        }
    }
});

test('no environment switch disables a verification failure',async()=>{
    const code=['../backend/services/containerRuntime','../manager/containerRuntime'].map(name=>fs.readFileSync(require.resolve(name),'utf8')).join('\n');
    assert.doesNotMatch(code,/process\.env/);
    const f=fixture('running');
    f.proof.sentry=false;
    await assert.rejects(f.runtime.run(7,command),refused);
    assert.equal(f.count('exec'),0);
    assert.equal(f.count('stop'),1);
});

test('a stale detached terminal cannot attach to a recreated instance',async()=>{
    const f=fixture();
    const {stream}=await f.runtime.run(7,command);
    f.proof.instance='d'.repeat(32);
    f.config.Labels['educode.instance']=f.proof.instance;
    f.network.Labels['educode.instance']=f.proof.instance;
    await assert.rejects(f.runtime.reattach(7,stream),refused);
    assert.deepEqual(f.audit.at(-1).failedChecks,['terminal_generation']);
});

test('unconfirmed DNS bootstrap never launches a guest helper', async()=>{
    const f=fixture('created');
    f.proof.dns=['some-host'];
    await assert.rejects(f.runtime.open(7),refused);
    assert.equal(f.count('launch'),0);
    assert.equal(f.count('stop'),1);
});

test('config drift after preflight is rechecked at start dispatch',async()=>{
    const f=fixture('created');
    f.mocks.inspect=async()=>{
        const snapshot=structuredClone(f.info);
        f.host.Memory=0;
        return snapshot;
    };
    await assert.rejects(f.runtime.open(7),refused);
    assert.equal(f.count('start'),0);
    assert.equal(f.count('exec'),0);
});

test('a successful build cannot authorize Run after a policy change',async t=>{
    const {runtime}=require('../backend/services/containerRuntime');
    const service=require('../backend/services/dockerService');
    const f=fixture();
    const events=[];
    t.mock.method(runtime,'run',(owner,request,body)=>{
        const {spec}=require('../manager/jobs').job({...JSON.parse(JSON.stringify(request)),student:String(owner),...(body==null?{}:{size:Buffer.byteLength(body)})});
        return f.runtime.run(owner,spec,{},request.expected);
    });
    t.mock.method(runtime,'demux',(stream,stdout)=>{
        stream.resume();
        setImmediate(()=>{
            stdout.write(Buffer.from('{"success":true,"content":"print(1)"}'));
            stream.end();
        });
    });
    await assert.rejects(service.runCodeInteractive(7,'Test',null,'python',{
        emit(name){events.push(name);if(name==='run-build') f.host.Runtime='runc';}
    },'/home/student/workspace/Test/main.py'),refused);
    assert.ok(events.includes('run-build'));
    assert.equal(f.count('launch'),2);
    assert.equal(f.count('check'),3);
    assert.equal(f.count('stop'),1);
});

test('host protocol rejects oversized, truncated and malformed replies',async t=>{
    const net=require('node:net');
    const host=require('../manager/sandboxHost');
    const {EventEmitter}=require('node:events');
    let next;
    t.mock.method(net,'createConnection',opts=>{
        assert.equal(opts.path,'/run/educode-verify.sock');
        const socket=new EventEmitter();
        socket.setEncoding=()=>{};
        socket.destroy=()=>{socket.destroyed=true;};
        socket.write=data=>{
            assert.equal(data,'["check","7"]\n');
            for (const piece of next) socket.emit('data',piece);
            if(!next.join('').includes('\n'))socket.emit('close');
        };
        return socket;
    });
    for (next of [['bad\n'],['{"ok":1}'],['x'.repeat(9000)],['{}\n{}\n']])
        await assert.rejects(host.acquire('check','7'));
    next=['{"v":','1}\n'];
    const lease=await host.acquire('check','7');
    assert.deepEqual(lease.proof,{v:1});
    lease.release();
    assert.equal(lease.closed,true);
});

test('post-start replacement quarantines the started ID, never the replacement',async()=>{
    const f=fixture('created');
    const acquire=f.mocks.acquire;
    f.mocks.acquire=(action,id)=>{
        if(action==='live') f.proof.container=eid;
        return acquire(action,id);
    };
    await assert.rejects(f.runtime.open(7),refused);
    assert.equal(f.count('stop'),1);
    assert.equal(f.audit.at(-1).container,cid);
    assert.equal(f.count('launch'),0);
});

test('early host refusal stops only a positively identified managed container',async()=>{
    for(const owner of ['7','8']) {
        const f=fixture();
        f.config.Labels['educode.student']=owner;
        f.mocks.acquire=async()=>({proof:{student:'7',failure:'storage'},release(){}});
        await assert.rejects(f.runtime.run(7,command),refused);
        assert.equal(f.count('stop'),owner==='7'?1:0);
        assert.equal(f.count('exec'),0);
    }
});
