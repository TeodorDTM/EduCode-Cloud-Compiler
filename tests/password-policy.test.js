const {test}=require('node:test'),assert=require('node:assert/strict');
const client=require('../frontend/js/password-policy');
const server=require('../backend/services/security');
test('client and server enforce the same twelve-character checklist',()=>{
 for(const valid of ['ExampleTest1!','Ăbcdefghijk1!'])assert.equal(server.password(valid),client.validate(valid));
 for(const invalid of ['Abcdefghi1!','abcdefghijkl1!','ABCDEFGHIJKL1!','ExamplePassword!','ExampleTest12','ExampleTest1 ','A'.repeat(129)+'a1!']){
  assert.throws(()=>client.validate(invalid));assert.throws(()=>server.password(invalid));
 }
 assert.equal(client.rules.every(r=>r.test('ExampleTest1!')),true);
});
