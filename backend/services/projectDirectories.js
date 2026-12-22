const {reply}=require('./capture');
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
    return reply(stream,operation==='list'?'projectList':operation);
}

module.exports = { WORKSPACE_ROOT, CLOUD_ROOT, validateProjectDirectory, validateProjectName, validateFolderName, accessProjectDirectory };
