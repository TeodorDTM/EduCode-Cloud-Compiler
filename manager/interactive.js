'use strict';
const {randomBytes,randomUUID}=require('node:crypto');
const {StringDecoder}=require('node:string_decoder');
const {setTimeout:delay}=require('node:timers/promises');
const {SandboxError,OUT,ERR}=require('../shared/protocol');
const {validVersion}=require('../shared/paths');
const {policy}=require('./limits');

function check(ok,code='INVALID_REQUEST'){if(!ok)throw new SandboxError(code);}
const random=()=>randomBytes(16).toString('hex');
const later=(ms,fn)=>setTimeout(fn,ms).unref();
const terminal=e=>e.kind==='terminal';

class Tail {
    constructor(limit) {
        this.limit=limit;
        this.items=[];
        this.bytes=this.seq=0;
        this.decoders=[null,new StringDecoder(),new StringDecoder()];
    }
    push(tag,chunk) {
        const data=chunk?this.decoders[tag].write(chunk):this.decoders[tag].end();
        if(!data)return;
        this.items.push({seq:++this.seq,data,stderr:tag===ERR});
        this.bytes+=Buffer.byteLength(data);
        while(this.bytes>this.limit || this.items.length>1024)this.bytes-=Buffer.byteLength(this.items.shift().data);
    }
}

// One manager-owned job, at most one live subscriber. A subscriber keeps a
// cursor, never a second output queue, even while its transport is stalled.
function registry({runtime,gate,journal,audit,phase,graceMs,retainMs=120000,tailBytes=131072}) {
    const boot=random(),entries=new Map(),closing=new Map(),rates=new Map();
    let blocked=false;
    const expired={run:0,terminal:0};
    const log=(e,event,reason)=>audit({event,student:e.student,operation:e.kind,reason,timestamp:new Date().toISOString()});
    const owned=student=>[...entries.values()].filter(e=>e.student===student);
    function rate(student) {
        const now=performance.now();
        let b=rates.get(student);
        if(!b || now>=b.end){
            if(rates.size>=4096)for(const [id,value] of rates)if(now>=value.end)rates.delete(id);
            check(rates.size<4096,'BUSY');
            rates.set(student,b={end:now+60000,count:0});
        }
        check(++b.count<=30,'RATE_LIMIT');
    }
    function evict(e) {
        entries.delete(e.id);
        clearTimeout(e.ttl);
        e.link?.end();
        e.tail=null;
    }
    function reserve({student,kind}) {
        const mine=owned(student).filter(e=>e.kind===kind);
        if(mine.length>=16 && kind==='terminal' && mine.some(e=>e.done && !e.tail)){
            evict(mine.splice(mine.findIndex(e=>e.done && !e.tail),1)[0]);
        }
        if(entries.size>=256){
            const stale=[...entries.values()].find(e=>e.done&&!e.tail);
            if(stale)evict(stale);
        }
        check(entries.size<256 && mine.length< (kind==='run'?64:16) &&
            mine.filter(e=>!e.started).length<4,'BUSY');
        const id=boot+random(),e={id,student,kind,input:0,revision:0};
        e.ttl=later(30000,()=>evict(e));
        entries.set(id,e);
        return id;
    }
    function status(e,state,details={}) {
        e.status={state,...details};
        e.revision++;
        e.link?.pump();
    }
    function cancel(e,reason) {
        if(e.done || e.cancelled)return;
        if(!e.started)return evict(e);
        e.cancelled=reason;
        e.abort?.(reason);
    }
    function stopRun({id,student}) {
        const e=entries.get(id);
        if(e && !terminal(e) && e.student===student)cancel(e,'STOP');
        return true;
    }
    function forget(student) {
        for(const e of owned(student)) {
            e.forgotten=true;
            e.link?.end();
            cancel(e,'STOP');
            if(e.done)evict(e);
        }
        return true;
    }
    function detach(e,link) {
        if(e.link!==link)return;
        e.link=null;
        if(e.done)return;
        log(e,'detach',e.status.state);
        if(!terminal(e))e.grace=later(e.graceMs,()=>{
            log(e,'grace_expired','DISCONNECTED');
            cancel(e,'DISCONNECTED');
        });
    }
    async function reset(row,startup=false) {
        // Only the personal generation is a trusted process boundary for a
        // sudo-capable shell. Never infer cleanup from a PTY EOF or guest PID.
        const {student}=row;
        if(closing.has(student))return closing.get(student);
        const work=(async()=>{
            let leave;
            for(let i=0;i<200 && !leave;i++){
                try {leave=gate.enter(student,true);} catch {await delay(100);}
            }
            check(leave,'CLEANUP_FAILED');
            try {
                for(const other of owned(student))if(terminal(other) && other.started && !other.ending)
                    cancel(other,'SANDBOX_RESTART');
                const stopped=await runtime.reapShell(row);
                if(journal && journal.shells.get(student)===row)await journal.clearShell(row);
                log({student,kind:'terminal'},'session_reaped',startup?'MANAGER_RESTART':'EXIT');
                if(stopped)await runtime.open(student,row.binding,AbortSignal.timeout(22000));
            } finally {leave();}
        })();
        closing.set(student,work);
        try {await work;}finally {closing.delete(student);}
    }
    async function execute(e) {
        const {student,path,lang}=e;
        let reason,exitCode=null;
        async function launch(op,extra={}) {
            if(e.cancelled)throw new SandboxError('STOP');
            const checkFile=op==='version'||op==='projectInspect';
            let report='';
            const result=await phase({op,student,path,...extra},{
                setup:abort=>{e.abort=abort;},
                notify:t=>status(e,t.state==='queued'?'queued':'starting',
                    {position:t.state==='queued'?t.position:undefined,operation:op}),
                beforeStart:op==='terminal'?p=>{e.marker=journal.markShell(p);}:undefined,
                ready:(result,feed)=>{
                    e.binding=result.binding;
                    if(!['run','terminal'].includes(op))return;
                    e.stream=result.stream;
                    e.feed=feed;
                    e.resize=result.resize;
                    status(e,'running',{operation:op});
                },
                activity:expires=>{e.expires=expires;},
                output:(tag,chunk)=>{
                    if(checkFile){
                        check(tag===OUT && report.length+chunk.length<=65536,'DESTINATION');
                        report+=chunk;
                    } else {
                        for(let i=0;i<chunk.length;i+=8192){
                            e.tail.push(tag,chunk.subarray(i,i+8192));
                            e.link?.pump();
                        }
                    }
                }
            });
            e.feed=e.abort=e.resize=e.stream=null;
            if(result.reason)throw new SandboxError(result.reason);
            if(checkFile){
                const reply=JSON.parse(report);
                check(result.exit===0 && reply.success===true &&
                    (op!=='version'||validVersion(reply.version)),'DESTINATION');
            }
            return result.exit;
        }
        try {
            if(terminal(e)) {
                await launch('projectInspect');
                exitCode=await launch('terminal');
            } else {
                await launch('version');
                const args=lang==='python'?{lang}:{lang,artifact:randomUUID()};
                const code=await launch('build',args);
                e.build={exitCode:code,through:e.tail.seq};
                e.link?.pump();
                if(code)exitCode=code;
                else exitCode=await launch('run',args);
            }
        } catch(error) {
            reason=error instanceof SandboxError?error.code:'SANDBOX_UNVERIFIED';
        }
        e.ending=true;
        clearTimeout(e.grace);
        if(terminal(e) && (e.marker || (!journal && e.binding))) {
            try {await reset(e.marker||e);}
            catch {blocked=true;reason='CLEANUP_FAILED';log(e,'session_reap_failed',reason);}
        }
        if(reason!=='CLEANUP_FAILED')reason=e.cancelled||reason;
        e.done=true;
        clearInterval(e.warning);
        clearTimeout(e.grace);
        for(const tag of [OUT,ERR])e.tail.push(tag);
        if(reason && reason!=='STOP'){
            expired[e.kind]++;
            log(e,'expiry',reason);
        }
        const state=!reason?'finished':reason==='TIMEOUT'?'timed-out':
            ['SANDBOX_RESTART','MANAGER_UNAVAILABLE'].includes(reason)?'interrupted':'killed';
        status(e,state,{exitCode,reason:reason||(exitCode?'NONZERO_EXIT':'EXIT')});
        if(e.forgotten)return evict(e);
        e.ttl=later(retainMs,()=>{
            if(!terminal(e))return evict(e);
            // Retain a bounded reason for the next school day, without output.
            e.link?.end();
            e.lastSeq=e.tail.seq;
            e.tail=e.marker=e.warning=null;
            e.ttl=later(43200000,()=>evict(e));
        });
    }
    function start(e,r,tier) {
        const limits=policy(e.kind,tier);
        if(terminal(e)){
            check(!blocked,'CLEANUP_FAILED');
            check(!closing.has(e.student) && owned(e.student).filter(v=>terminal(v)&&v.started&&!v.done).length<limits.concurrent,'BUSY');
        }
        clearTimeout(e.ttl);
        Object.assign(e,{started:true,path:r.path,lang:r.lang,graceMs:graceMs??limits.grace,tail:new Tail(tailBytes)});
        log(e,'session_create','START');
        status(e,'starting');
        e.warning=setInterval(()=>{
            if(!e.link || e.link.blocked())return;
            e.link.send({pulse:true});
            if(!terminal(e) || !e.expires)return;
            const left=Math.max(0,e.expires-Date.now());
            if(left<=60000 || e.warned)e.link.send({warning:left<=60000?Math.ceil(left/1000):null});
            e.warned=left<=60000;
        },6000).unref();
        e.completion=execute(e);
    }
    async function subscribe(r,link,signal) {
        const {student,id,kind}=r;
        rate(student);
        const e=entries.get(id);
        function missing(){
            const restart=!id.startsWith(boot);
            log(r,'reconcile',restart?'MANAGER_RESTART':'UNKNOWN');
            link.ready();
            link.send({state:restart?'interrupted':'unknown',reason:restart?'MANAGER_RESTART':'SESSION_EXPIRED'});
            link.end();
        }
        if(!e || e.student!==student || e.kind!==kind || (!e.started && r.op!=='begin'))return missing();
        const begin=r.op==='begin';
        const leave=gate.enter(student,false);
        let tier;
        try {
            if(!e.started)tier=await runtime.tier(student,signal);
            if(signal.aborted)return;
            // A lost subscriber cannot cancel a live verification halfway
            // through and thereby quarantine an otherwise valid generation.
            const verification=AbortSignal.timeout(11000);
            if(e.started && (terminal(e)||begin) && (e.path!==r.path||e.lang!==r.lang))return missing();
            if(e.stream && !e.stream.destroyed){
                const stream=e.stream;
                try {await runtime.reattach(student,stream,verification);}
                catch(error){
                    if(stream===e.stream && !stream.destroyed)cancel(e,'SANDBOX_UNVERIFIED');
                    log(e,'reconcile','SANDBOX_UNVERIFIED');
                    throw error;
                }
            } else await runtime.verify(student,e.binding,verification);
        } finally {leave();}
        if(signal.aborted)return;
        if(entries.get(id)!==e)return missing();
        if(!e.started)start(e,r,tier);
        else {
            if((terminal(e)||begin) && (e.path!==r.path||e.lang!==r.lang))return missing();
            log(e,begin?'duplicate_start':'reattach',e.status.state);
        }
        clearTimeout(e.grace);
        if(e.link) {
            const old=e.link;
            e.link=null;
            old.send({state:'taken'});
            old.end();
        }
        e.link=link;
        signal.addEventListener('abort',()=>detach(e,link),{once:true});
        log(e,'reconcile',e.status.state);
        let cursor=r.after,revision=-1,built=false,initial=true,busy=false;
        link.pump=()=>{
            if(busy||e.link!==link||link.blocked())return;
            busy=true;
            try {
                const tail=e.tail;
                if(!tail && initial && cursor<e.lastSeq){
                    initial=false;
                    cursor=e.lastSeq;
                    if(!link.send({resume:true,gap:true,after:cursor,input:e.input}))return;
                }
                if(tail){
                    const base=(tail.items[0]?.seq??tail.seq+1)-1;
                    if(initial || cursor<base){
                        const gap=cursor<base||cursor>tail.seq;
                        if(gap)cursor=base;
                        initial=false;
                        if(!link.send({resume:true,gap,after:cursor,input:e.input}))return;
                    }
                    while(cursor<tail.seq){
                        const packet=tail.items[cursor++-base];
                        if(!link.send(packet))return;
                    }
                }
                if(e.build && !built){
                    built=true;
                    if(!link.send({build:e.build}))return;
                }
                if(revision!==e.revision){
                    revision=e.revision;
                    link.send({...e.status,through:cursor});
                }
                if(e.done){
                    link.end();
                }
            } finally {busy=false;}
        };
        link.control=msg=>{
            check(e.link===link && !e.done && msg && typeof msg==='object');
            const fields=Object.keys(msg).length;
            if(fields===1 && msg.close===true && terminal(e))return cancel(e,'STOP');
            if(fields===2 && terminal(e) && Number.isInteger(msg.cols) && msg.cols>=2 && msg.cols<=500 &&
                Number.isInteger(msg.rows) && msg.rows>=1 && msg.rows<=250) {
                if(e.resize){
                    e.size=msg;
                    if(!e.resizing){
                        e.resizing=true;
                        void (async()=>{
                            try {
                                while(e.resize && e.size){
                                    const {cols,rows}=e.size;
                                    e.size=null;
                                    await e.resize(cols,rows);
                                }
                            } catch {link.end();}
                            finally {e.resizing=false;}
                        })();
                    }
                }
                return;
            }
            check(fields===2 && Number.isSafeInteger(msg.seq) && msg.seq>0 &&
                typeof msg.data==='string' && msg.data.length>0 && msg.data.length<=65536);
            if(e.feed && msg.seq===e.input+1 && !e.cancelled) {
                e.feed(Buffer.from(msg.data));
                e.input++;
            }
            link.send({ack:e.input});
        };
        link.ready();
        link.pump();
    }
    function health(){
        const live=[...entries.values()].filter(e=>e.started&&!e.done);
        const shells=live.filter(terminal),runs=live.filter(e=>!terminal(e));
        return {shellCleanupBlocked:blocked,runs:{active:runs.length,reaped:runtime.workers.reapedRuns??0,orphaned:runs.filter(e=>!e.link).length,expired:expired.run},
            sessions:{active:shells.length,detached:shells.filter(e=>!e.link).length,expired:expired.terminal}};
    }
    async function drain(student) {
        const pending=owned(student).map(e=>e.completion);
        forget(student);
        await Promise.all(pending);
    }
    return {reserve,subscribe,stopRun,forget,drain,health,
        busy:student=>{
            if(student===undefined ? closing.size : closing.has(student))return true;
            for(const e of entries.values())
                if((student===undefined||e.student===student) && e.started&&!e.done)return true;
            return false;
        },
        async recover(){for(const row of journal.shells.values())await reset(row,true);}};
}
module.exports={registry};
