const {runtime, SandboxError} = require('./containerRuntime');
const {finished} = require('node:stream/promises');
const { accessFile, validateFilePath, mainFile } = require('./workspaceFiles');
const posix = require('node:path').posix;
const {manage}=require('./fileManagement');
const { WORKSPACE_ROOT, validateProjectDirectory, validateProjectName, accessProjectDirectory } = require('./projectDirectories');


async function ensureDirectories(userId, job) {
    const {stream,inspect} = await runtime.run(userId,job);
    try {
        stream.resume();
        await finished(stream,{signal:AbortSignal.timeout(5000),writable:false});
        if ((await inspect()).ExitCode !== 0) throw new Error();
    } catch (error) {throw error instanceof SandboxError ? error : new SandboxError();}
    finally {stream.destroy();}
}

async function createContainerForUser(userId, expected) {
    const id = await runtime.open(userId,expected);
    await ensureDirectories(userId,{op:'init',expected:id});
    return id;
}

async function removeContainerForUser(userId) {
    return runtime.remove(userId);
}

async function startLanguageServer(userId, projectPath) {
    const directory = validateProjectDirectory(projectPath);
    await accessProjectDirectory(userId, 'inspect', {path:directory});
    const {stream}=await runtime.run(userId,{op:'language',path:directory});
    return stream;
}

async function getContainerStream(userId, projectName, projectPath) {
    const workPath      = projectPath ? validateProjectDirectory(projectPath) : projectName
        ? posix.dirname(mainFile(projectName, 'python'))
        : `/home/student/workspace`;

    if (projectPath) await accessProjectDirectory(userId, 'inspect', { path: workPath });
    else await ensureDirectories(userId,{op:'mkdirWorkspace',path:workPath});

    const {stream}=await runtime.run(userId,{op:'terminal',path:workPath});
    return stream;
}
getContainerStream.reattach = runtime.reattach;
getContainerStream.interactive = require('./interactive');

// ═══════════════════════════════════════════════════════════════
//  PROJECT
// ═══════════════════════════════════════════════════════════════
async function setupProjectInContainer(userId, projectName, lang, destination = WORKSPACE_ROOT) {
    validateProjectName(projectName);
    destination = validateProjectDirectory(destination);
    const filePath = mainFile(projectName, lang, `${destination}/${projectName}`);
    const template  = lang === 'python'
        ? `def main():\n    print("Hello from EduCode!")\n\nif __name__ == "__main__":\n    main()`
        : lang === 'cpp'
            ? `#include <iostream>\nusing namespace std;\n\nint main() {\n    cout << "Hello from EduCode!" << endl;\n    return 0;\n}`
            : `#include <stdio.h>\n\nint main() {\n    printf("Hello from EduCode!\\n");\n    return 0;\n}`;

    await accessProjectDirectory(userId, 'create', { path: destination, name: projectName, fileName: posix.basename(filePath), content: template });
    return { path: posix.dirname(filePath), filePath };
}

async function listProjectDestinations(userId, destination = WORKSPACE_ROOT) {
    return accessProjectDirectory(userId, 'list', { path: destination });
}

async function createProjectFolder(userId, destination, name) {
    return accessProjectDirectory(userId, 'mkdir', { path: destination, name });
}

// ═══════════════════════════════════════════════════════════════
//  SAVE / READ
// ═══════════════════════════════════════════════════════════════
async function readWorkspaceFile(userId, filePath, operation = 'read') {
    return accessFile(userId, filePath, operation);
}
async function writeWorkspaceFile(userId, filePath, content, baseVersion) {
    return accessFile(userId, filePath, 'write', content, baseVersion);
}
async function saveFileInContainer(userId, projectName, code, lang, baseVersion) {
    return writeWorkspaceFile(userId, mainFile(projectName, lang), code, baseVersion);
}
async function readFileFromContainer(userId, projectName, lang) {
    return readWorkspaceFile(userId, mainFile(projectName, lang), 'snapshot');
}

// ═══════════════════════════════════════════════════════════════
//  RUN / SYNTAX CHECK
// ═══════════════════════════════════════════════════════════════
async function runCodeInteractive(userId, projectName, code, lang, socket, requestedPath, control) {
    if (control) return require('./operationScope').interactive(control,socket,
        ()=>runCodeInteractive(userId,projectName,code,lang,socket,requestedPath));
    const filePath = requestedPath ? validateFilePath(requestedPath) : mainFile(projectName, lang);
    const expected = {python:'.py', cpp:'.cpp', c:'.c'}[lang];
    if (!expected || posix.extname(filePath) !== expected) throw new Error('Unsupported executable file');
    if (!requestedPath) throw new SandboxError('BASE_REQUIRED');
    // checkSyntaxInContainer validates and reads the saved file before the build.
    // Use the same build as Debug, then execute only a successful artifact.
    const artifact = lang === 'python' ? null : require('node:crypto').randomUUID();
    const build = await checkSyntaxInContainer(userId, projectName, null, lang, filePath, {report:true, artifact});
    const errorCount = build.exitCode === 0 ? 0 : Math.max(1, (build.output.match(/(?:fatal )?error:|[A-Za-z]*Error:/gi) || []).length);
    if (socket.connected===false) return null;
    socket.emit('run-build', {...build, errorCount});
    if (build.output) socket.emit('run-output', {type:'stderr',text:build.output});
    if (build.exitCode !== 0) { socket.emit('run-finished', {exitCode:build.exitCode}); return null; }
    try {
        const {stream,inspect} = await runtime.run(userId,{op:'run',path:filePath,lang,artifact:artifact || undefined});
        let outputBytes = 0, limited = false, reason;
        const forward = type => ({ write: data => {
            if (limited) return;
            outputBytes += data.length;
            if (outputBytes > 5 * 1024 * 1024 || socket.conn?.writeBuffer?.length>128) {
                limited = true;
                stream.destroy(new SandboxError('OUTPUT_LIMIT'));
                return;
            }
            socket.emit('run-output', {type,text:data.toString('utf8')});
        }});
        runtime.demux(stream,
            forward('stdout'), forward('stderr')
        );
        let finished = false;
        const finish = async () => {
            if (finished) return;
            finished = true;
            stream.destroy();
            try { socket.emit('run-finished', {exitCode:(await inspect()).ExitCode}); }
            catch { socket.emit('run-finished', {exitCode:null,reason}); }
        };
        stream.on('end', finish);
        stream.on('close', finish);
        stream.on('error', error => {
            reason=error instanceof SandboxError?error.code:'FAILED';
            if (error instanceof SandboxError) socket.emit('run-output',{type:'stderr',text:error.message+'\n'});
            void finish();
        });
        return stream;
    } catch (err) {
        if (err instanceof SandboxError) throw err;
        socket.emit('run-output', {type:'stderr',text:'Could not run the program.\n'});
        socket.emit('run-finished');
        return null;
    }
}

async function checkSyntaxInContainer(userId, projectName, code, lang, requestedPath, options = {}) {
    const filePath = requestedPath ? validateFilePath(requestedPath) : mainFile(projectName, lang);
    if (!{python:'.py', cpp:'.cpp', c:'.c'}[lang] || posix.extname(filePath) !== {python:'.py', cpp:'.cpp', c:'.c'}[lang]) throw new Error('Unsupported source file');
    if (options.artifact && !/^[a-f0-9-]{36}$/.test(options.artifact)) throw new Error('Invalid build artifact');
    if (options.draft && (lang !== 'python' || typeof code !== 'string' || Buffer.byteLength(code) > 1024 * 1024)) throw new Error('Unsupported draft');
    if (!requestedPath) throw new SandboxError('BASE_REQUIRED');
    await readWorkspaceFile(userId, filePath);
    const {stream,inspect} = await runtime.run(userId,
        {op:'build',path:filePath,lang,artifact:options.artifact || undefined},options.draft ? code : undefined);
    const output=await require('./capture').capture(stream,512*1024,true);
    const result=await inspect();
    if (result.ExitCode && !output) throw new Error('Syntax check failed');
    return options.report ? {output, exitCode:result.ExitCode} : output;
}

// ═══════════════════════════════════════════════════════════════
//  FILE SYSTEM
// ═══════════════════════════════════════════════════════════════
async function listFilesInContainer(userId,dirPath){return manage(userId,'list',dirPath);}
async function readFilePreviewFromContainer(userId,filePath){return readWorkspaceFile(userId,filePath,'snippet');}
async function createFileInContainer(userId,dirPath,fileName,content){
 require('./projectDirectories').validateFolderName(fileName);
 if(typeof content!=='string'||Buffer.byteLength(content)>5*1024*1024)throw Error('Text file exceeds 5 MB');
 return manage(userId,'create',validateProjectDirectory(dirPath)+'/'+fileName,{content});
}
async function deleteInContainer(userId,path){return manage(userId,'delete',path);}
async function renameInContainer(userId,oldPath,newPath){return manage(userId,'rename',oldPath,{destination:newPath});}
async function copyInContainer(userId,sourcePath,destPath){return manage(userId,'copy',sourcePath,{destination:destPath});}
async function mkdirInContainer(userId,path){return manage(userId,'mkdir',path);}

module.exports = {
    startLanguageServer,
    listProjectDestinations, createProjectFolder,
    createContainerForUser, removeContainerForUser,
    getContainerStream, setupProjectInContainer,
    runCodeInteractive, checkSyntaxInContainer,
    saveFileInContainer, readFileFromContainer, readWorkspaceFile, writeWorkspaceFile,
    listFilesInContainer, readFilePreviewFromContainer,
    createFileInContainer, deleteInContainer,
    renameInContainer, copyInContainer, mkdirInContainer
};

async function uploadFileToContainer(userId,targetPath,fileName,base64Content,choice,baseVersion){
 require('./projectDirectories').validateFolderName(fileName);
 if(typeof base64Content!=='string')throw new SandboxError('INVALID_REQUEST');
 if(base64Content.length>Math.ceil(16*1024*1024/3)*4)throw new SandboxError('FILE_LIMIT');
 if(base64Content.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(base64Content))throw new SandboxError('INVALID_REQUEST');
 const bytes=Buffer.from(base64Content,'base64');
 if(bytes.length>16*1024*1024)throw new SandboxError('FILE_LIMIT');
 if(bytes.toString('base64')!==base64Content)throw new SandboxError('INVALID_REQUEST');
 return manage(userId,'upload',validateProjectDirectory(targetPath)+'/'+fileName,{choice,baseVersion,bytes});
}
module.exports.uploadFileToContainer=uploadFileToContainer;
