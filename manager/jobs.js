'use strict';
const posix=require('node:path').posix;
const {MiB,SandboxError}=require('../shared/protocol');
const {WORKSPACE_ROOT,CLOUD_ROOT,validateProjectDirectory,validateProjectName,
    validVersion,validateFolderName,validateFilePath}=require('../shared/paths');
const {account,fullId}=require('./sandboxPolicy');
const {policy}=require('./limits');
const guest=require('./guest');

const lifecycle=require('../shared/lifecycle');
const schema={
    ...Object.fromEntries(lifecycle.map(action=>[action,[]])),
    reserve:['kind'],begin:['id','kind','after','path','lang'],follow:['id','kind','after','path'],
    stopRun:['id'],forgetSessions:[],
    open:['expected'],remove:[],resume:['session'],init:['expected'],mkdirWorkspace:['path'],
    terminal:['path'],language:['path'],install:[],
    projectList:['path'],projectInspect:['path'],projectMkdir:['path','name'],
    projectCreate:['path','name','fileName','size'],
    read:['path'],inspect:['path'],snippet:['path'],binary:['path'],version:['path'],write:['path','size','baseVersion'],
    list:['path'],mkdir:['path'],delete:['path'],copy:['path','destination'],rename:['path','destination'],
    sample:['path'],download:['path','range','ifRange'],
    uploadStart:['path','scope','key','total','chunkSize','sha256','choice','baseVersion'],
    uploadChunk:['scope','uploadId','index','size','sha256'],
    uploadStatus:['scope','uploadId'],uploadAbort:['scope','uploadId'],
    uploadFinish:['scope','uploadId','sha256','choice','baseVersion'],
    create:['path','size'],upload:['path','size','choice','baseVersion'],
    build:['path','lang','size','artifact'],run:['path','lang','artifact']
};
const known=op=>typeof op==='string' && Object.hasOwn(schema,op);
const uuid=value=>typeof value==='string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
const protectedPaths=new Set(['/','/home','/home/student',WORKSPACE_ROOT,CLOUD_ROOT,'/tmp']);
function check(ok) {
    if (!ok) throw new SandboxError('INVALID_REQUEST');
}

function validate(r) {
    check(r && typeof r==='object' && !Array.isArray(r) && typeof r.student==='string' && account(r.student));
    const {op,size,lang,artifact}=r;
    if (!known(op)) throw new SandboxError('UNKNOWN_OPERATION');
    const fields=schema[op];
    check(Object.keys(r).every(k=>k==='student'||k==='op'||fields.includes(k)));
    if(fields.includes('id'))check(validVersion(r.id));
    if(fields.includes('kind'))check(['run','terminal'].includes(r.kind));
    if(op==='begin'||op==='follow'){
        check(Number.isSafeInteger(r.after) && r.after>=0 && r.after<=30000000);
        if(r.kind==='terminal')check(r.lang===undefined && validateProjectDirectory(r.path)===r.path);
        else if(op==='begin')check(validateFilePath(r.path)===r.path && r.path.startsWith('/home/student/') &&
            ['python','c','cpp'].includes(lang) && posix.extname(r.path)==={python:'.py',c:'.c',cpp:'.cpp'}[lang]);
        else check(r.path===undefined);
        return;
    }
    if (op==='download'){
        if(r.range!==undefined)check(Array.isArray(r.range) && r.range.length===2 &&
            r.range.some(v=>v!==null) && r.range.every(v=>v===null||Number.isSafeInteger(v) && v>=0));
        check(r.ifRange===undefined || r.ifRange===false || validVersion(r.ifRange));
    }
    if (op==='write') check(validVersion(r.baseVersion));
    if (fields.includes('scope')) {
        check(validVersion(r.scope));
        if(fields.includes('uploadId'))check(validVersion(r.uploadId));
        if(fields.includes('sha256'))check(validVersion(r.sha256));
        if(op==='uploadStart'){
            check(validVersion(r.key) && [65536,131072,262144,524288].includes(r.chunkSize));
            check(Number.isSafeInteger(r.total) && r.total>=0 && r.total<=16*MiB);
            check(validateFilePath(r.path)===r.path && r.path.startsWith('/home/student/') &&
                !protectedPaths.has(r.path) && !r.path.includes('..'));
        }
        if(op==='uploadChunk')check(Number.isSafeInteger(r.index) && r.index>=0 && r.index<256 &&
            size>0 && size<=524288);
    }
    if (['upload','uploadStart','uploadFinish'].includes(op)) {
        check(r.choice===undefined || ['new','keep','replace'].includes(r.choice));
        check(r.choice==='replace'?validVersion(r.baseVersion):r.baseVersion===undefined);
    }
    if (['sample','download','read','write','version','inspect','binary','snippet','create','upload','copy','rename','delete'].includes(op))
        r.path=validateFilePath(r.path);
    else if (fields.includes('path')) r.path=validateProjectDirectory(r.path);
    if (op==='init' || r.expected!==undefined) check(fullId(r.expected));
    if (op==='resume') check(uuid(r.session));
    if (op==='mkdirWorkspace') check(r.path===WORKSPACE_ROOT || r.path.startsWith(WORKSPACE_ROOT+'/'));
    if (fields.includes('size') && (op!=='build'||size!==undefined)) {
        const limit=op==='upload'?16:op==='build'?1:5;
        check(Number.isSafeInteger(size) && size>=0 && size<=limit*MiB);
    }
    if (['create','delete','upload','copy','rename'].includes(op)) check(!protectedPaths.has(r.path));
    if (fields.includes('destination')) {
        r.destination=validateFilePath(r.destination);
        check(r.destination!==r.path && !r.destination.startsWith(r.path+'/'));
    }
    if (op==='projectMkdir') validateFolderName(r.name);
    if (op==='projectCreate') {
        validateProjectName(r.name);
        check(['main.py','main.c','main.cpp'].includes(r.fileName));
    }
    if (op==='run' || op==='build') {
        check(['python','cpp','c'].includes(lang) && posix.extname(r.path)==={python:'.py',cpp:'.cpp',c:'.c'}[lang]);
        if (lang==='python') check(artifact===undefined);
        else check(size===undefined && (op==='build' && artifact===undefined || uuid(artifact)));
    }
}

function validateFolderNameChecked(part) {
    try {validateFolderName(part);} catch {throw new SandboxError('INVALID_REQUEST');}
}

function job(request,tier='pro',artifactSize=0) {
    try {validate(request);}
    catch (error) {throw error instanceof SandboxError ? error : new SandboxError('INVALID_REQUEST');}
    const {op,path,lang,name,fileName,destination,size,artifact}=request;
    if (lifecycle.includes(op) || ['open','remove','resume','begin','follow','reserve','stopRun','forgetSessions'].includes(op)) return null;
    const limits=policy(op,tier);
    if (size>limits.file || request.total>limits.file) throw new SandboxError('FILE_LIMIT');
    for (const value of [path,destination,name && posix.join(path,name,fileName||'')]) {
        if (value && (Buffer.byteLength(value)>4095 || value.split('/').length-1>limits.depth ||
            value.split('/').some(part=>Buffer.byteLength(part)>limits.name))) throw new SandboxError('PATH_LIMIT');
    }
    if (limits.kind==='file') for (const value of [path,destination]) {
        if (value) for(const part of value.split('/').filter(Boolean)) validateFolderNameChecked(part);
    }
    if(['sample','download'].includes(op))check(path.startsWith('/home/student/'));
    const plan={size:size??0,limits,output:limits.output,ms:limits.ms};
    function command(Cmd,WorkingDir,stdin=false,Tty=false,Env) {
        if (['file','build','run','language'].includes(limits.kind)) {
            const index=Cmd.indexOf('-c')+1;
            const caps=[limits.cpu,limits.file,limits.pids,1024,0];
            // Set both hard and soft limits before opening any student path.
            Cmd[index]=`import resource
for key, value in zip(('CPU','FSIZE','NPROC','NOFILE','CORE'), ${JSON.stringify(caps)}):
    kind = getattr(resource, 'RLIMIT_' + key)
    resource.setrlimit(kind, (value, value))
    if resource.getrlimit(kind) != (value, value): raise SystemExit(74)
`+Cmd[index];
        }
        plan.spec={Cmd,WorkingDir,Env,AttachStdin:stdin,AttachStdout:true,AttachStderr:true,Tty};
        return plan;
    }
    switch (op) {
    case 'init': case 'mkdirWorkspace':
        return command(['python3','-ISB','-c',guest.SCRIPT,
            JSON.stringify({operation:op,path:path||WORKSPACE_ROOT,limits})],'/');
    case 'projectList': case 'projectInspect': case 'projectCreate': case 'projectMkdir':
    case 'uploadStart': case 'uploadChunk': case 'uploadFinish': case 'uploadAbort': case 'uploadStatus':
    case 'sample': case 'download':
    case 'binary': case 'version': case 'read': case 'inspect': case 'write': case 'snippet':
    case 'create': case 'list': case 'mkdir': case 'delete': case 'rename': case 'copy': case 'upload':
        plan.prefix=Buffer.from(JSON.stringify({operation:op,path,destination,name,fileName,size,limits,choice:request.choice,baseVersion:request.baseVersion,home:'/home/student',
            range:request.range,ifRange:request.ifRange,
            filePath:['download','sample','binary','read','version','inspect','write','snippet'].includes(op)?path:undefined})+'\n');
        return command(['python3','-ISB','-c',guest.SCRIPT],'/',true);
    case 'language':
        Object.assign(plan,{input:64*MiB,output:128*MiB,ms:1800000});
        return command(['timeout','--kill-after=5s','1800','python3','-ISB','-u','-c',guest.LANGUAGE_SUPERVISOR],path,true);
    case 'terminal':
        Object.assign(plan,{input:64*MiB,output:256*MiB,ms:12*60*60*1000});
        return command(['/bin/bash','-c','exec /bin/bash --rcfile <(printf "%s\\n" "$1") -i','educode',guest.bashrc],
            path,true,true,['TERM=xterm-256color','EDUCODE_START_DIR='+path]);
    case 'run': case 'build': {
        const run=op==='run';
        if (run) plan.input=8*MiB;
        const mode=run?'run':artifact?'artifact':'build';
        return command(['/usr/bin/python3',run && lang==='python'?'-IB':'-ISB','-u','-c',guest.script,mode,path,lang,
            run && artifact?String(artifactSize):size===undefined?'':String(size)],posix.dirname(path),run||size!==undefined);
    }
    case 'install':
        plan.ms=300000;
        return command(['sudo','-n','/bin/sh','-c',
            'apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends clangd clang-format']);
    default: throw new SandboxError('UNKNOWN_OPERATION');
    }
}

module.exports={job,known};
