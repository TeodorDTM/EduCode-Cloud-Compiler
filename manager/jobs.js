'use strict';
const posix=require('node:path').posix;
const {MiB,SandboxError}=require('../shared/protocol');
const {WORKSPACE_ROOT,CLOUD_ROOT,validateProjectDirectory,validateProjectName,
    validateFolderName,validateFilePath}=require('../shared/paths');
const {account,fullId}=require('./sandboxPolicy');
const guest=require('./guest');

const schema={
    open:['expected'],remove:[],resume:['session'],init:['expected'],mkdirWorkspace:['path'],
    terminal:['path'],language:['path'],install:[],
    projectList:['path'],projectInspect:['path'],projectMkdir:['path','name'],
    projectCreate:['path','name','fileName','size'],
    read:['path'],inspect:['path'],snippet:['path'],binary:['path'],write:['path','size'],
    list:['path'],mkdir:['path'],delete:['path'],copy:['path','destination'],rename:['path','destination'],
    create:['path','size'],upload:['path','size'],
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
    if (fields.includes('path')) r.path=validateProjectDirectory(r.path);
    if (['read','write','inspect','binary','snippet'].includes(op)) r.path=validateFilePath(r.path);
    if (op==='init' || r.expected!==undefined) check(fullId(r.expected));
    if (op==='resume') check(uuid(r.session));
    if (op==='mkdirWorkspace') check(r.path===WORKSPACE_ROOT || r.path.startsWith(WORKSPACE_ROOT+'/'));
    if (fields.includes('size') && (op!=='build'||size!==undefined)) {
        const limit=op==='upload'?150:op==='build'?1:5;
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

function job(request) {
    try {validate(request);}
    catch (error) {throw error instanceof SandboxError ? error : new SandboxError('INVALID_REQUEST');}
    const {op,path,lang,name,fileName,destination,size,artifact}=request;
    const plan={size:size??0,output:32*MiB,ms:120000};
    function command(Cmd,WorkingDir,stdin=false,Tty=false,Env) {
        plan.spec={Cmd,WorkingDir,Env,AttachStdin:stdin,AttachStdout:true,AttachStderr:true,Tty};
        return plan;
    }
    function helper(script,params) {
        plan.prefix=Buffer.from(JSON.stringify(params)+'\n');
        return command(script===guest.SCRIPT ? ['timeout','60','python3','-c',script] :
            ['python3','-c',script],undefined,true);
    }
    const binary=artifact?'/tmp/educode-run-'+artifact:'';
    switch (op) {
    case 'open': case 'remove': case 'resume': return null;
    case 'init': case 'mkdirWorkspace':
        return command(['/usr/bin/mkdir','-p','--',...(op==='init'?[WORKSPACE_ROOT,CLOUD_ROOT]:[path])],'/');
    case 'projectList': case 'projectInspect': case 'projectCreate': case 'projectMkdir':
        return helper(guest.PROJECT_DIRECTORY_SCRIPT,{operation:op.slice(7).toLowerCase(),path,name,fileName,size});
    case 'binary': case 'read': case 'inspect': case 'write': case 'snippet':
        if (op==='binary') plan.output=201*MiB;
        return helper(guest.FILE_SCRIPT,{operation:op,filePath:path,size});
    case 'create': case 'list': case 'mkdir': case 'delete': case 'rename': case 'copy': case 'upload':
        return helper(guest.SCRIPT,{operation:op,path,destination,size});
    case 'language':
        Object.assign(plan,{input:64*MiB,output:128*MiB,ms:1800000});
        return command(['timeout','--kill-after=5s','1800','python3','-u','-c',guest.LANGUAGE_SUPERVISOR],path,true);
    case 'terminal':
        Object.assign(plan,{input:64*MiB,output:256*MiB,ms:12*60*60*1000});
        return command(['/bin/bash','-c','exec /bin/bash --rcfile <(printf "%s\\n" "$1") -i','educode',guest.bashrc],
            path,true,true,['TERM=xterm-256color','EDUCODE_START_DIR='+path]);
    case 'build':
        if (lang==='python') return command(['python3','-c',guest.script,path,...(size===undefined?[]:[String(size)])],
            posix.dirname(path),size!==undefined);
        return command(['/bin/bash','-c',
            `out="\${3:-}"; if [ -z "$out" ]; then out=$(mktemp /tmp/educode-build-XXXXXX) || exit; fi; trap 'if [ -z "$3" ] || [ "$built" != yes ]; then rm -f -- "$out"; fi' EXIT; "$2" "$1" -o "$out" -Wall && built=yes`,
            'educode',path,lang==='cpp'?'g++':'gcc',binary],posix.dirname(path));
    case 'run':
        Object.assign(plan,{input:8*MiB,output:5*MiB,ms:15*60*1000});
        return command(['/bin/bash','-c',lang==='python'?'exec python3 -u "$1"':`trap 'rm -f -- "$1"' EXIT; "$1"`,
            'educode',binary||path],posix.dirname(path),true);
    case 'install':
        plan.ms=300000;
        return command(['sudo','-n','/bin/sh','-c',
            'apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends clangd clang-format']);
    default: throw new SandboxError('UNKNOWN_OPERATION');
    }
}

module.exports={job,known};
