'use strict';
const assert = require('node:assert/strict');
const {PassThrough} = require('node:stream');
const {createRuntime} = require('../manager/containerRuntime');

const cid = 'a'.repeat(64), nid = 'b'.repeat(64), eid = 'c'.repeat(64);
const instant = '2026-12-01T10:00:00.123456789Z';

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
    const info = {Id:cid, Name:'/edu_7', Path:'/educode-init',Args:[], Image:'sha256:'+'1'.repeat(64), RestartCount:0,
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
        initialPlan:'free',activePlan:'free',root:'/srv/educode',sys:536870912,verified:true};
    const workers=new Map();
    const mocks = {
        async acquire(action, id) {
            calls.push([action,id]);
            const state = info.State;
            return {proof:{status:state.Status,started:state.StartedAt,
                pid:state.Pid, sentry:state.Running, dns:['1.1.1.1'],dnsScript:'pass', ...proof},async confirm(key){
                    const w=workers.get(key);
                    return {worker:key,pid:w.State.Pid,started:w.State.StartedAt,live:w.State.Running};
                },release(){calls.push(['release']);}};
        },
        async inspect() { return structuredClone(info); },
        async start() { running(); },
        async pause() { Object.assign(info.State,{Status:'paused',Paused:true}); },
        async stop() {},
        async exec() {},
        async launch() {}
    };
    const docker = {
        async createWorker(spec) {
            const id=require('node:crypto').randomBytes(32).toString('hex');
            calls.push(['worker',id]);
            workers.set(id,{Id:id,Image:proof.image,Name:'/edu-job-'+spec.Labels['educode.job'],
                Path:'/educode-init',Args:[],RestartCount:0,NetworkSettings:{Networks:{}},Config:spec,HostConfig:spec.HostConfig,
                Mounts:structuredClone(info.Mounts),State:{...info.State,Status:'created',Running:false,Pid:0}});
            return id;
        },
        getNetwork(id) {assert.equal(id,nid);return {inspect:async()=>structuredClone(network)};},
        getContainer(id) {
            if(id==='edu_7')return {inspect:async()=>structuredClone(info)};
            if (workers.has(id)) {
                const worker=workers.get(id);
                return {
                    async pause(){Object.assign(worker.State,{Status:'paused',Paused:true});},
                    async unpause(){Object.assign(worker.State,{Status:'running',Paused:false});},
                    async inspect(){
                        if (!workers.has(id)) throw Object.assign(Error(),{statusCode:404});
                        const view=structuredClone(worker);
                        mocks.workerInspect?.(view);
                        return view;
                    },
                    async start(){calls.push(['workerStart',id]);Object.assign(worker.State,{Status:'running',Running:true,Pid:321});},
                    async terminate(){calls.push(['terminate',id]);await mocks.terminate?.();},
                    async kill(){calls.push(['kill',id]);},
                    async remove(){calls.push(['remove',id]);await mocks.remove?.();workers.delete(id);},
                    async exec(spec) {
                        const exec=await docker.getContainer(cid).exec(spec);
                        let stream;
                        return {...exec,
                            start:async opts=>stream=await exec.start(opts),
                            inspect:async opts=>{
                                const view={...await exec.inspect(opts),ContainerID:id};
                                if (stream && !stream.readableEnded && !stream.destroyed) {
                                    Object.assign(view,{Running:true,ExitCode:null});
                                    mocks.workerExecStatus?.(view);
                                }
                                return view;
                            }};
                    }
                };
            }
            assert.equal(id,cid);
            return {
                inspect(...args) { calls.push(['inspect',id]);return mocks.inspect(...args); },
                pause(...args) { calls.push(['pause',id]);return mocks.pause(...args); },
                async unpause() {calls.push(['unpause',id]);Object.assign(info.State,{Status:'running',Paused:false});},
                start(...args) { calls.push(['start',id]);return mocks.start(...args); },
                stop(...args) { calls.push(['stop',id]);return mocks.stop(...args); },
                async exec(spec) {
                    calls.push(['exec',id,spec.Cmd]);await mocks.exec();
                    return {id:eid,inspect:async()=>({ID:eid,ContainerID:cid,Running:false,ExitCode:0}),
                        async start() {
                            calls.push(['launch',id]);await mocks.launch();
                            const stream = mocks.stream ? mocks.stream(spec) : new PassThrough();
                            if (spec.Cmd[0]==='sudo') stream.end();
                            streams.push(stream);
                            return stream;
                        }};
                }
            };
        }
    };
    const runtime = createRuntime(docker,mocks,entry=>audit.push(entry),timeout);
    const count = key => calls.filter(([action])=>action===key).length;
    return {runtime,calls,count,audit,mocks,info,host,config,network,proof,streams,workers};
}

module.exports = {fixture, cid, eid};
