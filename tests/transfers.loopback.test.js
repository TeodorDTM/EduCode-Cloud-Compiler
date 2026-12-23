'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {runtime}=require('../backend/services/containerRuntime');
const {setup,hash,start,chunk,end,path,part}=require('./transfers-fixture.cjs');

test('authenticated loopback transfers through the framed manager and isolated helper',async t=>{
    const f=setup(t);
    t.mock.method(runtime,'run',(...args)=>f.client.run(...args));
    const app=await require('./security-fixture.cjs')();
    t.after(()=>app.close());
    await require('./loopback.cjs')(app.server);
    const origin='http://127.0.0.1:'+app.server.address().port;
    const headers={Origin:origin,'Content-Type':'application/json','X-EduCode-Request':'1'};
    async function login(name){
        const r=await fetch(origin+'/api/login',{method:'POST',headers,
            body:JSON.stringify({email:name+'@example.test',parola:'Local-test-passphrase-2026!'})});
        return r.headers.get('set-cookie').split(';')[0];
    }
    const first=await login('security'),second=await login('security'),other=await login('other');
    const base=origin+'/api/fs/transfers/';
    async function post(action,{op,...req},status=200,Cookie=first){
        const r=await fetch(base+action,{method:'POST',headers:{...headers,Cookie},body:JSON.stringify(req)});
        const data=await r.json();
        assert.equal(r.status,status,JSON.stringify(data).slice(0,200));
        return data;
    }
    const source=Buffer.alloc(10*part+5);
    for(let i=0;i<source.length;i++)source[i]=i%251;
    const request=start(source,{path:'/home/student/workspace/ș (x).html'});
    let uploadId,url;
    const piece=i=>{
        const body=source.subarray(i*part,(i+1)*part);
        return {...chunk(uploadId,i,body),data:body.toString('base64')};
    };
    await t.test('reject wrong owner fields, traversal, missing authentication and origin before dispatch',async()=>{
        await post('start',{...request,userId:2},403);
        await post('start',{...request,path:path+'/../x'},400);
        await post('start',request,401,'');
        const r=await fetch(base+'start',{method:'POST',headers:{...headers,Origin:'https://example.test',Cookie:first},body:'{}'});
        assert.equal(r.status,403);
        assert.equal(f.inputs.length,0);
    });
    await t.test('lost reply, cookie isolation, malformed payload and interrupted JSON chunk',async()=>{
        uploadId=(await post('start',request)).uploadId;
        assert.match(uploadId,/^[0-9a-f]{64}$/);
        assert.equal((await post('start',request)).uploadId,uploadId);
        for(const who of [other,second]){
            await post('status',{uploadId},404,who);
            await post('chunk',piece(0),404,who);
            await post('finish',end(uploadId,source),404,who);
            await post('abort',{uploadId},404,who);
        }
        await post('chunk',{...piece(0),data:'!!!'},400);
        await post('chunk',{...piece(0),sha256:hash('wrong')},422);
        await post('chunk',piece(1));
        await new Promise((resolve,reject)=>{
            const r=require('node:http').request(base+'chunk',{method:'POST',headers:{...headers,Cookie:first,'Content-Length':'95000'}});
            r.on('error',e=>{if(e.code!=='ECONNRESET')reject(e);});
            r.on('close',resolve);
            r.write(JSON.stringify(piece(0)).slice(0,2000),()=>setTimeout(()=>r.destroy(),40));
        });
        await new Promise(resolve=>setTimeout(resolve,30));
        f.restart();
        assert.deepEqual((await post('status',{uploadId})).confirmed,[1]);
    });
    await t.test('resume only missing chunks, commit, and issue opaque session-bound URL',async()=>{
        const {confirmed}=await post('status',{uploadId});
        for(let i=0;i<Math.ceil(source.length/part);i++)if(!confirmed.includes(i))await post('chunk',piece(i));
        assert.equal(f.inputs.filter(r=>r.operation==='uploadChunk' && r.index===1).length,1);
        const saved=await post('finish',end(uploadId,source));
        assert.equal(saved.sha256,hash(source));
        assert.equal(saved.size,source.length);
        assert.deepEqual((await post('status',{uploadId})).result,saved);
        assert.equal(hash(fs.readFileSync(f.home+'/workspace/ș (x).html')),saved.sha256);
        url=(await post('ticket',{path:request.path})).url;
        assert.ok(!url.includes('html'));
    });
    const get=(extra={},Cookie=first)=>fetch(origin+url,{headers:{Cookie,...extra}});
    await t.test('native GET, hostile file headers, interrupted and resumed digest, invalid range and stale validator',async()=>{
        for(const cookie of [other,second])assert.equal((await get({},cookie)).status,404);
        const initial=await get();
        assert.equal(initial.status,200);
        const h=initial.headers,etag=h.get('etag');
        assert.equal(h.get('content-type'),'application/octet-stream');
        assert.match(h.get('content-disposition'),/^attachment;.*%C8%99%20%28x%29.html$/);
        assert.equal(h.get('x-content-type-options'),'nosniff');
        assert.match(h.get('content-security-policy'),/sandbox/);
        assert.equal(h.get('accept-ranges'),'bytes');
        assert.equal(h.get('x-content-sha256'),hash(source));
        const reader=initial.body.getReader(),head=(await reader.read()).value;
        await reader.cancel();
        const r=await get({Range:'bytes='+head.length+'-','If-Range':etag});
        assert.equal(r.status,206);
        assert.equal(r.headers.get('content-range'),'bytes '+head.length+'-'+(source.length-1)+'/'+source.length);
        assert.equal(hash(Buffer.concat([head,Buffer.from(await r.arrayBuffer())])),hash(source));
        const invalid=await get({Range:'bytes=0-2,4-5'});
        assert.equal(invalid.status,416);
        assert.equal(invalid.headers.get('content-range'),'bytes */'+source.length);
        const changed=await get({Range:'bytes=1-','If-Range':'"different"'});
        assert.equal(changed.status,200);
        assert.equal(hash(Buffer.from(await changed.arrayBuffer())),hash(source));
    });
    await t.test('slow request cannot dispatch after its session was revoked',async()=>{
        const n=f.inputs.length;
        const body=JSON.stringify({...request,op:undefined,key:hash('slow')});
        let finish;
        const started=new Promise(resolve=>{
            finish=new Promise((done,reject)=>{
                const r=require('node:http').request(base+'start',{method:'POST',
                    headers:{...headers,Cookie:second,'Content-Length':Buffer.byteLength(body)}},res=>{
                    res.resume();done(res.statusCode);
                });
                r.on('error',reject);r.write(body.slice(0,20),()=>resolve(()=>r.end(body.slice(20))));
            });
        });
        const sendRest=await started;
        await new Promise(resolve=>setTimeout(resolve,80));
        await fetch(origin+'/api/logout',{method:'POST',headers:{...headers,Cookie:second},body:'{}'});
        sendRest();
        assert.equal(await finish,401);
        assert.equal(f.inputs.length,n);
    });
    await t.test('part budget, request cap and shared start limit apply before a worker',async()=>{
        const n=f.inputs.length;
        await post('chunk',{data:'X'.repeat(720000)},413);
        for(let i=0;i<120;i++)await app.security.limit('part:2',120,60000);
        await post('chunk',piece(0),429,other);
        for(let i=0;i<20;i++)await app.security.limit('upload:2',20,300000);
        await post('start',request,429,other);
        assert.equal(f.inputs.length,n);
    });
    await t.test('preview cap, SVG and script samples are data, logged-out cookie cannot resume',async()=>{
        fs.writeFileSync(f.local,'<svg onload="unused"></svg>');
        assert.equal((await post('sample',{path})).kind,'text');
        fs.truncateSync(f.local,8*1024**2);
        assert.equal((await post('sample',{path})).kind,'metadata');
        await fetch(origin+'/api/logout',{method:'POST',headers:{...headers,Cookie:first},body:'{}'});
        assert.equal((await get()).status,401);
        await post('status',{uploadId},401);
    });
});
