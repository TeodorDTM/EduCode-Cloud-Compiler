'use strict';
// Exercise both sides of the actual framed protocol. Only Docker, the host
// proof and its worker transport are replaced. Each exec uses a fresh helper.
const fs=require('node:fs');
const {Duplex,PassThrough}=require('node:stream');
const {spawnSync}=require('node:child_process');
const {createManager}=require('../manager/server');
const {Journal}=require('../manager/publication');
const {createClient}=require('../backend/services/containerRuntime');
const {createHash}=require('node:crypto');
const hash=data=>createHash('sha256').update(data).digest('hex');
const path='/home/student/workspace/data.bin';
const key='a'.repeat(64),part=65536;
const start=(bytes,extra={})=>({op:'uploadStart',path,total:bytes.length,chunkSize:part,sha256:hash(bytes),key,...extra});
const chunk=(uploadId,index,bytes)=>({op:'uploadChunk',uploadId,index,sha256:hash(bytes)});
const end=(uploadId,bytes,options={})=>({op:'uploadFinish',uploadId,sha256:hash(bytes),...options});
function setup(t) {
    const dir=fs.mkdtempSync('/tmp/edu-transfers-'),home=dir+'/student',privateDir=dir+'/private';
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    fs.mkdirSync(privateDir,{mode:0o700});
    fs.mkdirSync(home+'/workspace',{recursive:true});
    const peer={uid:125,gid:126,pid:44};
    const f={home,local:home+'/workspace/data.bin',audit:[],inputs:[],inject:'',tier:'free',now:Date.now()};
    const binding='b'.repeat(64);
    const runtime={workers:{blocked:false},tier:async()=>f.tier,recoverable:async()=>true,
        remove:async()=>true,run:async(student,spec,opts,expected)=>{
            if(expected && expected!==binding)throw Error();
            let input=Buffer.alloc(0),code,locked=false;
            const stream=new Duplex({read(){},write(data,enc,done){
                input=Buffer.concat([input,data]);
                const n=input.indexOf(10);
                if(n<0)return done();
                const req=JSON.parse(input.subarray(0,n));
                if(input.length-n-1<(req.size||0))return done();
                f.inputs.push({...req,locked});
                const prefix=Buffer.from(JSON.stringify(req).replaceAll('/home/student',home)+'\n');
                const args=spec.Cmd.slice(1);
                const i=args.indexOf('-c')+1;
                args[i]=args[i].replace('try:\n    result = perform()',f.inject+'\ntry:\n    result = perform()');
                const p=spawnSync(spec.Cmd[0],args,{input:Buffer.concat([prefix,input.subarray(n+1)]),
                    timeout:5000,maxBuffer:18*1024**2});
                if(p.stderr?.length)return done(Error(p.stderr.toString()));
                code=p.status;
                for(let j=0;j<p.stdout.length;j+=32768){
                    const buf=p.stdout.subarray(j,j+32768),header=Buffer.alloc(8);
                    header[0]=1;header.writeUInt32BE(buf.length,4);
                    stream.push(Buffer.concat([header,buf]));
                }
                stream.push(null);stream.end();done();
            }});
            return {stream,binding,freeze:async()=>{locked=true;return async()=>{locked=false;};},
                inspect:async()=>({ExitCode:code}),cleanup:async()=>{}};
        }};
    f.restart=()=>{
        f.server=createManager({journal:new Journal(privateDir),runtime,identity:peer,credentials:()=>peer,
            audit:r=>f.audit.push(r),now:()=>f.now});
        f.client=createClient(()=>{
            const a=new PassThrough(),b=new PassThrough();
            const client=Duplex.from({readable:b,writable:a}),server=Duplex.from({readable:a,writable:b});
            for(const s of [client,server])s.on('error',()=>{});
            f.server(server);
            return client;
        },5000);
    };
    f.restart();
    f.call=async(job,body,student=1,scope='c'.repeat(64))=>{
        const result=await f.client.run(student,{scope,...job},body);
        if(!result.stream)return result;
        const blocks=[];
        for await(const b of result.stream)blocks.push(b);
        return JSON.parse(Buffer.concat(blocks));
    };
    return f;
}
module.exports={setup,hash,start,chunk,end,path,part};
