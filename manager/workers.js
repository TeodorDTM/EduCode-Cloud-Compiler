'use strict';

const {isDeepStrictEqual:same}=require('node:util');
const {account,fullId}=require('./sandboxPolicy');
const {SandboxError}=require('../shared/protocol');
const home='/home/student';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
function check(ok) {if (!ok) throw new SandboxError();}
function profile(p,b,token) {
    const limit=(Name,Hard)=>({Name,Hard,Soft:Hard});
    return {
        Image:p.image,User:'student',Cmd:['/educode-init'],WorkingDir:'/',
        Labels:{'educode.worker':'v1','educode.job':token,'educode.student':p.student,
            'educode.parent':p.container,'educode.instance':p.instance,'educode.kind':b.kind},
        HostConfig:{
            Runtime:'runsc',PidMode:'',UTSMode:'',UsernsMode:'',NetworkMode:'none',IpcMode:'private',CgroupnsMode:'private',
            Privileged:false,AutoRemove:false,ReadonlyRootfs:true,PublishAllPorts:false,
            CapDrop:['ALL'],SecurityOpt:['no-new-privileges'],RestartPolicy:{Name:'no',MaximumRetryCount:0},
            LogConfig:{Type:'none',Config:{}},Memory:b.memory,MemorySwap:b.memory,PidsLimit:b.pids,
            CpuQuota:b.quota,CpuPeriod:100000,StorageOpt:{size:String(p.sys)},
            Ulimits:[limit('nofile',1024),limit('cpu',b.cpu),limit('nproc',b.pids),limit('fsize',b.file),limit('core',0)],
            Tmpfs:{'/tmp':'rw,nosuid,nodev,exec,size=64m,nr_inodes=4096,mode=1777'},
            Mounts:[{Type:'bind',Source:p.root+'/students/'+p.student+'/home',Target:home,
                BindOptions:{Propagation:'rprivate'}}]
        }
    };
}

const empty=v=>v==null || same(v,[]) || same(v,{});
function validateWorker(info,id,spec,state) {
    const h=info.HostConfig,c=info.Config,s=info.State;
    check(fullId(id) && info.Id===id && id!==spec.Labels['educode.parent'] && info.Image===spec.Image &&
        info.Name==='/edu-job-'+spec.Labels['educode.job'] && info.Path==='/educode-init' && empty(info.Args) &&
        c.User==='student' && c.WorkingDir==='/' && same(c.Cmd,spec.Cmd) && !c.Healthcheck &&
        empty(c.Entrypoint) && empty(c.Volumes) && !h.Init && !h.OomKillDisable && !h.NanoCpus &&
        info.AppArmorProfile!=='unconfined' && info.RestartCount===0 &&
        Object.entries(spec.Labels).every(([k,v])=>c.Labels[k]===v));
    check(s.Status===state && s.Running===(state==='running') && s.Paused===false &&
        s.Dead===false && s.Restarting===false && (s.Running?Number.isSafeInteger(s.Pid)&&s.Pid>0:s.Pid===0));
    for (const [k,v] of Object.entries(spec.HostConfig)) {
        if (k==='Mounts') continue;
        if (k==='Ulimits') check(h[k]?.length===v.length && v.every(l=>h[k].some(x=>same(l,x))));
        else check(same(h[k],v));
    }
    for (const key of ['Binds','VolumesFrom','Devices','DeviceRequests','DeviceCgroupRules','CapAdd',
        'Sysctls','Annotations','Links','Dns','DnsSearch','DnsOptions','ExtraHosts','PortBindings']) check(empty(h[key]));
    for (const k of ['PidMode','UTSMode','UsernsMode']) check(['','private'].includes(h[k]));
    const req=h.Mounts?.[0], mounts=info.Mounts;
    check(h.Mounts?.length===1 && req.Type==='bind' && req.Target===home && !req.ReadOnly &&
        req.BindOptions?.Propagation==='rprivate' && !req.BindOptions.CreateMountpoint &&
        req.Source===spec.HostConfig.Mounts[0].Source);
    const binds=mounts.filter(m=>m.Type==='bind');
    check(binds.length===1 && binds[0].Source===req.Source && binds[0].Destination===home &&
        binds[0].RW===true && binds[0].Propagation==='rprivate' &&
        mounts.every(m=>m===binds[0] || (m.Type==='tmpfs' && m.Destination==='/tmp')));
    check(empty(info.NetworkSettings.Ports) && Object.keys(info.NetworkSettings.Networks).every(key=>key==='none'));
}

async function timed(ms,fn) {
    const controller=new AbortController();
    let timer;
    try {
        return await Promise.race([fn({abortSignal:controller.signal}),new Promise((_,reject)=>{
            timer=setTimeout(()=>{controller.abort();reject(new SandboxError('TIMEOUT'));},ms);
        })]);
    } finally {clearTimeout(timer);}
}

async function dispose(target) {
    try {await timed(1250,target.terminate);}
    catch {
        try {await timed(500,target.kill);} catch { /* Force removal below. */ }
    }
    try {await timed(1500,target.remove);}
    catch (e) {if (e.statusCode!==404) throw new SandboxError('CLEANUP_FAILED');}
    try {await timed(500,target.inspect);}
    catch (e) {if (e.statusCode===404) return;}
    throw new SandboxError('CLEANUP_FAILED');
}

function createWorkers(docker,audit) {
    const owned=new Set(), active=new Map();
    async function freeze(p,writerId) {
        if(blocked) throw new SandboxError('CLEANUP_FAILED');
        const paused=[];
        async function release() {
            let failed=false;
            for(const [id,target,pid,started] of paused.reverse()) {
                try {
                    const info=await timed(800,target.inspect);
                    check(info.Id===id);
                    if(info.State.Paused) {
                        check(info.State.Pid===pid && info.State.StartedAt===started);
                        await timed(1000,target.unpause);
                        const after=await timed(800,target.inspect);
                        check(after.Id===id && after.State.Paused===false);
                    }
                } catch(e) {if(id===p.container || e.statusCode!==404) failed=true;}
            }
            if(failed) {
                blocked=true;
                throw new SandboxError('CLEANUP_FAILED');
            }
        }
        try {
            const ids=[p.container,...[...active].filter(([id,s])=>s===p.student && id!==writerId).map(([id])=>id)];
            for(const id of ids) {
                const target=docker.getContainer(id);
                const before=await timed(800,target.inspect);
                const personal=id===p.container;
                check(before.Id===id && before.HostConfig.Runtime==='runsc' &&
                    before.Config.Labels['educode.student']===p.student &&
                    before.Config.Labels['educode.instance']===p.instance &&
                    (personal?before.State.Pid===p.pid && before.State.StartedAt===p.started:
                        before.Config.Labels['educode.parent']===p.container) &&
                    before.State.Running===true && before.State.Paused===false);
                paused.push([id,target,before.State.Pid,before.State.StartedAt]);
                await timed(1200,target.pause);
                const after=await timed(800,target.inspect);
                check(after.Id===id && after.State.Pid===before.State.Pid && after.State.StartedAt===before.State.StartedAt &&
                    after.State.Running===true && after.State.Paused===true && after.State.Status==='paused');
            }
            return release;
        } catch {
            await release();
            throw new SandboxError('BUSY');
        }
    }

    let blocked=false,reapedRuns=0;
    async function sweep() {
        const list=await timed(3000,({abortSignal})=>docker.listWorkers(abortSignal));
        check(Array.isArray(list) && list.length<=128);
        for (const {Id} of list) {
            check(fullId(Id));
            const target=docker.getContainer(Id);
            let info;
            try {info=await timed(1000,target.inspect);} catch(e) {if(e.statusCode===404)continue;throw e;}
            const labels=info.Config.Labels, token=labels['educode.job'];
            check(info.Id===Id && uuid.test(token) && info.Name==='/edu-job-'+token &&
                labels['educode.worker']==='v1' && account(labels['educode.student']) &&
                /^[a-f0-9]{32}$/.test(labels['educode.instance']) && fullId(labels['educode.parent']) &&
                labels['educode.parent']!==Id && info.HostConfig.Runtime==='runsc');
            if (owned.has(token)) continue;
            await dispose(target);
            if(labels['educode.kind']==='run')reapedRuns++;
            audit({event:'worker_reaped',student:labels['educode.student'],operation:labels['educode.kind']==='run'?'run':'worker',
                timestamp:new Date().toISOString(),id:token,reason:'MANAGER_RESTART',result:'killed'});
        }
    }
    async function reap() {
        try {await sweep();}
        catch (error) {
            blocked=true;
            throw error;
        }
    }
    async function allocate(p,b,token,signal) {
        if (blocked) throw new SandboxError('CLEANUP_FAILED');
        check(uuid.test(token) && !owned.has(token));
        owned.add(token);
        const spec=profile(p,b,token);
        let id,target;
        try {
            id=await docker.createWorker(spec,signal);
            check(fullId(id) && id!==p.container);
            target=docker.getContainer(id);
        } catch(e) {
            owned.delete(token);
            throw e;
        }
        let closing,confirmed,identified=false;
        function identify(info) {
            check(info.Id===id && info.Name==='/edu-job-'+token &&
                Object.entries(spec.Labels).every(([k,v])=>info.Config.Labels[k]===v));
            identified=true;
        }
        async function verify(lease,live,again=false) {
            if (blocked) throw new SandboxError('CLEANUP_FAILED');
            const info=await target.inspect({abortSignal:signal});
            identify(info);
            validateWorker(info,id,spec,live?'running':'created');
            if (!again) confirmed=await lease.confirm(id);
            check(confirmed.worker===id && confirmed.live===live && confirmed.pid===info.State.Pid &&
                confirmed.started===info.State.StartedAt);
        }
        async function alive(abortSignal) {
            const info=await target.inspect({abortSignal});
            return info.Id===id && info.State.Running===true && info.RestartCount===0 &&
                info.State.Pid===confirmed.pid && info.State.StartedAt===confirmed.started;
        }
        async function revalidate(lease,abortSignal) {
            const info=await target.inspect({abortSignal});
            validateWorker(info,id,spec,'running');
            const proof=await lease.confirm(id,true);
            check(proof.worker===id && proof.live===true && proof.pid===confirmed.pid &&
                proof.started===confirmed.started && await alive(abortSignal));
        }
        async function remove() {
            if (!identified) identify(await timed(750,target.inspect));
            await dispose(target);
        }
        function close() {
            return closing??=remove().catch(()=>{
                blocked=true;
                audit({event:'worker_cleanup',timestamp:new Date().toISOString(),id:token,
                    student:p.student,result:'deny',reason:'CLEANUP_FAILED'});
                throw new SandboxError('CLEANUP_FAILED');
            }).finally(()=>{owned.delete(token);active.delete(id);});
        }
        // The caller can already have lost the deadline race while Docker
        // was returning the ID. Keep ownership until removal is confirmed.
        if (signal.aborted || blocked) {
            await close();
            throw new SandboxError(blocked?'CLEANUP_FAILED':'STOP');
        }
        active.set(id,p.student);
        return {id,target,verify,close,revalidate,alive};
    }
    return {allocate,reap,freeze,get reapedRuns(){return reapedRuns;},get blocked(){return blocked;}};
}
module.exports={profile,validateWorker,createWorkers};
