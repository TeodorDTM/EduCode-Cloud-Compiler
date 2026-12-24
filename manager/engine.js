'use strict';
// Only used by the privileged manager. No ambient contexts, auth, proxy,
// redirects, option bags on the wire or caller-supplied Engine routes.
const http = require('node:http');
const {fullId} = require('./sandboxPolicy');

function request(method,path,signal,body,upgrade=false) {
    return new Promise((resolve,reject)=>{
        const headers = body ? {'Content-Type':'application/json'} : {};
        if (upgrade) Object.assign(headers,{Connection:'Upgrade',Upgrade:'tcp'});
        const req=http.request({socketPath:'/run/docker.sock',agent:false,method,
            path:'/v1.44'+path,signal,headers});
        req.on('error',reject);
        req.on('upgrade',(res,socket,head)=>{
            if (!upgrade || res.statusCode!==101 || signal.aborted) {
                socket.destroy();
                return reject(Error('Unexpected upgrade'));
            }
            if (head.length) socket.unshift(head);
            resolve(socket);
        });
        req.on('response',res=>{
            const expected=method==='GET'||path.includes('/resize?')?200:body?201:204;
            if (upgrade || res.statusCode!==expected) {
                res.destroy();
                return reject(Object.assign(Error('Engine refused'),{statusCode:res.statusCode}));
            }
            let size=0;
            const chunks=[];
            res.on('error',reject);
            res.on('data',chunk=>{
                size+=chunk.length;
                if (size>2*1024**2) return res.destroy(Error('Oversized inspect'));
                chunks.push(chunk);
            });
            res.on('end',()=>{
                try {resolve(size ? JSON.parse(Buffer.concat(chunks)) : null);}
                catch {reject(Error('Invalid inspect'));}
            });
        });
        req.end(body ? JSON.stringify(body) : undefined);
    });
}

function pinned(id) {
    if (!fullId(id)) throw Error('Invalid binding');
    return id;
}

function getNetwork(id) {
    return {inspect:({abortSignal})=>request('GET','/networks/'+pinned(id),abortSignal)};
}

function getContainer(id) {
    const name=typeof id==='string' && /^edu_[1-9]\d{0,31}$/.test(id);
    const base='/containers/'+(name?id:pinned(id));
    const inspect=({abortSignal})=>request('GET',base+'/json',abortSignal);
    if (name) return {inspect}; // emergency lookup only
    return {
        inspect,
        start:({abortSignal})=>request('POST',base+'/start',abortSignal),
        pause:({abortSignal})=>request('POST',base+'/pause',abortSignal),
        unpause:({abortSignal})=>request('POST',base+'/unpause',abortSignal),
        stop:({abortSignal})=>request('POST',base+'/stop?t=0',abortSignal),
        terminate:({abortSignal})=>request('POST',base+'/stop?t=1',abortSignal),
        kill:({abortSignal})=>request('POST',base+'/kill?signal=KILL',abortSignal),
        remove:({abortSignal})=>request('DELETE',base+'?force=1&v=1',abortSignal),
        async exec({abortSignal,User,Cmd,WorkingDir,Env,AttachStdin,AttachStdout,AttachStderr,Tty=false}) {
            if (User!=='student') throw Error('Invalid user');
            const result=await request('POST',base+'/exec',abortSignal,{
                User,Cmd,WorkingDir,Env,AttachStdin,AttachStdout,AttachStderr,Tty,Privileged:false
            });
            const id=pinned(result.Id);
            return {
                id,
                resize(cols,rows,abortSignal) {
                    if(!Tty || !Number.isInteger(cols) || cols<2 || cols>500 ||
                        !Number.isInteger(rows) || rows<1 || rows>250)throw Error('Invalid size');
                    return request('POST','/exec/'+id+'/resize?h='+rows+'&w='+cols,abortSignal);
                },
                inspect:({abortSignal})=>request('GET','/exec/'+id+'/json',abortSignal),
                start:({abortSignal})=>request('POST','/exec/'+id+'/start',abortSignal,{Detach:false,Tty},true)
            };
        }
    };
}

async function createWorker(spec,abortSignal) {
    const id=spec.Labels['educode.job'];
    if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid job');
    const data=await request('POST','/containers/create?name=edu-job-'+id,abortSignal,spec);
    return pinned(data.Id);
}
function listWorkers(abortSignal) {
    const filters=encodeURIComponent(JSON.stringify({label:['educode.worker=v1']}));
    return request('GET','/containers/json?all=1&filters='+filters,abortSignal);
}
module.exports={getContainer,getNetwork,createWorker,listWorkers};
