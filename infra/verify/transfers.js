'use strict';
// Internal client launched only after publication.py has verified the empty
// lab and created this exact synthetic account. No parameterized paths.
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {finished}=require('node:stream/promises');
const {setTimeout:delay}=require('node:timers/promises');
const {runtime}=require('../../backend/services/containerRuntime');
const {reply}=require('../../backend/services/capture');
const {openDownload}=require('../../backend/services/downloads');
const service=require('../../backend/services/dockerService');
const [action,id]=process.argv.slice(2);
const home='/home/student/workspace',path=home+'/synthetic.txt',large=home+'/large.bin';
const sha=()=>createHash('sha256');
const hash=data=>sha().update(data).digest('hex');
const part=Buffer.alloc(524288,65),count=16,total=count*part.length;
const scope=hash('synthetic-'+id);
const checksum=()=>{
    const digest=sha();
    for(let i=0;i<count;i++)digest.update(part);
    return digest.digest('hex');
};
async function call(job,body){
    const r=await runtime.run(id,{...job,scope},body);
    return r.stream?reply(r.stream,job.op):r;
}
const start=path=>call({op:'uploadStart',path,key:hash(path),total,chunkSize:part.length,sha256:checksum()});
const chunk=(uploadId,index)=>({op:'uploadChunk',uploadId,index,sha256:hash(part)});
async function interrupt(uploadId,kill){
    const {stream}=await runtime.run(id,{...chunk(uploadId,1),scope,size:part.length});
    const result=finished(stream,{writable:false}).then(()=>null,e=>e.code);
    stream.resume();
    await new Promise((resolve,reject)=>stream.write(part.subarray(0,65536),e=>e?reject(e):resolve()));
    if(kill)process.stdout.write('R'); // parent checks worker ownership before KILL
    else stream.destroy();
    assert.ok(await result);
}
async function download(file,size,expected,slow=false){
    const d=await openDownload(id,file);
    assert.equal(d.sha256,expected);
    assert.equal(d.size,size);
    const digest=sha();
    let n=0;
    for await(const b of d.body){
        if(!size)assert.fail();
        const cut=Math.min(b.length,Math.max(1,Math.floor(size/4)-n));
        digest.update(b.subarray(0,cut));n+=cut;
        if(n>=Math.floor(size/4))break;
    }
    await delay(1200);
    const rest=await openDownload(id,file,'bytes='+n+'-',d.etag);
    assert.equal(rest.status,size?206:416);
    for await(const b of rest.body){
        assert.ok(b.length<=65536);
        digest.update(b);n+=b.length;
        if(slow)await delay(Math.ceil(b.length/512)); // about 512 KiB/s
    }
    assert.equal(n,size);
    assert.equal(digest.digest('hex'),expected);
}
async function main(){
    assert.ok(process.getuid()>0 && /^9[0-9]{30}$/.test(id) && process.argv.length===4);
    const marker=Buffer.alloc(32);
    assert.equal(require('node:fs').readSync(0,marker),32);
    assert.equal(marker.toString(),'!'+id);
    if(action==='stall'){
        const {uploadId}=await start(large);
        await call(chunk(uploadId,0),part);
        await interrupt(uploadId,false);
        await delay(1500);
        assert.deepEqual((await call({op:'uploadStatus',uploadId})).confirmed,[0]);
        await interrupt(uploadId,true);
    }else if(action==='resume'){
        const {uploadId,confirmed}=await start(large);
        assert.deepEqual(confirmed,[0]);
        for(let i=1;i<count;i++)await call(chunk(uploadId,i),part);
        const saved=await call({op:'uploadFinish',uploadId,sha256:checksum()});
        assert.equal(saved.sha256,checksum());
        assert.equal(saved.size,total);
        console.log('PASS reluare · 1 confirmat, 15 trimise');
        await service.createFileInContainer(id,home,'empty','');
        await download(home+'/empty',0,hash(''));
        await download(path,3,hash('old'));
        const generator=home+'/sparse.py';
        await service.createFileInContainer(id,home,'sparse.py',
            'with open("/home/student/workspace/sparse.bin","xb") as f:\n    f.truncate(4194304)\n');
        const run=await runtime.run(id,{op:'run',path:generator,lang:'python'});
        run.stream.resume();
        await finished(run.stream,{writable:false});
        assert.equal((await run.inspect()).ExitCode,0);
        const zeros=Buffer.alloc(65536),digest=sha();
        for(let i=0;i<64;i++)digest.update(zeros);
        await download(home+'/sparse.bin',4194304,digest.digest('hex'));
        console.log('PASS SHA-256 · gol, mic, rar');
    }else if(action==='slow'){
        const before=process.memoryUsage().rss;
        await download(large,total,checksum(),true);
        const growth=process.resourceUsage().maxRSS*1024-before;
        assert.ok(growth<48*1024**2);
        console.log('PASS SHA-256 · mare, lent · client RSS delta',growth);
    }else if(action==='quota'){
        const old=await service.readWorkspaceFile(id,path,'inspect');
        const {uploadId}=await start(path);
        await call(chunk(uploadId,0),part);
        // Existing 8 MiB + staging 8 MiB + 29 x 8 MiB leaves less
        // than the final sibling requires on the verified 256 MiB plan.
        const data=Buffer.alloc(total,42);
        for(let i=0;i<29;i++){
            const {stream}=await runtime.run(id,{op:'upload',path:home+'/fill-'+i},data);
            await reply(stream,'upload');
        }
        for(let i=1;i<count;i++)await call(chunk(uploadId,i),part);
        await assert.rejects(call({op:'uploadFinish',uploadId,choice:'replace',baseVersion:old.version,
            sha256:checksum()}),{code:'NO_SPACE'});
        assert.deepEqual(await service.readWorkspaceFile(id,path,'inspect'),old);
        await call({op:'uploadAbort',uploadId});
        console.log('PASS cotă · original intact');
    }else assert.fail();
}
main().catch(()=>{console.error('FAIL · transfer sintetic');process.exitCode=1;});
