const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const sqlite3 = require('sqlite3');
const bcrypt = require('bcrypt');
const { createOAuthRouter } = require('../backend/services/oauthService');

async function fixture(t) {
    const db = new sqlite3.Database(':memory:');
    const run = (sql,args=[]) => new Promise((resolve,reject)=>db.run(sql,args,function(e){e?reject(e):resolve(this.lastID);}));
    const get = (sql,args=[]) => new Promise((resolve,reject)=>db.get(sql,args,(e,v)=>e?reject(e):resolve(v)));
    await run('CREATE TABLE users (id INTEGER PRIMARY KEY, nume TEXT, prenume TEXT, email TEXT UNIQUE, scoala TEXT, telefon TEXT, parola_hash TEXT NOT NULL, is_verified INTEGER, container_id TEXT)');
    await run('CREATE TABLE oauth_identities (provider TEXT, subject TEXT, user_id INTEGER, PRIMARY KEY(provider,subject))');
    const secret = () => require('node:crypto').randomBytes(32).toString('hex');
    const env = {
        GOOGLE_CLIENT_ID:'google-client', GOOGLE_CLIENT_SECRET:secret(),
        GITHUB_CLIENT_ID:'github-client', GITHUB_CLIENT_SECRET:secret(), JWT_SECRET:secret()
    };
    const state = { verified:true, email:'student@example.test',subject:'google-123', calls:[], containers:[] };
    const request = async (url,opts) => {
        state.calls.push({url,opts});
        let value;
        if (url.includes('/token') || url.endsWith('/access_token')) value = {access_token:'provider-only-token'};
        else if (url.includes('userinfo')) value = {sub:state.subject,email:state.email,email_verified:state.verified,name:'Test Student'};
        else if (url.endsWith('/user/emails')) value = [{email:state.email,verified:state.verified,primary:true}];
        else if (url.endsWith('/user')) value = {id:123,name:'GitHub Student'};
        else throw Error('Unexpected provider URL');
        return {ok:true,json:async()=>value};
    };
    const app=express();app.use(express.json());
    const security=require('../backend/services/security').createSecurity(db,env);await security.ready;
    app.use('/api/oauth',createOAuthRouter({db,env,request,security,createContainerForUser:async id=>{state.containers.push(id);return 'test-container-'+id;}}));
    const server=await require('./loopback.cjs')(app);
    env.APP_URL=`http://127.0.0.1:${server.address().port}`;
    t.after(async()=>{security.close();await new Promise(r=>server.close(r));await new Promise(r=>db.close(r));});
    const localOrigin = env.APP_URL;
    const call=(path,options={})=>fetch(localOrigin+path,{redirect:'manual',...options});
    const cookie=r=>r.headers.getSetCookie().map(s=>s.split(';')[0]).find(s=>!s.endsWith('='));
    async function start(provider='google') {
        const r=await call(`/api/oauth/${provider}/start`),url=new URL(r.headers.get('location'));
        return {url,cookie:cookie(r),state:url.searchParams.get('state'),provider};
    }
    const callback=f=>call(`/api/oauth/${f.provider}/callback?state=${f.state}&code=test-code`,{headers:{Cookie:f.cookie}});
    const complete=(c,body={},origin=env.APP_URL)=>call('/api/oauth/complete',{method:'POST',headers:{Cookie:c,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
    return {run,get,env,state,call,start,callback,complete,cookie};
}

test('Google PKCE flow creates one verified user, starts workspace, returns session only via POST',async t=>{
    const f=await fixture(t),flow=await f.start();
    assert.equal(flow.url.searchParams.get('code_challenge_method'),'S256');
    assert.equal(flow.url.searchParams.get('scope'),'openid email profile');
    assert.ok(flow.url.searchParams.get('code_challenge'));
    const cb=await f.callback(flow);assert.equal(cb.headers.get('location'),'/auth?oauth=complete');
    assert.match(cb.headers.get('set-cookie'),/HttpOnly/);
    const c=f.cookie(cb);
    assert.equal((await f.complete(c,{},'https://wrong.example')).status,403);
    const data=await (await f.complete(c)).json();
    assert.equal(data.success,true);assert.equal(data.token,undefined);assert.equal(data.email,undefined);assert.equal((await f.get('SELECT email FROM users')).email,'student@example.test');
    assert.equal(JSON.stringify(data).includes('provider-only-token'),false);
    assert.equal((await f.get('SELECT * FROM users')).is_verified,1);
    assert.deepEqual(f.state.containers,[data.userId]);
    assert.equal((await f.complete(c)).status,400);
    assert.ok(f.state.calls[0].opts.body.get('code_verifier'));
    const again=await f.callback(await f.start());
    assert.equal((await (await f.complete(f.cookie(again))).json()).userId,data.userId);
    assert.equal((await f.get('SELECT count(*) AS n FROM users')).n,1);
});
test('OAuth state rejects forged browser, wrong provider, replay and cancellation',async t=>{
    const f=await fixture(t),flow=await f.start();
    let r=await f.call(`/api/oauth/google/callback?state=${flow.state}&code=x`);
    assert.match(r.headers.get('location'),/failed/);assert.equal(f.state.calls.length,0);
    r=await f.call(`/api/oauth/github/callback?state=${flow.state}&code=x`,{headers:{Cookie:flow.cookie}});
    assert.match(r.headers.get('location'),/failed/);
    await f.callback(flow);r=await f.callback(flow);assert.match(r.headers.get('location'),/failed/);
    const cancelled=await f.start();
    r=await f.call(`/api/oauth/google/callback?state=${cancelled.state}&error=access_denied`,{headers:{Cookie:cancelled.cookie}});
    assert.match(r.headers.get('location'),/cancelled/);
});
test('GitHub uses verified primary private email and does not request repositories',async t=>{
    const f=await fixture(t),flow=await f.start('github');
    assert.equal(flow.url.searchParams.get('scope'),'read:user user:email');
    const data=await (await f.complete(f.cookie(await f.callback(flow)))).json();
    assert.equal(data.success,true);assert.equal((await f.get('SELECT * FROM oauth_identities')).subject,'123');
    assert.ok(f.state.calls.some(c=>c.url.endsWith('/user/emails')));
});
test('Both providers reject unverified email without creating an account',async t=>{
    const f=await fixture(t);f.state.verified=false;
    for(const provider of ['google','github']) assert.match((await f.callback(await f.start(provider))).headers.get('location'),/failed/);
    assert.equal((await f.get('SELECT count(*) AS n FROM users')).n,0);
});
test('Existing email requires correct existing password before provider linking',async t=>{
    const f=await fixture(t);
    const id=await f.run('INSERT INTO users (email,nume,prenume,parola_hash,is_verified) VALUES (?,?,?,?,1)',['student@example.test','Original','Name',await bcrypt.hash('correct-password',4)]);
    const c=f.cookie(await f.callback(await f.start()));
    assert.equal((await (await f.complete(c)).json()).requiresPassword,true);
    assert.equal((await f.complete(c,{password:'wrong'})).status,401);
    assert.equal((await f.get('SELECT count(*) AS n FROM oauth_identities')).n,0);
    const data=await (await f.complete(c,{password:'correct-password'})).json();
    assert.equal(data.userId,id);assert.equal(data.name,'Original');
    assert.equal((await f.get('SELECT count(*) AS n FROM users')).n,1);
});
test('Unverified local account cannot be silently activated by OAuth',async t=>{
    const f=await fixture(t);
    await f.run('INSERT INTO users (email,parola_hash,is_verified) VALUES (?,?,0)',['student@example.test',await bcrypt.hash('password',4)]);
    const c=f.cookie(await f.callback(await f.start()));
    assert.equal((await f.complete(c,{password:'password'})).status,401);
    assert.equal((await f.get('SELECT is_verified FROM users')).is_verified,0);
});
test('Missing credentials, unknown provider and non-HTTPS public origin fail closed',async t=>{
    const f=await fixture(t);delete f.env.GOOGLE_CLIENT_SECRET;
    assert.match((await f.call('/api/oauth/google/start')).headers.get('location'),/configuration/);
    assert.match((await f.call('/api/oauth/unknown/start')).headers.get('location'),/configuration/);
    f.env.APP_URL='http://public.example';
    assert.match((await f.call('/api/oauth/github/start')).headers.get('location'),/configuration/);
});
