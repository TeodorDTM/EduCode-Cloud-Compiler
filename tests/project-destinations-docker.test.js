require('./legacy-docker.cjs');
// A disposable container only. No real user container or database is changed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Docker = require('dockerode');
const { accessFile } = require('../backend/services/workspaceFiles');
const { setupProjectInContainer, listProjectDestinations, createProjectFolder, getContainerStream, checkSyntaxInContainer, runCodeInteractive } = require('../backend/services/dockerService');

test('custom project folders list safely, create exclusively, preview, compile/run and start terminal in their selected directory', {timeout:60000}, async () => {
    const docker = new Docker();
    const userId = 'destination-test-'+Date.now();
    const container = await docker.createContainer({Image:'eccc-student-env',name:'eccc-user-'+userId,Cmd:['sleep','90'],NetworkDisabled:true});
    try {
        await container.start();
        const setup = await container.exec({Cmd:['python3','-c',`
from pathlib import Path
workspace=Path('/home/student/workspace')
workspace.mkdir(exist_ok=True)
cloud=Path('/home/student/cloud')
cloud.mkdir(exist_ok=True)
(workspace/'Class').mkdir()
(cloud/'Lecții ";$(touch INJECTED)').mkdir()
(cloud/'outside').symlink_to('/tmp',target_is_directory=True)
(cloud/'inside').symlink_to(workspace/'Class',target_is_directory=True)
(cloud/'Existing').mkdir()
(cloud/'Existing'/'main.py').write_text('precious source')
(cloud/'plain.txt').write_text('plain file')
`],AttachStdout:true,AttachStderr:true});
        const stream=await setup.start({detach:false});let setupOutput='';
        const sink={write(data){setupOutput+=data.toString();}};container.modem.demuxStream(stream,sink,sink);
        await new Promise(resolve=>stream.on('end',resolve));
        assert.equal((await setup.inspect()).ExitCode,0,setupOutput);
        const rootFolders=await listProjectDestinations(userId,'/');
        assert.ok(rootFolders.directories.some(folder=>folder.name==='home'));
        assert.equal(rootFolders.writable,false);
        await assert.rejects(createProjectFolder(userId,'/','NoPermission'));
        const outer=await createProjectFolder(userId,'/tmp','Lecții noi');
        assert.equal(outer.path,'/tmp/Lecții noi');
        await assert.rejects(createProjectFolder(userId,'/tmp','Lecții noi'),error=>error.code==='EXISTS');
        const outside=await setupProjectInContainer(userId,'Outside','python',outer.path);
        await accessFile(container,outside.filePath,'write','print("outside project")');
        assert.equal(await accessFile(container,outside.filePath,'read'),'print("outside project")');
        assert.match(await accessFile(container,outside.filePath,'snippet'),/outside project/);
        assert.equal(await checkSyntaxInContainer(userId,'Outside',null,'python',outside.filePath),'');
        assert.match(await accessFile(container,'/etc/passwd','read'),/student/);
        await assert.rejects(accessFile(container,'/etc/passwd','write','must not overwrite'));
        const cloud='/home/student/cloud';
        const folders=await listProjectDestinations(userId,cloud);
        assert.deepEqual(folders.directories.map(entry=>entry.name),['Existing','Lecții ";$(touch INJECTED)']);
        for(const destination of [cloud+'/outside',cloud+'/inside',cloud+'/missing',cloud+'/plain.txt']) {
            await assert.rejects(listProjectDestinations(userId,destination));
            await assert.rejects(setupProjectInContainer(userId,'Blocked','python',destination));
        }
        await assert.rejects(setupProjectInContainer(userId,'Existing','python',cloud),error=>error.code==='EXISTS');
        assert.equal(await accessFile(container,cloud+'/Existing/main.py','read'),'precious source');
        const rootProject=await setupProjectInContainer(userId,'Default','python');
        assert.equal(rootProject.path,'/home/student/workspace/Default');
        const customDestination=cloud+'/Lecții ";$(touch INJECTED)';
        for(const lang of ['python','c','cpp']) {
            const project=await setupProjectInContainer(userId,'Project_'+lang,lang,customDestination);
            assert.equal(project.path,customDestination+'/Project_'+lang);
            assert.match(await accessFile(container,project.filePath,'snippet'),/Hello from EduCode/);
            assert.equal(await checkSyntaxInContainer(userId,'Project_'+lang,null,lang,project.filePath),'');
            let output=''; let finished;
            const done=new Promise(resolve=>finished=resolve);
            await runCodeInteractive(userId,'Project_'+lang,null,lang,{emit(event,data){if(event==='run-output')output+=data.text;if(event==='run-finished')finished();}},project.filePath);
            await done;
            assert.match(output,/Hello from EduCode!/);
        }
        const shell=await getContainerStream(userId,'Project_python',customDestination+'/Project_python');
        let shellOutput='';shell.on('data',data=>{shellOutput+=data.toString();});
        try {
            shell.write('pwd\n');
            const deadline=Date.now()+5000;
            while(!shellOutput.includes(customDestination+'/Project_python') && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,50));
            assert.ok(shellOutput.includes(customDestination+'/Project_python'),shellOutput);
        } finally {shell.end();shell.destroy();}
        await assert.rejects(getContainerStream(userId,'Blocked',cloud+'/outside'));
    } finally {await container.remove({force:true});}
});
