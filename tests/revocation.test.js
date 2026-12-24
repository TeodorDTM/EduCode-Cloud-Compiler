'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const sqlite=require('sqlite3');
const {createSecurity}=require('../backend/services/security');
const scopes=require('../backend/services/operationScope');
const {createClient}=require('../backend/services/containerRuntime');

test('stale tab, revoked dispatch and re-issue fail even across a new security instance',async t=>{
    const db=new sqlite.Database(':memory:');
    const s=createSecurity(db);
    await s.ready;
    await s.run('CREATE TABLE users(id INTEGER PRIMARY KEY,is_verified INTEGER, nume TEXT, prenume TEXT, email TEXT, parola_hash TEXT)');
    await s.run("INSERT INTO users VALUES (1,1,'Display','Private','private@example.test','hash')");
    const user=await s.get('SELECT * FROM users');
    const req={headers:{}};
    const out={cookie:(k,v)=>req.headers.cookie=k+'='+v};
    const summary=await s.issue(req,out,user);
    const old={headers:{...req.headers}};
    assert.equal(summary.email,undefined);
    assert.ok(summary.view);
    const first=await s.resolve(req);
    await s.issue(req,out,user);
    const other=createSecurity(db);
    await other.ready;
    t.after(()=>{other.close();s.close();db.close();});
    assert.equal(await other.resolve(old),null);
    assert.equal(await other.resolve({headers:{...req.headers,'x-educode-view':first.view}}),null);
    let connects=0;
    const client=createClient(()=>{connects++;throw Error();});
    await scopes.authorized(other,first,async()=>{
        for(const op of ['write','uploadFinish','begin','follow','open'])
            await assert.rejects(client.run(1,{op}));
    });
    assert.equal(connects,0);
    await other.revoke(1);
    assert.equal(await s.resolve(req),null);
    await s.run("INSERT INTO account_deletions(user_id,state,due) VALUES(1,'requested',0)");
    await assert.rejects(s.issue(req,out,user));
});
