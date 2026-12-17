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
            const expected=method==='GET'?200:body?201:204;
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
        stop:({abortSignal})=>request('POST',base+'/stop?t=0',abortSignal),
        async exec({abortSignal,User,Cmd,WorkingDir,Env,AttachStdin,AttachStdout,AttachStderr,Tty=false}) {
            if (User!=='student') throw Error('Invalid user');
            const result=await request('POST',base+'/exec',abortSignal,{
                User,Cmd,WorkingDir,Env,AttachStdin,AttachStdout,AttachStderr,Tty,Privileged:false
            });
            const id=pinned(result.Id);
            return {
                id,
                inspect:({abortSignal})=>request('GET','/exec/'+id+'/json',abortSignal),
                start:({abortSignal})=>request('POST','/exec/'+id+'/start',abortSignal,{Detach:false,Tty},true)
            };
        }
    };
}

module.exports={getContainer,getNetwork};
