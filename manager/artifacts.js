'use strict';
const {MiB,SandboxError}=require('../shared/protocol');

// The executable never enters the persistent home, the web process or a log.
class Artifacts {
    constructor() {this.items=new Map();this.bytes=0;}
    drop(key) {
        const item=this.items.get(key);
        if (!item) return;
        this.items.delete(key);
        clearTimeout(item.timer);
        this.bytes-=item.data.length;
        return item;
    }
    clear(student) {
        for(const [key,item] of this.items) if(item.student===student)this.drop(key);
    }
    save(r,data,binding) {
        const {student,artifact,path}=r,key=student+':'+artifact;
        this.drop(key);
        if (data.length>4*MiB || this.bytes+data.length>48*MiB || this.items.size>=64 ||
            [...this.items.values()].filter(item=>item.student===student).length>=2) throw new SandboxError('BUSY');
        this.bytes+=data.length;
        const timer=setTimeout(()=>this.drop(key),180000);
        timer.unref();
        this.items.set(key,{student,path,data,binding,timer});
    }
    take(r) {
        const item=this.drop(r.student+':'+r.artifact);
        if (!item || item.path!==r.path) throw new SandboxError('SESSION_EXPIRED');
        return item;
    }
}
module.exports={Artifacts};
