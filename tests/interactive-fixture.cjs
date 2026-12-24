'use strict';
const {Duplex,PassThrough}=require('node:stream');
const {setTimeout:delay}=require('node:timers/promises');
const {createManager}=require('../manager/server');
const {createClient}=require('../backend/services/containerRuntime');
const peer={uid:11,gid:12,pid:13};
const home='/home/student/workspace',path=home+'/main.py';
function mux(text,tag=1) {
    const b=Buffer.from(text),h=Buffer.alloc(8);
    h[0]=tag;h.writeUInt32BE(b.length,4);
    return Buffer.concat([h,b]);
}
async function until(fn) {
    for(let i=0;i<400;i++){const value=fn();if(value)return value;await delay(5);}
    throw Error('missing event');
}
function fixture(opts={}) {
    const audit=[],jobs=[],inputs=[],checks=[],reaped=[],sizes=[];
    const binding='a'.repeat(64);
    const runtime={
        workers:{blocked:false},tier:async()=>'free',open:async()=>binding,
        verify:async(student,expected)=>{checks.push([student,expected]);return binding;},
        reattach:async(student,stream)=>{checks.push([student,stream]);},
        reapShell:async row=>reaped.push(row),
        async run(student,spec,options) {
            const kind=options.worker?.kind||'terminal';
            const stream=new Duplex({read(){},write(data,enc,cb){inputs.push(data.toString());cb();}});
            const job={kind,stream,student,spec,cleaned:0,code:0};
            jobs.push(job);
            if(kind==='file')stream.push(mux(JSON.stringify({success:true,version:'a'.repeat(64)})));
            if(kind==='file'||kind==='build')stream.push(null);
            return {stream,binding,inspect:async()=>({ExitCode:job.code}),cleanup:async()=>{job.cleaned++;},
                resize:async(c,r)=>sizes.push([c,r])};
        }
    };
    const accept=createManager({identity:peer,credentials:()=>peer,runtime,audit:r=>audit.push(r),...opts});
    function connect() {
        const up=new PassThrough(),down=new PassThrough();
        const server=Duplex.from({readable:up,writable:down});
        const client=Duplex.from({readable:down,writable:up});
        for(const s of [server,client])s.on('error',()=>{});
        client.on('close',()=>server.destroy());
        accept(server);
        return client;
    }
    const client=createClient(connect);
    const reserve=(kind='run',owner=7)=>client.run(owner,{op:'reserve',kind});
    async function watch(id,kind='run',start=true,after=0,owner=7,directory=home) {
        const events=[];
        const request={op:start?'begin':'follow',id,kind,after,...(kind==='terminal'?{path:directory}:start?{path,lang:'python'}:{})};
        const {stream}=await client.run(owner,request,undefined,{onState:s=>events.push(s)});
        stream.resume();
        return {events,stream,send:x=>stream.write(JSON.stringify(x)+'\n'),wait:state=>until(()=>events.find(e=>e.state===state))};
    }
    return {accept,client,reserve,watch,connect,jobs,inputs,checks,reaped,sizes,audit,runtime};
}
module.exports={fixture,until,mux,home,path};
