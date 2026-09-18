const Docker = require('dockerode');
const docker = new Docker();
const { accessFile, validateFilePath, mainFile } = require('./workspaceFiles');
const posix = require('node:path').posix;
const {manage}=require('./fileManagement');
const { WORKSPACE_ROOT, validateProjectDirectory, validateProjectName, accessProjectDirectory } = require('./projectDirectories');

// ═══════════════════════════════════════════════════════════════
//  HELPERS
// ═══════════════════════════════════════════════════════════════

/**
 * Asteapta pana cand containerul e in starea "running".
 * Polling la fiecare 300ms, timeout implicit 10s.
 */
async function waitUntilRunning(container, maxMs = 10000) {
    const deadline = Date.now() + maxMs;
    while (Date.now() < deadline) {
        try {
            const info = await container.inspect();
            if (info.State.Running) return true;
            if (info.State.Status === 'exited' || info.State.Status === 'dead') {
                console.warn('[Docker] Container a iesit/mort, incerc restart...');
                await container.start();
            }
        } catch (e) { /* ignoram erorile de inspect in timpul pornirii */ }
        await new Promise(r => setTimeout(r, 300));
    }
    console.warn('[Docker] waitUntilRunning: timeout dupa', maxMs, 'ms');
    return false;
}

/**
 * Creaza directorul in container si asteapta finalizarea comenzii.
 * Reincerca de 3 ori daca containerul nu e gata inca (409).
 */
async function ensureDir(container, dirPath) {
    for (let attempt = 1; attempt <= 4; attempt++) {
        try {
            const exec = await container.exec({
                Cmd: ['mkdir', '-p', '--', validateProjectDirectory(dirPath)], User:'student',
                AttachStdout: false,
                AttachStderr: false
            });
            const stream = await exec.start({ Detach: false });
            await new Promise((resolve, reject) => {
                stream.on('error', reject);
                stream.on('end', () => { stream.destroy(); resolve(); });
                stream.resume();
            });
            if ((await exec.inspect()).ExitCode !== 0) throw new Error('Could not create directory');
            return; // succes
        } catch (err) {
            const is409 = err.statusCode === 409;
            const is404 = err.statusCode === 404;
            if ((is409 || is404) && attempt < 4) {
                console.log(`[Docker] ensureDir retry ${attempt}/3 (${err.message})`);
                await new Promise(r => setTimeout(r, 600 * attempt));
            } else {
                console.error(`[Docker] ensureDir error (attempt ${attempt}):`, err.message);
                return; // nu aruncam eroarea - nu e critic
            }
        }
    }
}

// ═══════════════════════════════════════════════════════════════
//  CONTAINER LIFECYCLE
// ═══════════════════════════════════════════════════════════════

/**
 * Creaza sau porneste containerul unui user.
 * Aceasta functie este IDEMPOTENTA:
 * - daca containerul nu exista → il creaza si porneste
 * - daca exista dar e oprit   → il porneste
 * - daca exista si ruleaza    → nu face nimic
 * In toate cazurile asteapta pana e running si creeaza /workspace.
 */
async function createContainerForUser(userId) {
    const containerName = `eccc-user-${userId}`;
    console.log(`[Docker] createContainerForUser → ${containerName}`);

    try {
        const existing = await docker.listContainers({ all: true });
        const found    = existing.find(c => c.Names.includes(`/${containerName}`));

        if (found) {
            const container = docker.getContainer(containerName);
            const info      = await container.inspect();
            if (process.env.NODE_ENV === 'production' &&
                (!info.HostConfig.SecurityOpt?.some(value => value.startsWith('no-new-privileges')) ||
                 !info.HostConfig.CapDrop?.includes('ALL') || info.HostConfig.NetworkMode !== 'none' ||
                 !info.HostConfig.PidsLimit || info.HostConfig.PidsLimit > 128 || info.Config.User !== 'student')) {
                throw new Error('Existing sandbox requires a data-preserving security migration before production use.');
            }
            const status    = info.State.Status;

            if (status !== 'running') {
                console.log(`[Docker] Container ${containerName} status="${status}", pornind...`);
                try { await container.start(); } catch (e) {
                    // 304 = deja running (race condition), altfel arunca
                    if (e.statusCode !== 304) throw e;
                }
                // ASTEPTAM pana e efectiv running inainte de orice exec
                const ok = await waitUntilRunning(container, 12000);
                if (!ok) console.warn(`[Docker] Container ${containerName} nu a pornit la timp.`);
            } else {
                console.log(`[Docker] Container ${containerName} deja running.`);
            }

            await ensureDir(container, '/home/student/workspace');
            await ensureDir(container, '/home/student/cloud');
            const info2 = await container.inspect();
            return info2.Id;
        }

        // ─── Container nou ────────────────────────────────────────
        console.log(`[Docker] Creare container nou: ${containerName}`);
        const container = await docker.createContainer({
            Image: 'eccc-student-env',
            name: containerName,
            Tty: true, OpenStdin: true, StdinOnce: false,
            Cmd: ['/bin/sh'],
            User:'student',NetworkDisabled:true,
            HostConfig:{Memory:256*1024*1024,MemorySwap:256*1024*1024,CpuQuota:50000,PidsLimit:128,CapDrop:['ALL'],SecurityOpt:['no-new-privileges:true'],NetworkMode:'none',Ulimits:[{Name:'nofile',Soft:1024,Hard:1024}]}
        });

        await container.start();
        await waitUntilRunning(container, 12000);
        await ensureDir(container, '/home/student/workspace');
        await ensureDir(container, '/home/student/cloud');

        const info = await container.inspect();
        console.log(`[Docker] Container creat si pornit: ${info.Id.slice(0,12)}`);
        return info.Id;

    } catch (err) {
        console.error('[Docker] createContainerForUser error:', err.message);
        throw err;
    }
}

/**
 * Opreste si sterge complet containerul unui user.
 * Apelat cand contul este sters.
 */
async function removeContainerForUser(userId) {
    const containerName = `eccc-user-${userId}`;
    console.log(`[Docker] Stergere container: ${containerName}`);
    try {
        const container = docker.getContainer(containerName);
        try { await container.stop({ t: 3 }); } catch (e) { /* ignoram daca nu ruleaza */ }
        await container.remove({ force: true });
        console.log(`[Docker] Container ${containerName} sters.`);
        return true;
    } catch (err) {
        // 404 = containerul nici nu exista, e ok
        if (err.statusCode === 404) return true;
        console.error('[Docker] removeContainer error:', err.message);
        return false;
    }
}

// ═══════════════════════════════════════════════════════════════
//  TERMINAL STREAM
// ═══════════════════════════════════════════════════════════════
async function getContainerStream(userId, projectName, projectPath) {
    const containerName = `eccc-user-${userId}`;
    const container     = docker.getContainer(containerName);
    const workPath      = projectPath ? validateProjectDirectory(projectPath) : projectName
        ? posix.dirname(mainFile(projectName, 'python'))
        : `/home/student/workspace`;

    if (projectPath) await accessProjectDirectory(container, 'inspect', { path: workPath });
    else await ensureDir(container, workPath);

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
        Cmd: ['setpriv', '--no-new-privs', '--', '/bin/bash', '-c', 'exec /bin/bash --rcfile <(printf "%s\\n" "$1") -i', 'educode', bashrc],
        Env: ['TERM=xterm-256color', `EDUCODE_START_DIR=${workPath}`],
        AttachStdin: true, AttachStdout: true, AttachStderr: true,
        Tty: true
    };

    try {
        const exec = await container.exec({
            ...shellOptions, User:'student', WorkingDir: workPath
        });
        return await exec.start({ stdin: true, hijack: true, Tty: true });
    } catch (err) {
        console.error('[Docker] getContainerStream error:', err.message);
        try {
            const exec = await container.exec({...shellOptions,User:'student'});
            return await exec.start({ stdin: true, hijack: true, Tty: true });
        } catch (fe) {
            console.error('[Docker] fallback stream error:', fe.message);
            return null;
        }
    }
}

// ═══════════════════════════════════════════════════════════════
//  PROJECT
// ═══════════════════════════════════════════════════════════════
async function setupProjectInContainer(userId, projectName, lang, destination = WORKSPACE_ROOT) {
    validateProjectName(projectName);
    destination = validateProjectDirectory(destination);
    const filePath = mainFile(projectName, lang, `${destination}/${projectName}`);
    const container = docker.getContainer(`eccc-user-${userId}`);
    const template  = lang === 'python'
        ? `def main():\n    print("Hello from EduCode!")\n\nif __name__ == "__main__":\n    main()`
        : lang === 'cpp'
            ? `#include <iostream>\nusing namespace std;\n\nint main() {\n    cout << "Hello from EduCode!" << endl;\n    return 0;\n}`
            : `#include <stdio.h>\n\nint main() {\n    printf("Hello from EduCode!\\n");\n    return 0;\n}`;

    await accessProjectDirectory(container, 'create', { path: destination, name: projectName, fileName: posix.basename(filePath), content: template });
    console.log(`[Docker] Project "${projectName}" (${lang}) setup OK`);
    return { path: posix.dirname(filePath), filePath };
}

async function listProjectDestinations(userId, destination = WORKSPACE_ROOT) {
    return accessProjectDirectory(docker.getContainer(`eccc-user-${userId}`), 'list', { path: destination });
}

async function createProjectFolder(userId, destination, name) {
    return accessProjectDirectory(docker.getContainer(`eccc-user-${userId}`), 'mkdir', { path: destination, name });
}

// ═══════════════════════════════════════════════════════════════
//  SAVE / READ
// ═══════════════════════════════════════════════════════════════
async function readWorkspaceFile(userId, filePath, operation = 'read') {
    return accessFile(docker.getContainer(`eccc-user-${userId}`), filePath, operation);
}
async function writeWorkspaceFile(userId, filePath, content) {
    return accessFile(docker.getContainer(`eccc-user-${userId}`), filePath, 'write', content);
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
    const container = docker.getContainer(`eccc-user-${userId}`);
    const filePath = requestedPath ? validateFilePath(requestedPath) : mainFile(projectName, lang);
    const expected = {python:'.py', cpp:'.cpp', c:'.c'}[lang];
    if (!expected || posix.extname(filePath) !== expected) throw new Error('Unsupported executable file');
    if (!requestedPath) await writeWorkspaceFile(userId, filePath, code);
    else await readWorkspaceFile(userId, filePath); // reject symlinks/non-text/non-files
    const workPath = posix.dirname(filePath);
    // Shell program is constant. Paths are separate positional arguments.
    const shellCmd = lang === 'python' ? 'exec python3 -u "$1"' :
        `out=$(mktemp /tmp/educode-run-XXXXXX) || exit; trap 'rm -f -- "$out"' EXIT; "$2" "$1" -o "$out" -Wall && "$out"`;

    try {
        const exec   = await container.exec({ User:'student', Cmd: ['setpriv','--no-new-privs','--','/bin/bash', '-c', shellCmd, 'educode', filePath, lang === 'cpp' ? 'g++' : 'gcc'], WorkingDir: workPath, AttachStdin: true, AttachStdout: true, AttachStderr: true, Tty: false });
        const stream = await exec.start({ stdin: true, hijack: true, Tty: false });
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
        container.modem.demuxStream(stream,
            forward('stdout'), forward('stderr')
        );
        let finished = false;
        const finish = () => {
            if (!finished) { finished = true; socket.emit('run-finished'); }
            stream.destroy();
        };
        stream.on('end', finish);
        stream.on('close', finish);
        stream.on('error', finish);
        return stream;
    } catch (err) {
        socket.emit('run-output', { type: 'stderr', text: '[EduCode Error] ' + err.message + '\n' });
        socket.emit('run-finished');
        return null;
    }
}

async function checkSyntaxInContainer(userId, projectName, code, lang, requestedPath) {
    const filePath = requestedPath ? validateFilePath(requestedPath) : mainFile(projectName, lang);
    if (!{python:'.py', cpp:'.cpp', c:'.c'}[lang] || posix.extname(filePath) !== {python:'.py', cpp:'.cpp', c:'.c'}[lang]) throw new Error('Unsupported source file');
    if (!requestedPath) await writeWorkspaceFile(userId, filePath, code);
    else await readWorkspaceFile(userId, filePath);
    const container = docker.getContainer(`eccc-user-${userId}`);
    const script = `import ast,sys
try:
    with open(sys.argv[1], encoding='utf-8') as f: ast.parse(f.read(), filename=sys.argv[1])
except SyntaxError as e:
    print(f"{sys.argv[1]}:{e.lineno}:{e.offset or 1}: error: {e.msg}")
    sys.exit(1)
`;
    const Cmd = lang === 'python' ? ['python3', '-c', script, filePath] :
        [lang === 'cpp' ? 'g++' : 'gcc', '-fsyntax-only', '-Wall', '-fmax-errors=0', filePath];
    const exec = await container.exec({Cmd, User:'student', WorkingDir:posix.dirname(filePath), AttachStdout:true, AttachStderr:true, Tty:false});
    const stream = await exec.start({detach:false});
    return new Promise((resolve, reject) => {
        const chunks = [];
        const sink = {write:d => chunks.push(Buffer.from(d))};
        container.modem.demuxStream(stream, sink, sink);
        stream.on('error', reject);
        stream.on('end', async () => {
            stream.destroy();
            try {
                const output = Buffer.concat(chunks).toString('utf8');
                const result = await exec.inspect();
                if (result.ExitCode && !output) throw new Error('Syntax check failed');
                resolve(output);
            } catch (e) { reject(e); }
        });
    });
}

// ═══════════════════════════════════════════════════════════════
//  FILE SYSTEM
// ═══════════════════════════════════════════════════════════════
async function listFilesInContainer(userId,dirPath){return manage(docker.getContainer('eccc-user-'+userId),'list',dirPath);}
async function readFilePreviewFromContainer(userId,filePath){return readWorkspaceFile(userId,filePath,'snippet');}
async function createFileInContainer(userId,dirPath,fileName,content){
 require('./projectDirectories').validateFolderName(fileName);
 if(typeof content!=='string'||Buffer.byteLength(content)>5*1024*1024)throw Error('Text file exceeds 5 MB');
 return manage(docker.getContainer('eccc-user-'+userId),'create',validateProjectDirectory(dirPath)+'/'+fileName,{content});
}
async function deleteInContainer(userId,path){return manage(docker.getContainer('eccc-user-'+userId),'delete',path);}
async function renameInContainer(userId,oldPath,newPath){return manage(docker.getContainer('eccc-user-'+userId),'rename',oldPath,{destination:newPath});}
async function copyInContainer(userId,sourcePath,destPath){return manage(docker.getContainer('eccc-user-'+userId),'copy',sourcePath,{destination:destPath});}
async function mkdirInContainer(userId,path){return manage(docker.getContainer('eccc-user-'+userId),'mkdir',path);}

module.exports = {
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
 return manage(docker.getContainer('eccc-user-'+userId),'upload',validateProjectDirectory(targetPath)+'/'+fileName,{size:bytes.length,bytes});
}
module.exports.uploadFileToContainer=uploadFileToContainer;
