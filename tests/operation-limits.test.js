'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {spawnSync}=require('node:child_process');
const os=require('node:os');
const {job}=require('../manager/jobs');
const {policy,Output}=require('../manager/limits');
const guest=require('../manager/guest');
const {MiB}=require('../shared/protocol');
const path='/home/student/a.py';
const request={op:'read',student:'7',path};

test('plans bound each operation independently and the peer cannot name a plan',()=>{
    for (const tier of ['free','plus','pro']) {
        for (const op of ['read','binary','copy','upload','list','projectCreate','build','run','language','terminal','install']) {
            const p=policy(op,tier);
            for (const k of ['cpu','memory','pids','ms','file','output','stderr','line','rate','entries','depth','name','listing','concurrent'])
                assert.ok(Number.isSafeInteger(p[k]) && p[k]>0,op+' '+k);
        }
    }
    assert.throws(()=>policy('run','root'));
    assert.throws(()=>job({...request,plan:'pro'}));
    assert.throws(()=>job({...request,path:'/'+'a/'.repeat(64)+'x'}),{code:'PATH_LIMIT'});
    assert.throws(()=>job({...request,path:'/'+'ă'.repeat(128)}),{code:'PATH_LIMIT'});
    assert.throws(()=>job({...request,op:'copy',destination:'/'+'x'.repeat(256)}),{code:'PATH_LIMIT'});
    assert.throws(()=>job({...request,op:'upload',size:policy('upload','free').file+1},'free'),{code:'FILE_LIMIT'});
});

for(const [cap,chunks] of [
    ['line',[[1,'ab'],[2,'a\n'],[1,'cd']]],
    ['stderr',[[2,'a\n'],[2,'b\n']]],
    ['output',[[1,'a\n'],[2,'b\n']]],
    ['rate',[[1,'a\n'],[1,'b\n']]],
    ['stdout',[[1,'a\n'],[1,'b\n']]],
    ['frames',[[1,''],[2,''],[1,''],[1,'']]]
]) test('bounded output stops at '+cap+' across chunks',()=>{
    const out=new Output({...policy('run','free'),[cap]:3});
    assert.throws(()=>{for(const [tag,data] of chunks)out.add(tag,Buffer.from(data));},{code:'OUTPUT_LIMIT'});
    assert.ok(JSON.stringify(out).length<2000);
});

function tree(t) {
    const dir=fs.mkdtempSync(os.tmpdir()+'/edu-ops-');
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    fs.mkdirSync(dir+'/src');
    for (let i=0;i<5;i++) fs.writeFileSync(dir+'/src/'+i,'abc');
    return dir;
}
function invoke(script,request,limits={}) {
    const input=JSON.stringify({...request,limits:{...policy('copy','free'),...limits}})+'\n';
    const result=spawnSync('python3',['-ISB','-c',script],{input,encoding:'utf8',timeout:3000,maxBuffer:65536});
    assert.equal(result.stderr,'');
    return JSON.parse(result.stdout);
}
for (const op of ['copy','delete','list','projectList']) test(op+' stops on entry budget',t=>{
    const dir=tree(t);
    const projects=op==='projectList';
    const result=invoke(projects?guest.PROJECT_DIRECTORY_SCRIPT:guest.SCRIPT,
        {operation:projects?'list':op,path:dir+'/src',destination:dir+'/dst'},{entries:3,listing:3});
    assert.equal(result.code,'ENTRY_LIMIT');
    assert.equal(result.partial,['copy','delete'].includes(op));
});
test('recursive copy and delete never traverse a symlink or symlinked parent',t=>{
    const dir=tree(t);
    fs.symlinkSync('src',dir+'/alias');
    fs.mkdirSync(dir+'/nested');
    fs.symlinkSync('../src',dir+'/nested/link');
    for (const path of [dir+'/alias/0',dir+'/nested']) {
        assert.equal(invoke(guest.SCRIPT,{operation:'copy',path,destination:dir+'/dst'}).success,false);
    }
    assert.equal(invoke(guest.SCRIPT,{operation:'delete',path:dir+'/nested'}).success,true);
    assert.equal(fs.readFileSync(dir+'/src/0','utf8'),'abc');
});
test('deep trees, long names, sparse files and aggregate copies stop',t=>{
    const dir=tree(t), path=dir+'/src';
    const copy=limits=>invoke(guest.SCRIPT,{operation:'copy',path,destination:dir+'/dst'+Math.random()},limits);
    assert.equal(copy({bytes:6}).code,'FILE_LIMIT');
    fs.mkdirSync(path+'/deeper/tree',{recursive:true});
    assert.equal(copy({depth:path.split('/').length}).code,'PATH_LIMIT');
    assert.equal(copy({name:3}).code,'PATH_LIMIT');
    fs.truncateSync(path+'/0',64*MiB);
    assert.equal(copy({file:1024}).code,'FILE_LIMIT');
    assert.equal(invoke(guest.FILE_SCRIPT,{operation:'binary',filePath:path+'/0'},{file:1024}).code,'FILE_LIMIT');
});
test('operator overrides can reduce per-operation ceilings but cannot raise or redirect them',()=>{
    const {configure}=require('../manager/limits');
    const base=policy('build','free');
    const p=configure(base,{cpu:5,ms:12000,pids:96,memory:256*MiB,output:512});
    assert.equal(p.cpu,5);
    assert.equal(p.output,512);
    for(const settings of [{file:base.file+1},{ms:-1},{quota:20},{kind:1},{pids:4},{memory:1},{extra:42}])
        assert.throws(()=>configure(base,settings));
});
