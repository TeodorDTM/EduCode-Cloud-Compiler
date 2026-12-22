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
async function upload(file,data,version) {
    const {stream}=await runtime.run(id,{op:'upload',path:file,choice:version?'replace':'new',baseVersion:version},data);
    return reply(stream,'upload');
}
async function main(){
    assert.ok(process.getuid()>0 && /^9[0-9]{30}$/.test(id));
    if(action==='prepare'){
        await service.createContainerForUser(id);
        await service.createFileInContainer(id,home,'synthetic.txt','old');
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
    console.error('FAIL · client sintetic',code);
    process.exitCode=1;
});
