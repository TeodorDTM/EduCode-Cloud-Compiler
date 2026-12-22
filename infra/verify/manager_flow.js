'use strict';
// Run only as the web service account on the dedicated lab host.
const assert=require('node:assert/strict');
const service=require('../../backend/services/dockerService');
const {runtime}=require('../../backend/services/containerRuntime');
const [, ,action,id]=process.argv;
const home='/home/student/workspace';
const file=home+'/probe.py';

async function exercise() {
    await service.createFileInContainer(id,home,'probe.py','print(0)');
    const source='print("ok-" + input())\n';
    await service.writeWorkspaceFile(id,file,source,(await service.readWorkspaceFile(id,file,'version')).version);
    assert.equal(await service.readWorkspaceFile(id,file),source);
    console.log('PASS · creare, editare și citire Workspace');
    const terminal=await service.getContainerStream(id,'',home);
    try {
        await runtime.reattach(id,terminal);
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
    if (action==='start') return service.createContainerForUser(id);
    if (action==='remove') return service.removeContainerForUser(id);
    assert.equal(action,'exercise');
    await exercise();
}
main().catch(()=>{console.error('FAIL · operația de laborator prin manager');process.exitCode=1;});
