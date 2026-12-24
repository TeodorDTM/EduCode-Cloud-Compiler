const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
function setup(){
 const elements=new Map(),storage=new Map(),requests=[];
 const element=()=>({value:15,min:12,max:24,style:{setProperty(){}},classList:{add(){},remove(){},toggle(){}},querySelectorAll(){return []},remove(){this.removed=true}});
 for(const id of ['font-size','font-size-display','theme-group','tab-group','wrap-group','autosave-group','settings-preload-style','autosave-badge','save-status'])elements.set(id,element());
 const context=vm.createContext({window:{addEventListener(){}},document:{getElementById:id=>elements.get(id),querySelectorAll:()=>[]},EduPrivacy:{storage:{setItem:(k,v)=>storage.set(k,v)}},getAuthHeaders:()=>({}),console:{warn(){}},setTimeout:()=>1,clearTimeout(){},fetch:(url,options)=>new Promise(resolve=>requests.push({options,resolve}))});
 vm.runInContext(fs.readFileSync('frontend/js/script_settings.js','utf8'),context);
 vm.runInContext('session={userId:1}',context);
 return {context,elements,storage,requests,run:code=>vm.runInContext(code,context)};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('initial highlight stylesheet is removed after rendering selections',()=>{const h=setup();h.run('applyToUI(currentSettings)');assert.equal(h.elements.get('settings-preload-style').removed,true)});
test('settings persist immediately and rapid server saves stay ordered',async()=>{
 const h=setup();h.run("currentSettings.editor_theme='monokai';saveSettings()");
 assert.equal(JSON.parse(h.storage.get('educode_editor_settings')).editor_theme,'monokai');
 await tick();assert.equal(h.requests.length,1);
 h.run("currentSettings.editor_theme='vs';saveSettings()");await tick();assert.equal(h.requests.length,1);
 h.requests[0].resolve({ok:true,json:async()=>({success:true})});await tick();assert.equal(h.requests.length,2);
 assert.equal(JSON.parse(h.requests[1].options.body).editor_theme,'vs');
 h.requests[1].resolve({ok:true,json:async()=>({success:true})});await h.run('saveQueue');
});
test('late initial server response cannot overwrite a new selection',async()=>{
 const h=setup();const sync=h.run('syncFromServer()');
 h.run("currentSettings.editor_theme='dracula';saveSettings()");
 h.requests[0].resolve({ok:true,json:async()=>({success:true,settings:{editor_theme:'vs-dark'}})});await sync;
 assert.equal(h.run('currentSettings.editor_theme'),'dracula');
 await tick();h.requests[1].resolve({ok:true,json:async()=>({success:true})});await h.run('saveQueue');
});
test('failed save reports failure and does not block subsequent saves',async()=>{
 const h=setup();h.run('saveSettings()');await tick();h.requests[0].resolve({ok:false,json:async()=>({success:false})});await h.run('saveQueue');
 assert.match(h.elements.get('save-status').textContent,/server sync failed/);
 h.run('saveSettings()');await tick();assert.equal(h.requests.length,2);
 h.requests[1].resolve({ok:true,json:async()=>({success:true})});await h.run('saveQueue');
});
