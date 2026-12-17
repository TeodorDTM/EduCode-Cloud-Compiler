require('./legacy-docker.cjs');
const {test} = require('node:test');
const assert = require('node:assert/strict');
const Docker = require('dockerode');
const {accessFile} = require('../backend/services/workspaceFiles');
const {checkSyntaxInContainer,runCodeInteractive} = require('../backend/services/dockerService');

test('Debug builds without executing; Run reports that same build; Python drafts stay in memory', async () => {
    const userId = 'build-regression-' + Date.now();
    const container = await new Docker().createContainer({Image:'eccc-student-env',name:'eccc-user-'+userId,
        Cmd:['sleep','120'],NetworkDisabled:true});
    try {
        await container.start();
        const setup = await container.exec({User:'student',Cmd:['python3','-c',
            "from pathlib import Path; p=Path('/home/student/workspace/Test'); p.mkdir(parents=True); (p/'main.py').touch(); (p/'main.cpp').touch()"],AttachStdout:true,AttachStderr:true});
        const stream = await setup.start({detach:false});
        stream.resume();await new Promise(resolve=>stream.on('end',resolve));
        const py = '/home/student/workspace/Test/main.py';
        const cpp = '/home/student/workspace/Test/main.cpp';
        await accessFile(container,py,'write','print("disk source")\n');
        const build = (lang,file,code=null,options={}) => checkSyntaxInContainer(userId,'Test',code,lang,file,{report:true,...options});
        const draft = await build('python',py,'return 1\n',{draft:true});
        assert.equal(draft.exitCode,1);
        assert.match(draft.output,/error: 'return' outside function/);
        assert.equal((await build('python',py,'print("draft")\n',{draft:true})).exitCode,0);
        assert.equal(await accessFile(container,py,'read'),'print("disk source")\n');

        async function run(lang,file) {
            const events = [];
            let done;
            const finished = new Promise(resolve=>{done=resolve;});
            await runCodeInteractive(userId,'Test',null,lang,{emit:(name,data)=>{
                events.push({name,data});if(name==='run-finished')done();
            }},file);
            await finished;
            return events;
        }
        await accessFile(container,cpp,'write','int missing(); int main() { return missing(); }');
        const broken = await build('cpp',cpp);
        assert.notEqual(broken.exitCode,0);
        assert.match(broken.output,/undefined reference/);
        const failedRun = await run('cpp',cpp);
        assert.ok(failedRun.find(e=>e.name==='run-build').data.errorCount > 0);
        assert.notEqual(failedRun.find(e=>e.name==='run-finished').data.exitCode,0);

        await accessFile(container,cpp,'write','#include <cstdio>\nint main() { int unused; puts("PROGRAM RAN"); }');
        const warnings = await build('cpp',cpp);
        assert.equal(warnings.exitCode,0);
        assert.match(warnings.output,/warning:/);
        assert.doesNotMatch(warnings.output,/^PROGRAM RAN$/m);
        const cleanRun = await run('cpp',cpp);
        assert.equal(cleanRun[0].name,'run-build');
        assert.equal(cleanRun[0].data.errorCount,0);
        assert.ok(cleanRun.some(e=>e.name==='run-output' && e.data.type==='stdout' && e.data.text.includes('PROGRAM RAN')));
        assert.equal(cleanRun.find(e=>e.name==='run-finished').data.exitCode,0);
        const pythonRun = await run('python',py);
        assert.equal(pythonRun[0].data.errorCount,0);
        assert.ok(pythonRun.some(e=>e.name==='run-output' && e.data.text.includes('disk source')));
    } finally { await container.remove({force:true}); }
});
