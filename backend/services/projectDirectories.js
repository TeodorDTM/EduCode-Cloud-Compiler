const {runtime} = require('./containerRuntime');
const {WORKSPACE_ROOT,CLOUD_ROOT,validateProjectDirectory,validateProjectName,validateFolderName} = require('../../shared/paths');

async function accessProjectDirectory(userId, operation, options) {
    const request = { ...options, operation, path: validateProjectDirectory(options.path) };
    if (operation === 'create') validateProjectName(request.name);
    if (operation === 'mkdir') validateFolderName(request.name);
    const {stream} = await runtime.run(userId,{
        op:{list:'projectList',inspect:'projectInspect',create:'projectCreate',mkdir:'projectMkdir'}[operation],
        path:request.path,name:request.name,fileName:request.fileName
    },request.content);
    const result = new Promise((resolve, reject) => {
        const stdout = [], stderr = [];
        runtime.demux(stream, { write: data => stdout.push(Buffer.from(data)) }, { write: data => stderr.push(Buffer.from(data)) });
        stream.on('error', reject);
        stream.on('end', () => {
            stream.destroy();
            try {
                const response = JSON.parse(Buffer.concat(stdout).toString('utf8'));
                if (!response.success) throw Object.assign(new Error(response.error), { code: response.code });
                resolve(response);
            } catch (error) { reject(error); }
        });
    });
    return result;
}

module.exports = { WORKSPACE_ROOT, CLOUD_ROOT, validateProjectDirectory, validateProjectName, validateFolderName, accessProjectDirectory };
