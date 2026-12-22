'use strict';
const {randomUUID}=require('node:crypto');
const os=require('node:os');
const {SandboxError}=require('../shared/protocol');
const slots=Math.max(1,Math.min(4,Math.floor(os.availableParallelism()/2),Math.floor(os.totalmem()/2**31)));
const defaults={run:slots,build:Math.min(2,slots),file:3,terminal:32,language:4,install:1,queue:40};
class Scheduler {
    constructor(overrides={}) {
        this.capacity={...defaults,...overrides};
        for (const [k,v] of Object.entries(this.capacity))
            if (!Number.isSafeInteger(v) || v<1 || v>64) throw Error('Invalid capacity '+k);
        this.pools={};
        for (const kind of Object.keys(defaults)) if(kind!=='queue')
            this.pools[kind]={active:new Set(),waiting:[],last:null};
        this.kills={};
        this.limits={};
    }
    hit(code) {this.limits[code]=(this.limits[code]||0)+1;}
    count(pool,id) {return [...pool.active].filter(x=>x.student===id).length;}
    busy(student) {
        return ['file','build','run','language'].some(kind=>{
            const p=this.pools[kind];
            return this.count(p,student)||p.waiting.some(t=>t.student===student);
        });
    }
    submit(student,p,notify) {
        const pool=this.pools[p.kind];
        const full=pool.active.size>=this.capacity[p.kind] || this.count(pool,student)>=p.concurrent;
        if (full && (pool.waiting.length>=this.capacity.queue ||
            pool.waiting.filter(x=>x.student===student).length>=p.queue)) throw new SandboxError('BUSY');
        let wake;
        const t={student,id:randomUUID(),p,notify,state:'queued',since:performance.now(),
            ready:new Promise(r=>{wake=r;}),
            running:()=>{
                if(t.state!=='starting') throw new SandboxError();
                t.state='running';
                t.started=performance.now();
                notify(t);
            },
            admit:()=>{
                pool.active.add(t);
                pool.last=student;
                t.state='starting';
                notify(t);
                wake(true);
            },
            close:(reason,exitCode)=>{
                if (t.ended) return;
                t.ended=true;
                if (pool.active.delete(t)) {
                    const repeats=pool.waiting.filter(r=>r.student===student);
                    for(const r of repeats)pool.waiting.push(...pool.waiting.splice(pool.waiting.indexOf(r),1));
                } else {
                    pool.waiting.splice(pool.waiting.indexOf(t),1);
                    wake(false);
                }
                t.reason=reason||(exitCode?'NONZERO_EXIT':'EXIT');
                t.state=!reason?'finished':reason==='TIMEOUT'?'timed-out':
                    ['STOP','DISCONNECTED','IDLE','OUTPUT_LIMIT','TOO_LARGE','SANDBOX_RESTART'].includes(reason)?'killed':'failed';
                if (p.kind==='run' && ['timed-out','killed'].includes(t.state))
                    this.kills[reason]=(this.kills[reason]||0)+1;
                this.drain(p.kind);
            }};
        pool.waiting.push(t);
        this.drain(p.kind);
        return t;
    }
    drain(kind) {
        const pool=this.pools[kind],q=pool.waiting;
        // One FIFO per owner. After each turn move remaining requests behind
        // the other owners. Newly arriving spam never jumps an existing turn.
        while(pool.active.size<this.capacity[kind]) {
            const eligible=t=>this.count(pool,t.student)<t.p.concurrent;
            const t=q.find(t=>t.student!==pool.last && eligible(t))||q.find(eligible);
            if(!t) break;
            q.splice(q.indexOf(t),1);
            const repeats=q.filter(j=>j.student===t.student);
            for(const r of repeats)q.push(...q.splice(q.indexOf(r),1));
            t.admit();
        }
        const order=q.filter(t=>t.student!==pool.last).concat(q.filter(t=>t.student===pool.last));
        order.forEach((t,index)=>{
            if (t.position!==index+1) {
                t.position=index+1;
                t.notify(t);
            }
        });
    }
    health() {
        const pools={};
        for (const [kind,pool] of Object.entries(this.pools))
            pools[kind]={active:pool.active.size,queued:pool.waiting.length,capacity:this.capacity[kind]};
        const now=performance.now();
        return {...pools.run,pools,kills:{...this.kills},limits:{...this.limits},
            oldestRunningMs:Math.round(Math.max(0,...[...this.pools.run.active].map(t=>t.started?now-t.started:0)))};
    }
}
module.exports={Scheduler};
