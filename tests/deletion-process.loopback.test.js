'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {spawnSync}=require('node:child_process');
const {setTimeout:pause}=require('node:timers/promises');

// The first server exits without closing its DB or returning the manager reply.
// The second server gets a new module graph, queue, clock and SQLite handle.
async function server(resume){
    assert.match(process.cwd(),/^\/tmp\/synq-restart-[a-zA-Z0-9]{6}$/);
    const db=new (require('sqlite3').Database)('synthetic.sqlite');
    const realTime=Date.now;
    if(resume)Date.now=()=>realTime()+121000;
    const {runtime}=require('../backend/services/containerRuntime');
    const calls=[];
    runtime.run=async(owner,{op})=>{
        assert.equal(owner,1);
        assert.ok(require('../shared/lifecycle').includes(op));
        calls.push(op);
        if(!resume && op==='purgeNetwork'){
            assert.deepEqual(calls,['holdAccount','stopAccount','purgeContainer','purgeNetwork']);
            process.exit(42);
        }
        return true;
    };
    const f=await require('./security-fixture.cjs')({
        createContainerForUser:async id=>{assert.equal(id,1);assert.ok(!resume);return 'original';}
    },{db,resume});
    if(resume){
        const row=await f.deletions.status(1);
        assert.equal(row.state,'purgeNetwork');
        assert.ok(row.lease && row.until_ms<Date.now());
    }
    await require('./loopback.cjs')(f.server);
    const origin='http://127.0.0.1:'+f.server.address().port;
    const second='s'.repeat(43);
    async function waitFor(state){
        for(let i=0;i<200;i++){
            if((await f.deletions.status(1))?.state===state)return;
            await pause(10);
        }
        throw Error('missing checkpoint');
    }
    if(!resume){
        const headers={Origin:origin,'Content-Type':'application/json','X-EduCode-Request':'1'};
        const password='Local-test-passphrase-2026!';
        const login=await fetch(origin+'/api/login',{method:'POST',headers,
            body:JSON.stringify({email:'security@example.test',parola:password})});
        assert.equal(login.status,200);
        const now=Date.now();
        await f.run('INSERT INTO sessions VALUES(?,1,?,?,?)',
            [require('node:crypto').createHash('sha256').update(second).digest('hex'),now,now+600000,now]);
        headers.Cookie=login.headers.get('set-cookie').split(';')[0];
        const deletion=await fetch(origin+'/api/account',{method:'DELETE',headers,
            body:JSON.stringify({confirm:'ȘTERGE',password})});
        assert.equal(deletion.status,202);
        await waitFor('hold');
        await f.run('UPDATE account_deletions SET due=0 WHERE user_id=1');
        await f.deletions.tick();
        throw Error('interruption did not happen');
    }
    await waitFor('completed');
    assert.deepEqual(calls,['purgeNetwork','purgeHome','purgeQuota','retireAccount']);
    const check=await fetch(origin+'/api/session',{headers:{cookie:'educode_session_id='+second}});
    assert.equal(check.status,401);
    assert.deepEqual(await f.security.all('SELECT id FROM users'),[{id:2}]);
    await f.close();
}
const role=process.argv[2];
if(role==='first'||role==='resume')server(role==='resume').catch(()=>process.exit(1));
else require('node:test')('resume a leased deletion in a fresh Node process with on-disk SQLite',()=>{
    const cwd=fs.mkdtempSync('/tmp/synq-restart-');
    try{
        for(const [stage,status] of [['first',42],['resume',0]]){
            const result=spawnSync(process.execPath,[__filename,stage],
                {cwd,env:{PATH:process.env.PATH},timeout:15000});
            assert.equal(result.status,status,stage);
        }
    }finally{fs.rmSync(cwd,{recursive:true,force:true});}
});
