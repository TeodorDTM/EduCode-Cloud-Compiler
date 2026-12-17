'use strict';
const {finished} = require('node:stream/promises');
const {runtime} = require('../services/containerRuntime');

async function installLanguageTools(userId) {
    const {stream,inspect} = await runtime.run(userId,{
        Cmd:['sudo','-n','/bin/sh','-c',
            'apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends clangd clang-format'],
        AttachStdout:true,AttachStderr:true,Tty:false
    },{Detach:false});
    // Guest output (including terminal escapes) is not operator output.
    stream.resume();
    await finished(stream,{writable:false});
    if ((await inspect()).ExitCode !== 0) throw Error('Language tools installation failed.');
}
module.exports = {installLanguageTools};
if (require.main === module) installLanguageTools(process.argv[2]).catch(()=>{console.error('Instalarea a eșuat.');process.exitCode=1;});
