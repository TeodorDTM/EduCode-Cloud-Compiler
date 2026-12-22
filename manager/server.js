'use strict';
const {randomUUID}=require('node:crypto');
const {once}=require('node:events');
const {account}=require('./sandboxPolicy');
const {Output}=require('./limits');
const {known,job}=require('./jobs');
const {headerLimit,MiB,SandboxError,frame,frames,READY,OUT,EXIT,DENY}=require('../shared/protocol');

function createManager({runtime,credentials,identity,audit,maxActive=64,rate=300,streamMs}) {
    const sessions=new Map(), buckets=new Map();
    let active=0;
    function consume(student) {
        const now=Date.now();
        let bucket=buckets.get(student);
        if (!bucket || now>=bucket.end) {
            if (buckets.size>=4096) {
                for (const [id,b] of buckets) if (now>=b.end) buckets.delete(id);
                if (buckets.size>=4096) throw new SandboxError('BUSY');
            }
            bucket={end:now+60000,count:0};
            buckets.set(student,bucket);
        }
        if (++bucket.count>rate) throw new SandboxError('RATE_LIMIT');
    }

    return function accept(socket) {
        const control=new AbortController();
        const {signal}=control;
        let student=null, operation=null, timer, counted=false, dispatching=false, done=false;
        let stream, session, plan, received=0, ready=false;
        let header=Buffer.allocUnsafe(headerLimit), used=0;
        function timeout(ms) {
            clearTimeout(timer);
            timer=setTimeout(()=>finish('TIMEOUT'),ms);
        }
        function finish(reason,value) {
            if (done) return;
            done=true;
            clearTimeout(timer);
            if (session) sessions.delete(session);
            if (counted && !dispatching) active--;
            control.abort();
            stream?.destroy();
            audit({event:'manager',timestamp:new Date().toISOString(),student,operation,
                result:reason?'deny':'allow',reason});
            if (socket.destroyed) return;
            if (reason==='DISCONNECTED') return socket.destroy();
            // The peer may have stopped reading even the final response.
            const linger=setTimeout(()=>socket.destroy(),1000);
            linger.unref();
            socket.once('close',()=>clearTimeout(linger));
            socket.end(frame(reason?DENY:EXIT,reason||value));
        }
        function fail(error) {
            finish(error instanceof SandboxError ? error.code : 'SANDBOX_UNVERIFIED');
        }
        function input(chunk) {
            if (done) return;
            if (!ready || !stream) return finish('INVALID_REQUEST');
            received+=chunk.length;
            if (received>(plan.input??plan.size)) return finish('TOO_LARGE');
            if (!stream.write(chunk)) {
                socket.pause();
                stream.once('drain',()=>socket.resume());
            }
        }
        async function send(tag,data) {
            if (!socket.write(frame(tag,data))) await once(socket,'drain',{signal});
        }
        async function dispatch(r) {
            student=typeof r?.student==='string' && account(r.student)?r.student:null;
            operation=known(r?.op)?r.op:null;
            plan=job(r);
            consume(student);
            timeout(25000);
            if (operation==='open') return finish(null,await runtime.open(student,r.expected,signal));
            if (operation==='remove') return finish(null,await runtime.remove(student,signal));
            if (operation==='resume') {
                const entry=sessions.get(r.session);
                if (!entry || entry.student!==student) throw new SandboxError('SESSION_EXPIRED');
                try {
                    await runtime.reattach(student,entry.stream,signal);
                    if (sessions.get(r.session)!==entry) throw new SandboxError('SESSION_EXPIRED');
                } catch (error) {entry.stream.destroy();throw error;}
                return finish(null,true);
            }
            const result=await runtime.run(student,plan.spec,{},r.expected,signal);
            stream=result.stream;
            if (done) return stream.destroy();
            stream.on('error',fail);
            timeout(streamMs??plan.ms);
            if (operation==='terminal') {
                session=randomUUID();
                sessions.set(session,{student,stream});
            }
            if (plan.prefix) stream.write(plan.prefix);
            ready=true;
            await send(READY,{session});
            const output=new Output(plan.limits);
            async function forward(tag,data) {
                output.add(tag,data);
                for (let i=0;i<data.length;i+=65536) await send(tag,data.subarray(i,i+65536));
            }
            if (plan.spec.Tty) {
                for await (const data of stream) await forward(OUT,data);
            } else {
                for await (const [tag,data] of frames(stream,true)) await forward(tag,data);
            }
            if (done) return;
            if (!plan.input && received!==plan.size) throw new SandboxError('INVALID_REQUEST');
            const status=await result.inspect();
            if (plan.limits.kind==='file' || operation==='build') {
                const code={70:'FILE_LIMIT',71:'ENTRY_LIMIT',72:'PATH_LIMIT',73:'TIMEOUT'}[status.ExitCode];
                if (code) throw new SandboxError(code);
            }
            finish(null,status.ExitCode);
        }
        function read(chunk) {
            if (done) return;
            const end=chunk.indexOf(10);
            if (used+(end<0?chunk.length:end)>headerLimit) return finish('TOO_LARGE');
            used+=chunk.copy(header,used,0,end<0?chunk.length:end);
            if (end<0) return;
            if (end!==chunk.length-1) return finish('INVALID_REQUEST');
            socket.off('data',read);
            socket.on('data',input);
            let request;
            try {request=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(header.subarray(0,used)));}
            catch {return finish('INVALID_REQUEST');}
            header=null;
            // Aborting a request can still leave a bounded quarantine in
            // progress. Hold its slot until the verifier has finished cleanup.
            dispatching=true;
            dispatch(request).catch(fail).finally(()=>{active--;});
        }
        for (const event of ['end','close','error']) socket.on(event,()=>finish('DISCONNECTED'));
        let peer;
        try {peer=credentials(socket);}
        catch {return finish('BAD_PEER');}
        if (!Number.isSafeInteger(peer?.pid) || peer.pid<=0 || !(identity.uid>0 && identity.gid>0)
            || peer.uid!==identity.uid || peer.gid!==identity.gid) return finish('BAD_PEER');
        if (active>=maxActive) return finish('BUSY');
        active++;
        counted=true;
        timeout(3000);
        socket.on('data',read);
    };
}
module.exports={createManager};
