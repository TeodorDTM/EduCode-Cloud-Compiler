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
        {op:'reap'},{path:'/home/student/.synq-part-abc'},{path:path+'/..'},{path:path+'?'},{path:path+'\udfff'}])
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
