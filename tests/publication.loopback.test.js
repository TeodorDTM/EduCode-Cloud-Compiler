'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {spawnSync}=require('node:child_process');
const {Readable}=require('node:stream');
const {job}=require('../manager/jobs');
const {runtime}=require('../backend/services/containerRuntime');
const service=require('../backend/services/dockerService');
const fixture=require('./security-fixture.cjs');
const dir='/home/student/workspace/Test',filePath=dir+'/main.py';
test('real HTTP and sessions, manager plans and isolated file script with a synthetic home',async t=>{
    const temp=fs.mkdtempSync('/tmp/edu-files-');
    t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
    fs.mkdirSync(temp+'/workspace/Test',{recursive:true});
    const local=temp+'/workspace/Test/main.py';
    fs.writeFileSync(local,'A');
    let calls=0, sharedGofer=false;
    t.mock.method(runtime,'run',async(userId,request,body)=>{
        assert.equal(userId,1);
        calls++;
        const plan=job(JSON.parse(JSON.stringify({...request,student:String(userId),size:body==null?undefined:Buffer.byteLength(body)})),'free');
        const prefix=plan.prefix.toString().replaceAll('/home/student',temp);
        const input=Buffer.concat([Buffer.from(prefix),Buffer.from(body??'')]);
        const args=plan.spec.Cmd.slice(1);
        if (sharedGofer) args[args.indexOf('-c')+1]=args[args.indexOf('-c')+1].replace(
            'libc = ctypes.CDLL(None, use_errno=True)', 'raise OSError(errno.EINVAL, "private")');
        const p=spawnSync(plan.spec.Cmd[0],args,{input,timeout:3000});
        assert.equal(p.stderr.length,0);
        return {stream:Readable.from([p.stdout])};
    });
    const f=await fixture(Object.fromEntries(['writeWorkspaceFile','readWorkspaceFile','uploadFileToContainer',
        'readFileFromContainer','saveFileInContainer','mkdirInContainer'].map(key=>[key,service[key]])));
    t.after(()=>f.close());
    await require('./loopback.cjs')(f.server);
    const origin='http://127.0.0.1:'+f.server.address().port;
    const headers={Origin:origin,'Content-Type':'application/json','X-EduCode-Request':'1'};
    const login=async()=>{
        const r=await fetch(origin+'/api/login',{method:'POST',headers,body:JSON.stringify({email:'security@example.test',parola:'Local-test-passphrase-2026!'})});
        return r.headers.get('set-cookie').split(';')[0];
    };
    const first=await login(),second=await login();
    const post=async(path,data,cookie=first,status=200)=>{
        const r=await fetch(origin+'/api/'+path,{method:'POST',headers:{...headers,Cookie:cookie},body:JSON.stringify(data)});
        const result=await r.json();
        assert.equal(r.status,status,JSON.stringify(result).slice(0,200));
        return result;
    };
    await t.test('two sessions, retry after lost reply, conflict and explicit resolution',async()=>{
        const a=await post('fs/inspect',{filePath});
        const other=await post('fs/read',{filePath},second);
        assert.match(a.version,/^[a-f0-9]{64}$/);
        assert.equal(a.version,other.version);
        const req={filePath,baseVersion:a.version,content:'B'};
        const saved=await post('fs/write',req);
        const inode=fs.statSync(local).ino;
        assert.equal((await post('fs/write',req)).version,saved.version);
        assert.equal(fs.statSync(local).ino,inode);
        const stale=await post('fs/write',{...req,content:'C'},second,409);
        assert.equal(stale.version,saved.version);
        assert.equal(stale.content,undefined);
        assert.equal(stale.code,'CONFLICT');
        assert.equal(fs.readFileSync(local,'utf8'),'B');
        await post('fs/write',{...req,content:'C',baseVersion:stale.version},second);
        assert.equal(fs.readFileSync(local,'utf8'),'C');
    });
    await t.test('legacy APIs require the same base and session, terminal edit invalidates it',async()=>{
        const project={projectName:'Test',lang:'python'};
        const read=await post('read',project);
        assert.equal(read.code,fs.readFileSync(local,'utf8'));
        await post('save',{...project,code:'blind'},first,428);
        await post('fs/write',{filePath,content:'blind'},first,428);
        await post('fs/write',{userId:2,filePath,content:'stolen',baseVersion:read.version},first,403);
        fs.writeFileSync(local,'terminal');
        const current=await post('fs/version',{filePath});
        const stale=await post('save',{...project,code:'stale',baseVersion:read.version},first,409);
        assert.equal(stale.version,current.version);
        assert.equal(fs.readFileSync(local,'utf8'),'terminal');
    });
    const upload={targetPath:dir,fileName:'main.py',fileContentBase64:'WA=='};
    await t.test('interrupted JSON upload never reaches manager or truncates target',async()=>{
        const before=calls,old=fs.readFileSync(local);
        await new Promise((resolve,reject)=>{
            const r=require('node:http').request(origin+'/api/fs/upload',{method:'POST',headers:{...headers,Cookie:first,'Content-Length':'10000'}});
            r.on('error',e=>{if(e.code!=='ECONNRESET')reject(e);});
            r.on('close',resolve);
            r.write(JSON.stringify(upload).slice(0,-1),()=>setTimeout(()=>r.destroy(),25));
        });
        await new Promise(r=>setTimeout(r,25));
        assert.equal(calls,before);
        assert.deepEqual(fs.readFileSync(local),old);
    });
    await t.test('upload collision, keep both, stale replace and partial folder batch',async()=>{
        const exists=await post('fs/upload',upload,first,409);
        assert.equal(exists.code,'EXISTS');
        const kept=await post('fs/upload',{...upload,choice:'keep'});
        assert.equal(kept.fileName,'main (1).py');
        const replace={...upload,choice:'replace',baseVersion:exists.version};
        fs.writeFileSync(local,'later');
        await post('fs/upload',replace,first,409);
        assert.equal(fs.readFileSync(local,'utf8'),'later');
        await post('fs/upload',{...replace,baseVersion:(await post('fs/version',{filePath})).version});
        assert.equal(fs.readFileSync(local,'utf8'),'X');
        const path=dir+'/folder';
        await post('fs/mkdir',{path});
        await post('fs/upload',{...upload,targetPath:path});
        await post('fs/upload',{...upload,targetPath:path,fileName:'../escape'},first,400);
        assert.deepEqual(fs.readdirSync(temp+'/workspace/Test/folder'),['main.py']);
    });
    await t.test('shared mount refuses rename flags, creates exclusively and keeps diagnostics out of HTTP',async()=>{
        const probe={...upload,fileName:'probe.py'};
        const filePath=dir+'/probe.py';
        const diagnostics=require('node:diagnostics_channel').channel('educode.file-worker');
        const seen=[];
        const collect=record=>seen.push(record);
        diagnostics.subscribe(collect);
        sharedGofer=true;
        try {
            const created=await post('fs/upload',probe);
            assert.equal(seen.at(-1).linked,true);
            const collision=await post('fs/upload',probe,second,409);
            assert.equal(collision.code,'EXISTS');
            assert.doesNotMatch(JSON.stringify([created,collision]),/publication|stage|errno|linkat|private/);
            const read=await post('fs/read',{filePath});
            assert.equal(read.version,created.version);
            assert.equal(read.content,'X');
            const edited=await post('fs/write',{filePath,baseVersion:read.version,content:'Y'});
            assert.equal(seen.at(-1).linked,false);
            assert.equal((await post('fs/read',{filePath})).version,edited.version);
            assert.equal(fs.statSync(temp+'/workspace/Test/probe.py').nlink,1);
            assert.ok(!fs.readdirSync(temp+'/workspace/Test').some(name=>name.startsWith('.synq-part-')));
        } finally {
            sharedGofer=false;
            diagnostics.unsubscribe(collect);
        }
    });
    await t.test('both save endpoints share a persistent per-student budget before dispatch',async()=>{
        const before=calls;
        for(let i=0;i<36;i++)await f.security.limit('save:1',36,60000);
        for(const endpoint of ['save','fs/write']) {
            const response=await post(endpoint,{filePath,baseVersion:'e'.repeat(64),content:'no'},second,429);
            assert.equal(response.code,'RATE_LIMIT');
        }
        assert.equal(calls,before);
    });
});
