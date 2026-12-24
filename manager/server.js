'use strict';
const {once}=require('node:events');
const {randomUUID}=require('node:crypto');
const {account}=require('./sandboxPolicy');
const {Output}=require('./limits');
const {Gate,writes}=require('./publication');
const {Scheduler}=require('./scheduler');
const {Artifacts}=require('./artifacts');
const lifecycle=require('../shared/lifecycle');
const {known,job}=require('./jobs');
const {headerLimit,MiB,SandboxError,frame,frames,READY,OUT,EXIT,DENY,STATE}=require('../shared/protocol');

function createManager({runtime,journal,credentials,identity,audit,maxActive=64,rate=300,streamMs,idleMs,watchMs=1000,capacity,now,graceMs,retainMs,tailBytes}) {
    const gate=new Gate(), pendingJobs=new Map(), changing=new Set();
    const uploads=journal?.uploadFiles && new (require('./uploads').Uploads)(journal,now);
    const sessions=new Map(), buckets=new Map(), inFlight=new Map(), scheduler=new Scheduler(capacity), artifacts=new Artifacts();
    let active=0;
    function consume(student,operation) {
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
        const pending=inFlight.get(student)||0;
        // A viewer and its supervised phase can both be long-lived. Keep
        // the last slot inside each ceiling available for Stop and revocation.
        const control=lifecycle.includes(operation) || operation==='stopRun' || operation==='forgetSessions' || operation==='remove';
        if(pending>=12 || (!control && ((pending>=11 && interactive.busy(student)) ||
            (active>=maxActive && interactive.busy()))))
            throw new SandboxError('BUSY');
        inFlight.set(student,pending+1);
    }
    const interactive=require('./interactive').registry({runtime,gate,journal,audit,graceMs,retainMs,tailBytes,
        phase:(request,hooks)=>new Promise(resolve=>invoke(null,{request,...hooks,resolve}))});
    function health() {
        const summary=interactive.health();
        return {...scheduler.health(),...summary,pendingUploads:uploads?.rows.size??0,
            pendingPublications:journal?.pending().length??0,cleanupBlocked:runtime.workers.blocked||summary.shellCleanupBlocked};
    }
    function accept(socket) {invoke(socket);}
    // Internal phases share the exact scheduler, verifier, budgets and finalizer.
    // Only accept() is exposed to the listener. A peer cannot supply hooks.
    function invoke(socket,task) {
        let subscription,partial='',deadline=Infinity;
        const control=new AbortController();
        const {signal}=control;
        let student=null, operation=null, timer, idle, watch, counted=false, dispatching=false, done=false;
        let admitted=false, stream, session, plan, received=0, ready=false, ticket, result, reason, value;
        let leave,release,row,payload,receivedAll,completed=false;
        let header=task?null:Buffer.allocUnsafe(headerLimit), used=0;
        const inputHeader=Buffer.alloc(4);
        let offset=0,left=0;
        function timeout(ms) {
            clearTimeout(timer);
            timer=setTimeout(()=>finish('TIMEOUT'),ms);
        }
        function activity() {
            const ms=idleMs??plan.limits.idle;
            if (ms && !done) {
                clearTimeout(idle);
                task?.activity(Math.min(deadline,Date.now()+ms));
                idle=setTimeout(()=>finish('IDLE'),ms);
            }
        }
        function finish(code,exit) {
            if (done) return;
            done=true;
            reason=code;
            value=exit;
            clearTimeout(timer);
            clearTimeout(idle);
            clearTimeout(watch);
            if (session) sessions.delete(session);
            control.abort();
            receivedAll?.();
            stream?.destroy();
            if (ticket?.state==='queued') ticket.close(reason);
            if (!dispatching) void finalize();
        }
        async function finalize() {
            // Preserve admission slots until the entire worker is confirmed gone.
            try {
                // A verified exit permits immediate thaw. On cancellation, wait for
                // confirmed removal so a late worker cannot publish after thaw.
                if(completed && release) {const thaw=release;release=null;await thaw();}
            } catch {reason='CLEANUP_FAILED';}
            try {
                await result?.cleanup?.();
                await release?.();
                if(row && completed && reason!=='CLEANUP_FAILED')await journal.end(row);
            } catch {reason='CLEANUP_FAILED';}
            pendingJobs.delete(finish);
            if(lifecycle.includes(operation) && leave)changing.delete(student);
            leave?.();
            if (counted) active--;
            if (admitted) {
                const remaining=inFlight.get(student)-1;
                if (remaining) inFlight.set(student,remaining);
                else inFlight.delete(student);
            }
            ticket?.close(reason,Number.isInteger(value)?value:0);
            if (reason && !['STOP','DISCONNECTED','SANDBOX_UNVERIFIED'].includes(reason)) scheduler.hit(reason);
            audit({event:'manager',timestamp:new Date().toISOString(),student,operation,
                id:ticket?.id,state:ticket?.state,result:reason || (plan?.limits.kind==='file' && Number.isInteger(value) && value!==0)?'deny':'allow',reason:ticket?.reason??reason});
            if(task)return task.resolve({reason,exit:value});
            if (socket.destroyed) return;
            if (reason==='DISCONNECTED') return socket.destroy();
            const linger=setTimeout(()=>socket.destroy(),1000);
            linger.unref();
            socket.once('close',()=>clearTimeout(linger));
            socket.end(frame(reason?DENY:EXIT,reason||value));
        }
        function fail(error) {
            if (error?.code==='CLEANUP_FAILED') reason='CLEANUP_FAILED';
            finish(error instanceof SandboxError ? error.code : 'SANDBOX_UNVERIFIED');
        }
        function feed(chunk) {
            if (done)return;
            if (!ready || !stream) return finish('INVALID_REQUEST');
            received+=chunk.length;
            if (received>(plan.input??plan.size) || stream.writableLength>MiB) return finish('TOO_LARGE');
            activity();
            if(payload) {
                chunk.copy(payload,received-chunk.length);
                if(received===plan.size)receivedAll();
                return;
            }
            if (!stream.write(chunk) && !task && operation!=='run') {
                socket.pause();
                stream.once('drain',()=>socket.resume());
            }
        }
        function input(chunk) {
            if (done) return;
            if(subscription) {
                try {
                    if(!subscription.control || chunk.length>524288)throw Error();
                    partial+=decoder.write(chunk);
                    let end;
                    while(!done && (end=partial.indexOf('\n'))>=0) {
                        if(end>400000)throw Error();
                        const msg=JSON.parse(partial.slice(0,end));
                        partial=partial.slice(end+1);
                        subscription.control(msg);
                    }
                    if(partial.length>400000)throw Error();
                } catch {finish('INVALID_REQUEST');}
                return;
            }
            if (operation!=='run') return feed(chunk);
            // Length-prefixed stdin. A zero frame means Stop, even before READY.
            for(let i=0;i<chunk.length && !done;) {
                if (!left) {
                    const n=chunk.copy(inputHeader,offset,i);
                    offset+=n;i+=n;
                    if(offset<4) return;
                    left=inputHeader.readUInt32BE();offset=0;
                    if (!left) return finish('STOP');
                    if (left>262144) return finish('TOO_LARGE');
                }
                const n=Math.min(chunk.length-i,left);
                if (n) feed(chunk.subarray(i,i+n));
                left-=n;i+=n;
            }
        }
        function notify(t) {
            if (done) return;
            if(task)return task.notify(t);
            if (socket.writableLength>65536) return finish('TOO_LARGE');
            socket.write(frame(STATE,{id:t.id,state:t.state,position:t.state==='queued'?t.position:undefined,operation}));
        }
        async function send(tag,data) {
            if (signal.aborted) throw new SandboxError();
            if(task) {
                if(tag===READY)task.ready(result,feed);
                else task.output(tag,data);
                return;
            }
            if (!socket.write(frame(tag,data))) await once(socket,'drain',{signal});
        }
        async function poll() {
            if (done) return;
            try {
                if (!await result.alive()) return finish('SANDBOX_RESTART');
                if (done) return;
                const status=await result.pollExit?.();
                if (done) return;
                // A descendant can inherit the pipes. Allow final Docker
                // frames to drain briefly, then dispose the entire worker.
                watch=status?setTimeout(()=>finish(null,status.ExitCode),100):setTimeout(poll,watchMs);
            } catch (error) {fail(error);}
        }
        async function dispatch(r) {
            if (r?.op==='health' && Object.keys(r).length===1) {
                operation='health';
                return finish(null,health());
            }
            student=typeof r?.student==='string' && account(r.student)?r.student:null;
            operation=known(r?.op)?r.op:null;
            plan=job(r);
            consume(student,operation);
            admitted=true;
            timeout(25000);
            if(changing.has(student))throw new SandboxError('BUSY');
            if(lifecycle.includes(operation)){
                changing.add(student);
                leave=()=>{};
                if(operation==='holdAccount'){
                    for(const [cancel,id] of pendingJobs)if(id===student)cancel('STOP');
                    await interactive.drain(student);
                }
                if(done)return;
                leave=gate.enter(student,true);
                if(interactive.busy(student) || scheduler.busy(student) || runtime.workers.blocked)
                    throw new SandboxError('BUSY');
                artifacts.clear(student);
                if(await runtime.lifecycle(operation,student,signal)!==true)throw new SandboxError('CLEANUP_FAILED');
                if(operation==='retireAccount'){
                    const old=journal?.pending().find(entry=>entry.student===student);
                    if(old)await journal.end(old);
                    if(uploads)for(const u of uploads.owned(student))await uploads.drop(u);
                    interactive.forget(student);
                }
                return finish(null,true);
            }
            pendingJobs.set(finish,student);
            if(operation==='reserve'){
                await runtime.tier(student,signal);
                if(!done)return finish(null,interactive.reserve(r));
                return;
            }
            if(operation==='stopRun')return finish(null,interactive.stopRun(r));
            if(operation==='forgetSessions')return finish(null,interactive.forget(student));
            if(operation==='begin'||operation==='follow'){
                const closed=new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
                subscription={
                    blocked:()=>socket.writableNeedDrain,
                    ready(){
                        clearTimeout(timer);
                        timeout(43210000);
                        socket.write(frame(READY,{}));
                    },
                    send(packet){
                        if(done)return false;
                        if(socket.writableLength>262144){finish('TOO_LARGE');return false;}
                        return socket.write(frame(STATE,packet));
                    },
                    end:()=>finish(null,0)
                };
                socket.on('drain',()=>subscription.pump?.());
                await interactive.subscribe(r,subscription,signal);
                return closed;
            }
            if(operation==='remove' && interactive.busy(student)){
                await interactive.drain(student);
                if(done)return;
            }
            if(['open','resume','remove'].includes(operation)) leave=gate.enter(student,operation==='remove');
            if (operation==='open') return finish(null,await runtime.open(student,r.expected,signal));
            if (operation==='remove') {
                if (interactive.busy(student) || scheduler.busy(student) || runtime.workers.blocked) throw new SandboxError('BUSY');
                artifacts.clear(student);
                const removed=await runtime.remove(student,signal);
                const old=journal?.pending().find(entry=>entry.student===student);
                if(removed)interactive.forget(student);
                if(removed && old)await journal.end(old);
                if(removed && uploads)for(const u of uploads.owned(student))await uploads.drop(u);
                return finish(null,removed);
            }
            if (operation==='resume') {
                const entry=sessions.get(r.session);
                if (!entry || entry.student!==student) throw new SandboxError('SESSION_EXPIRED');
                try {
                    await runtime.reattach(student,entry.stream,signal);
                    if (sessions.get(r.session)!==entry) throw new SandboxError('SESSION_EXPIRED');
                } catch (error) {entry.stream.destroy();throw error;}
                return finish(null,true);
            }
            const tier=await runtime.tier(student,signal);
            if(done) return;
            const artifact=operation==='run' && r.artifact ? artifacts.take(r) : null;
            plan=job(r,tier,artifact?.data.length);
            const {limits}=plan;
            timeout(120000);
            // All mutations share one slot per account. The existing global capacity
            // and per-plan queue still apply, including while receiving an upload.
            ticket=scheduler.submit(student,writes.has(operation)?{...limits,concurrent:1}:limits,notify);
            if(!await ticket.ready || done) return;
            const transfer=Object.hasOwn(r,'scope');
            let upload;
            if(transfer){
                if(!uploads)throw new SandboxError('CLEANUP_FAILED');
                leave=gate.enter(student,true);
                const found=uploads.lookup(r,limits,tier);
                if(found.reply)return finish(null,found.reply);
                upload=found.u;
                leave();
            }
            timeout(12000);
            const worker=['terminal','install'].includes(operation)?null:limits;
            leave=gate.enter(student,false);
            result=await runtime.run(student,plan.spec,{tier,worker,id:ticket.id,beforeStart:task?.beforeStart},upload?.binding??artifact?.binding??r.expected,signal);
            stream=result.stream;
            if (done) return stream.destroy();
            stream.on('error',fail);
            deadline=Date.now()+(streamMs??limits.ms);
            timeout(streamMs??limits.ms);
            activity();
            if (result.alive) watch=setTimeout(poll,watchMs);
            if (operation==='terminal' && !task) {
                session=randomUUID();
                sessions.set(session,{student,stream});
            }
            const mutation=writes.has(operation);
            if(!mutation)leave();
            if (mutation) {
                if(!journal)throw new SandboxError('CLEANUP_FAILED');
                // Stage the exact declared bytes while the guest waits for its
                // header. No pause, lock or filesystem mutation on a slow body.
                leave();
                if(plan.size) {
                    payload=Buffer.allocUnsafe(plan.size);
                    const body=new Promise(resolve=>{receivedAll=resolve;});
                    ready=true;
                    ticket.running();
                    await send(READY,{});
                    await body;
                    if(done)return;
                }
                leave=gate.enter(student,true);
                if(transfer){
                    if(journal.pending().some(j=>j.student===student))throw new SandboxError('BUSY');
                    upload=await uploads.begin(r,upload,result.binding,payload);
                    const {token:stageToken,total,chunkSize,sha256,choice,baseVersion}=upload;
                    const path=operation==='uploadAbort'?'/home/student':upload.path;
                    plan.prefix=Buffer.from(JSON.stringify({...JSON.parse(plan.prefix),path,stageToken,total,
                        chunkSize,index:r.index,sha256,choice,baseVersion})+'\n');
                    if(operation==='uploadFinish')
                        row=await journal.begin({student,op:'upload',path,choice},result.binding);
                } else row=await journal.begin(r,result.binding);
                if(done)return;
                release=await result.freeze();
                if(done)return;
                if(operation==='uploadFinish'){
                    upload={...upload,state:'committing'};
                    await uploads.save(upload);
                    if(done)return;
                }
                if(row)plan.prefix=Buffer.from(JSON.stringify({...JSON.parse(plan.prefix),token:row.token})+'\n');
            }
            if (plan.prefix) stream.write(plan.prefix);
            if(payload) {
                for(let i=0;i<payload.length;i+=65536)
                    if(!stream.write(payload.subarray(i,i+65536)))await once(stream,'drain',{signal});
                payload=null;
            }
            if (artifact) {
                for(let i=0;i<artifact.data.length;i+=65536)
                    if(!stream.write(artifact.data.subarray(i,i+65536))) await once(stream,'drain',{signal});
            }
            if(!ready) {
                ready=true;
                ticket.running();
                await send(READY,{session});
            }
            const output=new Output(limits);
            const report=transfer?[]:null;
            const executable=operation==='build' && r.artifact?[]:null;
            let size=0;
            async function forward(tag,data) {
                if(executable && tag===OUT) {
                    size+=data.length;
                    if(size>4*MiB || executable.length>=4096) throw new SandboxError('FILE_LIMIT');
                    executable.push(data);
                    return;
                }
                output.add(tag,data);
                if(report){
                    if(tag===OUT)report.push(data);
                    return;
                }
                if(data.length)activity();
                for (let i=0;i<data.length;i+=65536) await send(tag,data.subarray(i,i+65536));
            }
            if (plan.spec.Tty) {
                for await (const data of stream) await forward(OUT,data);
            } else {
                for await (const [tag,data] of frames(stream,true)) await forward(tag,data);
            }
            if (done) return;
            if (!plan.input && received!==plan.size) throw new SandboxError('INVALID_REQUEST');
            if(task && result.alive && !await result.alive())return finish('SANDBOX_RESTART');
            const status=await result.inspect();
            if (done) return;
            // 75 is a handled refusal. Unexpected helper failures (including
            // Python exit 1), termination or failed unlink leave the intent live.
            completed=[0,70,71,72,73,75].includes(status.ExitCode);
            if (worker && status.ExitCode===74 && operation!=='run') throw new SandboxError();
            if(mutation && !completed)throw new SandboxError('UNCERTAIN');
            if (limits.kind==='file' || operation==='build') {
                const code={70:'FILE_LIMIT',71:'ENTRY_LIMIT',72:'PATH_LIMIT',73:'TIMEOUT'}[status.ExitCode];
                if (code) throw new SandboxError(code);
            }
            if(report){
                const reply=await uploads.complete(r,upload,JSON.parse(Buffer.concat(report)),status.ExitCode);
                await send(OUT,Buffer.from(JSON.stringify(reply)));
            }
            if(executable && status.ExitCode===0) artifacts.save(r,Buffer.concat(executable,size),result.binding);
            finish(null,status.ExitCode);
        }
        function read(chunk) {
            if (done) return;
            const end=chunk.indexOf(10);
            if (used+(end<0?chunk.length:end)>headerLimit) return finish('TOO_LARGE');
            used+=chunk.copy(header,used,0,end<0?chunk.length:end);
            if (end<0) return;
            const tail=chunk.subarray(end+1);
            if (tail.length && (tail.length!==4 || tail.readUInt32BE()!==0)) return finish('INVALID_REQUEST');
            socket.off('data',read);
            socket.on('data',input);
            let request;
            try {request=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(header.subarray(0,used)));}
            catch {return finish('INVALID_REQUEST');}
            if (tail.length && request?.op!=='run') return finish('INVALID_REQUEST');
            header=null;
            dispatching=true;
            dispatch(request).catch(fail).finally(finalize);
            if(tail.length)input(tail);
        }
        if(task) {
            if(active>=maxActive)return task.resolve({reason:'BUSY'});
            counted=true;
            active++;
            dispatching=true;
            task.setup(finish);
            dispatch(task.request).catch(fail).finally(finalize);
            return;
        }
        const decoder=new (require('node:string_decoder').StringDecoder)();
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
    }
    // One bounded retry per sweep. Stopped sandboxes wait for a verified login.
    let cursor=0;
    async function recover(row,staged) {
        const {student,path,token,recursive,binding,newName,keep}=row;
        let leave,ticket,worker,release;
        const signal=AbortSignal.timeout(20000);
        // A live writer keeps its intent until the last directory sync.
        // Defer only gate contention. Failures after admission must be audited.
        try {leave=gate.enter(student,true);}
        catch (error) {
            if(error instanceof SandboxError && error.code==='BUSY')return;
            throw error;
        }
        try {
            if(staged){
                if(uploads.rows.get(staged.uploadId)!==staged)return;
                if(staged.state==='done')return await uploads.drop(staged);
            }
            if(runtime.workers.blocked || !await runtime.recoverable(row))return;
            const tier=await runtime.tier(student,signal);
            const plan=job({student,op:'list',path},tier);
            const {limits}=plan;
            ticket=scheduler.submit(student,{...limits,concurrent:1},()=>{});
            if(ticket.state==='queued')return;
            worker=await runtime.run(student,plan.spec,{tier,worker:limits,id:ticket.id},binding,signal);
            ticket.running();
            const stream=worker.stream;
            stream.on('error',()=>{});
            const cancel=()=>stream.destroy(new SandboxError('TIMEOUT'));
            signal.addEventListener('abort',cancel,{once:true});
            release=await worker.freeze();
            signal.throwIfAborted();
            stream.write(JSON.stringify({operation:'reap',path,home:'/home/student',token,recursive,newName,keep,limits})+'\n');
            const out=new Output(limits);
            let text='';
            for await(const [tag,data] of frames(stream,true)) {
                out.add(tag,data);
                if(tag!==OUT || text.length+data.length>256)throw new SandboxError();
                text+=data;
            }
            if((await worker.inspect()).ExitCode!==0 || JSON.parse(text).success!==true)throw new SandboxError();
            const thaw=release;
            release=null;
            await thaw();
            if(staged)await uploads.drop(staged);else await journal.end(row);
            audit({event:'file_reap',student,result:'allow',timestamp:new Date().toISOString()});
        } finally {
            try {
                worker?.stream.destroy();
                await worker?.cleanup();
                await release?.();
            } finally {ticket?.close();leave?.();}
        }
    }
    let uploadCursor=0;
    accept.sweep=async()=>{
        const stale=uploads?.expired();
        if(stale?.length){
            const u=stale[uploadCursor++%stale.length];
            try {await recover({student:u.student,binding:u.binding,path:'/home/student',token:u.token},u);}
            catch {audit({event:'upload_reap',student:u.student,result:'deny',reason:'CLEANUP_FAILED',timestamp:new Date().toISOString()});}
        }
        const rows=journal.pending();
        if(!rows.length)return;
        const row=rows[cursor++%rows.length];
        try {await recover(row);}
        catch {audit({event:'file_reap',student:row.student,result:'deny',reason:'CLEANUP_FAILED',timestamp:new Date().toISOString()});}
    };
    accept.health=health;
    accept.reapShells=interactive.recover;
    return accept;
}
module.exports={createManager};
