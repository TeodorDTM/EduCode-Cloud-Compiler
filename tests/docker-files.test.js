require('./legacy-docker.cjs');
// Uses a disposable container only. No existing user container or database is touched.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const Docker = require('dockerode');
const {accessFile} = require('../backend/services/workspaceFiles');
const {runCodeInteractive, checkSyntaxInContainer, readFileFromContainer, saveFileInContainer, uploadFileToContainer, getContainerStream} = require('../backend/services/dockerService');
test('Linux full-file I/O preserves Unicode, trailing whitespace and empty files; rejects symlinks', async () => {
    const docker = new Docker();
    const userId = 'regression-' + Date.now();
    const container = await docker.createContainer({Image:'eccc-student-env', name:'eccc-user-'+userId, Cmd:['sleep','120'], NetworkDisabled:true});
    try {
        await container.start();
        const setup = await container.exec({Cmd:['python3','-c', `import os
from pathlib import Path
root=Path('/home/student/workspace/Test')
root.mkdir(parents=True)
(root/'helpers.py').write_text('initial')
(root/'main.py').write_text('print("main untouched")')
(root/'main.cpp').write_text('int main() {return 0;}')
(root/'main.c').write_text('int main() {return 0;}')
(root/'link.py').symlink_to('/etc/passwd')
(root/'linked').symlink_to('/tmp', target_is_directory=True)
(root/'quote";$(touch INJECTED).txt').write_text('safe')
os.mkfifo(str(root/'pipe.txt'))
with (Path.home()/'.bashrc').open('a') as rc:
    rc.write("\\nPS1='old-unexported-prompt$ '\\nalias educode_rc_test='echo RC_LOADED'\\ncd /home/student/workspace\\n")
`], AttachStdout:true, AttachStderr:true});
        const stream = await setup.start({detach:false}); stream.resume(); await new Promise(r => stream.on('end',r));
        const file = '/home/student/workspace/Test/helpers.py';
        const content = 'λ Romanian ă 😀\n' + 'x'.repeat(12000) + '\n  \n\n';
        await accessFile(container,file,'write',content);
        assert.equal(await accessFile(container,file,'read'),content);
        await accessFile(container,file,'write',''); assert.equal(await accessFile(container,file,'read'),'');
        assert.equal(await accessFile(container,'/home/student/workspace/Test/quote";$(touch INJECTED).txt','read'),'safe');
        for (const path of ['/root/private.txt','/home/student/workspace/Test/../main.py','/home/student/workspace/Test/link.py','/home/student/workspace/Test/linked/escape.txt','/home/student/workspace/Test/pipe.txt','/home/student/workspace/Test/missing.py']) {
            await assert.rejects(accessFile(container,path,'read'));
            await assert.rejects(accessFile(container,path,'write','bad'));
        }
        const bytes = Buffer.from([0,255,137,80,78,71,13,10]);
        await uploadFileToContainer(userId,'/home/student/cloud','sample.png',bytes.toString('base64'));
        assert.deepEqual(Buffer.from(await accessFile(container,'/home/student/cloud/sample.png','binary'),'base64'),bytes);
        await uploadFileToContainer(userId,'/home/student/cloud','notes.txt',Buffer.from('cloud note').toString('base64'));
        await accessFile(container,'/home/student/cloud/notes.txt','write','saved cloud note');
        assert.equal(await accessFile(container,'/home/student/cloud/notes.txt','read'),'saved cloud note');
        await uploadFileToContainer(userId,'/home/student/workspace/Test','binary.png',bytes.toString('base64'));
        const binaryPath = '/home/student/workspace/Test/binary.png';
        assert.deepEqual(Buffer.from(await accessFile(container,binaryPath,'binary'),'base64'),bytes);
        assert.equal((await accessFile(container,binaryPath,'inspect')).binary,true);
        assert.equal((await accessFile(container,file,'inspect')).content,'');
        await assert.rejects(accessFile(container,'/home/student/workspace/Test/link.py','binary'));
        await assert.rejects(accessFile(container,'/home/student/workspace/Test/link.py','inspect'));
        await saveFileInContainer(userId,'Test','print("main untouched")\n','python');
        assert.equal(await readFileFromContainer(userId,'Test','python'),'print("main untouched")\n');
        await accessFile(container,file,'write','print("helper ran")\n');
        assert.equal(await checkSyntaxInContainer(userId,'Test',null,'python',file),'');
        async function run(lang, target) {
            let output = ''; let finish;
            const done = new Promise(r => finish=r);
            const socket = {emit:(name,data) => {if(name==='run-output') output+=data.text; if(name==='run-finished') finish();}};
            await runCodeInteractive(userId,'Test',null,lang,socket,target);
            await done; return output;
        }
        assert.match(await run('python',file),/helper ran/);
        assert.equal(await readFileFromContainer(userId,'Test','python'),'print("main untouched")\n');
        for(const lang of ['c','cpp']) {
            const target='/home/student/workspace/Test/main.'+lang;
            assert.equal(await checkSyntaxInContainer(userId,'Test',null,lang,target),'');
            assert.equal(await run(lang,target),'');
        }
        await accessFile(container,file,'write','def broken(:\n');
        assert.match(await checkSyntaxInContainer(userId,'Test',null,'python',file),/helpers.py:1:.*error:/);
        await uploadFileToContainer(userId,'/home/student/workspace/Test','uploaded.txt',Buffer.from('uploaded').toString('base64'));
        assert.equal(await accessFile(container,'/home/student/workspace/Test/uploaded.txt','read'),'uploaded');
        const hostname = (await container.inspect()).Config.Hostname;
        for (const project of ['Test', '']) {
            const shell = await getContainerStream(userId, project);
            assert.ok(shell);
            let output = '';
            const plain = () => output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
            const waitFor = predicate => new Promise((resolve,reject) => {
                const check = () => {if (predicate()) {clearTimeout(timer); shell.off('data',check); resolve();}};
                const timer = setTimeout(() => {shell.off('data',check); reject(Error('Expected Bash output missing: '+JSON.stringify(output)));},5000);
                shell.on('data',check); check();
            });
            shell.on('data', chunk => {output += chunk.toString();});
            try {
                const cwd = '~/workspace' + (project ? '/'+project : '');
                await waitFor(() => plain().includes(`student@${hostname}:${cwd}$ `));
                assert.ok(output.includes('\x1b[01;32m'), 'native username/hostname is green');
                assert.ok(output.includes('\x1b[01;34m'), 'native directory is blue');
                assert.ok(!plain().includes('bash-5.1$'));
                shell.write('educode_rc_test\ncd /tmp\n');
                await waitFor(() => plain().includes(`student@${hostname}:/tmp$ `));
                assert.ok(plain().includes('RC_LOADED'), '.bashrc aliases remain available');
            } finally {shell.end(); shell.destroy();}
        }
    } finally { await container.remove({force:true}); }
});
