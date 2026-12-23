'use strict';
const {SandboxError,runtime}=require('./containerRuntime');
const {validVersion,metadataVersion}=require('../../shared/paths');
const {MiB}=require('../../shared/protocol');
const diagnostics=require('node:diagnostics_channel').channel('educode.file-worker');

// Aggregate into fixed blocks, even when each frame contains only one byte.
function capture(stream,limit,diagnostics=false) {
    return new Promise((resolve,reject)=>{
        let length=0;
        const blocks=[];
        const sink={write(chunk) {
            if (stream.destroyed) return;
            if (length+chunk.length>limit) return stream.destroy(new SandboxError('OUTPUT_LIMIT'));
            for (let i=0;i<chunk.length;) {
                const offset=length%65536;
                if (!offset) blocks.push(Buffer.allocUnsafe(65536));
                const n=chunk.copy(blocks.at(-1),offset,i);
                i+=n;
                length+=n;
            }
        }};
        stream.once('error',reject);
        stream.once('end',()=>{
            stream.destroy();
            resolve(Buffer.concat(blocks,length).toString('utf8'));
        });
        runtime.demux(stream,sink,diagnostics?sink:{write(){}});
    });
}

async function reply(stream,op) {
    const limit={inspect:31,read:31,binary:22,projectList:8,list:2}[op]||1;
    const text=await capture(stream,limit*MiB);
    let data;
    try {data=JSON.parse(text);} catch {throw new SandboxError('PARTIAL');}
    // Local lab client only. Never include a path, guest text or the reply in an HTTP error.
    if (diagnostics.hasSubscribers) diagnostics.publish({stage:data?.stage,errno:data?.errno,
        linked:data?.success===true && data.publication==='linkat'});
    if (data?.success!==true) {
        if (['HASH_MISMATCH','BUSY','EXISTS','CONFLICT','MISSING','NO_SPACE','INTERRUPTED','UNCERTAIN','INVALID_NAME','UNSAFE','BASE_REQUIRED'].includes(data?.code)) {
            const error=new SandboxError(data.code);
            if (['EXISTS','CONFLICT'].includes(data.code) && (validVersion(data.version) || metadataVersion(data.version)))
                error.version=data.version;
            if (data.partial===true) error.partial=true;
            throw error;
        }
        if (data?.partial) throw new SandboxError('PARTIAL');
        throw Object.assign(Error('Fișierul sau folderul nu este disponibil.'),{code:'DESTINATION'});
    }
    return data;
}
module.exports={capture,reply};
