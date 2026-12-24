'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const WS=require('ws');
const {fixture,until,mux,home,path}=require('./interactive-fixture.cjs');
const listen=require('./loopback.cjs');
const {runtime,createClient}=require('../backend/services/containerRuntime');

test('real Socket.IO reconnects through a replacement web backend to the same manager',async t=>{
    const f=fixture(),app=await require('./security-fixture.cjs')({
        getContainerStream:Object.assign(async()=>assert.fail(),{interactive:require('../backend/services/interactive')})
    });
    let client=createClient(f.connect),server=app.server,replacement;
    const launch=f.runtime.run;
    f.runtime.run=async(...args)=>{
        const job=await launch(...args);
        if(!args[2].worker){
            // Deliberately tiny stateful PTY fixture. No guest or host execution.
            let cwd=home,name='';
            const write=job.stream._write;
            job.stream._write=function(data,enc,done){
                if(data.toString()==='cd demo; name=ok\n'){cwd+='/demo';name='ok';}
                if(data.toString()==='pwd\n')this.push(cwd+' '+name);
                write.call(this,data,enc,done);
            };
        }
        return job;
    };
    t.mock.method(runtime,'run',(...args)=>client.run(...args));
    t.after(async()=>{
        if(replacement)await new Promise(r=>replacement.io.close(r));
        await app.close();
    });
    async function boot(){
        await listen(server);
        return 'http://127.0.0.1:'+server.address().port;
    }
    let base=await boot();
    async function login(email){
        const res=await fetch(base+'/api/login',{method:'POST',headers:{Origin:base,'X-EduCode-Request':'1','Content-Type':'application/json'},
            body:JSON.stringify({email,parola:'Local-test-passphrase-2026!'})});
        assert.equal(res.status,200);
        return res.headers.get('set-cookie').split(';')[0];
    }
    const a=await login('security@example.test'),b=await login('other@example.test');
    async function open(cookie=a){
        const socket=new WS(base.replace('http:','ws:')+'/socket.io/?EIO=4&transport=websocket',{headers:{Origin:base,Cookie:cookie}});
        const events=[];
        let connected=false;
        socket.on('message',bytes=>{
            const frame=bytes.toString();
            if(frame.startsWith('0'))socket.send('40');
            if(frame.startsWith('40'))connected=true;
            if(frame==='2')socket.send('3');
            if(frame.startsWith('42'))events.push(JSON.parse(frame.slice(2)));
        });
        await until(()=>connected);
        const emit=(name,data)=>socket.send('42'+JSON.stringify([name,data]));
        const wait=(name,test)=>until(()=>events.find(([event,p])=>event===name && test(p))?.[1]);
        const watch=(kind,id,begin,after=0)=>emit('live-watch',{kind,id,begin,turn:1,after,
            ...(kind==='terminal'?{path:home}:begin?{path,lang:'python'}:{})});
        async function start(kind){
            emit('live-reserve',{kind,turn:1});
            const {id}=await wait('live-id',()=>true);
            watch(kind,id,true);
            await wait('live',p=>p.state==='running');
            return id;
        }
        return {start,emit,watch,wait,drop:()=>socket.terminate(),text:()=>events.map(([,p])=>p.data||'').join('')};
    }
    const r=await open(),s=await open();
    const run=await r.start('run'),shell=await s.start('terminal');
    const worker=f.jobs.find(j=>j.kind==='run'),pty=f.jobs.find(j=>j.kind==='terminal');
    worker.stream.push(mux('one'));
    pty.stream.push('first');
    await until(()=>r.text()==='one' && s.text()==='first');
    s.emit('live-input',{turn:1,id:shell,seq:1,data:'cd demo; name=ok\n'});
    await s.wait('live',p=>p.ack===1);
    r.drop();s.drop();
    await until(()=>f.accept.health().sessions.detached===1 && f.accept.health().runs.orphaned===1);
    await t.test('both streams survive a backend restart, no ID or input reuse across accounts',async()=>{
        await new Promise(resolve=>app.io.close(resolve));
        client=createClient(f.connect);
        delete require.cache[require.resolve('../backend/server')];
        replacement=require('../backend/server');
        server=replacement.server;

        worker.stream.push(mux('two'));pty.stream.push('second');
        base=await boot();
        const stranger=await open(b);
        stranger.watch('terminal',shell,false);
        await stranger.wait('live',p=>p.state==='unknown');
        assert.equal(stranger.text(),'');
        stranger.drop();
        const next=await open(),term=await open();
        next.watch('run',run,true,1);
        term.watch('terminal',shell,false,1);
        await until(()=>next.text()==='two' && term.text()==='second');
        for(const seq of [1,2,2])term.emit('live-input',{turn:1,id:shell,seq,data:seq===1?'cd demo; name=ok\n':'pwd\n'});
        await term.wait('live',p=>p.ack===2);
        await until(()=>term.text()==='second'+home+'/demo ok');
        assert.equal(f.inputs.filter(v=>v==='pwd\n').length,1);
        assert.equal(f.inputs.filter(v=>v.startsWith('cd demo')).length,1);
        assert.equal(f.jobs.filter(j=>j.kind==='terminal').length,1);
        assert.equal(f.jobs.filter(j=>j.kind==='run').length,1);
        worker.stream.push(mux('three'));worker.stream.push(null);
        await next.wait('live',p=>p.state==='finished');
        assert.equal(next.text(),'twothree');
        term.emit('live-close',{turn:1,id:shell});
        await term.wait('live',p=>p.reason==='STOP');
        next.drop();term.drop();

    });
});
