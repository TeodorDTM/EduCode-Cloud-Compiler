'use strict';
const {runtime,SandboxError}=require('./containerRuntime');
const {validVersion}=require('../../shared/paths');

const reason=error=>error instanceof SandboxError?error.code:'MANAGER_UNAVAILABLE';
const turnOK=value=>Number.isSafeInteger(value)&&value>0;
const kindOK=kind=>kind==='run'||kind==='terminal';

// Socket middleware authenticates every event. The viewer carries no PTY,
// history or authority beyond this socket's current manager subscription.
function bindSocket(socket,security) {
    const owner=socket.data.user.userId;
    let current,last=0;
    function detach(){
        const previous=current;
        current=null;
        previous?.controller.abort('DISCONNECTED');
        previous?.stream?.destroy();
    }
    socket.on('disconnect',detach);
    socket.on('live-reserve',async data=>{
        if(!kindOK(data?.kind)||!turnOK(data.turn))return;
        const {turn,kind}=data;
        try {
            if(await security.limit('reserve:'+owner,60,60000))throw new SandboxError('RATE_LIMIT');
            const id=await runtime.run(owner,{op:'reserve',kind});
            if(socket.connected)socket.emit('live-id',{turn,id});
        } catch(error){socket.emit('live-id',{turn,reason:reason(error)});}
    });
    socket.on('live-watch',async data=>{
        if(!data || !validVersion(data.id) || !kindOK(data.kind) || !turnOK(data.turn) ||
            data.turn<=last || typeof data.begin!=='boolean')return;
        const {kind,id,turn,begin,after,path,lang}=data;
        if(!Number.isSafeInteger(after)||after<0||after>30000000 ||
            ((kind==='terminal'||begin) && (typeof path!=='string'||path.length>4096)) ||
            (kind==='run' && begin && !['python','cpp','c'].includes(lang)))return;
        last=turn;
        detach();
        const viewer=current={id,turn,kind,controller:new AbortController()};
        let packet=0,ended=false;
        function send(message){
            if(current!==viewer || !socket.connected || ended)return;
            if(socket.conn.writeBuffer.length>64)return socket.conn.close();
            socket.emit('live',{id,turn,packet:++packet,...message});
            if(message.state && !['queued','starting','running'].includes(message.state))ended=true;
        }
        try {
            const limit=begin && kind==='run'?30:60;
            const key=begin?(kind==='run'?'run:':'shell-start:'):'live-follow:';
            if(await security.limit(key+owner,limit,60000))throw new SandboxError('RATE_LIMIT');
            if(current!==viewer)return;
            const request={op:begin?'begin':'follow',kind,id,after};
            if(kind==='terminal'||begin)request.path=path;
            if(kind==='run' && begin)request.lang=lang;
            const {stream}=await runtime.run(owner,request,undefined,{signal:viewer.controller.signal,onState:send});
            if(current!==viewer)return stream.destroy();
            viewer.stream=stream;
            stream.once('error',error=>send({state:'unavailable',reason:reason(error)}));
            stream.once('close',()=>send({state:'unavailable',reason:'MANAGER_UNAVAILABLE'}));
            stream.resume();
        } catch(error){send({state:'unavailable',reason:reason(error)});}
    });
    function write(data,message){
        if(!current || current.id!==data?.id || current.turn!==data.turn)return;
        const {stream}=current;
        if(!stream?.writable)return;
        if(stream.writableLength>262144)return detach();
        stream.write(JSON.stringify(message)+'\n');
    }
    socket.on('live-input',data=>{
        if(turnOK(data?.seq) && typeof data.data==='string' && data.data.length && data.data.length<=65536)
            write(data,{seq:data.seq,data:data.data});
    });
    socket.on('live-resize',data=>{
        if(current?.kind==='terminal' && Number.isInteger(data?.cols) && Number.isInteger(data.rows))
            write(data,{cols:data.cols,rows:data.rows});
    });
    socket.on('live-close',data=>{
        if(current?.kind==='terminal')write(data,{close:true});
    });
    socket.on('stop-run',async data=>{
        if(!validVersion(data?.id))return;
        try {
            await runtime.run(owner,{op:'stopRun',id:data.id});
            socket.emit('stop-result',{id:data.id,ok:true});
        } catch(error){socket.emit('stop-result',{id:data.id,reason:reason(error)});}
    });
}
function revoke(owner){
    return runtime.run(owner,{op:'forgetSessions'}).catch(()=>{});
}
module.exports={bindSocket,revoke};
