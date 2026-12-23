'use strict';
// Run only as the web service account on the dedicated lab host.
const assert=require('node:assert/strict');
const service=require('../../backend/services/dockerService');
const {runtime,SandboxError}=require('../../backend/services/containerRuntime');
const diagnostics=require('node:diagnostics_channel').channel('educode.file-worker');
const [, ,action,id]=process.argv;
const home='/home/student/workspace';
const file=home+'/probe.py';
let step='input', detail=[];
function observe({stage,errno,linked}) {
    detail=[];
    if (linked && step==='create') console.log('INFO · create · renameat2 EINVAL · linkat');
    if (!['resolve','payload','target','pin','reopen','snapshot','open_temp','chmod','write',
        'fsync_file','verify_temp','renameat2','linkat','verify_target','replace','fsync_dir','version','cleanup'].includes(stage)) return;
    detail.push(stage);
    if (['EACCES','EPERM','ENOENT','EIO','EROFS','EISDIR','ENOTDIR','EBADF','EEXIST','ENOSPC',
        'EDQUOT','EINVAL','EXDEV','EOPNOTSUPP','ENOSYS','ELOOP','EMFILE','EFBIG'].includes(errno)) detail.push(errno);
}

async function exercise() {
    step='create';
    await service.createFileInContainer(id,home,'probe.py','print(0)');
    const source='print("ok-" + input())\n';
    step='version';
    const {version}=await service.readWorkspaceFile(id,file,'version');
    step='write';
    await service.writeWorkspaceFile(id,file,source,version);
    step='read';
    assert.equal(await service.readWorkspaceFile(id,file),source);
    console.log('PASS · creare, editare și citire Workspace');
    step='terminal';
    const terminal=await service.getContainerStream(id,'',home);
    try {
        step='resume';
        await runtime.reattach(id,terminal);
        step='terminal_io';
        await new Promise((resolve,reject)=>{
            let text='';
            terminal.on('data',data=>{
                text=(text+data.toString()).slice(-8192);
                if (text.includes('edu-42')) resolve();
            });
            terminal.on('error',reject);
            terminal.on('end',()=>reject(Error()));
            terminal.write("printf 'edu-%s\\n' 42\n");
        });
        console.log('PASS · terminal interactiv și revalidare');
    } finally {terminal.destroy();}
    step='run';
    let output='';
    await new Promise((resolve,reject)=>{
        const socket={emit(event,data) {
            if (event==='run-output' && data.type==='stdout') output+=data.text;
            if (event==='run-finished') {
                if (data?.exitCode===0 && output.trim()==='ok-42') resolve();
                else reject(Error());
            }
        }};
        service.runCodeInteractive(id,'',null,'python',socket,file)
            .then(stream=>stream?.write('42\n')).catch(reject);
    });
    console.log('PASS · Run Python cu intrare, ieșire și cod final');
}

async function main() {
    assert.ok(process.getuid()>0 && /^9[0-9]{30}$/.test(id));
    if (action==='start') {step='start';return service.createContainerForUser(id);}
    if (action==='remove') {step='remove';return service.removeContainerForUser(id);}
    assert.equal(action,'exercise');
    await exercise();
}
diagnostics.subscribe(observe);
main().catch(error=>{
    const code=error?.code==='DESTINATION' ? 'DESTINATION' :
        error instanceof SandboxError ? new SandboxError(error.code).code : 'FAILED';
    console.error(['FAIL',step,code,...detail].join(' · '));
    process.exitCode=1;
}).finally(()=>diagnostics.unsubscribe(observe));
