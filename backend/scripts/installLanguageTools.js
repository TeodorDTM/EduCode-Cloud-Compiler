'use strict';
// Administrative upgrade for existing personal containers; preserves their files and volumes.
const Docker = require('dockerode');
const {assertSandboxPolicy} = require('../services/sandboxPolicy');
async function installLanguageTools(userId, docker = new Docker()) {
    if (!/^[1-9]\d*$/.test(String(userId))) throw Error('Usage: node backend/scripts/installLanguageTools.js USER_ID');
    const container = docker.getContainer('eccc-user-' + userId);
    const info = await container.inspect();
    assertSandboxPolicy(info,userId);
    if (!info.State.Running) throw Error('Start the personal container before installing language tools.');
    const exec = await container.exec({User:'root',Cmd:['/bin/sh','-c',
        'apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends clangd clang-format'],
        AttachStdout:true,AttachStderr:true,Tty:false});
    const stream = await exec.start({detach:false});
    container.modem.demuxStream(stream,process.stdout,process.stderr);
    await new Promise((resolve,reject)=>{stream.on('end',resolve);stream.on('error',reject);});
    if ((await exec.inspect()).ExitCode !== 0) throw Error('Language tools installation failed.');
}
module.exports = {installLanguageTools};
if (require.main === module) installLanguageTools(process.argv[2]).catch(error=>{console.error(error.message);process.exitCode=1;});
