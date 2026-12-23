'use strict';
const {posix}=require('node:path');
const {createHash}=require('node:crypto');
const {runtime,SandboxError}=require('./containerRuntime');
const {reply}=require('./capture');
const {validVersion,validateFilePath,validateFolderName}=require('../../shared/paths');
const {MiB}=require('../../shared/protocol');
function check(value){if(!value)throw new SandboxError('PARTIAL');}
function target(path){
    try{
        if(validateFilePath(path)!==path || !path.startsWith('/home/student/') || Buffer.byteLength(path)>4095)throw Error();
        path.slice(1).split('/').forEach(validateFolderName);
        return path;
    } catch {throw new SandboxError('INVALID_REQUEST');}
}
function attachment(path){
    const name=encodeURIComponent(posix.basename(target(path))).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
    return 'attachment; filename="download"; filename*=UTF-8\'\''+name;
}

async function sample(owner,path,client=runtime){
    const {stream}=await client.run(owner,{op:'sample',path:target(path)});
    const {kind,size,text}=await reply(stream,'sample');
    check(Number.isSafeInteger(size) && size>=0 && typeof text==='string');
    const n=Math.min(4096,size);
    if(size===0)check(kind==='empty' && !text);
    else if(size>5*MiB)check(kind==='metadata' && !text);
    else if(kind==='hex')check(text.length===3*n-1 && /^[0-9a-f]{2}( [0-9a-f]{2})*$/.test(text));
    else check(kind==='text' && Buffer.byteLength(text)<=n);
    return {success:true,kind,size,text,truncated:size>n};
}

function parseRange(value){
    if(value===undefined)return;
    const match=value.match(/^bytes=(\d{0,15})-(\d{0,15})$/i);
    // A zero length suffix is always unsatisfiable, even on an empty file.
    if(!match || !(match[1]||match[2]))return [null,0];
    return match.slice(1).map(s=>s===''?null:Number(s));
}
function verify(header,range,validator){
    const {version,sha256,size,start,length,status}=header;
    if(header.success===false && ['UNSAFE','BUSY','DESTINATION','FILE_LIMIT'].includes(header.code))
        throw new SandboxError(header.code);
    check(header.success===true && validVersion(version) && validVersion(sha256) &&
        Number.isSafeInteger(size) && size>=0 && size<=16*MiB);
    if(range && (validator===undefined || validator===version)){
        const [lo,hi]=range;
        const from=lo??Math.max(0,size-hi);
        const until=hi===null || lo===null?size:Math.min(size,hi+1);
        if(from>=until)check(status===416 && length===0 && start===0);
        else check(status===206 && start===from && length===until-from);
    }else check(status===200 && start===0 && length===size);
}

// Consume only one bounded JSON line. Leave even a coalesced first data
// block on the same iterator. Never turn a truncated stream into HTTP success.
async function openDownload(owner,path,rangeHeader,ifRange,client=runtime){
    const range=parseRange(rangeHeader);
    const validator=ifRange===undefined?undefined:ifRange.match(/^"([a-f0-9]{64})"$/)?.[1]??false;
    const {stream,inspect}=await client.run(owner,{op:'download',path:target(path),range,ifRange:validator});
    const chunks=stream[Symbol.asyncIterator]();
    try{
        let prefix=Buffer.alloc(0),tail;
        while(!tail){
            const {value,done}=await chunks.next();
            check(!done);
            const lf=value.indexOf(10);
            check(prefix.length+(lf<0?value.length:lf)<=1024);
            prefix=Buffer.concat([prefix,lf<0?value:value.subarray(0,lf)]);
            if(lf>=0)tail=value.subarray(lf+1);
        }
        const header=JSON.parse(prefix);
        verify(header,range,validator);
        const {status,size,version,start,length,sha256}=header;
        async function* body(){
            let left=length,last;
            const checksum=length===size?createHash('sha256'):null;
            try {
                for(let block=tail;block!==undefined;block=(await chunks.next()).value){
                    check(block.length<=left);
                    left-=block.length;
                    checksum?.update(block);
                    for(let i=0;i<block.length;i+=65536){
                        if(last)yield last;
                        last=block.subarray(i,i+65536);
                    }
                }
                check(left===0 && (await inspect()).ExitCode===0);
                if(checksum && checksum.digest('hex')!==sha256)throw new SandboxError('HASH_MISMATCH');
                if(last)yield last;
            } finally {stream.destroy();}
        }
        return {status,size,etag:'"'+version+'"',start,length,sha256,body:body()};
    }catch(error){stream.destroy();throw error;}
}
module.exports={target,attachment,sample,openDownload};
