const {test}=require('node:test');
const assert=require('node:assert/strict');
const policy=require('../frontend/js/contact-policy');
test('Romanian national numbers normalize identically with and without trunk zero',()=>{
 for(const value of ['0712345678','712345678','0712 345 678','+40 712 345 678']) assert.equal(policy.phone(value,'RO'),'+40712345678');
 assert.equal(policy.phone(''),'');
 assert.equal(policy.phone('020 7946 0018','GB'),'+442079460018');
 assert.equal(policy.phone('2025550123','US'),'+12025550123');
 for(const value of ['123','07123456789999','abc0712345678','0712345678 ext 12']) assert.throws(()=>policy.phone(value,'RO'));
 assert.throws(()=>policy.phone('712345678','XX'));
});
test('email syntax rejects malformed local parts and domains',()=>{
 assert.equal(policy.email(' User+tag@Example.com '),'user+tag@example.com');
 for(const value of ['a@b','a..b@example.com','.a@example.com','a@-example.com','a@example..com','a@@example.com','a b@example.com','a@exam_ple.com']) assert.throws(()=>policy.email(value),value);
});
test('API rejects invalid contacts and persists canonical international phone',async()=>{
 const app=await require('./security-fixture.cjs')();
 try {
  const {registerUser}=require('../backend/controllers/authController');
  const base={nume:'Contact',prenume:'Test',scoala:'School',email:'contact@example.test',parola:'Example-test-123!'};
  await assert.rejects(registerUser({...base,telefon:'123'}),/phone number/);
  await assert.rejects(registerUser({...base,email:'a..b@example.test'}),/email address/);
  await registerUser({...base,telefon:'0712345678'});
  const row=await new Promise((resolve,reject)=>app.db.get('SELECT telefon FROM users WHERE email=?',[base.email],(e,r)=>e?reject(e):resolve(r)));
  assert.equal(row.telefon,'+40712345678');
 } finally {await app.close();}
});
