'use strict';
// Web UID only. A single in-memory DB ID maps to a disposable lab owner.
// The coordinator's pipe carries only fixed checkpoints and acknowledgements.
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {runtime}=require('../../backend/services/containerRuntime');
const service=require('../../backend/services/dockerService');
const {reply}=require('../../backend/services/capture');
const {worker,install}=require('../../backend/services/accountDeletion');
const [flag,mode,owner]=process.argv.slice(2);
const home='/home/student/workspace',path=home+'/marker.py';
const text='import time\nprint(1,flush=True)\ntime.sleep(90)\n';
const job=(op,args,options)=>runtime.run(owner,{op,...args},undefined,options);
async function line(value){
    const row=await input.next();
    assert.equal(row.value,value);
}
async function live(kind){
    const id=await job('reserve',{kind});
    let running=false;
    const r=await job('begin',{id,kind,after:0,...(kind==='run'?{path,lang:'python'}:{path:home})},
        {onState:event=>{if(event.state==='running')running=true;}});
    r.stream.resume();
    for(let i=0;i<200 && !running;i++)await delay(50);
    assert.ok(running);
}
const input=require('node:readline').createInterface({input:process.stdin})[Symbol.asyncIterator]();
async function main(){
    assert.ok(flag==='--apply' && process.getuid()>0 && /^9[0-9]{30}$/.test(owner) && process.argv.length===5);
    await line('!'+owner);
    if(mode==='prepare'){
        await service.createContainerForUser(owner);
        return service.createFileInContainer(owner,home,'marker.py',text);
    }
    const witness=async()=>assert.equal(await service.readWorkspaceFile(owner,path),text);
    if(mode==='witness')return witness();
    if(mode==='remove')return runtime.remove(owner);
    if(require('../../shared/lifecycle').includes(mode))return job(mode);
    assert.equal(mode,'exercise');
    const db=new (require('sqlite3').Database)(':memory:');
    const s=require('../../backend/services/security').createSecurity(db,{});
    await s.ready;
    await s.run("CREATE TABLE users(id INTEGER PRIMARY KEY,email TEXT,parola_hash TEXT,is_verified INTEGER)");
    for(const table of ['user_settings','projects','oauth_identities'])await s.run('CREATE TABLE '+table+'(user_id INTEGER)');
    await install(s);
    await s.run("INSERT INTO users VALUES(1,'lab@example.test','fixture',1)");
    let now=Date.now();
    async function checkpoint(stage){
        require('node:fs').writeSync(1,'#'+stage+'\n');
        await line('continue');
    }
    const queue=worker(s,{clock:()=>now,days:1,notify:async()=>{},
        manager:(id,op)=>{assert.equal(id,1);return job(op);},
        after:async stage=>{if(stage.startsWith('purge')||stage==='stopAccount')await checkpoint(stage);}});
    async function hold(){
        await s.run("INSERT INTO sessions VALUES('fake',1,?,?,?)",[now,now+60000,now]);
        await queue.request({userId:1,sessionId:'fake'},'fixture');
        await queue.tick();
        assert.equal((await queue.status(1)).state,'hold');
        await assert.rejects(job('list',{path:home}));
    }
    const original=await job('open');
    await hold();
    await checkpoint('held');
    await queue.restore(1);await queue.tick();
    assert.equal(await queue.status(1),undefined);
    assert.equal(await service.createContainerForUser(owner,original),original);
    await witness();
    await checkpoint('restored');
    const hash=()=>randomBytes(32).toString('hex');
    const r=await job('uploadStart',{path:home+'/unfinished',key:hash(),scope:hash(),sha256:hash(),
        chunkSize:65536,total:65536});
    assert.ok((r.stream?await reply(r.stream,'uploadStart'):r).uploadId);
    await live('terminal');await live('run');
    await checkpoint('active');
    await hold();
    await checkpoint('drained');
    now+=86400001;
    await queue.tick();
    assert.equal((await queue.status(1)).state,'completed');
    await assert.rejects(job('open',{expected:original}));
    await checkpoint('completed');
    s.close();db.close();
}
setTimeout(()=>process.exit(1),360000).unref();
main().then(()=>process.exit(0),()=>process.exit(1));
