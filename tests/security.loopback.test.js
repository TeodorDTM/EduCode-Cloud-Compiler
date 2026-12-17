const {test}=require('node:test');
const assert=require('node:assert/strict');
const fixture=require('./security-fixture.cjs');
const {createSecurity,hashPassword,checkPassword,password}=require('../backend/services/security');
test('authentication, ownership, sessions, recovery, clean routes and CSRF',async t=>{
 const f=await fixture();t.after(()=>f.close());await require('./loopback.cjs')(f.server);
 const base='http://127.0.0.1:'+f.server.address().port;
 const call=(url,{method='GET',body,cookie,origin=base,header=true}={})=>fetch(base+url,{method,redirect:'manual',headers:{Origin:origin,...(header?{'X-EduCode-Request':'1'}:{}),'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
 const login=async email=>{const res=await call('/api/login',{method:'POST',body:{email,parola:'Local-test-passphrase-2026!'}});assert.equal(res.status,200,await res.clone().text());assert.match(res.headers.get('set-cookie'),/HttpOnly/);assert.match(res.headers.get('set-cookie'),/SameSite=Lax/);const data=await res.json();assert.equal(data.token,undefined);return res.headers.get('set-cookie').split(';')[0];};
 await t.test('protected HTML never leaks without session, old routes preserve query',async()=>{
  for(const name of ['home','workspace','profile','settings','terminal','explorer']){const res=await call('/'+name);assert.equal(res.status,302);assert.equal(res.headers.get('location'),'/auth?action=login');}
  const old=await call('/workspace.html?file=%2Ftmp%2Fmain.py');assert.equal(old.status,308);assert.equal(old.headers.get('location'),'/workspace?file=%2Ftmp%2Fmain.py');
  for(const url of ['/.env','/data/database.sqlite','/backend/server.js','/tests/security-fixture.cjs'])assert.equal((await call(url)).status,404);
 });
 await t.test('all file APIs reject anonymous access',async()=>{
  for(const url of ['/api/fs/list?userId=1','/api/profile/1','/api/settings/1'])assert.equal((await call(url)).status,401);
  for(const url of ['/api/read','/api/save','/api/fs/upload','/api/fs/delete','/api/fs/rename','/api/fs/copy','/api/fs/mkdir','/api/fs/create-file','/api/fs/preview'])assert.equal((await call(url,{method:'POST',body:{userId:1}})).status,401);
 });
 await t.test('login CSRF and cross-origin mutations are rejected',async()=>{
  assert.equal((await call('/api/login',{method:'POST',body:{},origin:'https://evil.test'})).status,403);
  assert.equal((await call('/api/login',{method:'POST',body:{},header:false})).status,403);
  assert.equal((await call('/api/login',{method:'POST',body:{email:[],parola:{}}})).status,401);
 });
 let a=await login('security@example.test'),b=await login('other@example.test');
 await t.test('cross-account IDs and legacy JWTs are rejected',async()=>{
  for(const url of ['/api/profile/2','/api/settings/2','/api/projects/2','/api/fs/list?userId=2'])assert.equal((await call(url,{cookie:a})).status,403);
  for(const url of ['/api/fs/delete','/api/save','/api/change-password'])assert.equal((await call(url,{method:'POST',cookie:a,body:{userId:2}})).status,403);
  assert.equal((await call('/api/account/2',{method:'DELETE',cookie:a,body:{}})).status,403);
  assert.equal((await call('/api/fs/list?userId=1',{cookie:a})).status,200);assert.equal(f.operations.at(-1).args[0],1);
  const old=require('jsonwebtoken').sign({userId:1},process.env.JWT_SECRET);assert.equal((await fetch(base+'/api/profile/1',{headers:{Authorization:'Bearer '+old}})).status,401);
 });
 await t.test('clean pages include CSP and escaped server profile, session is hashed at rest',async()=>{
  const res=await call('/home',{cookie:a});assert.equal(res.status,200);assert.match(res.headers.get('content-security-policy'),/script-src-attr 'none'/);assert.equal(res.headers.get('cache-control'),'no-store');assert.match(await res.text(),/__EDUCODE_USER__/);
  const rows=await f.security.all('SELECT id FROM sessions');assert.ok(rows.every(row=>!a.includes(row.id)&&/^[a-f0-9]{64}$/.test(row.id)));
 });
 await t.test('logout invalidates server session while leaving other account active',async()=>{
  assert.equal((await call('/api/logout',{method:'POST',cookie:a,body:{}})).status,200);assert.equal((await call('/api/profile/1',{cookie:a})).status,401);assert.equal((await call('/api/profile/2',{cookie:b})).status,200);a=await login('security@example.test');
 });
 await t.test('verification code is hashed, single-use and expires',async()=>{
  const body={nume:'New',prenume:'User',email:'New@Example.test',scoala:'Test',parola:'Another-test-passphrase-1!'};
  assert.equal((await call('/api/register',{method:'POST',body})).status,200);const code=f.emails.at(-1).code;
  const row=await f.security.get('SELECT * FROM auth_challenges WHERE email=?',['new@example.test']);assert.notEqual(row.hash,code);
  let res=await call('/api/verify',{method:'POST',body:{email:body.email,code}});assert.equal(res.status,200,await res.clone().text());
  assert.equal((await call('/api/verify',{method:'POST',body:{email:body.email,code}})).status,400);
  const expired=await f.security.challenge('expired@example.test','verify');await f.run('UPDATE auth_challenges SET expires=0 WHERE email=?',['expired@example.test']);await assert.rejects(f.security.consume('expired@example.test','verify',expired));
 });
 await t.test('five wrong codes lock challenge and concurrent redemption has one winner',async()=>{
  const code=await f.security.challenge('lock@example.test','reset');for(let n=0;n<5;n++)await assert.rejects(f.security.consume('lock@example.test','reset',code==='111111'?'222222':'111111'));await assert.rejects(f.security.consume('lock@example.test','reset',code));
  const once=await f.security.challenge('race@example.test','reset');const results=await Promise.allSettled([f.security.consume('race@example.test','reset',once),f.security.consume('race@example.test','reset',once)]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 });
 await t.test('WebSocket authentication, origin and immediate logout revocation',async()=>{
  const WS=require('ws');
  const open=(cookie,origin=base)=>new Promise((resolve,reject)=>{
   const socket=new WS(base.replace('http:','ws:')+'/socket.io/?EIO=4&transport=websocket',{headers:{Origin:origin,...(cookie?{Cookie:cookie}:{})}});
   const messages=[];socket.on('message',bytes=>{const message=bytes.toString();messages.push(message);if(message.startsWith('0'))socket.send('40');if(message.startsWith('40')||message.startsWith('44'))resolve({socket,messages});if(message==='2')socket.send('3');});socket.on('error',reject);
  });
  const anonymous=await open();assert.ok(anonymous.messages.some(m=>m.startsWith('44')));anonymous.socket.close();
  await assert.rejects(open(a,'https://evil.test'));
  const live=await open(a);assert.ok(live.messages.some(m=>m.startsWith('40')));
  live.socket.send('42'+JSON.stringify(['start-terminal-session',{terminalId:'security-test-shell',projectPath:'/home/student/workspace/Test'}]));
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('No terminal response')),3000);live.socket.on('message',bytes=>{if(bytes.toString().includes('terminal-resume')){clearTimeout(timer);resolve();}});});
  const closed=new Promise(resolve=>live.socket.once('close',resolve));
  assert.equal((await call('/api/logout-all',{method:'POST',cookie:a,body:{}})).status,200);await closed;assert.equal((await call('/api/profile/1',{cookie:a})).status,401);a=await login('security@example.test');
 });
 await t.test('password reset conceals unknown users and revokes all sessions',async()=>{
  for(const email of ['missing@example.test','security@example.test']){const res=await call('/api/forgot-password',{method:'POST',body:{email}});assert.equal(res.status,200);assert.deepEqual(await res.json(),{success:true});}
  const code=f.emails.at(-1).code;const res=await call('/api/reset-password',{method:'POST',body:{email:'security@example.test',code,newPassword:'Replacement-passphrase-2026!'}});assert.equal(res.status,200,await res.clone().text());assert.equal((await call('/api/profile/1',{cookie:a})).status,401);
 });
 await t.test('password change revokes other devices and invalid settings are refused',async()=>{
  assert.equal((await call('/api/settings/2',{method:'PUT',cookie:b,body:{editor_theme:'bad'}})).status,400);
  const res=await call('/api/change-password',{method:'POST',cookie:b,body:{oldPassword:'Local-test-passphrase-2026!',newPassword:'Other-new-passphrase-2026!'}});assert.equal(res.status,200,await res.clone().text());assert.equal((await call('/api/profile/2',{cookie:b})).status,401);
 });
 await t.test('rate limits persist and password hashing preserves long Unicode passwords',async()=>{
  for(let i=0;i<3;i++)assert.equal(await f.security.limit('test-limit',3,60000),0);assert.ok(await f.security.limit('test-limit',3,60000)>0);
  const value='ă'.repeat(50)+'A long suffix1!';assert.ok(await checkPassword(value,await hashPassword(password(value))));assert.throws(()=>password('short'));
 });
});
