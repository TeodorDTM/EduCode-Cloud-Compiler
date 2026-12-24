'use strict';
// Only the coordinator may launch this disposable web service under the web UID.
// No production DB, external listener, session cookies or real student input.
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const {runtime}=require('../../backend/services/containerRuntime');
const {bindSocket}=require('../../backend/services/interactive');
const service=require('../../backend/services/dockerService');
const [mode,owner]=process.argv.slice(2);
const home='/home/student/workspace',path=home+'/reconnect.py';
const program='import time\nfor i in range(28):\n print(i,flush=True)\n time.sleep(1)\n';
const job=request=>runtime.run(owner,request);

async function wait(condition,ms=12000){
    const until=performance.now()+ms;
    while(performance.now()<until){if(condition())return;await delay(40);}
    throw Error();
}
async function main(){
    assert.ok(process.getuid()>0 && /^9[0-9]{30}$/.test(owner) && process.argv.length===4);
    const bytes=require('node:fs').readFileSync(0,'utf8');
    assert.equal(bytes.slice(0,32),'!'+owner);
    const saved=bytes.slice(32);
    if(mode==='prepare'){
        await service.createContainerForUser(owner);
        return service.createFileInContainer(owner,home,'reconnect.py',program);
    }
    if(mode==='forget')return job({op:'forgetSessions'});
    if(mode==='remove')return runtime.remove(owner);
    if(mode==='storm'){
        const id=await job({op:'reserve',kind:'run'});
        // A genuine managed job and its retained result, never a synthetic
        // manager error. Each follow must pass the live sandbox gate.
        const first=await job({op:'begin',kind:'run',id,path,lang:'python',after:0});
        first.stream.resume();
        const ended=once(first.stream,'end');
        await job({op:'stopRun',id});
        await ended;
        let limited=0,accepted=0;
        for(let i=0;i<32;i++){
            try {
                const {stream}=await job({op:'follow',kind:'run',id,after:0});
                stream.resume();await once(stream,'end');
                accepted++;
            } catch(error){assert.equal(error.code,'RATE_LIMIT');limited++;}
        }
        assert.ok(accepted && limited);
        return;
    }
    const server=require('node:http').createServer();
    const key=randomBytes(32).toString('hex');
    const io=new (require('socket.io').Server)(server,{serveClient:false,transports:['websocket'],
        allowRequest:(req,done)=>done(null,req.headers['x-probe']===key)});
    io.on('connection',socket=>{
        socket.data.user={userId:owner};
        bindSocket(socket,{limit:async()=>false});
    });
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    async function view(kind,id,after=0){
        const WS=require('ws');
        const ws=new WS('ws://127.0.0.1:'+server.address().port+'/socket.io/?EIO=4&transport=websocket',
            {headers:{'X-Probe':key}});
        const v={id,seq:after,text:'',state:'',last:null};
        const emit=(name,data)=>ws.send('42'+JSON.stringify([name,data]));
        function watch(begin){
            emit('live-watch',{turn:1,kind,id:v.id,begin,after,...(kind==='terminal'?{path:home}:begin?{path,lang:'python'}:{})});
        }
        ws.on('message',chunk=>{
            const data=chunk.toString();
            if(data.startsWith('0'))ws.send('40');
            if(data==='2')ws.send('3');
            if(data.startsWith('40')){
                if(id)watch(false);
                else emit('live-reserve',{turn:1,kind});
            }
            if(!data.startsWith('42'))return;
            const [event,m]=JSON.parse(data.slice(2));
            if(event==='live-id'){assert.ok(m.id);v.id=m.id;watch(true);}
            if(event!=='live')return;
            assert.ok(!m.gap);
            if(m.seq){assert.equal(m.seq,++v.seq);v.text=(v.text+m.data).slice(-4096);}
            if(m.state){v.state=m.state;v.last=m;}
        });
        v.drop=()=>ws.terminate();
        v.input=(seq,data)=>emit('live-input',{turn:1,id:v.id,seq,data});
        v.close=()=>emit(kind==='terminal'?'live-close':'stop-run',{turn:1,id:v.id});
        await wait(()=>!!v.last,20000);
        return v;
    }
    try {
        if(mode==='inside'||mode==='outside'){
            const a=await view('run');
            await wait(()=>a.text==='0\n');
            const cursor=a.seq;
            a.drop();
            await delay(mode==='inside'?2000:18500);
            const b=await view('run',a.id,cursor);
            if(mode==='inside'){
                await wait(()=>b.state==='running' && b.text.startsWith('1\n'));
                b.close();
            }
            await wait(()=>b.state==='killed');
            assert.equal(b.last.reason,mode==='inside'?'STOP':'DISCONNECTED');
            return;
        }
        if(mode==='web'||mode==='manager'){
            const shell=await view('terminal');
            await wait(()=>shell.state==='running');
            shell.input(1,"sleep 45 &\ncd /tmp && tag=ok && printf 'ec-%s\\n' ready\n");
            await wait(()=>shell.text.includes('ec-ready'));
            const run=await view('run');
            await wait(()=>run.text==='0\n');
            process.stdout.write([run.id,run.seq,shell.id,shell.seq].join(','));
            await wait(()=>run.state==='unavailable' && shell.state==='unavailable',30000);
            return;
        }
        assert.ok(mode==='resume'||mode==='interrupted');
        const [rid,after,sid,cursor]=saved.split(',');
        const run=await view('run',rid,Number(after)),shell=await view('terminal',sid,Number(cursor));
        if(mode==='interrupted'){
            for(const v of [run,shell]){
                assert.equal(v.state,'interrupted');assert.equal(v.last.reason,'MANAGER_RESTART');
            }
            return;
        }
        await wait(()=>shell.state==='running' && run.state==='running' && run.text.startsWith('1\n'));
        shell.input(2,"printf 'ec-%s-%s\\n' \"$PWD\" \"$tag\"\n");
        await wait(()=>shell.text.includes('ec-/tmp-ok'));
        run.close();await wait(()=>run.last.reason==='STOP');
        shell.close();await wait(()=>shell.last.reason==='STOP');
    } finally {await new Promise(r=>io.close(r));}
}
const limit=setTimeout(()=>process.exit(1),mode==='storm'?110000:43000);
main().then(()=>{clearTimeout(limit);},()=>process.exit(1));
