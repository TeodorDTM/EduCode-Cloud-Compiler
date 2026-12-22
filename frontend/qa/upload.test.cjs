const {test}=require('node:test');
const assert=require('node:assert/strict');
const {transfer}=require('../js/file-upload');
const root='/home/student/workspace';
const file={name:'a.txt',size:1};
const base={root,userId:7,read:async()=>'YQ==',progress(){},directories:new Set()};
test('replace binds the reported version, then asks again on intervening changes',async()=>{
    const sent=[],choices=['replace','cancel'];
    const result=await transfer(file,{...base,choose:async()=>choices.shift(),send:async request=>{
        sent.push(request);
        return sent.length===1?{code:'EXISTS',version:'a'}:{code:'CONFLICT',version:'b'};
    }});
    assert.equal(result.cancelled,true);
    assert.equal(sent.length,2);
    assert.equal(sent[0].baseVersion,undefined);
    assert.equal(sent[1].baseVersion,'a');
    assert.equal(sent[1].choice,'replace');
});
test('keep both returns the actual name without authorizing replacement',async()=>{
    const r=await transfer(file,{...base,choose:async()=> 'keep',send:async request=>{
        assert.equal(request.baseVersion,undefined);
        return request.choice==='keep'?{success:true,fileName:'a (1).txt'}:{code:'EXISTS',version:'a'};
    }});
    assert.equal(r.fileName,'a (1).txt');
});
test('folder entries preserve relative paths and report partial results independently',async()=>{
    const created=[],results=[];
    const setup={...base,directories:new Set(),mkdir:async path=>{created.push(path);return {success:true};},
        send:async request=>({success:request.fileName!=='b',target:request.targetPath})};
    for(const name of ['a','b','c']) results.push(await transfer({...file,name,webkitRelativePath:'dir/sub/'+name},setup));
    assert.deepEqual(created,[root+'/dir',root+'/dir/sub']);
    assert.deepEqual(results.map(r=>r.success),[true,false,true]);
    assert.ok(results.every(r=>r.target===root+'/dir/sub'));
});
test('invalid folder, file name or large file cannot create any directories or be read',async()=>{
    for(const changed of [{name:'a?'},{name:'.synq-part-x'},{size:16*1024**2+1},{webkitRelativePath:'dir/../a.txt'},
        {webkitRelativePath:'a/b'},{name:'ă'.repeat(128)}]){
        let calls=0;
        await assert.rejects(transfer({...file,...changed},{...base,read:()=>calls++,mkdir:()=>calls++}));
        assert.equal(calls,0);
    }
});
