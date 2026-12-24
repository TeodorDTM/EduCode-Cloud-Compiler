'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const dbFixture=require('./security-fixture.cjs');
const {worker,states}=require('../backend/services/accountDeletion');

test('persistent deletion queue',async t=>{
    const f=await dbFixture(),s=f.security;
    t.after(()=>f.close());
    let id=10,now=Date.now();
    const clock=()=>now;
    const advance=()=>{now+=86400000*10;};
    const effects=[];
    const manager=async(owner,op)=>{
        assert.equal(owner,id);
        assert.ok(require('../shared/lifecycle').includes(op));
        assert.equal(await s.active(owner),false);
        effects.push(op);
        return true;
    };
    const options={clock,manager,notify:async address=>assert.equal(address,'d'+id+'@example.test')};
    const fresh=()=>worker(s,options);
    async function request(){
        id++;
        effects.length=0;
        await s.run("INSERT INTO users(id,nume,prenume,email,parola_hash,is_verified) VALUES(?,'A','B',?,'hash',1)",[id,'d'+id+'@example.test']);
        await s.run("INSERT INTO sessions VALUES('temp',?,?,?,?)",[id,now,now+600000,now]);
        await fresh().request({userId:id,sessionId:'temp'},'hash');
        assert.equal(await s.active(id),false);
        assert.equal(await s.get("SELECT id FROM sessions WHERE id='temp'"),undefined);
    }
    for(const state of states)await t.test('recover after '+state,async()=>{
        await request();
        let injected=false;
        const w=worker(s,{...options,after:step=>{
            if(step===state){injected=true;throw Error('interrupted');}
        }});
        await w.tick();
        if(!injected){advance();await w.tick();}
        assert.ok(injected);
        assert.equal(await s.active(id),false);
        advance();await fresh().tick();
        assert.equal((await fresh().status(id)).state,'completed');
        assert.equal(await s.get('SELECT * FROM users WHERE id=?',[id]),undefined);
        assert.ok(await s.active(2));
        assert.deepEqual([...new Set(effects)],require('../shared/lifecycle').filter(op=>op!=='releaseAccount'));
        await assert.rejects(s.run('INSERT INTO users(id) VALUES(?)',[id]));
    });
    await t.test('hold races, operator restore and no session resurrection',async()=>{
        await request();
        await Promise.all([fresh().tick(),fresh().tick()]);
        assert.deepEqual(effects,['holdAccount']);
        await fresh().restore(id);
        await fresh().tick();
        assert.deepEqual(effects,['holdAccount','releaseAccount']);
        assert.ok(await s.active(id));
        assert.equal(await s.active(id,'temp'),false);
    });
    await t.test('a lost recovery reply replays release without reviving any session',async()=>{
        await request();
        await fresh().tick();
        await fresh().restore(id);
        const interrupted=worker(s,{...options,after:stage=>{if(stage==='restoring')throw Error();}});
        await interrupted.tick();
        assert.equal((await fresh().status(id)).state,'restoring');
        assert.equal(await s.active(id),false);
        now+=16000;
        await fresh().tick();
        assert.deepEqual(effects,['holdAccount','releaseAccount','releaseAccount']);
        assert.ok(await s.active(id));
        assert.equal(await s.active(id,'temp'),false);
    });
    await t.test('stuck jobs are bounded and retryable; deadline never moves',async()=>{
        await request();
        const w=worker(s,{...options,manager:async()=>false});
        const due=(await w.status(id)).due;
        for(let i=0;i<12;i++){await w.tick();advance();}
        assert.equal((await w.health()).stuck,1);
        assert.equal((await w.status(id)).due,due);
        await assert.rejects(w.restore(id));
        await w.retry(id);await fresh().tick();
        assert.equal((await w.status(id)).state,'completed');
    });
});
