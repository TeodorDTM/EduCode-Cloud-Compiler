const {runtime} = require('./containerRuntime');
const {WORKSPACE_ROOT:ROOT,validateFilePath,mainFile} = require('../../shared/paths');

async function accessFile(userId, filePath, operation, content) {
    filePath = validateFilePath(filePath);
    if (operation === 'write' && (typeof content !== 'string' || Buffer.byteLength(content)>5*1024*1024)) throw new Error('Content must be text');
    const {stream} = await runtime.run(userId,{op:operation,path:filePath},content);
    const result = new Promise((resolve, reject) => {
        const stdout = [], stderr = [];
        runtime.demux(stream, { write: d => stdout.push(Buffer.from(d)) }, { write: d => stderr.push(Buffer.from(d)) });
        stream.on('error', reject);
        stream.on('end', () => {
            stream.destroy();
            try {
                const data = JSON.parse(Buffer.concat(stdout).toString('utf8'));
                if (!data.success) throw new Error(data.error);
                resolve(operation === 'inspect' ? data : data.content);
            } catch (e) { reject(new Error(Buffer.concat(stderr).toString('utf8') || e.message)); }
        });
    });
    return result;
}

module.exports = { ROOT, validateFilePath, mainFile, accessFile };
