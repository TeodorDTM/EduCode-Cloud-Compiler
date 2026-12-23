'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {setup,hash,start,chunk,end,path,part}=require('./transfers-fixture.cjs');
const bytes=Buffer.alloc(part+11,7),a=bytes.subarray(0,part),b=bytes.subarray(part);
const status=uploadId=>({op:'uploadStatus',uploadId});
const abort=uploadId=>({op:'uploadAbort',uploadId});
async function refused(p,code){
    await assert.rejects(async()=>{const r=await p;if(!r.success)throw r;},{code});
}
test('out of order durable acknowledgements, retry only missing, duplicate and lost commit response',async t=>{
    const f=setup(t);
    const {uploadId:id}=await f.call(start(bytes));
    assert.match(id,/^[a-f0-9]{64}$/);
    assert.equal((await f.call(start(bytes))).uploadId,id);
    await f.call(chunk(id,1,b),b);
    f.restart();
    assert.deepEqual((await f.call(status(id))).confirmed,[1]);
    await f.call(chunk(id,1,b),b);
    const other=Buffer.alloc(11,8);
    await refused(f.call(chunk(id,1,other),other),'CHUNK_CONFLICT');
    await refused(f.call(end(id,bytes)),'INCOMPLETE');
    assert.equal(fs.existsSync(f.local),false);
    await f.call(chunk(id,0,a),a);
    const result=await f.call(end(id,bytes));
    assert.equal(result.size,bytes.length);
    assert.equal(result.sha256,hash(bytes));
    assert.match(result.version,/^[a-f0-9]{64}$/);
    f.restart();
    assert.deepEqual(await f.call(end(id,bytes)),result);
    assert.deepEqual(fs.readFileSync(f.local),bytes);
    assert.deepEqual(fs.readdirSync(f.home),['workspace']);
    assert.ok(f.inputs.every(i=>i.locked));
    assert.doesNotMatch(JSON.stringify(f.audit),/data.bin|aaaaaaa/);
});
test('session, account and unguessable ID protect every subsequent operation',async t=>{
    const f=setup(t),{uploadId:id}=await f.call(start(bytes));
    for(const [req,body] of [[status(id)],[chunk(id,0,a),a],[abort(id)],[end(id,bytes)]]){
        await refused(f.call(req,body,2),'UPLOAD_GONE');
        await refused(f.call(req,body,1,'d'.repeat(64)),'UPLOAD_GONE');
        await refused(f.call({...req,uploadId:'0'.repeat(64)},body),'UPLOAD_GONE');
        await refused(f.call({...req,path},body),'INVALID_REQUEST');
    }
    assert.deepEqual((await f.call(status(id))).confirmed,[]);
    await f.call(abort(id));
    await refused(f.call(status(id)),'UPLOAD_GONE');
    assert.deepEqual(fs.readdirSync(f.home),['workspace']);
});
test('plan, shape, unsafe input, length and integrity limits before publication',async t=>{
    const f=setup(t);
    for(const opts of [{chunkSize:0},{chunkSize:part+1},{total:-1},{total:1e11},{sha256:[]},
        {path:path+'/../x'},{path:'/tmp/test'},{path:path+'?'},{path:path+'\n'},{path:'/home/student/.synq-part-x'}])
        await refused(f.call(start(bytes,opts)),'INVALID_REQUEST');
    await refused(f.call(start(bytes,{total:9*1024**2})),'FILE_LIMIT');
    const {uploadId:id}=await f.call(start(bytes));
    await refused(f.call(chunk(id,0,b),b),'INVALID_REQUEST');
    await refused(f.call(chunk(id,2,b),b),'INVALID_REQUEST');
    await refused(f.call(chunk(id,1,b),Buffer.alloc(11)),'HASH_MISMATCH');
    await f.call(chunk(id,0,a),a);
    await f.call(chunk(id,1,b),b);
    await refused(f.call(end(id,a)),'HASH_MISMATCH');
    const stage=f.home+'/'+fs.readdirSync(f.home).find(n=>n.startsWith('.synq-part-'));
    fs.writeFileSync(stage,Buffer.alloc(bytes.length));
    await refused(f.call(end(id,bytes)),'HASH_MISMATCH');
    assert.equal(fs.existsSync(f.local),false);
});
test('empty publication, stale replacement base, keep both once under competing finalizers',async t=>{
    const f=setup(t),data=Buffer.alloc(0);
    fs.writeFileSync(f.local,'A');
    const {uploadId:id}=await f.call(start(data));
    const collision=await f.call(end(id,data));
    assert.equal(collision.code,'EXISTS');
    fs.writeFileSync(f.local,'B');
    const req=end(id,data,{choice:'replace',baseVersion:collision.version});
    await refused(f.call(req),'CONFLICT');
    const keep=end(id,data,{choice:'keep'});
    const results=await Promise.allSettled([f.call(keep),f.call(keep)]);
    assert.ok(results.some(r=>r.value?.fileName==='data (1).bin'));
    assert.equal(fs.readFileSync(f.local,'utf8'),'B');
    assert.equal(fs.statSync(f.home+'/workspace/data (1).bin').size,0);
    assert.equal(fs.readdirSync(f.home+'/workspace').length,2);
    await refused(f.call(req),'CHUNK_CONFLICT');
});
test('bounded staging, expiry even after restart and one cleanup per sweep',async t=>{
    const f=setup(t);
    const {uploadId:id}=await f.call(start(a));
    await f.call(start(b,{key:hash(b)}));
    await refused(f.call(start(bytes,{key:hash(bytes)})),'BUSY');
    f.now+=3600001;f.restart();
    await refused(f.call(status(id)),'UPLOAD_GONE');
    await f.server.sweep();
    assert.equal(fs.readdirSync(f.home).length,2);
    await f.server.sweep();
    assert.deepEqual(fs.readdirSync(f.home),['workspace']);
});
test('quota and inode refusals at allocation, chunk fsync and atomic publication preserve the original',async t=>{
    const f=setup(t);
    fs.writeFileSync(f.local,'A');
    for(const n of [28,122]){
        f.inject='def deny(*args, **kwargs): raise OSError('+n+', "synthetic")\nos.fsync=deny';
        await refused(f.call(start(b)),'NO_SPACE');
        f.inject='';await f.server.sweep();
        assert.equal(fs.readFileSync(f.local,'utf8'),'A');
    }
    const {uploadId:id}=await f.call(start(b));
    f.inject='def deny(*args): raise OSError(122, "synthetic")\nos.pwrite=deny';
    await refused(f.call(chunk(id,0,b),b),'NO_SPACE');
    f.inject='';
    assert.deepEqual((await f.call(status(id))).confirmed,[]);
    await f.call(chunk(id,0,b),b);
    const {version}=await f.call(end(id,b));
    f.inject='def deny(*args, **kwargs): raise OSError(28, "synthetic")\npublish=deny';
    await refused(f.call(end(id,b,{choice:'replace',baseVersion:version})),'NO_SPACE');
    assert.equal(fs.readFileSync(f.local,'utf8'),'A');
    f.inject='';
    assert.equal((await f.call(end(id,b,{choice:'replace',baseVersion:version}))).success,true);
    assert.deepEqual(fs.readFileSync(f.local),b);
});
test('redirected staging fails closed, incomplete cleanup remains bounded and retryable',async t=>{
    const f=setup(t),{uploadId:id}=await f.call(start(b));
    fs.writeFileSync(f.local,'old');
    const stage=f.home+'/'+fs.readdirSync(f.home).find(n=>n.startsWith('.synq-part-'));
    fs.unlinkSync(stage);fs.symlinkSync(f.local,stage);
    await refused(f.call(chunk(id,0,b),b),'UNSAFE');
    await refused(f.call(abort(id)),'UNSAFE');
    assert.equal(fs.readFileSync(f.local,'utf8'),'old');
    f.now+=3600001;await f.server.sweep();
    assert.equal(f.server.health().pendingUploads,1);
    fs.unlinkSync(stage);await f.server.sweep();
    assert.equal(f.server.health().pendingUploads,0);
});
test('disconnect after rename before acknowledgement cannot duplicate keep on restart',async t=>{
    const f=setup(t),{uploadId:id}=await f.call(start(b));
    await f.call(chunk(id,0,b),b);
    fs.writeFileSync(f.local,'before');
    f.inject='real=publish\ndef lose(*a, **k):\n    real(*a, **k)\n    raise SystemExit(1)\npublish=lose';
    const finish=end(id,b,{choice:'keep'});
    await refused(f.call(finish),'UNCERTAIN');
    f.inject='';f.restart();
    await f.server.sweep();
    await refused(f.call(finish),'UNCERTAIN');
    assert.deepEqual(fs.readdirSync(f.home+'/workspace').sort(),['data (1).bin','data.bin']);
    assert.deepEqual(fs.readFileSync(f.home+'/workspace/data (1).bin'),b);
    await f.call(abort(id));
});
test('partial chunk disconnect leaves no confirmation and account removal forgets the manifest',async t=>{
    const f=setup(t),{uploadId:id}=await f.call(start(a));
    const {stream}=await f.client.run(1,{...chunk(id,0,a),size:part,scope:'c'.repeat(64)});
    stream.write(a.subarray(0,123));
    stream.destroy();
    await new Promise(resolve=>setTimeout(resolve,30));
    assert.deepEqual((await f.call(status(id))).confirmed,[]);
    assert.equal(await f.client.remove(1),true);
    await refused(f.call(status(id)),'UPLOAD_GONE');
});
test('manager restart during initialization, after pwrite and after abort converges without a partial target',async t=>{
    const f=setup(t);
    fs.writeFileSync(f.local,'A');
    const crash='real=staged_upload\ndef crash():\n    real()\n    raise SystemExit(1)\nstaged_upload=crash';
    f.inject=crash;
    await refused(f.call(start(b)),'UNCERTAIN');
    f.inject='';f.restart();
    await f.server.sweep();
    assert.deepEqual(fs.readdirSync(f.home),['workspace']);
    const {uploadId:id}=await f.call(start(b));
    f.inject=crash;
    await refused(f.call(chunk(id,0,b),b),'UNCERTAIN');
    f.inject='';f.restart();
    assert.deepEqual((await f.call(status(id))).confirmed,[]);
    assert.deepEqual((await f.call(chunk(id,0,b),b)).confirmed,[0]);
    f.inject=crash;
    await refused(f.call(abort(id)),'UNCERTAIN');
    f.inject='';f.restart();
    assert.ok((await f.call(abort(id))).success);
    assert.deepEqual(fs.readdirSync(f.home),['workspace']);
    assert.equal(fs.readFileSync(f.local,'utf8'),'A');
});
test('start and commit policies stay bound, plan is reread and repeated chunks serialize',async t=>{
    const f=setup(t);
    f.tier='plus';
    const {uploadId:big}=await f.call(start(b,{total:9*1024**2}));
    f.tier='free';
    await refused(f.call(chunk(big,0,a),a),'FILE_LIMIT');
    await f.call(abort(big));
    fs.writeFileSync(f.local,'old');
    const {uploadId:id}=await f.call(start(bytes,{choice:'keep'}));
    await refused(f.call(start(bytes,{choice:'new'})),'CHUNK_CONFLICT');
    const results=await Promise.all([f.call(chunk(id,1,b),b),f.call(chunk(id,0,a),a)]);
    assert.ok(results.some(x=>x.confirmed.length===2));
    assert.equal((await f.call(end(id,bytes))).fileName,'data (1).bin');
    assert.equal(fs.readFileSync(f.local,'utf8'),'old');
    assert.deepEqual(fs.readFileSync(f.home+'/workspace/data (1).bin'),bytes);
});
test('receipt retention follows publication order even for a slow upload started first',async t=>{
    const f=setup(t),empty=Buffer.alloc(0);
    const slow=await f.call(start(empty));
    const completed=[];
    for(let i=0;i<4;i++){
        const {uploadId}=await f.call(start(empty,{path:path+i,key:hash(String(i))}));
        completed.push(uploadId);
        await f.call(end(uploadId,empty));
        f.now++;
    }
    const result=await f.call(end(slow.uploadId,empty));
    f.restart();
    assert.equal(f.server.health().pendingUploads,4);
    await refused(f.call(status(completed[0])),'UPLOAD_GONE');
    assert.deepEqual((await f.call(status(slow.uploadId))).result,result);
});
