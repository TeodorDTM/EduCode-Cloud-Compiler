const {test}=require('node:test'),assert=require('node:assert/strict');
const fixture=require('./security-fixture.cjs');
const {createSecurity}=require('../backend/services/security');
test('legacy credentials, session expiry and production cookies',async t=>{
 const f=await fixture();t.after(()=>f.close());const controller=require('../backend/controllers/authController');
 await t.test('legacy bcrypt login upgrades without forcing an existing password change',async()=>{
  const old=await require('bcrypt').hash('legacy-password',10);await f.run('INSERT INTO users(id,nume,prenume,email,parola_hash,is_verified) VALUES(3,?,?,?,?,1)',['Legacy','User','legacy@example.test',old]);
  const user=await controller.loginUser('LEGACY@example.test','legacy-password');assert.equal(user.id,3);
  const row=await f.security.get('SELECT parola_hash FROM users WHERE id=3');assert.ok(row.parola_hash.startsWith('scrypt$32768$8$3$'));assert.equal((await controller.loginUser('legacy@example.test','legacy-password')).id,3);
 });
 await t.test('resend cannot activate an already verified or nonexistent user',async()=>{
  assert.equal(await controller.resendVerification('security@example.test'),null);assert.equal(await controller.resendVerification('missing@example.test'),null);await assert.rejects(controller.verifyUser('security@example.test','undefined'));
 });
 await t.test('malformed data and short new passwords cannot update an account',async()=>{
  await assert.rejects(controller.changePassword(1,'Local-test-passphrase-2026!','short'));await assert.rejects(controller.updateProfile(1,{nume:{},prenume:'X'}));
 });
 await t.test('idle and absolute expiration fail closed',async()=>{
  let cookie;const user=await f.security.get('SELECT * FROM users WHERE id=1');await f.security.issue({headers:{}},{cookie:(n,v)=>cookie=n+'='+v},user);
  const request={headers:{cookie}};assert.ok(await f.security.resolve(request));await f.run('UPDATE sessions SET last_seen=?',[Date.now()-3600001]);assert.equal(await f.security.resolve(request),null);
  await f.security.issue({headers:{}},{cookie:(n,v)=>cookie=n+'='+v},user);await f.run('UPDATE sessions SET expires=0');assert.equal(await f.security.resolve({headers:{cookie}}),null);
 });
 await t.test('revocation wins over a delayed profile or password write',async()=>{
  const id='revoked',before=await f.security.get('SELECT * FROM users WHERE id=1');
  await assert.rejects(controller.updateProfile(1,{nume:'Wrong',prenume:'Owner'},id));
  await assert.rejects(controller.changePassword(1,'Local-test-passphrase-2026!','Local-test-passphrase-2027!',id));
  assert.deepEqual(await f.security.get('SELECT * FROM users WHERE id=1'),before);
 });
 await t.test('HTTPS production uses host-only Secure HttpOnly cookies',async()=>{
  const security=createSecurity(f.db,{NODE_ENV:'production',APP_URL:'https://educode.example',JWT_SECRET:require('node:crypto').randomBytes(32).toString('hex')});await security.ready;let stored;
  try{await security.issue({headers:{}},{cookie:(name,value,options)=>stored={name,value,options}},await f.security.get('SELECT * FROM users WHERE id=1'));assert.equal(stored.name,'__Host-educode_session');assert.equal(stored.options.secure,true);assert.equal(stored.options.httpOnly,true);assert.equal(stored.options.path,'/');assert.equal(stored.options.domain,undefined);assert.equal(security.validOrigin({headers:{origin:'https://evil.example'}}),false);
   assert.equal(stored.options.sameSite,'lax');
   const headers={},names=[];
   await security.logout({headers:{cookie:stored.name+'='+stored.value}},{
    clearCookie:name=>names.push(name),set:(key,value)=>{headers[key]=value;}});
   assert.ok(names.includes(stored.name));
   assert.match(headers['Clear-Site-Data'],/"cache".*"storage"/);
  }finally{security.close();}
 });
});
