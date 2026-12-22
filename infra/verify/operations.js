'use strict';
const assert=require('node:assert/strict');
const {runtime}=require('../../backend/services/containerRuntime');
const service=require('../../backend/services/dockerService');
const {finished}=require('node:stream/promises');
const [action,...ids]=process.argv.slice(2);
const home='/home/student/workspace', path=home+'/limits.py';
const hold='import subprocess,sys,time\nsubprocess.Popen([sys.executable,"-c","import time;time.sleep(50)"],start_new_session=True)\nprint("ready")\ntime.sleep(50)';
const programs={
    cpu:'import time\nfor i in range(45):\n print(i)\n until=time.monotonic()+0.8\n while time.monotonic()<until: pass\n time.sleep(.2)',
    witness:'print("ok")',
    stdin:'print("ok" if input()=="synthetic" else "unexpected")',
    inherited:'import subprocess,sys\nsubprocess.Popen([sys.executable,"-c","import time;time.sleep(12)"],start_new_session=True)\nprint("ok")',
    output:'for _ in range(4096): print("x"*4096)',
    memory:'import time\nprint("ready")\ntime.sleep(.1)\na=bytearray(300*1024*1024)\nprint("unexpected")',
    pids:'import os,time,resource\nn=resource.getrlimit(resource.RLIMIT_NPROC)[1]\nassert 1<n<=128\nfor i in range(n):\n try: child=os.fork()\n except BlockingIOError:\n  print("ok"); break\n if child==0: time.sleep(8); os._exit(0)\nelse: raise RuntimeError()',
    stop:hold,disconnect:hold,restart:hold
};

async function exercise(id,mode) {
    const t=performance.now(),control=new AbortController();
    let queued,wait=0,first,stop,text='',reason;
    const {stream,inspect}=await runtime.run(id,{op:'run',path,lang:'python'},undefined,{
        signal:control.signal,onState:s=>{
            if(s.state==='queued')queued??=performance.now();
            if(s.state==='starting' && queued)wait=performance.now()-queued;
        }
    });
    if(mode==='stdin')stream.write('synthetic\n');
    stream.on('data',data=>{
        first??=performance.now()-t;
        if(text.length<256)text+=data.toString().slice(0,256);
        if(!['stop','disconnect','restart'].includes(mode) || !text.includes('ready') || stop) return;
        stop=performance.now();
        if(mode==='restart') process.stdout.write('R');
        if(mode==='stop')control.abort('STOP');
        if(mode==='disconnect')stream.destroy();
    });
    try {
        await finished(stream,{writable:false});
        reason=(await inspect()).ExitCode===0?'EXIT':'NONZERO';
    } catch (e) {reason=e.code;}
    finally {stream.destroy();}
    const kill=stop?performance.now()-stop:undefined;
    if(mode==='restart') return assert.equal(reason,'MANAGER_UNAVAILABLE');
    if(mode==='disconnect') assert.ok(stop);
    else if(mode==='memory') assert.ok(reason==='NONZERO' && text.trim()==='ready');
    else {
        const expected={cpu:'TIMEOUT',output:'OUTPUT_LIMIT',stop:'STOP'}[mode]||'EXIT';
        assert.equal(reason,expected);
        if(expected==='EXIT')assert.equal(text.trim(),'ok');
        if(mode==='stop')assert.ok(stop && kill<5000);
        if(mode==='inherited')assert.ok(first!=null && performance.now()-t-first<5000);
    }
    console.log(JSON.stringify({mode,queue_ms:Math.round(wait),first_ms:first==null?null:Math.round(first),
        kill_ms:mode==='stop'?Math.round(kill):undefined,elapsed_ms:Math.round(performance.now()-t)}));
}

async function main() {
    assert.ok(process.getuid()>0 && ids.length>=1 && ids.length<=30 && ids.every(id=>/^9[0-9]{30}$/.test(id)));
    const [id]=ids;
    if(action==='prepare') {
        await service.createContainerForUser(id);
        await service.createFileInContainer(id,home,'limits.py',programs.witness);
        return;
    }
    if(action==='remove')return runtime.remove(id);
    if(action==='class') {
        await service.writeWorkspaceFile(id,path,programs.cpu,(await service.readWorkspaceFile(id,path,'version')).version);
        return Promise.all(ids.map((sid,index)=>exercise(sid,index?'witness':'cpu')));
    }
    if(action==='files') {
        await assert.rejects(runtime.run(id,{op:'upload',path:home+'/big',size:8*1024**2+1}),{code:'FILE_LIMIT'});
        await service.writeWorkspaceFile(id,path,'import os\nos.mkdir("many")\nfor i in range(513): open("many/"+str(i),"w").close()\nprint("ok")',(await service.readWorkspaceFile(id,path,'version')).version);
        await exercise(id,'witness');
        await assert.rejects(service.listFilesInContainer(id,home+'/many'),{code:'ENTRY_LIMIT'});
        await service.deleteInContainer(id,home+'/many');
        return;
    }
    if(action==='native') {
        for(const [lang,ext] of [['c','c'],['cpp','cpp']]) {
            const file=home+'/probe.'+ext;
            await service.createFileInContainer(id,home,'probe.'+ext,'#include <stdio.h>\nint main(){puts("ok");return 0;}');
            const artifact=require('node:crypto').randomUUID();
            await service.checkSyntaxInContainer(id,'',null,lang,file,{artifact});
            const {stream,inspect}=await runtime.run(id,{op:'run',path:file,lang,artifact});
            let out='';
            for await(const data of stream)out+=data;
            assert.equal((await inspect()).ExitCode,0);
            assert.equal(out.trim(),'ok');
        }
        return;
    }
    assert.ok(Object.hasOwn(programs,action));
    await service.writeWorkspaceFile(id,path,programs[action],(await service.readWorkspaceFile(id,path,'version')).version);
    if(action==='stop') {
        const terminal=await service.getContainerStream(id,'',home);
        terminal.resume();
        try {
            await exercise(id,action);
            await runtime.reattach(id,terminal);
            await new Promise((resolve,reject)=>{
                let tail='';
                terminal.on('data',data=>{
                    tail=(tail+data.toString()).slice(-1024);
                    if(tail.includes('shell-ok'))resolve();
                });
                terminal.on('error',reject);
                terminal.write("printf 'shell-%s\\n' ok\n");
            });
        } finally {terminal.destroy();}
    } else await exercise(id,action);
}

main().catch(e=>{
    const code=['TIMEOUT','SANDBOX_UNVERIFIED','BUSY','CLEANUP_FAILED','MANAGER_UNAVAILABLE'].includes(e.code)?e.code:'FAILED';
    console.error('FAIL · operație sintetică',code);
    process.exitCode=1;
});
