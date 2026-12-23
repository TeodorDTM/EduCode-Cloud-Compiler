'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {PassThrough}=require('node:stream');
const fs=require('node:fs');
const http=require('node:http');
const {cid,eid,fixture}=require('./sandbox-fixture.cjs');

test('only manager can reach verifier and daemon, only web group can reach manager',()=>{
    for (const [service,group] of [['verify','educode-manager'],['manager','educode-web']]) {
        const unit=fs.readFileSync('infra/educode-'+service+'.socket','utf8');
        assert.match(unit,/^SocketMode=0660$/m);
        assert.match(unit,/^SocketUser=root$/m);
        assert.ok(unit.includes('SocketGroup='+group+'\n'));
        assert.deepEqual(unit.match(/^Listen.*/gm),['ListenStream=/run/educode-'+service+'.sock']);
    }
    const web=fs.readFileSync('infra/educode-web.service','utf8');
    assert.match(web,/^User=educode-web$/m);
    assert.doesNotMatch(web,/^(?:SupplementaryGroups|Group)=.*(?:docker|educode-manager)/m);
    assert.match(web,/^InaccessiblePaths=.*\/run\/docker\.sock.*educode-verify\.sock/m);
    const manager=fs.readFileSync('infra/educode-manager.service','utf8');
    assert.match(manager,/^User=educode-manager$/m);
    assert.match(manager,/^RestrictAddressFamilies=AF_UNIX$/m);
    assert.match(fs.readFileSync('manager/peer.c','utf8'),/SO_PEERCRED/);
});

test('Engine adapter uses only pinned Unix routes, abortable JSON and upgraded exec streams',async t=>{
    const f=fixture(), requests=[];
    const routes=[
        ['GET','/networks/'+f.proof.network,200,f.network],
        ['GET','/containers/'+cid+'/json',200,f.info],
        ['POST','/containers/'+cid+'/start',204],
        ['POST','/containers/'+cid+'/exec',201,{Id:eid}],
        ['GET','/exec/'+eid+'/json',200,{ID:eid,ContainerID:cid,Running:false}],
        ['POST','/exec/'+eid+'/start',101],
        ['POST','/containers/'+cid+'/stop?t=0',304]
    ];
    const signal=new AbortController().signal;
    t.mock.method(http,'request',opts=>{
        const req=new EventEmitter();
        req.end=data=>{
            const [method,path,statusCode,value]=routes[requests.length];
            requests.push(data?JSON.parse(data):null);
            assert.equal(opts.path,'/v1.44'+path);
            assert.equal(opts.method,method);
            assert.equal(opts.socketPath,'/run/docker.sock');
            assert.equal(opts.signal,signal);
            const res=Object.assign(new PassThrough(),{statusCode});
            if(statusCode===101) {
                assert.equal(opts.headers.Upgrade,'tcp');
                return req.emit('upgrade',res,res,Buffer.from('first bytes'));
            }
            req.emit('response',res);
            res.end(JSON.stringify(value));
        };
        return req;
    });
    const docker=require('../manager/engine');
    const opts={abortSignal:signal};
    assert.deepEqual(await docker.getNetwork(f.proof.network).inspect(opts),f.network);
    const target=docker.getContainer(cid);
    assert.throws(()=>docker.getContainer('../../7'));
    assert.equal(docker.getContainer('edu_7').start,undefined);
    assert.deepEqual(await target.inspect(opts),f.info);
    await target.start(opts);
    const exec=await target.exec({...opts,User:'student',Cmd:['test'],Privileged:true,HostConfig:{}});
    assert.equal((await exec.inspect(opts)).ContainerID,cid);
    const stream=await exec.start(opts);
    assert.equal(stream.read().toString(),'first bytes');
    stream.destroy();
    await assert.rejects(target.stop(opts),{statusCode:304});
    assert.deepEqual(requests[3],{User:'student',Cmd:['test'],Tty:false,Privileged:false});
    assert.deepEqual(requests[5],{Detach:false,Tty:false});
    assert.equal(requests.length,routes.length);
});

test('guest helpers remain valid isolated programs and operator scripts parse offline',()=>{
    const {execFileSync}=require('node:child_process');
    const parse=(cmd,args)=>execFileSync(cmd,args,{timeout:5000,stdio:'inherit'});
    const guest=require('../manager/guest');
    for (const [name,source] of Object.entries(guest)) {
        if (name==='bashrc') parse('bash',['-n','-c',source]);
        else parse('python3',['-IB','-c','import sys; compile(sys.argv[1], "guest", "exec")',source]);
    }
    for (const file of ['access','flow']) parse('bash',['-n','infra/verify/manager-'+file+'.sh']);
    parse(process.execPath,['--check','infra/verify/manager_flow.js']);
    parse('python3',['-IB','-c','import ast; ast.parse(open("infra/verify/manager_lab.py").read())']);
});

test('lab client reports fixed stages and codes only, even for hostile worker replies',async t=>{
    const {runtime}=require('../backend/services/containerRuntime');
    const {createRequire}=require('node:module');
    const script=require.resolve('../infra/verify/manager_flow.js');
    const run=body=>{
        const stream=new PassThrough();
        stream.end(JSON.stringify(body));
        return {stream};
    };
    const failure={success:false,code:'DESTINATION',stage:'renameat2',errno:'EACCES',path:'private'};
    let response=failure;
    t.mock.method(runtime,'run',async()=>run(response));
    for (const [body,expected] of [
        [failure,'create · DESTINATION · renameat2 · EACCES'],
        [{...failure,code:'UNSAFE',stage:'private',errno:'private'},'create · UNSAFE'],
        [{...failure,code:'private',stage:['write'],errno:{}},'create · DESTINATION']
    ]) {
        response=body;
        const lines=[];
        const process={getuid:()=>123,argv:['node',script,'exercise','9'.repeat(31)]};
        const console={error:(...a)=>lines.push(a.join(' '))};
        await require('node:vm').runInNewContext(fs.readFileSync(script,'utf8'),
            {require:createRequire(script),process,console});
        assert.equal(process.exitCode,1);
        assert.deepEqual(lines,['FAIL · '+expected]);
    }
});
