const {test} = require('node:test');
const assert = require('node:assert/strict');
const {WorkspaceState} = require('../frontend/js/workspace-state');

test('moving tabs in both directions preserves active models, drafts and restored order', async () => {
    const cache = new Map();
    const options = {userId:7,storage:{getItem:key=>cache.get(key),setItem:(key,value)=>cache.set(key,value)},
        read:async()=>'',write:async()=>{throw Error('Reordering must not save files');},
        createModel:(info, initial)=>{
            let value = initial, change;
            return {getValue:()=>value,setValue:text=>{value=text;change();},
                onDidChangeContent:fn=>{change=fn;return {dispose(){}};}};
        }};
    const state = new WorkspaceState(options);
    const paths = ['A','B','C'].map(name=>`/home/student/workspace/${name}/main.py`);
    const tabs = await Promise.all(paths.map(path=>state.open(path)));
    state.activeId = paths[1];
    tabs[0].model.setValue('unsaved draft');
    tabs[0].viewState = {cursor:4};
    assert.equal(state.moveTab(paths[2],paths[0]),true);
    assert.deepEqual([...state.tabs.keys()],[paths[2],paths[0],paths[1]]);
    assert.equal(state.moveTab(paths[2],paths[1],true),true);
    assert.deepEqual([...state.tabs.keys()],paths);
    assert.equal(state.moveTab(paths[0],paths[1],true),true);
    assert.deepEqual([...state.tabs.keys()],[paths[1],paths[0],paths[2]]);
    assert.equal(state.active,tabs[1]);
    assert.equal(state.tabs.get(paths[0]),tabs[0]);
    assert.equal(tabs[0].dirty,true);
    const restored = new WorkspaceState(options);
    await restored.restore();
    assert.deepEqual([...restored.tabs.keys()],[paths[1],paths[0],paths[2]]);
    assert.equal(restored.activeId,paths[1]);
    assert.equal(restored.tabs.get(paths[0]).model.getValue(),'unsaved draft');
    assert.deepEqual(restored.tabs.get(paths[0]).viewState,{cursor:4});
    assert.equal(state.moveTab('missing',paths[0]),false);
    assert.equal(state.moveTab(paths[0],'missing'),false);
    assert.equal(state.moveTab(paths[0],paths[0]),false);
    assert.equal(state.moveTab(paths[0],paths[1],true),false);
});
