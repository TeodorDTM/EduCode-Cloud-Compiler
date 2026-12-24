'use strict';
const {finished} = require('node:stream/promises');
const {runtime} = require('../services/containerRuntime');

async function installLanguageTools(userId) {
    const {stream,inspect} = await runtime.run(userId,{op:'install'});
    // Guest output (including terminal escapes) is not operator output.
    stream.resume();
    await finished(stream,{writable:false});
    if ((await inspect()).ExitCode !== 0) throw Error('Language tools installation failed.');
}
module.exports = {installLanguageTools};
if (require.main === module) installLanguageTools(process.argv[2]).catch(()=>{require('../../shared/audit').audit('install','deny');process.exitCode=1;});
