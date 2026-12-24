'use strict';
const {SandboxError,MiB,ERR}=require('../shared/protocol');

// Operator-owned. Keyed by the active XFS plan, never the Docker label.
const plans={
    free:{depth:32,listing:512,entries:2048,transfer:8,files:2,run:1,queue:1,seconds:30},
    plus:{depth:40,listing:768,entries:3072,transfer:12,files:2,run:1,queue:2,seconds:45},
    pro:{depth:48,listing:1024,entries:4096,transfer:16,files:3,run:1,queue:2,seconds:60}
};
// Per-plan operator overrides, keyed by operation. Only reductions are
// accepted so an edit cannot silently exceed the protocol or host ceilings.
const overrides={free:{},plus:{},pro:{}};
function configure(base,settings={}) {
    const limits={stdout:base.output,line:base.output,rate:base.output,window:1000,...base};
    for (const [k,v] of Object.entries(settings)) {
        if (!Object.hasOwn(limits,k) || ['quota','window','kind'].includes(k) ||
            !Number.isSafeInteger(v) || v<1 || v>limits[k] ||
            (k==='memory' && ![192*MiB,256*MiB,512*MiB].includes(v)) ||
            (k==='pids' && ![96,128].includes(v))) throw new SandboxError();
        limits[k]=v;
    }
    return limits;
}
function policy(op,tier) {
    if (!Object.hasOwn(plans,tier)) throw new SandboxError();
    const p=plans[tier];
    const transfer=p.transfer*MiB;
    const base={kind:'file',depth:p.depth,name:255,listing:p.listing,entries:p.entries,bytes:transfer*2,
        file:5*MiB,ms:15000,memory:192*MiB,pids:96,quota:50000,concurrent:p.files,queue:2,
        output:65536,stderr:32768,frames:4096,idle:0};
    switch(op) {
    case 'run':
        Object.assign(base,{kind:op,grace:15000,concurrent:p.run,queue:p.queue,ms:p.seconds*1000,idle:25000,
            memory:256*MiB,pids:128,file:transfer,output:5*MiB,stderr:MiB,rate:MiB,line:16384,frames:8192});
        break;
    case 'build':
        Object.assign(base,{kind:op,concurrent:1,ms:30000,memory:512*MiB,pids:128,
            file:transfer,output:512*1024,stderr:512*1024,line:32768});
        break;
    case 'language':
        Object.assign(base,{kind:op,concurrent:2,queue:0,ms:1800000,idle:120000,memory:512*MiB,pids:128,
            output:128*MiB,rate:8*MiB,line:8*MiB,frames:65536});
        break;
    case 'terminal':
        Object.assign(base,{kind:op,concurrent:4,queue:0,ms:43200000,idle:1800000,memory:512*MiB,pids:256,
            output:256*MiB,rate:16*MiB,window:10000,line:8*MiB,frames:262144});
        break;
    case 'install':
        Object.assign(base,{kind:op,concurrent:1,queue:0,ms:300000,memory:512*MiB,pids:256,
            output:32*MiB,stderr:4*MiB,rate:4*MiB,line:65536});
        break;
    case 'inspect': case 'read': base.output=31*MiB; break;
    case 'download': Object.assign(base,{output:transfer+1024,file:transfer,ms:60000,concurrent:1});break;
    case 'binary': Object.assign(base,{output:Math.ceil(transfer/3)*4+1024,file:transfer,ms:60000});break;
    case 'list': base.output=2*MiB;break;
    case 'projectList': base.output=8*MiB;break;
    case 'uploadStart': case 'uploadChunk': case 'uploadFinish': case 'uploadAbort': case 'uploadStatus':
    case 'copy': case 'upload': case 'delete': Object.assign(base,{file:transfer,ms:60000});break;
    }
    // Hard RLIMIT_CPU per process. cpu.max also bounds the whole tree over the wall window.
    base.cpu=Math.ceil(base.ms*base.quota/100000000);
    return configure(base,overrides[tier][op]);
}

class Output {
    constructor(limits) {
        this.limits=limits;
        this.total=this.burst=this.frames=0;
        this.since=performance.now();
        this.bytes=[0,0,0];
        this.lines=[0,0,0];
    }
    add(tag,chunk) {
        const p=this.limits,now=performance.now();
        if (now-this.since>=p.window) {this.since=now;this.burst=0;}
        this.total+=chunk.length;
        this.burst+=chunk.length;
        this.bytes[tag]+=chunk.length;
        const fail=()=>{throw new SandboxError(p.kind==='terminal'?'TOO_LARGE':'OUTPUT_LIMIT');};
        if (++this.frames>p.frames || this.total>p.output || this.burst>p.rate ||
            this.bytes[tag]>(tag===ERR?p.stderr:p.stdout)) fail();
        if (p.line>=p.output) return;
        for(let i=0;i<chunk.length;) {
            const end=chunk.indexOf(10,i);
            this.lines[tag]+=(end<0?chunk.length:end)-i;
            if (this.lines[tag]>p.line) fail();
            if (end<0) break;
            this.lines[tag]=0;
            i=end+1;
        }
    }
}
module.exports={policy,Output,configure};
