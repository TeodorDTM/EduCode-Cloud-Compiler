'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {PassThrough} = require('node:stream');
const fs = require('node:fs');
const path = require('node:path');
const {createRuntime} = require('../backend/services/containerRuntime');

const cid = 'a'.repeat(64), nid = 'b'.repeat(64), eid = 'c'.repeat(64);
const instant = '2026-12-01T10:00:00.123456789Z';
const command = {User:'student', Cmd:['python3','main.py']};

function fixture(status = 'running', timeout = 1000) {
    const calls = [], audit = [], streams = [];
    const name = 'educode-user-7', instance = 'e'.repeat(32);
    const home = '/srv/educode/students/7/home', target = '/home/student';
    const labels = {'educode.student':'7','educode.managed':'true','educode.instance':instance};
    const network = {Name:name, Id:nid, Labels:{...labels}, Driver:'bridge', Internal:false,
        EnableIPv6:false, Options:{'com.docker.network.bridge.enable_icc':'false'}, Containers:{}};
    const host = {Runtime:'runsc', Privileged:false, AutoRemove:false, PublishAllPorts:false,
        NetworkMode:name, IpcMode:'private', PidMode:'', UTSMode:'', UsernsMode:'', CgroupnsMode:'private',
        CapAdd:null, CapDrop:null, SecurityOpt:null, RestartPolicy:{Name:'no',MaximumRetryCount:0},
        Mounts:[{Type:'bind', Source:home, Target:target, BindOptions:{Propagation:'rprivate'}}],
        StorageOpt:{size:'536870912'}, Memory:536870912, MemorySwap:536870912, PidsLimit:256,
        CpuPeriod:100000, CpuQuota:50000, Ulimits:[{Name:'nofile',Soft:1024,Hard:1024}],
        LogConfig:{Type:'none',Config:{}}};
    const config = {User:'student', Labels:{...labels,'educode.plan':'free'}, Cmd:['/educode-init'], Entrypoint:null};
    const info = {Id:cid, Name:'/edu_7', Image:'sha256:'+'1'.repeat(64), RestartCount:0,
        Config:config, HostConfig:host, NetworkSettings:{Networks:{[name]:{NetworkID:''}}},
        Mounts:[{Type:'bind',Source:home,Destination:target,RW:true,Propagation:'rprivate'}],
        State:{Status:status,Running:false,Pid:0,StartedAt:'0001-01-01T00:00:00Z',Paused:false,Restarting:false,Dead:false}};
    function running() {
        Object.assign(info.State,{Status:'running',Running:true,Pid:1234,StartedAt:instant});
        network.Containers[cid]={EndpointID:eid};
        info.NetworkSettings.Networks[name]={NetworkID:nid,EndpointID:eid};
    }
    if (status === 'running') running();
    const proof = {v:1,student:'7',container:cid,network:nid,image:info.Image,instance,
        initialPlan:'free',root:'/srv/educode',sys:536870912,verified:true};
    const mocks = {
        async acquire(action, id) {
            calls.push([action,id]);
            const state = info.State;
            return {proof:{status:state.Status,started:state.StartedAt,
                pid:state.Pid, sentry:state.Running, ...proof},release(){calls.push(['release']);}};
        },
        async inspect() { return structuredClone(info); },
        async start() { running(); },
        async stop() {},
        async exec() {},
        async launch() {}
    };
    const docker = {
        getNetwork(id) {assert.equal(id,nid);return {inspect:async()=>structuredClone(network)};},
        getContainer(id) {
            assert.equal(id,cid);
            return {
                inspect(...args) { calls.push(['inspect',id]);return mocks.inspect(...args); },
                start(...args) { calls.push(['start',id]);return mocks.start(...args); },
                stop(...args) { calls.push(['stop',id]);return mocks.stop(...args); },
                async exec(spec) {
                    calls.push(['exec',id,spec.Cmd]);await mocks.exec();
                    return {id:eid,inspect:async()=>({ID:eid,ContainerID:cid,Running:false,ExitCode:0}),
                        async start() {
                            calls.push(['launch',id]);await mocks.launch();
                            const stream = new PassThrough();
                            streams.push(stream);
                            return stream;
                        }};
                }
            };
        }
    };
    const runtime = createRuntime(docker,mocks,entry=>audit.push(entry),timeout);
    const count = key => calls.filter(([action])=>action===key).length;
    return {runtime,calls,count,audit,mocks,info,host,config,network,proof,streams};
}

const refused = {code:'SANDBOX_UNVERIFIED', message:'Mediul de lucru nu a putut fi verificat.'};

for (const status of ['created','exited','running']) {
    test('open '+status+' pins the inspected ID and verifies before use', async () => {
        const f = fixture(status);
        assert.equal(await f.runtime.open(7),cid);
        assert.equal(f.count('start'),status==='running'?0:1);
        assert.equal(f.count('prepare'),1);
        if (status!=='running') {
            assert.ok(f.calls.findIndex(([op])=>op==='inspect') < f.calls.findIndex(([op])=>op==='start'));
            assert.equal(f.count('check'),1);
        }
        await f.runtime.run(7,command);
        assert.equal(f.count('exec'),1);
        assert.equal(f.count('launch'),1);
        assert.equal(f.count('release'),f.count('prepare')+f.count('check'));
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
    paused: f=>f.info.State.Paused=true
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
    const bypass=/(?:\.\s*(?:exec|start|attach|restart|unpause|runContainer|createContainer|getContainer)\s*\(|\[\s*['"](?:exec|start|attach|restart)['"]\s*\]|dockerode|docker-modem|docker\.sock|\/containers\/|\/exec\/|docker\s+(?:exec|start|run|restart|attach)\b)/g;
    for(const file of files) {
        const code=fs.readFileSync(path.join(root,file),'utf8');
        if(file==='services/containerRuntime.js') {
            const dispatch=code.match(/async function ensureSandboxVerified\b[^]*?\n    \}/)?.[0];
            assert.ok(dispatch);
            assert.deepEqual(dispatch.match(/\.(?:exec|start)\(/g),['.start(','.exec(','.start(']);
            assert.doesNotMatch(code.replace(dispatch,''),/\.(?:exec|start|attach|restart|unpause)\s*\(/);
        } else {
            const allowed={'services/accountDeletion.js':['.getContainer('],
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
    t.mock.method(require('dockerode').prototype,'listContainers',async()=>assert.fail('unverified Docker access'));
    const service=require('../backend/services/dockerService');
    const f=fixture();
    f.host.Privileged=true;
    t.mock.method(runtime,'run',f.runtime.run);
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
        ()=>service.writeWorkspaceFile(7,file,'abc'),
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
