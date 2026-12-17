const {test} = require('node:test');
const assert = require('node:assert/strict');
const {WorkspaceState, openRequest, fileInfo} = require('../frontend/js/workspace-state');
const {validateFilePath, mainFile} = require('../backend/services/workspaceFiles');
const A = '/home/student/workspace/A/main.py', B = '/home/student/workspace/B/main.py';
test('cloud files open with their exact path and do not become project names', () => {
    const cloud = '/home/student/cloud/Documents/report.pdf';
    assert.equal(validateFilePath(cloud), cloud);
    assert.equal(openRequest('?file=' + encodeURIComponent(cloud)).filePath, cloud);
    assert.equal(fileInfo(cloud).projectName, '');
    assert.equal(fileInfo(cloud).kind, 'pdf');
    for (const invalid of ['relative/file.txt', '/home/student/cloud/../workspace/file.txt', '/home/student/file.txt/']) {
        assert.throws(() => validateFilePath(invalid));
        assert.throws(() => fileInfo(invalid));
    }
});
function model(info, value) {
    let listener = () => {};
    return {getValue:() => value, setValue(v) {value = v; listener();},
        onDidChangeContent(fn) {listener = fn; return {dispose() {}};}, dispose() {this.disposed = true;}};
}
function fixture(options = {}) {
    const cache = new Map(), disk = new Map([[A,'alpha'],[B,'beta']]);
    const storage = {getItem:k => cache.get(k), setItem:(k,v) => cache.set(k,v)};
    const args = {storage, userId:7, read:async p => {if (!disk.has(p)) throw Error('Missing'); return disk.get(p);},
        write:async (p,v) => disk.set(p,v), createModel:model, ...options};
    return {state:new WorkspaceState(args), disk, args};
}
test('plain route is empty; Home and Explorer open exact normalized paths', () => {
    assert.equal(openRequest(''), null);
    assert.equal(openRequest('?name=A&lang=python').filePath, A);
    assert.equal(openRequest('?file='+encodeURIComponent('/home/student/workspace/A/helpers.py')).fileName, 'helpers.py');
    assert.equal(fileInfo('/home/student/workspace/A/./main.py').id, A);
    for (const ext of ['py','cpp','c','h','hpp','js','ts','sh','bash','html','css','json','xml','md','txt','csv']) assert.ok(fileInfo(A.replace('main.py','file.'+ext)).language);
});
test('restore order, active tab, immediate drafts and per-file view states', async () => {
    const {state,args} = fixture();
    const a = await state.open(A), b = await state.open(B);
    assert.equal(await state.open(A), a);
    a.model.setValue('draft A'); b.model.setValue('draft B');
    a.viewState = {cursor:4, scroll:100}; state.activeId = B; state.persist();
    const restored = new WorkspaceState(args); await restored.restore();
    assert.deepEqual([...restored.tabs.keys()], [A,B]); assert.equal(restored.activeId,B);
    assert.equal(restored.tabs.get(A).model.getValue(),'draft A');
    assert.equal(restored.tabs.get(B).model.getValue(),'draft B');
    assert.deepEqual(restored.tabs.get(A).viewState,a.viewState);
    assert.equal(new WorkspaceState({...args,userId:8}).storage.getItem('educode_workspace_v1_8'),undefined);
});
test('a delayed save stays bound to its file, and newer edits remain dirty', async () => {
    const pending = [];
    const {state,disk} = fixture({write:(p,v) => new Promise(resolve => pending.push(() => {disk.set(p,v);resolve();}))});
    const a = await state.open(A), b = await state.open(B);
    a.model.setValue('A one'); const saveA = state.save(a);
    state.activeId = B; b.model.setValue('B one'); const saveB = state.save(b);
    a.model.setValue('A two');
    pending[1](); await saveB; pending[0](); await saveA;
    assert.equal(disk.get(A),'A one'); assert.equal(disk.get(B),'B one');
    assert.equal(a.dirty,true); assert.equal(b.dirty,false);
    const final = state.save(a); pending[2](); await final; assert.equal(disk.get(A),'A two');
});
test('failed saves preserve drafts and refuse close; successful close disposes model', async () => {
    let fail = true;
    const {state} = fixture({write:async () => {if (fail) throw Error('offline');}});
    const a = await state.open(A); a.model.setValue('important');
    assert.equal(await state.close(a),false); assert.equal(state.tabs.size,1); assert.equal(a.dirty,true);
    fail = false; assert.equal(await state.close(a),true); assert.equal(state.tabs.size,0); assert.ok(a.model.disposed);
});
test('clean restored files refresh from disk; unavailable drafts remain recoverable', async () => {
    const {state,args,disk} = fixture(); await state.open(A); state.persist(); disk.set(A,'external change');
    const restored = new WorkspaceState(args); await restored.restore(); assert.equal(restored.tabs.get(A).model.getValue(),'external change');
    restored.tabs.get(A).model.setValue('draft'); disk.delete(A);
    const missing = new WorkspaceState(args); await missing.restore(); assert.equal(missing.tabs.get(A).model.getValue(),'draft'); assert.ok(missing.tabs.get(A).error);
});
test('backend rejects traversal, prefix confusion, controls and unsupported main languages', () => {
    for (const p of ['etc/passwd','/','/home/student/workspace/A/../../etc/passwd','/home/student/workspace/A/../b','/home/student/workspace/A/evil\0.py','/home/student/workspace/A\\b']) assert.throws(() => validateFilePath(p));
    assert.equal(validateFilePath('/home/student/workspace/A/./helpers.py'),'/home/student/workspace/A/helpers.py');
    assert.throws(() => mainFile('../A','python')); assert.throws(() => mainFile('A','javascript'));
});

test('media tabs never create text models or save binary content and restore without cached bytes', async () => {
    let writes = 0;
    const {state,args} = fixture({read:async () => ({binary:true,size:42}), write:async()=>writes++});
    const path = '/home/student/workspace/A/photo.png';
    const tab = await state.open(path);
    assert.equal(tab.model,null); assert.equal(tab.kind,'image');
    state.activeId = tab.id; state.persist();
    assert.equal(await state.save(tab),true); assert.equal(writes,0);
    const cached = JSON.parse(args.storage.getItem(state.key));
    assert.equal(cached.tabs[0].content,undefined);
    const restored = new WorkspaceState(args); await restored.restore();
    assert.equal(restored.active.kind,'image');
    assert.equal(await state.close(tab),true);
});

test('unknown binary content is read-only even with a source extension; UTF-8 unknown files are editable', async () => {
    const {state} = fixture({read:async path => path.endsWith('.py') ? {binary:true,size:8} : {binary:false,size:4,content:'text'}});
    assert.equal((await state.open(A)).model,null);
    const text = await state.open('/home/student/workspace/A/file.custom');
    assert.equal(text.model.getValue(),'text');
    text.model.setValue('edited'); assert.equal(text.dirty,true);
});

test('Office, PDF, audio, video and case-insensitive extensions select preview types', () => {
    for (const [name,kind] of [['a.DOCX','word'],['a.xlsx','sheet'],['a.xls','sheet'],['a.ods','sheet'],['a.PDF','pdf'],['a.mp3','audio'],['a.webm','video'],['a.zip','binary'],['a.yaml','text']]) {
        assert.equal(fileInfo('/home/student/workspace/'+name).kind,kind);
    }
});
test('preview navigation state restores without persisting file bytes', async () => {
    const {state,args} = fixture({read:async () => ({binary:true,size:100})});
    const tab = await state.open('/home/student/workspace/A/doc.pdf');
    tab.previewState = {page:2,view:{mode:'manual',scale:1.25,rotation:90,left:40,top:100}};
    state.activeId=tab.id;state.persist();
    const restored=new WorkspaceState(args);await restored.restore();
    assert.deepEqual(restored.active.previewState,tab.previewState);
    assert.equal(JSON.parse(args.storage.getItem(state.key)).tabs[0].content,undefined);
});

test('projects outside Workspace open and restore exact absolute container paths', async () => {
 for(const file of ['/tmp/Exercises/Demo/main.py','/home/student/Lesson/main.cpp','/main.c']) {
  assert.equal(validateFilePath(file),file); assert.equal(fileInfo(file).filePath,file);
  assert.equal(openRequest('?file='+encodeURIComponent(file)).filePath,file);
 }
 assert.equal(mainFile('Demo','python','/tmp/Exercises/Demo'),'/tmp/Exercises/Demo/main.py');
});
