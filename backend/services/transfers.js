'use strict';
const express=require('express');
const {randomBytes,createHash}=require('node:crypto');
const {once}=require('node:events');
const {runtime,SandboxError}=require('./containerRuntime');
const {reply}=require('./capture');
const {target,attachment,sample,openDownload}=require('./downloads');
const {validVersion}=require('../../shared/paths');
const {current}=require('./operationScope');

const operations={
    start:['uploadStart','key','path','total','chunkSize','sha256','choice','baseVersion'],
    status:['uploadStatus','uploadId'],chunk:['uploadChunk','uploadId','index','sha256','data'],
    finish:['uploadFinish','uploadId','sha256','choice','baseVersion'],abort:['uploadAbort','uploadId'],
    sample:[null,'path'],ticket:[null,'path']
};
function check(ok){if(!ok)throw new SandboxError('INVALID_REQUEST');}
function session(user){
    check(validVersion(user.sessionId));
    return createHash('sha256').update('transfer-v1:'+user.sessionId).digest('hex');
}
async function upload(user,action,body){
    const job={...body,op:operations[action][0],scope:session(user)};
    let bytes;
    if(action==='chunk'){
        const {data}=job;
        delete job.data;
        check(typeof data==='string' && data.length>0 && data.length<=699052 && data.length%4===0);
        bytes=Buffer.from(data,'base64');
        check(bytes.length<=524288 && bytes.toString('base64')===data);
    }
    const result=await runtime.run(user.userId,job,bytes);
    if(!result.stream)return result; // Manager-owned status or replay receipt.
    return reply(result.stream,job.op);
}

const safeHeaders={
    'Content-Type':'application/octet-stream',
    'Content-Disposition':'attachment; filename="download"',
    'Content-Security-Policy':"sandbox; default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options':'nosniff',
    'Cross-Origin-Resource-Policy':'same-origin',
    'Cache-Control':'private, no-store, no-transform'
};
function router(failure,security,auth,uploadGuard){
    const api=express.Router({strict:true});
    const tickets=new Map(),active=new Set();
    security.events.on('revoke',owner=>{
        for(const [id,t] of tickets)if(t.owner===owner)tickets.delete(id);
    });
    security.events.on('session-revoke',sessionId=>{
        const key=session({sessionId});
        for(const [id,t] of tickets)if(t.scope===key)tickets.delete(id);
    });
    function expire(){
        for(const [id,t] of tickets)if(t.end<=Date.now())tickets.delete(id);
    }
    const sweep=setInterval(expire,60000);
    sweep.unref();
    function ticket(user,path){
        const scope=session(user),id=randomBytes(32).toString('hex');
        expire();
        const own=[...tickets].filter(([,t])=>t.owner===user.userId);
        if(own.length>=16)tickets.delete(own[0][0]);
        if(tickets.size>=1024)throw new SandboxError('BUSY');
        tickets.set(id,{path:target(path),owner:user.userId,scope,end:Date.now()+1800000});
        return {success:true,url:'/api/fs/transfers/download/'+id};
    }
    function deny(res,e){
        if(res.destroyed)return;
        if(res.headersSent)return res.destroy();
        for(const name of ['Content-Length','Content-Range','Content-Disposition','Content-Type','ETag','X-Content-SHA256'])
            res.removeHeader(name);
        if(!failure(res,e))res.status(400).json({success:false,error:'Transfer indisponibil.'});
    }
    api.post('/:action',async(req,res,next)=>{
        const {action}=req.params;
        if(!Object.hasOwn(operations,action))return res.sendStatus(404);
        if(req.headers['content-encoding'])return res.sendStatus(415);
        const timeout=setTimeout(()=>res.destroy(),120000);
        res.once('close',()=>clearTimeout(timeout));
        if(action==='start')return uploadGuard(req,res,next);
        if(['chunk','finish','abort'].includes(action)){
            const retry=await security.limit('part:'+req.user.userId,120,60000);
            if(retry)return res.set('Retry-After',String(retry)).status(429).json({success:false,code:'RATE_LIMIT'});
            return uploadGuard(req,res,next,true);
        }
        next();
    },(req,res,next)=>express.json({limit:req.params.action==='chunk'?'700kb':'16kb',inflate:false})(req,res,next),
    auth,async(req,res)=>{
        try{
            const {action}=req.params,{user,body}=req;
            // The body may have arrived long after apiGate authenticated its headers.
            const currentUser=await security.resolve(req,false);
            if(!currentUser || currentUser.sessionId!==user.sessionId || currentUser.userId!==user.userId)
                return res.status(401).json({success:false,error:'Autentificare necesară.'});
            check(body && typeof body==='object' && !Array.isArray(body) &&
                Object.keys(body).every(k=>k==='userId' || operations[action].slice(1).includes(k)));
            delete body.userId; // auth checked the optional stale-tab guard
            if(action==='ticket')return res.json(ticket(user,body.path));
            if(action==='sample')return res.json(await sample(user.userId,body.path));
            res.json(await upload(user,action,body));
        }catch(e){deny(res,e);}
    });
    api.get('/download/:id',async(req,res)=>{
        const {user}=req,owner=user.userId;
        const entry=tickets.get(req.params.id);
        if(!entry || entry.owner!==owner || entry.scope!==session(user) || entry.end<=Date.now() ||
            !security.validOrigin(req,true))return res.sendStatus(404);
        if(active.has(owner) || active.size>=12)return deny(res,new SandboxError('BUSY'));
        active.add(owner);
        const timer=setTimeout(()=>res.destroy(),120000);
        const {signal}=current();
        try{
            const d=await openDownload(owner,entry.path,req.headers.range,req.headers['if-range']);
            res.status(d.status).set({...safeHeaders,'Accept-Ranges':'bytes','Content-Length':String(d.length),
                'Content-Disposition':attachment(entry.path),ETag:d.etag,'X-Content-SHA256':d.sha256});
            if(d.status===206)res.set('Content-Range',`bytes ${d.start}-${d.start+d.length-1}/${d.size}`);
            if(d.status===416)res.set('Content-Range','bytes */'+d.size);
            for await(const block of d.body){
                if(signal.aborted)break;
                if(req.method!=='HEAD' && !res.write(block))await once(res,'drain',{signal});
            }
            res.end();
        }catch(e){deny(res,e);}
        finally {clearTimeout(timer);active.delete(owner);}
    });
    return api;
}
module.exports={router,upload,safeHeaders};
