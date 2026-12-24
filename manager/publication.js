'use strict';
const fs=require('node:fs');
const {randomBytes}=require('node:crypto');
const {posix}=require('node:path');
const {account,fullId}=require('./sandboxPolicy');
const {SandboxError}=require('../shared/protocol');
const {validateProjectDirectory,validateFolderName}=require('../shared/paths');

const writes=new Set(['uploadStart','uploadChunk','uploadFinish','uploadAbort','write','upload','create','projectCreate','copy','rename','delete','mkdir','projectMkdir']);
function check(ok) { if(!ok) throw new SandboxError('CLEANUP_FAILED'); }
function recordFor(r,binding) {
    const path=r.op==='projectCreate'?posix.join(r.path,r.name):posix.dirname(r.destination||r.path);
    const row={student:r.student,binding,path,token:randomBytes(16).toString('hex'),
        recursive:r.op==='copy'?posix.basename(r.destination):null};
    // Only exclusive publication can leave a second name after linkat.
    if (r.op==='projectCreate') row.newName=r.fileName;
    if (r.op==='copy') row.newName=row.recursive;
    if (r.op==='create' || (r.op==='upload' && r.choice!=='replace')) row.newName=posix.basename(r.path);
    if (r.op==='upload' && r.choice==='keep') row.keep=true;
    return row;
}

// Private operator-created directory on the encrypted volume. One record per
// owner. Never store data, a version, or a full file name for an editor save.
class Journal {
    constructor(dir) {
        this.dir=dir;
        this.rows=new Map();
        const meta=fs.lstatSync(dir);
        check(meta.isDirectory() && meta.uid===process.getuid() && (meta.mode&0o7777)===0o700);
        this.shells=new Map();
        const files=fs.readdirSync(dir).filter(name=>{
            if(!/^shell-[1-9]\d{0,31}$/.test(name))return true;
            const path=dir+'/'+name,m=fs.lstatSync(path);
            check(this.shells.size<32 && m.isFile() && m.nlink===1 && m.size<=1024 &&
                m.uid===meta.uid && (m.mode&0o7777)===0o600);
            const row=JSON.parse(fs.readFileSync(path,'utf8'));
            check(row.student===name.slice(6) && fullId(row.binding) && /^[a-f0-9]{32}$/.test(row.instance) &&
                typeof row.started==='string' && row.started.length<=80);
            this.shells.set(row.student,row);
            return false;
        });
        this.uploadFiles=files.filter(name=>/^upload-[a-f0-9]{64}$/.test(name));
        check(this.uploadFiles.length<=256 && files.length-this.uploadFiles.length<=128);
        for(const name of files) {
            if(this.uploadFiles.includes(name))continue;
            if (/^\.[a-f0-9]{32}$/.test(name)) {
                fs.unlinkSync(dir+'/'+name); // never committed, no worker could publish
                continue;
            }
            check(account(name));
            const file=dir+'/'+name,m=fs.lstatSync(file);
            check(m.isFile() && m.nlink===1 && m.size<=32768 && m.uid===meta.uid && (m.mode&0o7777)===0o600);
            const row=JSON.parse(fs.readFileSync(file,'utf8'));
            check(row.student===name && fullId(row.binding) && /^[a-f0-9]{32}$/.test(row.token) &&
                validateProjectDirectory(row.path)===row.path && (row.path==='/' || row.path.startsWith('/')) &&
                (row.newName===undefined || validateFolderName(row.newName)===row.newName) &&
                (row.keep===undefined || (row.keep===true && !!row.newName && !row.recursive)) &&
                (!row.recursive || !row.newName || row.newName===row.recursive) &&
                (!row.recursive || validateFolderName(row.recursive)===row.recursive));
            this.rows.set(name,row);
        }
    }
    // One crash marker per personal sandbox, fsynced before any PTY start.
    // Synchronous so cancellation cannot race publication of a late marker.
    markShell({student,container:binding,instance,started}) {
        const row={student,binding,instance,started},old=this.shells.get(student);
        if(old) {
            check(old.binding===binding && old.started===started && old.instance===instance);
            return old;
        }
        check(this.shells.size<32);
        const tmp=this.dir+'/.'+randomBytes(16).toString('hex');
        const fd=fs.openSync(tmp,'wx',0o600);
        try {fs.writeFileSync(fd,JSON.stringify(row));fs.fsyncSync(fd);}
        finally {fs.closeSync(fd);}
        fs.renameSync(tmp,this.dir+'/shell-'+student);
        this.shells.set(student,row);
        const d=fs.openSync(this.dir,fs.constants.O_DIRECTORY|fs.constants.O_NOFOLLOW);
        try {fs.fsyncSync(d);} finally {fs.closeSync(d);}
        return row;
    }
    async clearShell(row) {
        check(this.shells.get(row.student)===row);
        await fs.promises.unlink(this.dir+'/shell-'+row.student);
        await this.sync();
        this.shells.delete(row.student);
    }
    pending() {return [...this.rows.values()];}
    async sync() {
        const d=await fs.promises.open(this.dir,fs.constants.O_DIRECTORY|fs.constants.O_NOFOLLOW);
        try {await d.sync();} finally {await d.close();}
    }
    async begin(r,binding) {
        if(this.rows.size>=64 || this.rows.has(r.student)) throw new SandboxError('BUSY');
        const row=recordFor(r,binding);
        this.rows.set(r.student,row);
        const tmp=this.dir+'/.'+row.token;
        let renamed=false;
        try {
            const f=await fs.promises.open(tmp,'wx',0o600);
            try {await f.writeFile(JSON.stringify(row));await f.sync();} finally {await f.close();}
            await fs.promises.rename(tmp,this.dir+'/'+row.student);
            renamed=true;
            await this.sync();
            return row;
        } catch {
            if(!renamed) {
                this.rows.delete(r.student);
                await fs.promises.unlink(tmp).catch(()=>{});
            }
            throw new SandboxError('CLEANUP_FAILED');
        }
    }
    async end(row) {
        check(this.rows.get(row.student)===row);
        try {await fs.promises.unlink(this.dir+'/'+row.student);}
        catch(e) {if(e.code!=='ENOENT')throw e;}
        await this.sync();
        this.rows.delete(row.student);
    }
}

// Managers are singletons. Take the gate synchronously before any await
// involving launch. Already running non-file workers are paused separately.
class Gate {
    constructor(){this.active=new Map();}
    enter(student,exclusive) {
        const n=this.active.get(student)||0;
        if(n<0 || (exclusive && n)) throw new SandboxError('BUSY');
        this.active.set(student,exclusive?-1:n+1);
        let released=false;
        return ()=>{
            if(released)return;
            released=true;
            const count=this.active.get(student);
            if(count>1)this.active.set(student,count-1);
            else this.active.delete(student);
        };
    }
}

module.exports={Journal,Gate,writes};
