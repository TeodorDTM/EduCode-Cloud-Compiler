'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {setup,path,hash}=require('./transfers-fixture.cjs');
const {openDownload,sample,attachment}=require('../backend/services/downloads');
function reader(t){
    const f=setup(t);
    const open=(range,ifRange)=>openDownload(1,path,range,ifRange,f.client);
    const read=async(...args)=>{
        const download=await open(...args);
        const pieces=[];
        for await(const piece of download.body){
            assert.ok(piece.length<=65536);
            pieces.push(piece);
        }
        return {...download,bytes:Buffer.concat(pieces)};
    };
    return {...f,open,read,sample:()=>sample(1,path,f.client)};
}
test('empty, small, maximum and sparse originals and interrupted ranges preserve SHA-256',async t=>{
    const f=reader(t);
    for(const n of [0,7,8*1024**2,2048003]){
        fs.writeFileSync(f.local,Buffer.alloc(n===2048003?3:n,0xd7));
        fs.truncateSync(f.local,n);
        const expected=hash(fs.readFileSync(f.local));
        const first=await f.read();
        assert.equal(first.sha256,expected);
        assert.equal(hash(first.bytes),expected);
        assert.equal(first.status,200);
        if(!n)continue;
        const cut=Math.ceil(n/3);
        const rest=await f.read('bytes='+cut+'-',first.etag);
        assert.equal(rest.status,206);
        assert.equal(hash(Buffer.concat([first.bytes.subarray(0,cut),rest.bytes])),expected);
    }
    fs.truncateSync(f.local,8*1024**2+1);
    await assert.rejects(f.open(),{code:'FILE_LIMIT'});
});
test('strong Task 11 token, open, suffix and clipped ranges, malformed or unsatisfiable, stale If-Range',async t=>{
    const f=reader(t);
    fs.writeFileSync(f.local,'abcdef');
    const {etag}=await f.read();
    const meta=fs.statSync(f.local,{bigint:true});
    assert.equal(etag,'"'+hash('abcdef:6:'+meta.mtimeNs+':'+meta.mode)+'"');
    for(const [range,text] of [['1-3','bcd'],['-2','ef'],['3-','def'],['3-99','def'],['-99','abcdef']]){
        const d=await f.read('bytes='+range);
        assert.equal(d.status,206);assert.equal(d.bytes.toString(),text);
    }
    for(const range of ['1-0','6-','-0','1-2,4-5','-','xyz','9'.repeat(100)+'-']){
        const d=await f.read('bytes='+range);
        assert.equal(d.status,416);assert.equal(d.bytes.length,0);assert.equal(d.size,6);
    }
    for(const validator of ['W/'+etag,'bogus','"old"'])assert.equal((await f.read('bytes=1-',validator)).status,200);
    fs.writeFileSync(f.local,'ABCDEF');
    assert.equal((await f.read('bytes=4-',etag)).bytes.toString(),'ABCDEF');
    fs.truncateSync(f.local);
    assert.equal((await f.read('bytes=0-')).status,416);
});
test('descriptor policy for samples and downloads rejects symlinks, hardlinks, folders and special files',async t=>{
    const f=reader(t);
    fs.writeFileSync(f.home+'/other','secret');
    for(const make of [()=>fs.mkdirSync(f.local),()=>fs.symlinkSync(f.home+'/other',f.local),
        ()=>fs.linkSync(f.home+'/other',f.local),()=>{
            const created=require('node:child_process').spawnSync('mkfifo',[f.local],{timeout:3000});
            assert.equal(created.status,0);
            assert.ok(fs.lstatSync(f.local).isFIFO());
        }]){
        make();
        await assert.rejects(f.open(),{code:'UNSAFE'});
        await assert.rejects(f.sample(),{code:'UNSAFE'});
        fs.rmSync(f.local,{recursive:true});
    }
    fs.renameSync(f.home+'/workspace',f.home+'/moved');
    fs.symlinkSync(f.home+'/moved',f.home+'/workspace');
    await assert.rejects(f.open());
});
test('samples distinguish empty, UTF-8 including a split final code point, invalid and unknown data, oversized metadata only',async t=>{
    const f=reader(t);
    for(const [bytes,kind] of [['','empty'],['<script>alert(1)</script>ț','text'],['a'.repeat(4095)+'ț','text'],
        [Buffer.from([0xc3]),'hex'],[Buffer.from([1,0,2]),'hex'],[Buffer.alloc(50000),'hex']]){
        fs.writeFileSync(f.local,bytes);
        const s=await f.sample();
        assert.equal(s.kind,kind);
        assert.equal(s.size,Buffer.byteLength(bytes));
        assert.ok(s.text.length<=4096*3);
        if(kind==='text')assert.equal(s.text,bytes.length===4096?'a'.repeat(4095):bytes);
    }
    fs.truncateSync(f.local,30*1024**2);
    const s=await f.sample();
    assert.equal(s.kind,'metadata');assert.equal(s.text,'');
});
test('attachment filenames cannot set a header or scriptable MIME type',()=>{
    const h=attachment('/home/student/workspace/ș (1)\'%.svg');
    assert.match(h,/^attachment; filename="download"; filename\*=UTF-8''%C8%99%20%281%29%27%25.svg$/);
    assert.throws(()=>attachment('/home/student/workspace/x\r\nSet-Cookie:a'));
});
test('a late read failure, change, oversized header or short body never releases the final block',async()=>{
    const {Readable}=require('node:stream');
    const header={success:true,version:'a'.repeat(64),sha256:'b'.repeat(64),size:5,status:200,start:0,length:5};
    for(const [meta,body,exit] of [[header,'abcd',0],[header,'abcde',75],[header,'abcde',0],[header,'abcdef',0],
        [{...header,version:'x'},'abcde',0],[{...header,extra:'a'.repeat(1025)},'abcde',0]]){
        let sent=0;
        const client={run:async()=>({stream:Readable.from([Buffer.from(JSON.stringify(meta)+'\n'+body)]),
            inspect:async()=>({ExitCode:exit})})};
        await assert.rejects(async()=>{
            const d=await openDownload(1,path,undefined,undefined,client);
            for await(const piece of d.body)sent+=piece.length;
        });
        assert.equal(sent,0);
    }
});
test('a slow consumer pulls bounded blocks and cancellation releases the source early',async()=>{
    const {Readable}=require('node:stream');
    let generated=0;
    const header={success:true,version:'a'.repeat(64),sha256:'b'.repeat(64),size:8388608,status:200,start:0,length:8388608};
    const stream=Readable.from((async function*(){
        yield Buffer.from(JSON.stringify(header)+'\n');
        while(++generated<=128)yield Buffer.alloc(65536);
    })());
    const d=await openDownload(1,path,undefined,undefined,{run:async()=>({stream})});
    assert.ok(generated<=1);
    const {value}=await d.body.next();
    assert.equal(value.length,65536);
    await new Promise(resolve=>setImmediate(resolve));
    assert.ok(generated<=4);
    await d.body.return();
    assert.ok(stream.destroyed);
});
