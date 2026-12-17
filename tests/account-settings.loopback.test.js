const {test}=require('node:test');
const assert=require('node:assert/strict');
const fixture=require('./security-fixture.cjs');
test('profile settings and account deletion persist correctly and recover from failures',async t=>{
 const f=await fixture();t.after(()=>f.close());await require('./loopback.cjs')(f.server);
 const base='http://127.0.0.1:'+f.server.address().port;
 let cookie;
 const call=(path,method='GET',body)=>fetch(base+path,{method,headers:{Origin:base,'X-EduCode-Request':'1','Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const login=async()=>{const res=await call('/api/login','POST',{email:'security@example.test',parola:'Local-test-passphrase-2026!'});assert.equal(res.status,200);cookie=res.headers.get('set-cookie').split(';')[0];};
 await login();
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
 await t.test('Docker failure preserves the session and account so deletion can be retried',async()=>{
  f.control.failRemoval=true;
  assert.equal((await call('/api/account/1','DELETE',{})).status,503);
  assert.equal((await call('/api/session')).status,200);
  assert.ok(await f.security.get('SELECT id FROM users WHERE id=1'));
  f.control.failRemoval=false;
 });
 await t.test('database cleanup rolls back completely if a dependent deletion fails',async()=>{
  await f.run("INSERT INTO oauth_identities VALUES('google','subject-test',1)");
  await f.security.challenge('security@example.test','reset');
  await f.run("CREATE TRIGGER fail_deletion BEFORE DELETE ON oauth_identities BEGIN SELECT RAISE(ABORT,'test failure'); END");
  assert.equal((await call('/api/account/1','DELETE',{})).status,503);
  assert.ok(await f.security.get('SELECT id FROM projects WHERE user_id=1'));
  assert.ok(await f.security.get('SELECT user_id FROM user_settings WHERE user_id=1'));
  assert.equal((await call('/api/session')).status,200);
  await f.run('DROP TRIGGER fail_deletion');
 });
 await t.test('successful deletion removes all related rows and revokes the cookie without touching another account',async()=>{
  const response=await call('/api/account/1','DELETE',{});assert.equal(response.status,200);
  assert.match(response.headers.get('set-cookie'),/Expires=Thu, 01 Jan 1970/);
  for(const table of ['projects','user_settings','oauth_identities','sessions','security_events'])
   assert.equal((await f.security.get('SELECT count(*) AS n FROM '+table+' WHERE user_id=1')).n,0);
  assert.equal((await f.security.get("SELECT count(*) AS n FROM auth_challenges WHERE email='security@example.test'")).n,0);
  assert.equal(await f.security.get('SELECT id FROM users WHERE id=1'),undefined);
  assert.ok(await f.security.get('SELECT id FROM users WHERE id=2'));
  assert.equal((await call('/api/session')).status,401);
 });
});
