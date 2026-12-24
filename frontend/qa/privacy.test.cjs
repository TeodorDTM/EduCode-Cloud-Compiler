'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync('frontend/js/session.js','utf8');
function memory(){
    const items=new Map();
    return {get length(){return items.size;},key:n=>[...items.keys()][n],
        setItem:(k,v)=>items.set(k,v),getItem:k=>items.get(k)??null,
        clear:()=>items.clear(),removeItem:k=>items.delete(k)};
}
function fixture(idle=900000,prepare=()=>{}){
    const handlers={},deleted=[],redirects=[];
    const on=(key,fn)=>{(handlers[key]??=[]).push(fn);};
    const context={__EDUCODE_USER__:{userId:1,name:'First',view:'a',idleAt:Date.now()+idle,expires:Date.now()+3600000},
        sessionStorage:memory(),localStorage:memory(),addEventListener:on,
        caches:{keys:async()=>['private'],delete:key=>deleted.push(key)},
        navigator:{serviceWorker:{getRegistrations:async()=>[{unregister:()=>deleted.push('worker')}]}},
        indexedDB:{databases:async()=>[{name:'db'}],deleteDatabase:key=>deleted.push(key)},
        document:{addEventListener:on,documentElement:{style:{}},querySelectorAll:()=>[],body:{replaceChildren(){}}},
        location:{replace:value=>redirects.push(value),origin:'http://localhost',href:'http://localhost/home'},
        fetch:async()=>({ok:true,status:200,json:async()=>({user:{view:'b'}})}),
        setTimeout,clearTimeout,setInterval:fn=>{context.tick=fn;return 1;},clearInterval(){},URL,Headers,AbortController,Event,dispatchEvent(){}};
    context.window=context;
    context.sessionStorage.setItem('educode_workspace_v1_2','old');
    context.localStorage.setItem('educode_session','old');
    prepare(context);
    vm.runInNewContext(source,context);
    return {context,deleted,redirects,emit:(name,event)=>Promise.all(handlers[name].map(fn=>fn(event)))};
}
test('shared default never persists identity; switching invalidates legacy keys',()=>{
    const {context:c}=fixture();
    assert.equal(c.__EDUCODE_USER__,undefined);
    assert.equal(c.localStorage.length,0);
    assert.equal(c.sessionStorage.getItem('educode_workspace_v1_2'),null);
    assert.equal(c.getSession().userId,1);
    assert.equal(c.getAuthHeaders()['X-EduCode-View'],'a');
});
test('purge reaches every store, survives a failing clear, and fences late writers',async()=>{
    const {context:c,deleted}=fixture();
    for(const key of ['educode_workspace_v1_1','educode_workspace_v1_1_recovery','synq_upload_v1_1',
        'synq_run_v1_1','educode_project_terminals_v1_1','educode_term_buf_1_1','educode_terminal_tabs_1'])
        c.sessionStorage.setItem(key,'private');
    c.sessionStorage.clear=()=>{throw Error();};
    c.localStorage.setItem('old','private');
    await c.EduPrivacy.purge();
    c.EduPrivacy.storage.setItem('late','output');
    assert.equal(c.sessionStorage.length+c.localStorage.length,0);
    assert.deepEqual(deleted.sort(),['db','private','worker']);
    assert.equal(c.getSession(),null);
});
test('storage-event fallback scrubs the DOM and signs out other tabs',async()=>{
    const f=fixture();
    await f.emit('storage',{key:'synq-boundary',newValue:'exit'});
    assert.equal(f.context.getSession(),null);
    assert.equal(f.context.document.documentElement.style.visibility,'hidden');
});
test('cached navigation stays hidden while restored pages reload',async()=>{
    const f=fixture();
    await f.emit('pagehide',{});
    assert.equal(f.context.document.documentElement.style.visibility,'hidden');
    await f.emit('pageshow',{persisted:true,stopImmediatePropagation(){}});
    assert.equal(f.redirects.length,1);
});
test('pending saves and conflicts block leave until resolved or explicitly discarded',async()=>{
    const {workspaceExit}=require('../js/private-drafts');
    const storage=memory(),tab={model:{dispose(){}},conflict:{content:'B'},dirty:true};
    const ws={storage,tabs:new Map([['C',tab]]),key:'draft',save:async()=>false,backup:{local:'C',disk:'B'}};
    storage.setItem('draft','C');storage.setItem('draft_recovery','B');
    const guard=workspaceExit(ws);
    assert.ok(guard.dirty());
    assert.equal(await guard.save(),false);
    assert.equal(storage.length,2);
    guard.discard();
    assert.equal(storage.length,0);
    tab.conflict=null;tab.dirty=false;tab.saving=Promise.resolve();
    assert.equal(guard.dirty(),true);
    tab.saving=null;
    assert.equal(guard.dirty(),false);
});
test('deletion screen requires a password, describes recovery and starts disabled',()=>{
    const page=fs.readFileSync('frontend/profile.html','utf8');
    assert.match(page,/type="password" id="delete-password" autocomplete="off"/);
    assert.match(page,/id="btn-delete-account" disabled/);
    assert.match(page,/administratorul școlii/);
    assert.doesNotMatch(page,/cannot be undone/i);
});
test('idle timeout warns two minutes early with keyboard-accessible choices',async()=>{
    const {context:c}=fixture(119000);
    const buttons=[],title={},detail={};
    const dialog={setAttribute(){},showModal(){this.open=true;},close(){},remove(){},
        querySelector:key=>key==='h2'?title:key==='p'?detail:{append:b=>buttons.push(b)}};
    c.document.body.append=()=>{};
    c.document.createElement=tag=>tag==='dialog'?dialog:{focus(){this.focused=true;}};
    c.EduPrivacy.register({dirty:()=>true});
    const shown=c.tick();
    assert.ok(dialog.open);
    assert.match(title.textContent,/curând/);
    assert.match(detail.textContent,/deconectat/);
    assert.deepEqual(buttons.map(b=>b.textContent),['Continuă lucrul','Descarcă o copie','Renunță la modificări','Salvează']);
    assert.ok(buttons[0].focused);
    buttons[0].onclick();
    await shown;
});
test('a suspended dirty tab locks on wake and explains unconfirmed work without identifying anyone',async()=>{
    const {context:c,redirects}=fixture(-1);
    c.EduPrivacy.register({dirty:()=>true});
    c.sessionStorage.setItem('draft','secret');
    await c.tick();
    assert.equal(c.sessionStorage.length,0);
    assert.deepEqual(redirects,['/auth?action=login&ended=1']);
});
test('a device snapshot needs consent, round trips only dirty tabs and expires with the session',async()=>{
    const localStorage=memory(),button={},owner={view:'one',expires:Date.now()+900000};
    let consent=false,requests=0;
    const context={window:{crypto},crypto,localStorage,document:{getElementById:()=>button},
        getSession:()=>owner,getAuthHeaders:()=>({}),EduPrivacy:{leaving:false},
        EduDialog:{alert:async()=>{},confirm:async()=>consent},atob,btoa,TextEncoder,TextDecoder,
        fetch:async()=>{requests++;return {ok:true,json:async()=>({key:Buffer.alloc(32,1).toString('base64')})};}};
    vm.runInNewContext(fs.readFileSync('frontend/js/private-drafts.js','utf8'),context);
    const ws={storage:memory(),tabs:new Map([[1,{dirty:true,model:{}}]]),key:'draft',persist(){
        this.storage.setItem(this.key,JSON.stringify({tabs:[{content:'private',dirty:true},{content:'saved'}]}));
    }};
    await context.setupPrivateDrafts(ws);
    await button.onclick();
    assert.equal(requests+localStorage.length,0);
    consent=true;
    await button.onclick();
    assert.equal(requests,1);
    assert.doesNotMatch(localStorage.getItem('synq-draft'),/private|saved|AQEBAQEBAQEB/);
    ws.storage.clear();
    await context.setupPrivateDrafts(ws);
    assert.deepEqual(JSON.parse(ws.storage.getItem(ws.key)).tabs,[{content:'private',dirty:true}]);
    ws.storage.clear();
    owner.view='two';
    await context.setupPrivateDrafts(ws);
    assert.equal(localStorage.length+ws.storage.length,0);
    assert.equal(requests,2);
});
test('a failed storage wipe never rebinds another session’s data to the new owner',()=>{
    const {context:c}=fixture(900000,c=>{
        c.sessionStorage.setItem('synq-view','previous');
        c.sessionStorage.clear=c.sessionStorage.removeItem=()=>{throw Error('denied');};
    });
    assert.equal(c.sessionStorage.getItem('synq-view'),'previous');
    assert.equal(c.EduPrivacy.storage.getItem('educode_workspace_v1_2'),null);
    assert.throws(()=>c.EduPrivacy.storage.setItem('late','output'));
});
