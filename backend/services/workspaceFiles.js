const {reply}=require('./capture');
const {runtime} = require('./containerRuntime');
const {WORKSPACE_ROOT:ROOT,validateFilePath,mainFile} = require('../../shared/paths');

async function accessFile(userId, filePath, operation, content) {
    filePath = validateFilePath(filePath);
    if (operation === 'write' && (typeof content !== 'string' || Buffer.byteLength(content)>5*1024*1024)) throw new Error('Content must be text');
    const {stream} = await runtime.run(userId,{op:operation,path:filePath},content);
    const data=await reply(stream,operation);
    return operation==='inspect'?data:data.content;
}

module.exports = { ROOT, validateFilePath, mainFile, accessFile };
