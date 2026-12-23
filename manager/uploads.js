'use strict';
const fs=require('node:fs');
const {randomBytes,createHash}=require('node:crypto');
const {SandboxError}=require('../shared/protocol');
const {validateFolderName,validVersion,metadataVersion}=require('../shared/paths');
const {fullId}=require('./sandboxPolicy');
const {job}=require('./jobs');

function check(ok,code='CLEANUP_FAILED'){if(!ok)throw new SandboxError(code);}
const count=u=>Math.ceil(u.total/u.chunkSize);
const choice=r=>({choice:r.choice||'new',baseVersion:r.baseVersion});
const matches=(u,r)=>u.choice===choice(r).choice && u.baseVersion===r.baseVersion;
const status=u=>({success:true,uploadId:u.uploadId,path:u.path,sha256:u.sha256,total:u.total,chunkSize:u.chunkSize,
    expires:u.expires,confirmed:u.hashes.flatMap((h,i)=>h?[i]:[]),result:u.result});
const file=u=>'upload-'+u.uploadId;
const startFields=({student,scope,key,path,total,chunkSize,sha256,initial})=>
    ({student,scope,key,path,total,chunkSize,sha256,...choice(initial),op:'uploadStart'});

// Only private records live here. Staged bytes never pass through host paths.
// The per-account file scheduler and publication gate serialize transitions.
class Uploads {
    constructor(journal,now=Date.now){
        this.journal=journal;
        this.now=now;
        this.rows=new Map();
        for(const name of journal.uploadFiles){
            const path=journal.dir+'/'+name,m=fs.lstatSync(path);
            check(m.isFile() && m.nlink===1 && m.size<=32768 && m.uid===process.getuid() && (m.mode&0o7777)===0o600);
            const u=JSON.parse(fs.readFileSync(path,'utf8'));
            check(name===file(u) && validVersion(u.uploadId) && fullId(u.binding) && /^[a-f0-9]{32}$/.test(u.token) &&
                Number.isSafeInteger(u.expires) && ['starting','active','committing','done'].includes(u.state));
            job(startFields(u));
            check(Array.isArray(u.hashes) && u.hashes.length===count(u) && u.hashes.every(h=>h===null||validVersion(h)));
            if(u.state==='done')check(validVersion(u.result.version) && validateFolderName(u.result.fileName) &&
                u.result.sha256===u.sha256 && u.result.size===u.total);
            this.rows.set(u.uploadId,u);
        }
    }
    async save(u){
        // Reserve capacity synchronously, including while fsync is pending.
        const old=this.rows.get(u.uploadId);
        if(!old)check(this.rows.size<256,'BUSY');
        this.rows.set(u.uploadId,u);
        const dir=this.journal.dir,tmp=dir+'/.'+randomBytes(16).toString('hex');
        let renamed=false;
        try {
            const bytes=Buffer.from(JSON.stringify(u));
            check(bytes.length<=32768);
            const f=await fs.promises.open(tmp,'wx',0o600);
            try {await f.writeFile(bytes);await f.sync();} finally {await f.close();}
            await fs.promises.rename(tmp,dir+'/'+file(u));
            renamed=true;
            await this.journal.sync();
        } catch(e) {
            if(!renamed){
                if(old)this.rows.set(u.uploadId,old);else this.rows.delete(u.uploadId);
                await fs.promises.unlink(tmp).catch(()=>{});
            }
            throw new SandboxError(['EDQUOT','ENOSPC'].includes(e.code)?'NO_SPACE':'CLEANUP_FAILED');
        }
    }
    async drop(u){
        check(this.rows.get(u.uploadId)===u);
        await fs.promises.unlink(this.journal.dir+'/'+file(u)).catch(e=>{if(e.code!=='ENOENT')throw e;});
        await this.journal.sync();
        this.rows.delete(u.uploadId);
    }
    owned(student){return [...this.rows.values()].filter(u=>u.student===student);}
    expired(){return [...this.rows.values()].filter(u=>u.state==='starting'||u.expires<=this.now());}
    // Called after file admission, before allocating a worker.
    lookup(r,limits,tier){
        if(r.op==='uploadStart'){
            const rows=this.owned(r.student);
            const prior=rows.find(u=>u.scope===r.scope && u.key===r.key);
            if(prior){
                check(prior.path===r.path && prior.total===r.total && prior.chunkSize===r.chunkSize &&
                    prior.sha256===r.sha256 && matches(prior.initial,r),'CHUNK_CONFLICT');
                check(prior.expires>this.now() && prior.state!=='starting','UPLOAD_GONE');
                check(prior.state!=='committing','UNCERTAIN');
                return {reply:status(prior)};
            }
            const live=rows.filter(u=>u.state!=='done');
            check(live.length<2 && live.reduce((n,u)=>n+u.total,r.total)<=2*limits.file,'BUSY');
            return {};
        }
        const u=this.rows.get(r.uploadId);
        check(u && u.student===r.student && u.scope===r.scope && u.expires>this.now() && u.state!=='starting','UPLOAD_GONE');
        if(r.op==='uploadAbort' && u.state!=='done')return {u};
        check(u.state!=='committing','UNCERTAIN');
        if(r.op==='uploadStatus')return {reply:status(u)};
        if(r.op==='uploadFinish'){
            check(r.sha256===u.sha256,'HASH_MISMATCH');
            check(u.hashes.every(Boolean),'INCOMPLETE');
            if(u.state==='done'){
                check(matches(u,r.choice?r:u.initial),'CHUNK_CONFLICT');
                return {reply:u.result};
            }
        } else {
            check(u.state==='active','UPLOAD_GONE');
            check(r.index<count(u) && r.size===Math.min(u.chunkSize,u.total-r.index*u.chunkSize),'INVALID_REQUEST');
            check(!u.hashes[r.index] || u.hashes[r.index]===r.sha256,'CHUNK_CONFLICT');
        }
        job(startFields(u),tier);
        check(u.total<=limits.file,'FILE_LIMIT');
        return {u};
    }
    async begin(r,u,binding,payload){
        if(!u){
            const initial=choice(r);
            u={...startFields({...r,initial}),initial,binding,uploadId:randomBytes(32).toString('hex'),
                token:randomBytes(16).toString('hex'),hashes:Array(count(r)).fill(null),
                state:'starting',expires:this.now()+3600000};
            await this.save(u);
        } else {
            check(this.rows.get(u.uploadId)===u && u.binding===binding && u.expires>this.now(),'UPLOAD_GONE');
            if(r.op==='uploadChunk'){
                check(createHash('sha256').update(payload).digest('hex')===r.sha256,'HASH_MISMATCH');
            } else if(r.op==='uploadFinish'){
                u={...u,...choice(r.choice?r:u.initial)};
            }
        }
        return u;
    }
    async complete(r,u,data,exit){
        check(data && typeof data.success==='boolean');
        if(!data.success){
            check(exit!==0);
            const safe=['EXISTS','CONFLICT','MISSING','NO_SPACE','UNSAFE','INTERRUPTED','HASH_MISMATCH','INVALID_NAME','BUSY','DESTINATION'];
            check(safe.includes(data.code),'UNCERTAIN');
            if(r.op==='uploadFinish')await this.save({...u,state:'active'});
            const version=validVersion(data.version)||metadataVersion(data.version)?data.version:undefined;
            return {success:false,code:data.code,version};
        }
        check(exit===0);
        if(r.op==='uploadAbort'){
            await this.drop(u);
            return {success:true};
        }
        if(r.op==='uploadFinish'){
            check(validVersion(data.version) && validateFolderName(data.fileName) && data.sha256===u.sha256 &&
                data.size===u.total,'UNCERTAIN');
            const result={success:true,version:data.version,fileName:data.fileName,sha256:u.sha256,size:u.total};
            await this.save({...u,state:'done',result,expires:this.now()+900000});
            // Map order follows initiation or directory enumeration after restart.
            // Keep this receipt and the three most recently completed predecessors.
            const previous=this.owned(u.student).filter(v=>v.state==='done' && v.uploadId!==u.uploadId)
                .sort((a,b)=>b.expires-a.expires);
            for(const old of previous.slice(3))await this.drop(old);
            return result;
        }
        const next={...u,state:'active',hashes:[...u.hashes]};
        if(r.op==='uploadChunk')next.hashes[r.index]=r.sha256;
        await this.save(next);
        return status(next);
    }
}
module.exports={Uploads};
