'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes,createHash}=require('node:crypto');
const {SHA256,transfer,pending,controls}=require('../js/file-upload');
const {saveStream,formatSample}=require('../js/file-download');
const hash=data=>createHash('sha256').update(data).digest('hex');
const root='/home/student/cloud';
const size=524288;
const file=data=>Object.assign(new Blob([data]),{name:'private.txt',arrayBuffer(){throw Error('whole file read');}});
function fixture(){
    const saved=new Map(),progress=[],calls=[],confirmed=new Set(),id='1'.repeat(64);
    const storage={getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v),removeItem:k=>saved.delete(k)};
    let start;
    const post=async(action,body)=>{
        calls.push([action,body.index]);
        if(action==='start')start=body;
        if(action==='chunk'){
            assert.equal(hash(Buffer.from(body.data,'base64')),body.sha256);
            confirmed.add(body.index);
        }
        if(action==='finish')return {success:true,fileName:'private.txt',sha256:body.sha256,size:start.total};
        return {...start,uploadId:id,expires:Date.now()+3600000,confirmed:[...confirmed],success:true};
    };
    return {options:{root,userId:7,storage,progress:n=>progress.push(n),post,wait:async()=>{}},calls,saved,confirmed,progress};
}
test('incremental SHA-256 agrees with Node across padding boundaries and many blocks',()=>{
    for(const n of [0,1,55,56,63,64,65,112,128,1000000]){
        const data=randomBytes(n),d=new SHA256();
        for(let i=0;i<n;i+=997)d.update(data.subarray(i,i+997));
        assert.equal(d.hex(),hash(data));
    }
});
test('pause blocks further sends and reconnect reconciles a lost acknowledgement',async()=>{
    const f=fixture(),control=controls();
    let paused;
    const stop=new Promise(resolve=>{paused=resolve;});
    const p=transfer(file(Buffer.alloc(size+43)),{...f.options,control,post:async(action,body)=>{
        const data=await f.options.post(action,body);
        if(action==='chunk' && body.index===0){control.pause();paused();throw TypeError('offline');}
        return data;
    }});
    await stop;await new Promise(r=>setImmediate(r));
    assert.deepEqual([...f.confirmed],[0]);
    control.resume();
    assert.equal((await p).success,true);
    assert.deepEqual(f.calls.filter(([a])=>a==='chunk').map(([,i])=>i),[0,1]);
    assert.ok(f.calls.some(([a])=>a==='status'));
    assert.equal(f.progress.at(-1),100);
});
test('tab reload uses only scoped expiring IDs, verifies reselected bytes and skips confirmed slices',async()=>{
    const f=fixture(),data=Buffer.alloc(size*2,7);
    await assert.rejects(transfer(file(data),{...f.options,post:async(action,b)=>{
        const r=await f.options.post(action,b);
        if(action==='chunk')throw Error('tab closed');
        return r;
    }}));
    const store=JSON.stringify([...f.saved]);
    assert.doesNotMatch(store,/private|cloud|070707/);
    assert.ok(store.length<512);
    assert.equal(pending(8,f.options.storage).length,0);
    assert.equal(pending(7,f.options.storage).length,1);
    f.calls.length=0;
    await transfer(file(data),f.options);
    assert.deepEqual(f.calls,[['status',undefined],['chunk',1],['finish',undefined]]);
    assert.ok(f.progress.includes(50));
    assert.equal(pending(7,f.options.storage).length,0);
});
test('network loss backs off and asks for status before retrying',async()=>{
    const f=fixture(),delays=[];
    let failed=false;
    await transfer(file(Buffer.from('test')),{...f.options,wait:async n=>delays.push(n),post:async(a,b)=>{
        if(a==='chunk' && !failed){failed=true;throw TypeError('network');}
        return f.options.post(a,b);
    }});
    assert.deepEqual(delays,[2000]);
    assert.deepEqual(f.calls.map(c=>c[0]),['start','status','chunk','finish']);
});
function response(data,offset,total,etag,cut=false){
    const headers={'Content-Length':String(total-offset),ETag:etag,'X-Content-SHA256':hash('abcdef')};
    if(offset)headers['Content-Range']='bytes '+offset+'-'+(total-1)+'/'+total;
    return new Response(data,{status:offset?206:200,headers});
}
test('download writes with backpressure, retries from the exact offset and never appends a different version',async()=>{
    for(const changed of [false,true]){
        const output=[],sent=[],progress=[],etag='"'+hash('v')+'"';
        const writer={write:async data=>output.push(Buffer.from(data)),close:async()=>output.push('closed'),abort:async()=>output.push('aborted')};
        const get=async headers=>{
            sent.push(headers);
            if(sent.length===1)return response('abc',0,6,etag,true);
            return changed?response('UVWXYZ',0,6,'"'+hash('w')+'"'):response('def',3,6,etag);
        };
        const run=saveStream({get,writer,progress:n=>progress.push(n),wait:async()=>{}});
        if(changed)await assert.rejects(run,/schimbat/);else await run;
        assert.equal(sent[1].Range,'bytes=3-');assert.equal(sent[1]['If-Range'],etag);
        assert.equal(output.pop(),changed?'aborted':'closed');
        assert.equal(Buffer.concat(output).toString(),changed?'abc':'abcdef');
        assert.equal(progress[0],50);
    }
});
test('empty, truncated, binary, active text and metadata samples have distinct plain-text states',()=>{
    for(const [kind,text,match] of [['empty','',/gol/],['metadata','',/mare/],['hex','fe 01',/HEX.*fe 01/s],
        ['text','<svg onload="unused">',/UTF-8.*<svg/s]]){
        assert.match(formatSample({kind,text,truncated:true}),match);
    }
});
test('damaged known format and script sample stay inert, and stale responses cannot repaint',async t=>{
    const {preview}=require('../js/file-download');
    const text='<svg onload="unused"></svg>';
    const target={set innerHTML(value){assert.fail('never interpret markup');}};
    globalThis.getSession=()=>({userId:1});
    globalThis.getAuthHeaders=()=>({});
    t.after(()=>{delete globalThis.getSession;delete globalThis.getAuthHeaders;});
    t.mock.method(globalThis,'fetch',async()=>Response.json({success:true,kind:'text',text}));
    const ctl=new AbortController();
    await preview(target,'/home/student/cloud/a.pdf',ctl.signal,true);
    assert.match(target.textContent,/deteriorat/);
    assert.ok(target.textContent.endsWith(text));
    const old=preview(target,'/home/student/cloud/b.svg',ctl.signal);
    ctl.abort();target.textContent='current';
    await old;
    assert.equal(target.textContent,'current');
});
test('corrupt download is discarded, never closed as a successful local file',async()=>{
    let aborted=false;
    const writer={write:async()=>{},abort:async()=>{aborted=true;},close:async()=>assert.fail()};
    await assert.rejects(saveStream({writer,progress(){},get:async()=>response('damagd',0,6,'"'+hash('v')+'"')}),/integrității/);
    assert.ok(aborted);
});
test('reload cannot splice a different same-size file into an interrupted transfer',async()=>{
    const f=fixture();
    await assert.rejects(transfer(file(Buffer.alloc(size+1)),{...f.options,post:async(a,b)=>{
        const result=await f.options.post(a,b);
        if(a==='chunk')throw Error('closed');
        return result;
    }}));
    f.calls.length=0;
    await assert.rejects(transfer(file(Buffer.alloc(size+1,3)),{...f.options,post:async(a,b)=>{
        if(a==='start')throw Error('fresh upload');
        return f.options.post(a,b);
    }}),/fresh upload/);
    assert.deepEqual(f.calls,[['status',undefined]]);
});
test('Workspace uses the bounded sample for read-only tabs and never persists it',async()=>{
    const {WorkspaceState}=require('../js/workspace-state');
    const stored=new Map();
    const ws=new WorkspaceState({userId:1,storage:{getItem:k=>stored.get(k),setItem:(k,v)=>stored.set(k,v)},
        read:async()=>assert.fail('unnecessary full inspect'),sample:async()=>({kind:'hex',size:200,text:'aa ff 00'})});
    for(const extension of ['zip','svg','pdf','unknown']){
        const tab=await ws.open(root+'/sample.'+extension);
        assert.equal(tab.model,null);
        assert.equal(tab.initialSample.text,'aa ff 00');
        assert.equal(tab.size,200);
    }
    ws.persist();
    assert.doesNotMatch(JSON.stringify([...stored]),/aa ff 00/);
});
test('Workspace skips the binary viewer for oversized media and only renders metadata',async()=>{
    const element=()=>({append(){},replaceChildren(){},setAttribute(){}});
    let displayed;
    const context={
        window:{addEventListener(){}},AbortController,document:{createElement:element,getElementById:element},
        createPreviewNavigation(){},EduDownload:{bind(){},preview(el,path,signal,damaged,sample){displayed={damaged,sample};}},
        getAuthHeaders:()=>({}),fetch(){assert.fail('oversized preview requested the original');}
    };
    const source=require('node:fs').readFileSync(require.resolve('../js/file-preview'),'utf8');
    require('node:vm').runInNewContext(source,context);
    const sample={kind:'metadata',size:5*1024**2+1,text:''};
    await context.showFilePreview({kind:'image',fileName:'big.png',filePath:root+'/big.png',size:sample.size,initialSample:sample});
    assert.deepEqual(displayed,{damaged:false,sample});
});
