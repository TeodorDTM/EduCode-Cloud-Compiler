'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {fixture}=require('./sandbox-fixture.cjs');
const {job}=require('../manager/jobs');
const {Journal}=require('../manager/publication');
const path='/home/student/workspace/A/main.py';
const write={op:'write',student:'7',path,size:1,baseVersion:'e'.repeat(64)};
function journal(t) {
    const dir=fs.mkdtempSync('/tmp/edu-intents-');
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    return dir;
}
test('only manager chooses temporary identity, valid versions and upload choice combinations',()=>{
    for(const q of [{baseVersion:undefined},{baseVersion:1},{baseVersion:'0'.repeat(65)},{token:'a'.repeat(32)},
        {choice:'keep'},{op:'upload',choice:'keep'},{op:'upload',choice:'replace',baseVersion:undefined},
        {op:'reap'},{path:'/home/student/.synq-part-abc'},{path:path+'/..'},{path:path+'/.'},{path:path+'/'},{op:'upload',choice:'replace',path:path+'/.'},{path:path+'?'},{path:path+'\udfff'}])
        assert.throws(()=>job({...write,...q}));
    assert.equal(JSON.parse(job(write).prefix).baseVersion,write.baseVersion);
});
test('durable intent survives manager loss and excludes a second writer until cleanup',async t=>{
    const dir=journal(t),a=new Journal(dir);
    const record=await a.begin(write,'a'.repeat(64));
    assert.match(record.token,/^[0-9a-f]{32}$/);
    await assert.rejects(a.begin(write,'a'.repeat(64)));
    const b=new Journal(dir);
    assert.deepEqual(b.pending(),[record]);
    assert.doesNotMatch(JSON.stringify(record),/main.py|eeeeeeee/);
    await b.end(b.pending()[0]);
    assert.deepEqual(new Journal(dir).pending(),[]);
});
test('only exclusive publications retain the expected sibling for recovery',async t=>{
    const dir=journal(t),a=new Journal(dir);
    for (const [r,name] of [[{op:'create'},'main.py'],[{op:'projectCreate',name:'A',fileName:'main.cpp'},'main.cpp'],
        [{op:'upload',choice:'keep'},'main.py'],[{op:'copy',destination:path+'.copy'},'main.py.copy'],
        [{op:'upload',choice:'replace'},undefined],[{op:'write'},undefined],[{op:'rename',destination:path+'.new'},undefined]]) {
        const row=await a.begin({student:'7',path,...r},'a'.repeat(64));
        const [saved]=new Journal(dir).pending();
        assert.equal(saved.newName,name);
        assert.equal(!!saved.keep,r.choice==='keep');
        await a.end(row);
    }
    const row=await a.begin({student:'7',op:'create',path},'a'.repeat(64));
    for(const bad of [{newName:'../outside'},{keep:1},{newName:'.synq-part-other'}]) {
        fs.writeFileSync(dir+'/7',JSON.stringify({...row,...bad}));
        assert.throws(()=>new Journal(dir));
    }
});
test('quiesce persistent terminal and Run before publication and release after exit',async()=>{
    const f=fixture();
    const start=(op,plan)=>f.runtime.run('7',plan.spec,{tier:'free',id:randomUUID(),worker:plan.limits});
    const run=await start('run',job({op:'run',path,student:'7',lang:'python'},'free'));
    const file=await start('write',job(write,'free'));
    const release=await file.freeze();
    assert.equal(f.info.State.Paused,true);
    assert.equal([...f.workers.values()].filter(w=>w.State.Paused).length,1);
    await release();
    assert.equal(f.info.State.Paused,false);
    assert.ok([...f.workers.values()].every(w=>!w.State.Paused));
    await Promise.all([run.cleanup(),file.cleanup()]);
});
test('unconfirmed pause never grants a commit and releases already paused writers',async()=>{
    const f=fixture(),plan=job(write,'free');
    const file=await f.runtime.run('7',plan.spec,{tier:'free',id:randomUUID(),worker:plan.limits});
    f.mocks.pause=()=>{};
    await assert.rejects(file.freeze());
    assert.equal(f.info.State.Paused,false);
    await file.cleanup();
});
test('gate rejects a concurrent save or competing launch until release',()=>{
    const gate=new (require('../manager/publication').Gate)();
    const done=gate.enter('7',true);
    for(const writer of [true,false])assert.throws(()=>gate.enter('7',writer),{code:'BUSY'});
    gate.enter('8',true)();
    done();
    const read=gate.enter('7',false);
    assert.throws(()=>gate.enter('7',true),{code:'BUSY'});
    read();
    gate.enter('7',true)();
});
test('startup and periodic sweep go through the verified worker and retain failed intents',async t=>{
    const f=fixture(),j=new Journal(journal(t));
    const row=await j.begin(write,f.info.Id);
    const audit=[];
    const manager=require('../manager/server').createManager({runtime:f.runtime,journal:j,audit:event=>audit.push(event)});
    let count=0;
    f.mocks.stream=()=>new (require('node:stream').Duplex)({read(){},write(data,enc,done){
        const header=JSON.parse(data);
        assert.equal(header.operation,'reap');
        assert.equal(header.path,row.path);
        assert.equal(header.token,row.token);
        assert.equal(f.info.State.Paused,true);
        const body=Buffer.from(JSON.stringify({success:++count===2}));
        const prefix=Buffer.alloc(8);
        prefix[0]=1;prefix.writeUInt32BE(body.length,4);
        this.push(Buffer.concat([prefix,body]));
        this.push(null);
        done();
    }});
    await manager.sweep();
    assert.equal(j.pending().length,1);
    assert.equal(f.info.State.Paused,false);
    await manager.sweep();
    assert.equal(j.pending().length,0);
    assert.equal(f.count('check'),2);
    assert.equal(f.workers.size,0);
    assert.deepEqual(audit.map(e=>e.result),['deny','allow']);
});

function transport(t) {
    const {Duplex,PassThrough}=require('node:stream');
    const f=fixture(),j=new Journal(journal(t)),rows=[];
    const peer={uid:8,gid:9,pid:333};
    const accept=require('../manager/server').createManager({runtime:f.runtime,identity:peer,credentials:()=>peer,
        audit:row=>rows.push(row),journal:j,watchMs:25,streamMs:3000});
    const client=require('../backend/services/containerRuntime').createClient(()=>{
        const up=new PassThrough(),down=new PassThrough();
        const channel=Duplex.from({readable:up,writable:down});
        channel.on('error',()=>{});
        accept(channel);
        return Duplex.from({readable:down,writable:up});
    });
    let launched=0;
    f.mocks.stream=()=>{
        let header;
        return new Duplex({read(){},write(data,enc,done) {
            assert.equal(f.info.State.Paused,true);
            if(!header){header=JSON.parse(data);launched++;return done();}
            const record=j.pending()[0];
            assert.equal(record.token,header.token);
            const bytes=Buffer.from(JSON.stringify({success:true,version:'b'.repeat(64)}));
            const h=Buffer.alloc(8);h[0]=1;h.writeUInt32BE(bytes.length,4);
            this.push(Buffer.concat([h,bytes]));this.push(null);
            done();
        }});
    };
    return {...f,client,rows,j,accept,launched:()=>launched};
}
test('periodic sweep defers an active upload without a spurious cleanup denial',async t=>{
    const f=transport(t);
    const end=f.j.end.bind(f.j);
    let during;
    t.mock.method(f.j,'end',async row=>{
        // The worker has exited but the exclusive gate and durable intent
        // are still held until the directory sync completes.
        await f.accept.sweep();
        during={intents:f.j.pending(),events:[...f.rows],health:f.accept.health()};
        await end(row);
    });
    const {stream}=await f.client.run(7,{op:'upload',path},'b');
    await require('../backend/services/capture').reply(stream,'upload');
    assert.equal(during.intents.length,1);
    assert.equal(during.health.pendingPublications,1);
    assert.deepEqual(during.events,[]);
    assert.equal(f.accept.health().pendingPublications,0);
    assert.equal(f.count('pause'),1);
    assert.deepEqual(f.rows.map(e=>[e.operation,e.result]),[['upload','allow']]);
});
test('a busy failure after the recovery gate is acquired still produces a denial',async t=>{
    const f=transport(t);
    const row=await f.j.begin(write,f.info.Id);
    const {SandboxError}=require('../shared/protocol');
    t.mock.method(f.runtime,'recoverable',async()=>{throw new SandboxError('BUSY');});
    await f.accept.sweep();
    assert.deepEqual(f.j.pending(),[row]);
    assert.deepEqual(f.rows.map(e=>[e.event,e.result,e.reason]),[['file_reap','deny','CLEANUP_FAILED']]);
});
for(const mode of ['disconnect','oversize','sandbox-restart'])test('no file helper input before exact body on '+mode,async t=>{
    const f=transport(t);
    const {stream}=await f.client.run(7,{op:'upload',path,size:2});
    stream.resume();
    stream.write(mode==='oversize'?'abc':'a');
    if(mode==='disconnect')stream.destroy();
    if(mode==='sandbox-restart')f.info.State.Pid++;
    for(let i=0;i<100 && !f.rows.length;i++)await new Promise(r=>setTimeout(r,5));
    assert.equal(f.rows[0].reason,{disconnect:'DISCONNECTED',oversize:'TOO_LARGE','sandbox-restart':'SANDBOX_RESTART'}[mode]);
    assert.equal(f.launched(),0);
    assert.equal(f.workers.size,0);
    assert.equal(f.j.pending().length,0);
});
test('simultaneous writes pass through a single per-owner publication slot',async t=>{
    const f=transport(t);
    async function save(){
        const {stream}=await f.client.run(7,write,'b');
        const result=await require('../backend/services/capture').reply(stream,'write');
        assert.equal(result.version,'b'.repeat(64));
    }
    await Promise.all([save(),save()]);
    assert.equal(f.launched(),2);
    assert.equal(f.j.pending().length,0);
    assert.equal(f.count('pause'),2);
    assert.equal(f.count('unpause'),2);
});

test('external lab probe keeps terminal and Run live and fails on a silent stale write',async()=>{
    const source=fs.readFileSync('infra/verify/publication.js','utf8');
    const {Duplex}=require('node:stream');
    for (const broken of [false,true]) {
        let content='old',revision=1,conflicts=0,terminal,run;
        const version=()=>String(revision).padStart(64,'0');
        const change=text=>{content=text;revision++;};
        const log=[],process={getuid:()=>101,argv:['node','publication.js','external','9'.repeat(31)]};
        const service={
            async getContainerStream(){
                return terminal=new Duplex({read(){},write(input,encoding,done){
                    const command=input.toString();
                    if(command.includes('git init'))change('terminal');
                    else if(command.includes('checkout-index'))change('terminal');
                    else assert.equal(content,'editor');
                    this.push('ec-');this.push('ok\r\n');done();
                }});
            },
            async readWorkspaceFile(){return {content,version:version()};},
            async writeWorkspaceFile(id,file,text,base){
                if(!broken && base!==version()){
                    conflicts++;
                    throw Object.assign(Error('private'),{code:'CONFLICT',version:version()});
                }
                if(!broken)assert.ok(!terminal.destroyed && run && !run.destroyed);
                change(text);
                return {version:version()};
            },
            async createFileInContainer(id,folder,name,text){
                assert.equal(name,'external.py');
                assert.match(text,/synthetic\.txt/);
            },
            async checkSyntaxInContainer(){return {exitCode:0};}
        };
        const runtime={
            async reattach(){assert.ok(!terminal.destroyed);},
            async run(id,job){
                assert.equal(job.op,'run');
                assert.equal(job.lang,'python');
                assert.equal(content,'terminal');
                change('run');
                run=new Duplex({read(){},write(input,encoding,done){
                    assert.equal(content,'editor');
                    this.push('resumed\n');this.push(null);done();
                }});
                run.push('ready\n');
                return {stream:run,inspect:async()=>({ExitCode:0})};
            }
        };
        const output=(...args)=>log.push(args.join(' '));
        await require('node:vm').runInNewContext(source,{process,performance,setTimeout,clearTimeout,
            console:{log:output,error:output},require:key=>{
                if(key.endsWith('/dockerService'))return service;
                if(key.endsWith('/containerRuntime'))return {runtime};
                if(key.endsWith('/capture'))return {};
                assert.ok(key.startsWith('node:'));
                return require(key);
            }});
        assert.ok(terminal?.destroyed);
        assert.doesNotMatch(log.join(' '),/private|synthetic\.txt/);
        if(broken)assert.equal(process.exitCode,1);
        else {
            assert.equal(process.exitCode,undefined);
            assert.equal(conflicts,3);
            assert.ok(run.destroyed);
            assert.equal(content,'terminal');
        }
    }
});

test('active writer lab checks conflict history and a descriptor kept open across replacement',async t=>{
    const source=fs.readFileSync('infra/verify/publication.js','utf8');
    const {spawn}=require('node:child_process');
    const {Duplex}=require('node:stream');
    const {createHash}=require('node:crypto');
    for (const fault of ['none','silent','version','in-place']) {
        const cwd=fs.mkdtempSync('/tmp/edu-writer-');
        t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
        const target=cwd+'/synthetic.txt';
        fs.writeFileSync(target,'old',{mode:0o600});
        const read=()=>{
            for(let attempt=0;attempt<10;attempt++){
                const before=fs.statSync(target,{bigint:true});
                const content=fs.readFileSync(target,'utf8');
                const after=fs.statSync(target,{bigint:true});
                if(before.mtimeNs!==after.mtimeNs)continue;
                const version=createHash('sha256').update(content)
                    .update(':'+after.size+':'+after.mtimeNs+':'+after.mode).digest('hex');
                return {content,version};
            }
            throw Error('unstable fixture');
        };
        let script,child,exit;
        const log=[],process={getuid:()=>101,argv:['node','publication.js','writer','9'.repeat(31)]};
        const service={
            readWorkspaceFile:read,
            async createFileInContainer(id,folder,name,text){
                assert.equal(name,'writer.py');
                script=text;
            },
            async writeWorkspaceFile(id,file,text,base){
                const current=read();
                if(base!==current.version && fault!=='silent'){
                    const version=fault==='version'?'0'.repeat(64):current.version;
                    throw Object.assign(Error('private'),{code:'CONFLICT',version});
                }
                if(fault==='in-place')fs.writeFileSync(target,text);
                else {fs.writeFileSync(target+'.tmp',text);fs.renameSync(target+'.tmp',target);}
                return read();
            }
        };
        const runtime={async run(id,job){
            assert.equal(job.op,'run');
            assert.equal(job.lang,'python');
            // Exercise the fixed synthetic program only, with pipes in a private fixture.
            child=spawn('python3',['-ISB','-u','-c',script],{cwd,stdio:['pipe','pipe','ignore']});
            exit=new Promise(resolve=>child.once('close',ExitCode=>resolve({ExitCode})));
            const stream=Duplex.from({writable:child.stdin,readable:child.stdout});
            stream.on('error',()=>{});
            return {stream,inspect:()=>exit};
        }};
        const output=(...args)=>log.push(args.join(' '));
        try {
            await require('node:vm').runInNewContext(source,{process,performance,setTimeout,clearTimeout,
                console:{log:output,error:output},require:key=>{
                    if(key.endsWith('/dockerService'))return service;
                    if(key.endsWith('/containerRuntime'))return {runtime};
                    if(key.endsWith('/capture'))return {};
                    assert.ok(key.startsWith('node:'));
                    return require(key);
                }});
        } finally {
            child?.stdin.end();
            await exit;
        }
        assert.ok(child);
        const summary=log.join(' ');
        assert.doesNotMatch(summary,/private|synthetic\.txt|[a-f0-9]{64}/);
        if(fault==='none'){
            assert.equal(process.exitCode,undefined,summary);
            assert.match(summary,/PASS conflict.*PASS descriptor/);
            assert.equal(read().content,'editor');
        }else {
            assert.equal(process.exitCode,1);
            assert.doesNotMatch(summary,/PASS descriptor/);
        }
    }
});
