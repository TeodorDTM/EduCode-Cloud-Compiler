'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {fixture}=require('./sandbox-fixture.cjs');
const {policy}=require('../manager/limits');
const {profile,validateWorker,createWorkers}=require('../manager/workers');
const id='d'.repeat(64),token=randomUUID();
function fake() {
    const {proof}=fixture();
    const p=policy('run','free');
    const spec=profile(proof,p,token);
    const info={Id:id,Image:proof.image,Name:'/edu-job-'+token,Config:spec,HostConfig:spec.HostConfig,
        State:{Status:'created',Running:false,Paused:false,Restarting:false,Dead:false,Pid:0},
        Path:'/educode-init',Args:[],RestartCount:0,NetworkSettings:{Networks:{}},
        Mounts:[{Type:'bind',Source:spec.HostConfig.Mounts[0].Source,Destination:'/home/student',Propagation:'rprivate',RW:true}]};
    const events=[];
    let exists=true;
    const target={
        async inspect(){if(!exists)throw Object.assign(Error(),{statusCode:404});return structuredClone(info);},
        async terminate(){events.push('TERM');throw Error();},
        async kill(){events.push('KILL');},
        async remove(){events.push('remove');exists=false;}
    };
    const docker={getContainer(key){assert.equal(key,id);return target;},
        listWorkers:async()=>[{Id:id}],createWorker:async()=>id};
    return {events,info,p,proof,spec,target,docker};
}
for(const key of ['Memory','MemorySwap','PidsLimit','CpuQuota','CpuPeriod','Runtime','SecurityOpt','CapDrop','ReadonlyRootfs',
    'NetworkMode','Ulimits','Mounts','LogConfig','Tmpfs','RestartPolicy','Privileged']) test('worker refuses drift in '+key,()=>{
    const {info,spec}=fake();
    const changed=structuredClone(info);
    validateWorker(info,id,spec,'created');
    delete changed.HostConfig[key];
    assert.throws(()=>validateWorker(changed,id,spec,'created'));
});
test('worker denies replacement, foreign home, wrong image or unexpected network',()=>{
    const {info,spec}=fake();
    for(const mutate of [x=>x.Id='a'.repeat(64),x=>x.Image='bad',x=>x.Mounts[0].Source='/',
        x=>x.NetworkSettings.Networks.bridge={},x=>x.Config.Labels['educode.student']='8']) {
        const changed=structuredClone(info);
        mutate(changed);
        assert.throws(()=>validateWorker(changed,id,spec,'created'));
    }
});
test('startup reaps labeled workers, escalates and verifies removal',async()=>{
    const {docker,events}=fake(),audit=[];
    await createWorkers(docker,r=>audit.push(r)).reap();
    assert.deepEqual(events,['TERM','KILL','remove']);
    assert.equal(audit[0].reason,'MANAGER_RESTART');
});
test('a late Docker create after Stop cannot leave a permanently owned worker',async()=>{
    const {docker,events,proof,p}=fake();
    const controller=new AbortController();
    const workers=createWorkers(docker,()=>{});
    docker.createWorker=async()=>{controller.abort();return id;};
    await assert.rejects(workers.allocate(proof,p,token,controller.signal));
    assert.deepEqual(events,['TERM','KILL','remove']);
    assert.equal(workers.blocked,false);
});
test('failed orphan cleanup blocks new workers even during a periodic sweep',async()=>{
    const {docker,target,proof,p}=fake();
    const workers=createWorkers(docker,()=>{});
    target.remove=async()=>{};
    await assert.rejects(workers.reap());
    assert.equal(workers.blocked,true);
    await assert.rejects(workers.allocate(proof,p,randomUUID(),new AbortController().signal),{code:'CLEANUP_FAILED'});
});
test('startup refuses to reap an unrelated container and fails closed on unconfirmed removal',async()=>{
    for(const failure of ['foreign','remove']) {
        const {docker,info,target,events}=fake();
        if (failure==='foreign') info.Name='/edu_7';
        else target.remove=async()=>{};
        await assert.rejects(createWorkers(docker,()=>{}).reap());
        if (failure==='foreign') assert.deepEqual(events,[]);
    }
});
test('live proof and second inspect required, worker is removed without stopping the terminal',async()=>{
    for (const bad of ['static','live','recheck','proof','ok']) {
        const f=fixture();
        let n=0;
        f.mocks.workerInspect=view=>{
            if (++n===({static:1,live:3,recheck:4})[bad]) view.HostConfig.Memory=0;
        };
        if (bad==='proof') {
            const acquire=f.mocks.acquire;
            f.mocks.acquire=async(...args)=>({...await acquire(...args),confirm:async()=>({})});
        }
        const attempt=f.runtime.run(7,{Cmd:['python3','main.py']},
            {tier:'free',worker:policy('run','free'),id:randomUUID()});
        if (bad==='ok') {
            const result=await attempt;
            assert.equal(await result.alive(),true);
            f.info.State.Pid++;
            assert.equal(await result.alive(),false);
            result.stream.destroy();
            await Promise.all([result.cleanup(),result.cleanup()]);
        } else await assert.rejects(attempt);
        assert.equal(f.count('launch'),Number(bad==='ok'));
        assert.equal(f.count('stop'),0);
        assert.equal(f.count('remove'),1);
        assert.equal(f.workers.size,0);
    }
});
