const path = require('node:path').posix;

const ROOT = '/home/student/workspace';
const CLOUD_ROOT = '/home/student/cloud';
function validateFilePath(value) {
    if (typeof value !== 'string' || value.length > 4096 || /[\x00-\x1f\x7f\\]/.test(value) ||
        !value.startsWith('/') || value.split('/').includes('..')) {
        throw new Error('Invalid workspace file path');
    }
    const normalized = path.normalize(value);
    if (normalized.endsWith('/')) throw new Error('Invalid workspace file path');
    return normalized;
}

function mainFile(project, lang, projectPath) {
    if (typeof project !== 'string' || !project || /[/\\]/.test(project)) throw new Error('Invalid project');
    const ext = { python: 'py', cpp: 'cpp', c: 'c' }[lang];
    if (!ext) throw new Error('Unsupported source language');
    const directory = projectPath == null ? `${ROOT}/${project}`
        : require('./projectDirectories').validateProjectDirectory(projectPath);
    return validateFilePath(`${directory}/main.${ext}`);
}

// Traverse using directory descriptors and O_NOFOLLOW, including the root.
// All access uses the container's student account and rejects symlink redirection.
const FILE_SCRIPT = `
import os, sys, json, stat, base64, codecs
request = json.loads(sys.stdin.readline())
try:
    parts = request['filePath'].split('/')[1:]
    fd = os.open('/', os.O_RDONLY | os.O_DIRECTORY)
    try:
        for part in parts[:-1]:
            child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            os.close(fd)
            fd = child
        flags = os.O_NOFOLLOW | os.O_NONBLOCK | (os.O_RDWR if request['operation'] == 'write' else os.O_RDONLY)
        target = os.open(parts[-1], flags, dir_fd=fd)
        with os.fdopen(target, 'r+b' if request['operation'] == 'write' else 'rb') as f:
            if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
                raise ValueError('Only regular files are editable')
            if request['operation'] == 'write':
                data = request['content'].encode('utf-8')
                f.write(data)
                f.truncate()
                f.flush()
                os.fsync(f.fileno())
                result = {'success': True}
            elif request['operation'] == 'snippet':
                # Read only a bounded prefix, without filling a larger file buffer.
                data = os.read(f.fileno(), 4096)
                try:
                    decoder = codecs.getincrementaldecoder('utf-8-sig')('strict')
                    content = decoder.decode(data, final=os.fstat(f.fileno()).st_size <= len(data))
                except UnicodeDecodeError:
                    raise ValueError('Project preview requires UTF-8 text')
                if any(ord(c) < 32 and ord(c) not in (9, 10, 13) for c in content):
                    raise ValueError('Project preview requires UTF-8 text')
                result = {'success': True, 'content': '\\n'.join(content.splitlines()[:14])}
            elif request['operation'] == 'inspect':
                size = os.fstat(f.fileno()).st_size
                result = {'success': True, 'size': size, 'binary': True}
                if size <= 5 * 1024 * 1024:
                    data = f.read()
                    try:
                        content = data.decode('utf-8')
                        if not any(ord(c) < 32 and ord(c) not in (9, 10, 13) for c in content):
                            result.update({'binary': False, 'content': content})
                    except UnicodeDecodeError:
                        pass
            elif request['operation'] == 'binary':
                if os.fstat(f.fileno()).st_size > 150 * 1024 * 1024:
                    raise ValueError('Download limit is 150 MB')
                result = {'success': True, 'content': base64.b64encode(f.read(150 * 1024 * 1024 + 1)).decode('ascii')}
            else:
                data = f.read(5 * 1024 * 1024 + 1)
                if len(data) > 5 * 1024 * 1024: raise ValueError('Text file limit is 5 MB')
                result = {'success': True, 'content': data.decode('utf-8')}
    finally:
        os.close(fd)
    print(json.dumps(result))
except Exception as e:
    print(json.dumps({'success': False, 'error': str(e)}))
    sys.exit(1)
`;

async function accessFile(container, filePath, operation, content) {
    filePath = validateFilePath(filePath);
    if (operation === 'write' && (typeof content !== 'string' || Buffer.byteLength(content)>5*1024*1024)) throw new Error('Content must be text');
    const exec = await container.exec({
        Cmd: ['python3', '-c', FILE_SCRIPT], User: 'student', AttachStdin: true,
        AttachStdout: true, AttachStderr: true, Tty: false
    });
    const stream = await exec.start({ stdin: true, hijack: true });
    const result = new Promise((resolve, reject) => {
        const stdout = [], stderr = [];
        container.modem.demuxStream(stream, { write: d => stdout.push(Buffer.from(d)) }, { write: d => stderr.push(Buffer.from(d)) });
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
    stream.write(JSON.stringify({ filePath, operation, content }) + '\n');
    return result;
}

module.exports = { ROOT, validateFilePath, mainFile, accessFile, FILE_SCRIPT };
