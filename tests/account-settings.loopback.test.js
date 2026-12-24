const {test}=require('node:test');
const assert=require('node:assert/strict');
const fixture=require('./security-fixture.cjs');
test('profile settings and account deletion persist correctly and recover from failures',async t=>{
 let dispatch;
 const f=await fixture({writeWorkspaceFile:(...args)=>dispatch(...args)});t.after(()=>f.close());await require('./loopback.cjs')(f.server);
 const base='http://127.0.0.1:'+f.server.address().port;
 let cookie;
 const call=(path,method='GET',body)=>fetch(base+path,{method,headers:{Origin:base,'X-EduCode-Request':'1','Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const login=async()=>{const res=await call('/api/login','POST',{email:'security@example.test',parola:'Local-test-passphrase-2026!'});assert.equal(res.status,200);cookie=res.headers.get('set-cookie').split(';')[0];};
 await t.test('deletion attempt budget is isolated by authenticated account',async()=>{
  const response=await call('/api/login','POST',{email:'other@example.test',parola:'Local-test-passphrase-2026!'});
  cookie=response.headers.get('set-cookie').split(';')[0];
  for(let n=0;n<5;n++)assert.equal((await call('/api/account','DELETE',{})).status,400);
  const limit=await call('/api/account','DELETE',{});
  assert.equal(limit.status,429);
  assert.ok(+limit.headers.get('retry-after')>0);
  assert.ok(await f.security.active(2));
 });
 await login();
 await t.test('revocation cancels the scoped save after JSON parsing and before dispatch',async()=>{
  let authorized,aborted,active;
  dispatch=async owner=>{
   const context=require('../backend/services/operationScope').current();
   authorized=await context.authorize(owner);
   await f.security.revoke(owner);
   aborted=context.signal.aborted;
   active=await context.authorize(owner);
   throw Error('cancelled');
  };
  const save=await call('/api/fs/write','POST',{filePath:'/home/student/workspace/Test/main.py',content:'draft',baseVersion:'x'});
  assert.equal(save.status,400);
  assert.deepEqual([authorized,aborted,active],[true,true,false]);
  assert.equal((await call('/api/session')).status,401);
  await login();
 });
 await t.test('profile and editor settings are stored and survive a fresh read',async()=>{
  const profile={nume:'Updated',prenume:'Student',telefon:'+40712345678',scoala:'School'};
  assert.equal((await call('/api/profile/1','PUT',profile)).status,200);
  const user=(await (await call('/api/profile/1')).json()).user;
  for(const key of Object.keys(profile))assert.equal(user[key],profile[key]);
  assert.equal((await call('/api/profile/1','PUT',{...profile,nume:''})).status,400);
  const settings={editor_font_size:18,editor_theme:'monokai',tab_size:2,word_wrap:'off',autosave_interval:2000};
  assert.equal((await call('/api/settings/1','PUT',settings)).status,200);
  const saved=(await (await call('/api/settings/1')).json()).settings;
  for(const key of Object.keys(settings))assert.equal(saved[key],settings[key]);
 });
 await t.test('DELETE requires JSON; stale sessions get a recoverable reauthentication response',async()=>{
  assert.equal((await call('/api/account/1','DELETE')).status,415);
  await f.run('UPDATE sessions SET created=? WHERE user_id=1',[Date.now()-360000]);
  const stale=await call('/api/account/1','DELETE',{});
  assert.equal(stale.status,403);assert.equal((await stale.json()).code,'REAUTH_REQUIRED');
  assert.equal(f.operations.filter(o=>o.name==='removeContainerForUser').length,0);
  await login();
 });
 const actions=[];
 const wait=require('node:timers/promises').setTimeout;
 const until=async test=>{
   for(let i=0;i<200;i++){if(await test())return;await wait(10);}
   assert.fail('Deletion did not advance');
 };
 let fail=true;
 t.mock.method(require('../backend/services/containerRuntime').runtime,'run',async(id,{op})=>{
   assert.equal(id,1);
   actions.push(op);
   return !(fail && op==='purgeContainer');
 });
 await t.test('refuse missing confirmation or incorrect password before any side effect',async()=>{
  assert.equal((await call('/api/account/1','DELETE',{})).status,400);
  assert.equal((await call('/api/account/1','DELETE',{password:'wrong',confirm:'ȘTERGE'})).status,403);
  assert.equal((await call('/api/session')).status,200);
  assert.deepEqual(actions,[]);
 });
 await t.test('manager failure preserves the account but leaves all sessions revoked',async()=>{
  await f.run("INSERT INTO oauth_identities VALUES('google','subject-test',1)");
  await f.security.challenge('security@example.test','reset');
  const response=await call('/api/account/1','DELETE',{password:'Local-test-passphrase-2026!',confirm:'ȘTERGE'});
  assert.equal(response.status,202);
  assert.match(response.headers.get('set-cookie'),/Expires=Thu, 01 Jan 1970/);
  await until(async()=> (await f.deletions.status(1))?.state==='hold');
  assert.equal(f.emails.at(-1).purpose,'deletion');
  assert.deepEqual(actions,['holdAccount']);
  assert.equal((await call('/api/session')).status,401);
  const blocked=await call('/api/login','POST',{email:'security@example.test',parola:'Local-test-passphrase-2026!'});
  assert.equal(blocked.status,401);
  assert.match((await blocked.json()).error,/administratorul/);
  await f.run("UPDATE account_deletions SET due=0 WHERE user_id=1");
  await f.deletions.tick();
  assert.equal((await f.deletions.status(1)).state,'purgeContainer');
  assert.ok(await f.security.get('SELECT id FROM users WHERE id=1'));
  fail=false;
 });
 await t.test('database cleanup rolls back completely if a dependent deletion fails',async()=>{
  await f.run("CREATE TRIGGER fail_deletion BEFORE DELETE ON oauth_identities BEGIN SELECT RAISE(ABORT,'test failure'); END");
  await f.deletions.retry(1);await f.deletions.tick();
  assert.equal((await f.deletions.status(1)).state,'erasing');
  assert.ok(await f.security.get('SELECT id FROM projects WHERE user_id=1'));
  assert.ok(await f.security.get('SELECT user_id FROM user_settings WHERE user_id=1'));
  assert.equal((await call('/api/session')).status,401);
  await f.run('DROP TRIGGER fail_deletion');
 });
 await t.test('replacement backend resumes to completion and rejects HTTP and socket reuse',async()=>{
  await new Promise(resolve=>f.io.close(resolve));
  await f.deletions.retry(1);
  delete require.cache[require.resolve('../backend/server')];
  const replacement=require('../backend/server');
  await replacement.ready;
  await require('./loopback.cjs')(replacement.server);
  t.after(()=>new Promise(resolve=>replacement.io.close(resolve)));
  await until(async()=> (await replacement.deletions.status(1)).state==='completed');
  const url='http://127.0.0.1:'+replacement.server.address().port;
  assert.equal((await fetch(url+'/api/session',{headers:{cookie}})).status,401);
  const ws=new (require('ws'))(url.replace('http:','ws:')+'/socket.io/?EIO=4&transport=websocket',{headers:{cookie,Origin:url}});
  try{
   await new Promise((resolve,reject)=>{
    ws.on('error',reject);ws.on('message',buffer=>{
      const packet=buffer.toString();
      if(packet.startsWith('0'))ws.send('40');
      if(packet.startsWith('44'))resolve();
      if(packet.startsWith('40'))reject(Error('Accepted revoked socket'));
    });
   });
  }finally{ws.terminate();}
  assert.deepEqual(actions,['holdAccount','stopAccount','purgeContainer','purgeContainer','purgeNetwork','purgeHome','purgeQuota','retireAccount']);
  for(const table of ['projects','user_settings','oauth_identities','sessions','security_events'])
   assert.equal((await f.security.get('SELECT count(*) AS n FROM '+table+' WHERE user_id=1')).n,0);
  assert.equal((await f.security.get("SELECT count(*) AS n FROM auth_challenges WHERE email='security@example.test'")).n,0);
  assert.equal(await f.security.get('SELECT id FROM users WHERE id=1'),undefined);
  assert.ok(await f.security.get('SELECT id FROM users WHERE id=2'));
  assert.equal(await f.security.active(1),false);
 });
});
