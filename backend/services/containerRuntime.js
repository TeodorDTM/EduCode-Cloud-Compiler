'use strict';
const net=require('node:net');
const {Duplex}=require('node:stream');
const {once}=require('node:events');
const operations=require('./operationScope');
const {socketPath,SandboxError,frames,READY,OUT,ERR,EXIT,DENY,STATE}=require('../../shared/protocol');
const unavailable=()=>new SandboxError('MANAGER_UNAVAILABLE');
const safe=error=>error instanceof SandboxError ? error : unavailable();

function createClient(connect=()=>net.createConnection({path:socketPath}),timeout=28000) {
    const sessions=new WeakMap();

    async function request(owner,job,body,{signal,onState}=require('./operationScope').current()||{}) {
        if (signal?.aborted) throw new SandboxError('STOP');
        const check=operations.current()?.authorize;
        if (check && (!await check(owner) || signal?.aborted)) throw new SandboxError('SESSION_EXPIRED');
        const payload=body===undefined ? null : Buffer.isBuffer(body) ? body : Buffer.from(body);
        let socket,timer;
        try {
            socket=connect();
            socket.on('error',()=>{});
            const arm=ms=>{
                clearTimeout(timer);
                timer=setTimeout(()=>socket.destroy(unavailable()),ms);
            };
            arm(timeout);
            const replies=frames(socket);
            socket.write(JSON.stringify({...job,student:String(owner),size:payload?.length??job.size})+'\n');
            const cancel=()=>{
                if (job.op==='run' && signal.reason==='STOP') {
                    socket.write(Buffer.alloc(4));
                    arm(5000);
                } else socket.destroy(new SandboxError(signal.reason==='STOP'?'STOP':'MANAGER_UNAVAILABLE'));
            };
            signal?.addEventListener('abort',cancel,{once:true});
            socket.once('close',()=>signal?.removeEventListener('abort',cancel));
            let first=await replies.next();
            while (!first.done && first.value[0]===STATE) {
                if (!signal?.aborted) {
                    const status=JSON.parse(first.value[1]);
                    onState?.(status);
                    arm(status.state==='queued'?135000:timeout);
                }
                first=await replies.next();
            }
            if (first.done) throw unavailable();
            const [type,data]=first.value;
            const response=JSON.parse(data);
            if (type===DENY) throw new SandboxError(response);
            if (type===EXIT) {socket.destroy();return response;}
            if (type!==READY) throw unavailable();

            let status, wake;
            const stream=new Duplex({
                read(){wake?.();},
                write(chunk,encoding,callback) {
                    if (job.op==='run') {
                        if (!chunk.length || signal?.aborted) return callback();
                        const size=Buffer.alloc(4);
                        size.writeUInt32BE(chunk.length);
                        chunk=Buffer.concat([size,chunk]);
                    }
                    socket.write(chunk,encoding,error=>callback(error ? unavailable() : undefined));
                },
                final(callback){socket.destroy();callback();},
                destroy(error,callback) {
                    clearTimeout(timer);
                    wake?.();
                    socket.destroy();
                    callback(error);
                }
            });
            // Either side can go away while the other is waiting for
            // backpressure to clear. A closed socket will never drain.
            const lifetime=new AbortController();
            socket.once('close',()=>lifetime.abort());
            socket.once('error',error=>stream.destroy(safe(error)));
            if (response.session) sessions.set(stream,response.session);
            const limit={terminal:43200,language:1800,run:900,install:300}[job.op]??120;
            arm(['begin','follow'].includes(job.op)?43215000:(limit+15)*1000);
            stream.on('error',()=>{});
            async function pump() {
                for await (const [tag,chunk] of replies) {
                    if (stream.destroyed) return;
                    if (tag===STATE && ['begin','follow'].includes(job.op)) {
                        onState?.(JSON.parse(chunk));
                        continue;
                    }
                    if (tag===DENY) throw new SandboxError(JSON.parse(chunk));
                    if (tag===EXIT) {
                        status=JSON.parse(chunk);
                        if (!Number.isInteger(status)) throw unavailable();
                        clearTimeout(timer);
                        // Closing the frame iterator also destroys its duplex. Do it
                        // explicitly so a synthetic AbortError cannot discard the
                        // last backpressured bytes after a valid EXIT.
                        socket.destroy();
                        stream.push(null);
                        return;
                    }
                    if (tag===ERR) stream.emit('stderr',chunk);
                    else if (tag!==OUT) throw unavailable();
                    else if (!stream.push(chunk)) await new Promise(resolve=>{wake=resolve;});
                }
                throw unavailable();
            }
            async function upload() {
                if (!payload) return;
                for (let i=0;i<payload.length;i+=65536) {
                    if (!socket.write(payload.subarray(i,i+65536)))
                        await once(socket,'drain',{signal:lifetime.signal});
                }
            }
            // Let the caller install its handlers before a coalesced reply.
            setImmediate(()=>{
                if (!stream.destroyed) Promise.all([pump(),upload()]).catch(error=>stream.destroy(safe(error)));
            });
            return {stream,inspect:async()=>{
                if (status===undefined) throw unavailable();
                return {ExitCode:status};
            }};
        } catch (error) {
            socket?.destroy();
            throw signal?.reason==='STOP'?new SandboxError('STOP'):safe(error);
        } finally {
            // Once streaming, the lifetime timer belongs to the Duplex.
            if (socket?.destroyed) clearTimeout(timer);
        }
    }

    return {
        open:(owner,expected)=>request(owner,{op:'open',expected:expected??undefined}),
        remove:owner=>request(owner,{op:'remove'}),
        reattach:(owner,stream)=>request(owner,{op:'resume',session:sessions.get(stream)}),
        run:request,
        demux(stream,stdout,stderr) {
            stream.on('data',data=>stdout.write(data));
            stream.on('stderr',data=>stderr.write(data));
        }
    };
}

module.exports={runtime:createClient(),createClient,SandboxError};
