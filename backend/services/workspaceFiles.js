const {reply}=require('./capture');
const {runtime, SandboxError} = require('./containerRuntime');
const {WORKSPACE_ROOT:ROOT,validateFilePath,validVersion,metadataVersion,mainFile} = require('../../shared/paths');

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
    if (!validVersion(data.version) && !(['inspect','version'].includes(op) && data.binary===true &&
        metadataVersion(data.version))) throw new SandboxError('PARTIAL');
    const result={success:true,version:data.version};
    if (op==='inspect') {
        if(typeof data.binary!=='boolean' || !Number.isSafeInteger(data.size) || data.size<0) throw new SandboxError('PARTIAL');
        Object.assign(result,{binary:data.binary,size:data.size});
        if(data.binary)return result;
    }
    if (op==='inspect' || op==='read') {
        if(typeof data.content!=='string' || Buffer.byteLength(data.content)>5*1024**2)throw new SandboxError('PARTIAL');
        result.content=data.content;
    }
    return result;
}

module.exports = { ROOT, validateFilePath, mainFile, accessFile };
