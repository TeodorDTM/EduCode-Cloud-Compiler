const {test} = require('node:test');
const assert = require('node:assert/strict');
const {initialize} = require('../frontend/js/build-diagnostics');

function fixture() {
    const status = {style:{}};
    let active, version = 1, change, markers = '', calls = 0, resolve;
    const tab = {language:'python',model:{getVersionId:()=>version,isDisposed:()=>false,
        onDidChangeContent:fn=>{change=fn;return {dispose(){}};},onWillDispose(){}}};
    active = tab;
    const diagnostics = initialize({status,active:()=>active,delay:5,
        clear:()=>{markers='';},apply:output=>{markers=output;},
        request:()=>{calls++;return new Promise(r=>{resolve=r;});}});
    return {tab, status, diagnostics, edit(){version++;change();}, select(value){active=value;diagnostics.render(value);},
        get markers(){return markers;},get calls(){return calls;},reply(data){resolve(data);}};
}
const pause = () => new Promise(resolve=>setTimeout(resolve,20));

test('editing clears build highlights and status; late build results cannot restore errors', () => {
    const f = fixture();
    const ticket = f.diagnostics.begin(f.tab);
    f.diagnostics.finish(ticket,{output:'old error',errorCount:1});
    assert.equal(f.markers,'old error');
    f.edit();
    assert.equal(f.markers,'');
    assert.equal(f.status.style.display,'none');
    assert.equal(f.diagnostics.finish(ticket,{output:'stale',errorCount:1}),false);
    f.diagnostics.begin(f.tab); // cancels the scheduled live check
});

test('successful Run replaces Debug errors and warnings do not count as errors', () => {
    const f = fixture();
    f.diagnostics.finish(f.diagnostics.begin(f.tab),{output:'error',errorCount:2});
    f.diagnostics.finish(f.diagnostics.begin(f.tab),{output:'warning',errorCount:0});
    assert.equal(f.status.textContent,'Build successful');
    assert.equal(f.markers,'warning');
});

test('Python checks are debounced and ignore obsolete responses; tab status stays local', async () => {
    const f = fixture();
    f.diagnostics.track(f.tab);
    f.edit();f.edit();f.edit();
    await pause();
    assert.equal(f.calls,1);
    f.edit();f.reply({output:'obsolete',errorCount:1});
    await pause();
    assert.equal(f.markers,'');
    assert.equal(f.calls,2);
    f.select(null);
    f.reply({output:'',errorCount:0});
    await pause();
    assert.equal(f.status.style.display,'none');
    f.select(f.tab);
    assert.equal(f.status.textContent,'Build successful');
});
