'use strict';
// Run only by the lab harness as the installed web account.
const assert=require('node:assert/strict');
const {finished}=require('node:stream/promises');
const {runtime}=require('../../backend/services/containerRuntime');
const {reply}=require('../../backend/services/capture');
const service=require('../../backend/services/dockerService');
const [action,id]=process.argv.slice(2);
const home='/home/student/workspace',path=home+'/synthetic.txt',size=8*1024**2;
const read=()=>service.readWorkspaceFile(id,path,'inspect');
let step='setup';
// Fixed markers only. Never print terminal output or interpret it as code.
function marker(stream,expected,input) {
    return new Promise((resolve,reject)=>{
        let tail='';
        const timer=setTimeout(failed,10000);
        function stop(){
            clearTimeout(timer);
            stream.off('data',data);
            for(const event of ['error','close','end'])stream.off(event,failed);
        }
        function failed(){stop();reject(Error());}
        function data(chunk){
            tail=(tail+chunk.toString()).slice(-1024);
            if(tail.includes(expected)){stop();resolve();}
            else if(tail.includes('ec-failed'))failed();
        }
        for(const event of ['error','close','end'])stream.once(event,failed);
        stream.on('data',data);
        if(input)stream.write(input);
    });
}
async function external(){
    const original=await read();
    assert.equal(original.content,'old');
    const terminal=await service.getContainerStream(id,'',home);
    const shell=command=>marker(terminal,'ec-ok',
        command+" && printf 'ec-%s\\n' ok || printf 'ec-%s\\n' failed\n");
    let run;
    async function stale(base,expected){
        const disk=await read();
        assert.equal(disk.content,expected);
        assert.notEqual(disk.version,base.version);
        await assert.rejects(service.writeWorkspaceFile(id,path,'stale',base.version),
            {code:'CONFLICT',version:disk.version});
        const after=await read();
        assert.equal(after.content,expected);
        assert.equal(after.version,disk.version);
        return disk;
    }
    try {
        step='terminal';
        // Simulate an external editor in the newly created guest only.
        await shell('test "$PWD" = /home/student/workspace && test ! -e .git && '+
            'printf terminal > synthetic.txt && git init -q && git add -- synthetic.txt');
        const fromShell=await stale(original,'terminal');
        console.log('PASS terminal');

        step='run';
        const source=[
            'from pathlib import Path',
            'target = Path("synthetic.txt")',
            'assert target.read_text() == "terminal"',
            'target.write_text("run")',
            'print("ready", flush=True)',
            'assert input() == "continue"',
            'assert target.read_text() == "editor"',
            'print("resumed", flush=True)'
        ].join('\n');
        const program=home+'/external.py';
        await service.createFileInContainer(id,home,'external.py',source);
        const build=await service.checkSyntaxInContainer(id,'',null,'python',program,{report:true});
        assert.equal(build.exitCode,0);
        const result=await runtime.run(id,{op:'run',lang:'python',path:program});
        run=result.stream;
        const end=finished(run,{writable:false}).then(()=>true,()=>false);
        await marker(run,'ready\n');
        const fromRun=await stale(fromShell,'run');
        console.log('PASS run');

        step='resume';
        // The Run process is waiting on stdin and the original shell is live.
        const start=performance.now();
        const saved=await service.writeWorkspaceFile(id,path,'editor',fromRun.version);
        const duration=Math.round(performance.now()-start);
        await marker(run,'resumed\n','continue\n');
        assert.ok(await end);
        assert.equal((await result.inspect()).ExitCode,0);
        await runtime.reattach(id,terminal);
        await shell('test "$(cat synthetic.txt)" = editor');
        console.log('PASS resume · save_ms',duration);

        step='git';
        await shell('git checkout-index -f -- synthetic.txt');
        await stale(saved,'terminal');
        console.log('PASS git');
    } finally {run?.destroy();terminal.destroy();}
}
// Fixed synthetic program. Keep one descriptor across both the stale save and
// the accepted replacement. No files outside the disposable workspace.
async function writer(){
    const original=await read();
    assert.equal(original.content,'old');
    const source=`import hashlib, os, select
from pathlib import Path
target = Path("synthetic.txt")
versions = set()
with target.open("r+b", buffering=0) as handle:
    fd = handle.fileno()
    data = b"old"
    for i in range(2048):
        assert os.pread(fd, 8, 0) == data
        data = f"run{i:04d}".encode()
        assert os.pwrite(fd, data, 0) == len(data)
        info = os.fstat(fd)
        suffix = f":{info.st_size}:{info.st_mtime_ns}:{info.st_mode}"
        versions.add(hashlib.sha256(data + suffix.encode()).hexdigest())
        if i == 1:
            print("writing", flush=True)
        if select.select([0], [], [], 0.005)[0]:
            assert input() in versions
            break
    else:
        raise TimeoutError()
    os.fsync(fd)
    assert target.read_bytes() == data
    print("settled", flush=True)
    assert input() == "published"
    assert os.pread(fd, 8, 0) == data
    assert os.pwrite(fd, b"retired", 0) == 7
    os.fsync(fd)
    assert os.pread(fd, 8, 0) == b"retired"
    assert target.read_bytes() == b"editor"
    print("detached", flush=True)`;
    step='writer_start';
    await service.createFileInContainer(id,home,'writer.py',source);
    const result=await runtime.run(id,{op:'run',lang:'python',path:home+'/writer.py'});
    const run=result.stream;
    const end=finished(run,{writable:false}).then(()=>true,()=>false);
    try {
        await marker(run,'writing\n');
        step='writer_conflict';
        let token;
        try {await service.writeWorkspaceFile(id,path,'stale',original.version);}
        catch(error){
            if(error.code!=='CONFLICT')throw error;
            token=error.version;
        }
        assert.ok(typeof token==='string' && /^[a-f0-9]{64}$/.test(token) && token!==original.version);
        step='writer_version';
        await marker(run,'settled\n',token+'\n');
        const latest=await read();
        assert.match(latest.content,/^run[0-9]{4}$/);
        console.log('PASS conflict');
        step='writer_save';
        const saved=await service.writeWorkspaceFile(id,path,'editor',latest.version);
        step='descriptor';
        await marker(run,'detached\n','published\n');
        assert.ok(await end);
        assert.equal((await result.inspect()).ExitCode,0);
        const after=await read();
        assert.equal(after.content,'editor');
        assert.equal(after.version,saved.version);
        console.log('PASS descriptor');
    } finally {run.destroy();}
}
async function upload(file,data,version) {
    const {stream}=await runtime.run(id,{op:'upload',path:file,choice:version?'replace':'new',baseVersion:version},data);
    return reply(stream,'upload');
}
async function main(){
    assert.ok(process.getuid()>0 && /^9[0-9]{30}$/.test(id));
    if(action==='prepare'){
        await service.createContainerForUser(id);
        await service.createFileInContainer(id,home,'synthetic.txt','old');
    }else if(action==='external'){
        await external();
    }else if(action==='writer'){
        await writer();
    }else if(action==='stall'){
        const {version}=await read();
        const {stream}=await runtime.run(id,{op:'upload',path,size,choice:'replace',baseVersion:version});
        const end=finished(stream,{writable:false}).then(()=>null,e=>e.code);
        stream.resume();
        stream.write(Buffer.alloc(65536,1),e=>{if(!e)process.stdout.write('R');});
        const code=await end;
        assert.ok(['MANAGER_UNAVAILABLE','SANDBOX_RESTART'].includes(code));
    }else if(action==='check'){
        await service.createContainerForUser(id);
        assert.equal((await read()).content,'old');
    }else if(action==='race'){
        for(let i=0;i<4;i++){
            // Two independent manager connections with one common revision.
            const [a,b]=await Promise.all([read(),read()]);
            assert.equal(a.version,b.version);
            const bodies=['one-'+i,'two-'+i];
            const save=k=>service.writeWorkspaceFile(id,path,bodies[k],a.version);
            const responses=await Promise.allSettled([save(0),save(1)]);
            assert.equal(responses.filter(r=>r.status==='fulfilled').length,1);
            const lost=responses.findIndex(r=>r.status==='rejected');
            assert.ok(['BUSY','CONFLICT'].includes(responses[lost].reason.code));
            await assert.rejects(save(lost),{code:'CONFLICT'});
            const won=await save(1-lost);
            assert.equal(won.version,responses[1-lost].value.version);
            assert.equal((await read()).content,bodies[1-lost]);
        }
    }else if(action==='quota'){
        const old=await read(),bytes=Buffer.alloc(size,65);
        for(let i=0;i<31;i++)await upload(home+'/fill-'+i,bytes);
        await assert.rejects(upload(path,bytes,old.version),{code:'NO_SPACE'});
        const after=await read();
        assert.equal(after.version,old.version);
        assert.equal(after.content,old.content);
    }else if(action==='remove'){
        await runtime.remove(id);
    }else throw Error();
}
main().catch(e=>{
    const code=['BUSY','NO_SPACE','CONFLICT','CLEANUP_FAILED','TIMEOUT','SANDBOX_UNVERIFIED'].includes(e.code)?e.code:'FAILED';
    console.error('FAIL · client sintetic',['external','writer'].includes(action)?step:'publication',code);
    process.exitCode=1;
});
