const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {WorkspaceState}=require('../js/workspace-state');
const file='/home/student/workspace/A/main.py';
function demo() {
    const cache=new Map();
    const disk={content:'A',version:'a'},writes=[];
    let offline=false,now=100;
    const args={
        userId:1,storage:{setItem:(k,v)=>cache.set(k,v),getItem:k=>cache.get(k),removeItem:k=>cache.delete(k)},
        createModel:(info,value)=>{
            let change;
            return {getValue:()=>value,setValue(v){value=v;change();},onDidChangeContent(cb){change=cb;}};
        },
        now:()=>now,read:async()=>({...disk}),probe:async()=>({version:disk.version}),
        write:async(path,content,base)=>{
            writes.push({path,content,base});
            if(offline)throw Error('offline');
            if(base!==disk.version)throw Object.assign(Error(),{code:'CONFLICT'});
            disk.content=content;
            disk.version+='x';
            return {version:disk.version};
        }
    };
    return {disk,args,cache,writes,goOffline:value=>offline=value,tick:n=>now+=n,state:new WorkspaceState(args)};
}
test('restoring local C over disk B preserves A as base and never autosaves until resolved',async()=>{
    const f=demo(),tab=await f.state.open(file);
    tab.model.setValue('C');
    Object.assign(f.disk,{version:'b',content:'B'});
    const restored=new WorkspaceState(f.args);
    await restored.restore();
    const t=restored.active;
    assert.equal(t.baseVersion,'a');
    assert.equal(t.conflict.content,'B');
    assert.equal(await restored.save(t),false);
    assert.equal(await restored.close(t),false);
    assert.equal(f.writes.length,0);
    await restored.resolve(t,'disk');
    assert.equal(t.model.getValue(),'B');
    assert.equal(t.dirty,false);
    assert.equal(restored.recovery(file).local,'C');
    const again=new WorkspaceState(f.args);
    assert.equal(again.recovery(file).disk,'B');
    f.tick(900001);
    assert.equal(again.recovery(file),null);
});
test('second device conflicts and explicit keep is still conditional on displayed disk',async()=>{
    const f=demo(),other=new WorkspaceState(f.args);
    const a=await f.state.open(file),b=await other.open(file);
    a.model.setValue('B');b.model.setValue('C');
    assert.ok(await f.state.save(a));
    assert.equal(await other.save(b),false);
    assert.equal(b.conflict.content,'B');
    Object.assign(f.disk,{content:'D',version:'d'});
    assert.equal(await other.resolve(b,'mine'),false);
    assert.equal(f.disk.content,'D');
    assert.equal(b.conflict.content,'D');
    assert.ok(await other.resolve(b,'mine'));
    assert.equal(f.disk.content,'C');
    assert.equal(other.recovery(file).disk,'D');
});
test('offline retry backs off, edits survive and reconnect cannot overwrite external changes',async()=>{
    const f=demo(),a=await f.state.open(file);
    a.model.setValue('draft');
    f.goOffline(true);
    await f.state.auto(a);
    assert.match(a.error,/offline/);
    await f.state.auto(a);
    assert.equal(f.writes.length,1);
    a.model.setValue('more');
    f.tick(65000);f.goOffline(false);
    Object.assign(f.disk,{content:'other',version:'b'});
    await f.state.auto(a);
    assert.equal(f.writes.length,2);
    assert.equal(f.disk.content,'other');
    assert.equal(a.model.getValue(),'more');
    assert.ok(a.dirty && a.conflict);
});
test('a successful reconnect probe replaces the retry notice with a blocking conflict',async()=>{
    const ui=require('../js/workspace-conflict');
    const f=demo(),tab=await f.state.open(file);
    tab.model.setValue('C');
    f.goOffline(true);
    await f.state.auto(tab);
    assert.match(ui.status(f.state,tab),/Nesalvat.*offline/);
    f.goOffline(false);
    Object.assign(f.disk,{content:'B',version:'b'});
    await f.state.check(tab);
    assert.equal(ui.status(f.state,tab),'Nesalvat · conflict');
    assert.equal(tab.model.getValue(),'C');
    assert.equal(tab.conflict.content,'B');
    f.tick(65000);
    assert.equal(await f.state.auto(tab),false);
    assert.equal(f.writes.length,1);
});
test('a terminal change, binary replacement or missing legacy base preserves local text',async()=>{
    const f=demo(),a=await f.state.open(file);
    a.model.setValue('local');
    Object.assign(f.disk,{content:'external',version:'b'});
    await f.state.check(a);
    assert.equal(a.model.getValue(),'local');
    assert.equal(a.conflict.content,'external');
    const snapshot=JSON.parse(f.cache.get(f.state.key));
    delete snapshot.tabs[0].baseVersion;
    f.cache.set(f.state.key,JSON.stringify(snapshot));
    Object.assign(f.disk,{binary:true,content:undefined,version:'c'});
    const other=new WorkspaceState(f.args);
    await other.restore();
    assert.equal(other.active.model.getValue(),'local');
    assert.equal(await other.resolve(other.active,'disk'),false);
    assert.equal(await other.save(other.active),false);
    assert.equal(f.writes.length,0);
});
test('quota failure keeps the draft in memory and blocks oversized destructive resolution',async()=>{
    const f=demo(),a=await f.state.open(file);
    f.args.storage.setItem=()=>{throw Error('full');};
    a.model.setValue('x'.repeat(5*1024**2+1));
    Object.assign(f.disk,{version:'b',content:'other'});
    await f.state.check(a);
    assert.equal(await f.state.resolve(a,'disk'),false);
    assert.ok(f.state.storageError && a.dirty);
    assert.ok(a.model.getValue().length>5*1024**2);
});
test('keyboard reaches copy, escape returns to editor, diff is lazy and disposed, status is persistent',async()=>{
    const ui=require('../js/workspace-conflict');
    const f=demo(),tab=await f.state.open(file);
    f.state.activeId=file;
    tab.model.setValue('mine');
    assert.match(ui.status(f.state,tab),/Nesalvat/);
    const html=fs.readFileSync('frontend/workspace.html','utf8');
    assert.match(html,/id="status-autosave" role="status"/);
    const ids={},events={};
    let focus,allocated=0,disposed=0;
    for(const [,id] of html.matchAll(/id="([^"]+)"/g))ids[id]={
        style:{},setAttribute(){},focus(){focus=id;},select(){this.selected=true;},contains:()=>true
    };
    const doc={getElementById:id=>ids[id],addEventListener:(name,cb)=>events[name]=cb};
    const editor={focus(){focus='editor';}};
    const monaco={editor:{createModel(text){assert.equal(text,'theirs');return {dispose(){disposed++;}};},
        createDiffEditor(el,opts){allocated++;assert.ok(opts.readOnly);return {
            setModel(pair){assert.equal(pair.modified,tab.model);},dispose(){disposed++;}
        };}}};
    const render=ui.controls(f.state,doc,editor,monaco);
    Object.assign(f.disk,{version:'b',content:'theirs'});
    await f.state.check(tab);
    render();
    assert.equal(allocated,0);
    events.keydown({altKey:true,shiftKey:true,key:'S',preventDefault(){}});
    assert.equal(focus,'revision-local');
    ids[focus].onclick();
    assert.equal(ids['revision-text'].value,'mine');
    assert.ok(ids['revision-text'].selected);
    ids['revision-compare'].onclick();
    assert.equal(allocated,1);
    events.keydown({key:'Escape',preventDefault(){}});
    assert.equal(disposed,2);
    assert.equal(focus,'editor');
    assert.match(ui.status(f.state,tab),/conflict/);
    ids['revision-disk'].onclick();
    assert.equal(tab.model.getValue(),'theirs');
    render();
    ids['revision-old-local'].onclick();
    assert.equal(ids['revision-text'].value,'mine');
});
test('editing during save, reverting and losing the acknowledgement never closes a dirty tab',async()=>{
    const f=demo(),tab=await f.state.open(file);
    let fail;
    f.state.write=()=>new Promise((resolve,reject)=>fail=reject);
    tab.model.setValue('B');
    const saving=f.state.save(tab);
    tab.model.setValue('A');
    const close=f.state.close(tab);
    fail(Error('offline'));
    await saving;
    assert.equal(await close,false);
    assert.equal(tab.model.getValue(),'A');
    assert.equal(tab.dirty,true);
});
test('a late probe cannot hide a manual save conflict or the latest disk version',async()=>{
    const f=demo(),tab=await f.state.open(file);
    tab.model.setValue('mine');
    let finish;
    f.state.probe=()=>new Promise(resolve=>finish=resolve);
    const probing=f.state.check(tab);
    Object.assign(f.disk,{version:'b',content:'disk'});
    assert.equal(await f.state.save(tab),false);
    assert.equal(tab.conflict.content,'disk');
    assert.equal(await f.state.resolve(tab,'disk'),true);
    finish({version:'a'});
    await probing;
    assert.equal(tab.model.getValue(),'disk');
    assert.equal(tab.conflict,null);
    assert.equal(f.state.recovery(file).local,'mine');
});
