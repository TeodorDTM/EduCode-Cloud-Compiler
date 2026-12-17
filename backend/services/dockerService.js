const {runtime, SandboxError} = require('./containerRuntime');
const {finished} = require('node:stream/promises');
const { accessFile, validateFilePath, mainFile } = require('./workspaceFiles');
const posix = require('node:path').posix;
const {manage}=require('./fileManagement');
const { WORKSPACE_ROOT, validateProjectDirectory, validateProjectName, accessProjectDirectory } = require('./projectDirectories');


async function ensureDirectories(userId, directories, expected) {
    const {stream,inspect} = await runtime.run(userId,{
        Cmd:['/usr/bin/mkdir','-p','--',...directories.map(validateProjectDirectory)],
        WorkingDir:'/',AttachStdout:true,AttachStderr:true
    },{Detach:false},expected);
    try {
        stream.resume();
        await finished(stream,{signal:AbortSignal.timeout(5000),writable:false});
        if ((await inspect()).ExitCode !== 0) throw new Error();
    } catch {throw new SandboxError();}
    finally {stream.destroy();}
}

async function createContainerForUser(userId, expected) {
    const id = await runtime.open(userId,expected);
    await ensureDirectories(userId,[WORKSPACE_ROOT,'/home/student/cloud'],id);
    return id;
}

async function removeContainerForUser(userId) {
    return runtime.remove(userId);
}

// Keep LSP on binary stdio, without a PTY or a shell interpreting project paths.
// The supervisor kills clangd's process group when the browser stream closes.
const LANGUAGE_SUPERVISOR = String.raw`
import os, sys, subprocess, selectors, signal
child = subprocess.Popen(['/usr/bin/clangd', '--background-index', '--limit-results=60',
    '--pch-storage=memory', '--clang-tidy=false', '--completion-style=detailed', '--function-arg-placeholders=false',
    '--query-driver=/usr/bin/gcc,/usr/bin/g++', '-j=1'],
    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, start_new_session=True)
selector = selectors.DefaultSelector()
selector.register(0, selectors.EVENT_READ)
selector.register(child.stdout, selectors.EVENT_READ)
try:
    while child.poll() is None:
        for key, _ in selector.select(1):
            data = os.read(key.fd, 65536)
            if not data: sys.exit(0)
            if key.fd == 0:
                child.stdin.write(data)
                child.stdin.flush()
            else:
                sys.stdout.buffer.write(data)
                sys.stdout.buffer.flush()
finally:
    selector.close()
    try:
        os.killpg(child.pid, signal.SIGTERM)
        child.wait(timeout=2)
    except subprocess.TimeoutExpired:
        os.killpg(child.pid, signal.SIGKILL)
        child.wait()
    except ProcessLookupError:
        pass
`;
async function startLanguageServer(userId, projectPath) {
    const directory = validateProjectDirectory(projectPath);
    await accessProjectDirectory(userId, 'inspect', {path:directory});
    const {stream:raw} = await runtime.run(userId,{WorkingDir:directory,
        Cmd:['timeout','--kill-after=5s','1800','python3','-u','-c',LANGUAGE_SUPERVISOR],
        AttachStdin:true,AttachStdout:true,AttachStderr:true,Tty:false},{stdin:true,hijack:true,Tty:false});
    const {Duplex} = require('node:stream');
    const channel = new Duplex({
        read(){raw.resume();},
        write(chunk,encoding,done){raw.write(chunk,encoding,done);},
        final(done){raw.end();done();},
        destroy(error,done){raw.end();raw.destroy();done(error);}
    });
    runtime.demux(raw,{write:data=>{if(!channel.push(data))raw.pause();}},{write(){}});
    raw.on('error',error=>channel.destroy(error));
    raw.on('end',()=>channel.push(null));
    raw.on('close',()=>channel.destroy());
    return channel;
}

async function getContainerStream(userId, projectName, projectPath) {
    const workPath      = projectPath ? validateProjectDirectory(projectPath) : projectName
        ? posix.dirname(mainFile(projectName, 'python'))
        : `/home/student/workspace`;

    if (projectPath) await accessProjectDirectory(userId, 'inspect', { path: workPath });
    else await ensureDirectories(userId,[workPath]);

    // Read the user's interactive configuration in the actual shell, not in a
    // parent whose non-exported PS1/aliases disappear when it execs another Bash.
    // Apply cwd after .bashrc (older images unconditionally cd to workspace).
    const bashrc = String.raw`
force_color_prompt=yes
if [ -r "$HOME/.bashrc" ]; then . "$HOME/.bashrc"; fi
cd -- "$EDUCODE_START_DIR" || exit
unset EDUCODE_START_DIR
PS1='\[\033[01;32m\]\u@\h\[\033[00m\]:\[\033[01;34m\]\w\[\033[00m\]\$ '
`;
    const shellOptions = {
        Cmd: ['/bin/bash', '-c', 'exec /bin/bash --rcfile <(printf "%s\\n" "$1") -i', 'educode', bashrc],
        Env: ['TERM=xterm-256color', `EDUCODE_START_DIR=${workPath}`],
        AttachStdin: true, AttachStdout: true, AttachStderr: true,
        Tty: true
    };

    const {stream} = await runtime.run(userId,{...shellOptions,WorkingDir:workPath},
        {stdin:true,hijack:true,Tty:true});
    return stream;
}
getContainerStream.reattach = runtime.reattach;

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
async function writeWorkspaceFile(userId, filePath, content) {
    return accessFile(userId, filePath, 'write', content);
}
async function saveFileInContainer(userId, projectName, code, lang) {
    return writeWorkspaceFile(userId, mainFile(projectName, lang), code);
}
async function readFileFromContainer(userId, projectName, lang) {
    return readWorkspaceFile(userId, mainFile(projectName, lang));
}

// ═══════════════════════════════════════════════════════════════
//  RUN / SYNTAX CHECK
// ═══════════════════════════════════════════════════════════════
async function runCodeInteractive(userId, projectName, code, lang, socket, requestedPath) {
    const filePath = requestedPath ? validateFilePath(requestedPath) : mainFile(projectName, lang);
    const expected = {python:'.py', cpp:'.cpp', c:'.c'}[lang];
    if (!expected || posix.extname(filePath) !== expected) throw new Error('Unsupported executable file');
    if (!requestedPath) await writeWorkspaceFile(userId, filePath, code);
    else await readWorkspaceFile(userId, filePath); // reject symlinks/non-text/non-files
    const workPath = posix.dirname(filePath);
    // Use the same build as Debug, then execute only a successful artifact.
    const artifact = lang === 'python' ? null : '/tmp/educode-run-' + require('node:crypto').randomUUID();
    const build = await checkSyntaxInContainer(userId, projectName, null, lang, filePath, {report:true, artifact});
    const errorCount = build.exitCode === 0 ? 0 : Math.max(1, (build.output.match(/(?:fatal )?error:|[A-Za-z]*Error:/gi) || []).length);
    socket.emit('run-build', {...build, errorCount});
    if (build.output) socket.emit('run-output', {type:'stderr',text:build.output});
    if (build.exitCode !== 0) { socket.emit('run-finished', {exitCode:build.exitCode}); return null; }
    const shellCmd = lang === 'python' ? 'exec python3 -u "$1"' :
        `trap 'rm -f -- "$1"' EXIT; "$1"`;

    try {
        const {stream,inspect} = await runtime.run(userId,{Cmd: ['/bin/bash', '-c', shellCmd, 'educode', artifact || filePath], WorkingDir: workPath, AttachStdin: true, AttachStdout: true, AttachStderr: true, Tty: false },{ stdin: true, hijack: true, Tty: false });
        let outputBytes = 0, limited = false;
        const forward = type => ({ write: data => {
            if (limited) return;
            outputBytes += data.length;
            if (outputBytes > 5 * 1024 * 1024) {
                limited = true;
                socket.emit('run-output', {type:'stderr',text:'\n[EduCode] Output limit reached (5 MB).\n'});
                stream.destroy();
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
            catch { socket.emit('run-finished', {exitCode:null}); }
        };
        stream.on('end', finish);
        stream.on('close', finish);
        stream.on('error', finish);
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
    if (options.artifact && !/^\/tmp\/educode-run-[a-f0-9-]+$/.test(options.artifact)) throw new Error('Invalid build artifact');
    if (options.draft && (lang !== 'python' || typeof code !== 'string' || Buffer.byteLength(code) > 1024 * 1024)) throw new Error('Unsupported draft');
    if (!requestedPath) await writeWorkspaceFile(userId, filePath, code);
    else await readWorkspaceFile(userId, filePath);
    const script = `import sys
try:
    if len(sys.argv) > 2: source = sys.stdin.read()
    else:
        with open(sys.argv[1], encoding='utf-8') as f: source = f.read()
    compile(source, sys.argv[1], 'exec')
except SyntaxError as e:
    print(f"{sys.argv[1]}:{e.lineno}:{e.offset or 1}: error: {e.msg}")
    sys.exit(1)
`;
    const Cmd = lang === 'python' ? ['python3', '-c', script, filePath, ...(options.draft ? ['--draft'] : [])] :
        ['/bin/bash', '-c', `out="\${3:-}"; if [ -z "$out" ]; then out=$(mktemp /tmp/educode-build-XXXXXX) || exit; fi; trap 'if [ -z "$3" ] || [ "$built" != yes ]; then rm -f -- "$out"; fi' EXIT; "$2" "$1" -o "$out" -Wall && built=yes`, 'educode', filePath, lang === 'cpp' ? 'g++' : 'gcc', options.artifact || ''];
    const {stream,inspect} = await runtime.run(userId,{Cmd, WorkingDir:posix.dirname(filePath), AttachStdin:!!options.draft, AttachStdout:true, AttachStderr:true, Tty:false},
        options.draft ? {stdin:true,hijack:true,Tty:false} : {detach:false});
    return new Promise((resolve, reject) => {
        const chunks = [];
        const sink = {write:d => chunks.push(Buffer.from(d))};
        runtime.demux(stream, sink, sink);
        stream.on('error', reject);
        if (options.draft) stream.end(code);
        stream.on('end', async () => {
            stream.destroy();
            try {
                const output = Buffer.concat(chunks).toString('utf8');
                const result = await inspect();
                if (result.ExitCode && !output) throw new Error('Syntax check failed');
                resolve(options.report ? {output, exitCode:result.ExitCode} : output);
            } catch (e) { reject(e); }
        });
    });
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

async function uploadFileToContainer(userId,targetPath,fileName,base64Content){
 require('./projectDirectories').validateFolderName(fileName);
 if(typeof base64Content!=='string'||base64Content.length>200*1024*1024||base64Content.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(base64Content))throw Error('Invalid upload');
 const bytes=Buffer.from(base64Content,'base64');
 return manage(userId,'upload',validateProjectDirectory(targetPath)+'/'+fileName,{size:bytes.length,bytes});
}
module.exports.uploadFileToContainer=uploadFileToContainer;
