const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function fixture(reply,status=200,confirmed=true) {
 const nodes=new Map(),calls=[],removed=[];
 const element=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',disabled:false,hidden:true,focus(){},addEventListener(event,fn){this[event]=fn;}});return nodes.get(id);};
 element('delete-password').value='fixture-password';
 element('delete-window').textContent='7 zile';
 const context=vm.createContext({EduPrivacy:{prepare:async()=>true,exit:async(announce,url)=>{removed.push('educode_session');calls.push({redirect:url});}},PasswordPolicy:require("../frontend/js/password-policy"),document:{getElementById:element},window:{addEventListener(){},__EDUCODE_USER__:{userId:1}},
  EduDialog:{confirm:async()=>confirmed},getAuthHeaders:()=>({'Content-Type':'application/json','X-EduCode-Request':'1'}),
  fetch:async(url,options)=>{calls.push({url,options});return{status,json:async()=>reply};},
  localStorage:{removeItem:key=>removed.push(key)},sessionStorage:{clear(){},setItem(){}},
  location:{replace:url=>calls.push({redirect:url})}});
 vm.runInContext(fs.readFileSync('frontend/js/script_profile.js','utf8'),context);vm.runInContext('session={userId:1}',context);
 return {element,calls,removed,click:()=>element('btn-delete-account').click()};
}
test('delete sends JSON, clears the cached profile and redirects without a second logout request',async()=>{
 const f=fixture({success:true});await f.click();
 assert.equal(f.calls[0].url,'/api/account');assert.equal(f.calls[0].options.method,'DELETE');assert.deepEqual(JSON.parse(f.calls[0].options.body),{confirm:'ȘTERGE',password:'fixture-password'});assert.equal(f.element('delete-password').value,'');
 assert.equal(f.calls.length,2);assert.equal(f.calls[1].redirect,'/auth?deletion=pending');assert.ok(f.removed.includes('educode_session'));
});
test('expired deletion confirmation displays a sign-in route and resets the button',async()=>{
 const f=fixture({success:false,code:'REAUTH_REQUIRED',error:'Sign in again.'},403);await f.click();
 assert.equal(f.element('delete-reauth').hidden,false);assert.equal(f.element('delete-error').textContent,'Sign in again.');assert.equal(f.element('btn-delete-account').disabled,false);assert.deepEqual(f.removed,[]);
});
test('Docker failure stays on the page and allows retry',async()=>{
 const f=fixture({success:false,error:'Docker unavailable.'},503);await f.click();
 assert.equal(f.element('delete-error').textContent,'Docker unavailable.');assert.equal(f.element('delete-reauth').hidden,true);assert.equal(f.calls.length,1);
});

test("cancel deletion sends no request and restores the button",async()=>{const f=fixture({success:true},200,false);await f.click();assert.equal(f.calls.length,0);assert.equal(f.element("btn-delete-account").disabled,false);});
