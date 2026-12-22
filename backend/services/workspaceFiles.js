const {reply}=require('./capture');
const {runtime, SandboxError} = require('./containerRuntime');
const {WORKSPACE_ROOT:ROOT,validateFilePath,validVersion,mainFile} = require('../../shared/paths');

async function accessFile(userId, filePath, operation, content, baseVersion) {
    filePath = validateFilePath(filePath);
    if (operation === 'write') {
        if (!validVersion(baseVersion) || typeof content!=='string' || !content.isWellFormed())
            throw new SandboxError('INVALID_REQUEST');
        if (Buffer.byteLength(content)>5*1024*1024) throw new SandboxError('FILE_LIMIT');
    }
    const op=operation==='snapshot'?'read':operation;
    const {stream} = await runtime.run(userId,{op,path:filePath,baseVersion},content);
    const data=await reply(stream,op);
    if (['read','snippet','binary'].includes(operation)) return data.content;
    if (!validVersion(data.version) && !(op==='inspect' && data.binary===true &&
        typeof data.version==='string' && /^metadata-[a-f0-9]{64}$/.test(data.version))) throw new SandboxError('PARTIAL');
    if (op==='write' || op==='version') return {success:true,version:data.version};
    return data;
}

module.exports = { ROOT, validateFilePath, mainFile, accessFile };
