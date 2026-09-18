const posix = require('node:path').posix;

const WORKSPACE_ROOT = '/home/student/workspace';
const CLOUD_ROOT = '/home/student/cloud';

function validateProjectDirectory(value) {
    if (typeof value !== 'string' || value.length > 4096 || !value.startsWith('/') || /[\x00-\x1f\x7f\\]/.test(value) || value.split('/').includes('..')) {
        throw new Error('Invalid project destination.');
    }
    const normalized = posix.normalize(value);
    return normalized === '/' ? '/' : normalized.replace(/\/$/, '');
}

function validateFolderName(value) {
    if (typeof value !== 'string' || !value.trim() || value === '.' || value === '..' ||
        /[/\\\x00-\x1f\x7f]/.test(value) || Buffer.byteLength(value, 'utf8') > 255) {
        throw new Error('Use a folder name of up to 255 bytes, without slashes or control characters.');
    }
    return value;
}

function validateProjectName(value) {
    if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(value)) {
        throw new Error('Use 1–80 letters, numbers, underscores or hyphens for the project name.');
    }
    return value;
}

// Open every path component without following symlinks. mkdir is exclusive:
// creating a project can never overwrite an existing folder or source file.
const PROJECT_DIRECTORY_SCRIPT = `
import os, sys, json, stat, errno
request = json.loads(sys.stdin.readline())
fd = None
try:
    fd = os.open('/', os.O_RDONLY | os.O_DIRECTORY)
    for part in filter(None, request['path'].split('/')):
        child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
        os.close(fd)
        fd = child
    if request['operation'] == 'list':
        directories = []
        with os.scandir(fd) as entries:
            for entry in entries:
                if entry.is_dir(follow_symlinks=False):
                    directories.append({'name': entry.name, 'path': os.path.join(request['path'], entry.name)})
        directories.sort(key=lambda item: item['name'].casefold())
        writable = os.access('.', os.W_OK | os.X_OK, dir_fd=fd, effective_ids=True)
        result = {'success': True, 'path': request['path'], 'directories': directories, 'writable': writable}
    elif request['operation'] == 'mkdir':
        os.mkdir(request['name'], mode=0o755, dir_fd=fd)
        result = {'success': True, 'path': os.path.join(request['path'], request['name'])}
    elif request['operation'] == 'create':
        os.mkdir(request['name'], mode=0o755, dir_fd=fd)
        project = os.open(request['name'], os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
        try:
            target = os.open(request['fileName'], os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o644, dir_fd=project)
            with os.fdopen(target, 'w', encoding='utf-8') as source:
                source.write(request['content'])
            result = {'success': True, 'path': os.path.join(request['path'], request['name'])}
        except Exception:
            # Only remove our empty new folder; never remove preexisting data.
            try:
                if os.stat(request['name'], dir_fd=fd, follow_symlinks=False).st_ino == os.fstat(project).st_ino:
                    os.rmdir(request['name'], dir_fd=fd)
            except OSError:
                pass
            raise
        finally:
            os.close(project)
    else:
        result = {'success': True, 'path': request['path']}
    print(json.dumps(result))
except Exception as error:
    exists = isinstance(error, FileExistsError)
    print(json.dumps({'success': False, 'code': 'EXISTS' if exists else 'DESTINATION', 'error': 'A file or folder with this name already exists.' if exists else 'This folder is unavailable or the student account does not have permission for this operation.'}))
    sys.exit(1)
finally:
    if fd is not None:
        os.close(fd)
`;

async function accessProjectDirectory(container, operation, options) {
    const request = { ...options, operation, path: validateProjectDirectory(options.path) };
    if (operation === 'create') validateProjectName(request.name);
    if (operation === 'mkdir') validateFolderName(request.name);
    const exec = await container.exec({
        Cmd: ['python3', '-c', PROJECT_DIRECTORY_SCRIPT], User: 'student',
        AttachStdin: true, AttachStdout: true, AttachStderr: true, Tty: false
    });
    const stream = await exec.start({ stdin: true, hijack: true });
    const result = new Promise((resolve, reject) => {
        const stdout = [], stderr = [];
        container.modem.demuxStream(stream, { write: data => stdout.push(Buffer.from(data)) }, { write: data => stderr.push(Buffer.from(data)) });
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
    stream.write(JSON.stringify(request) + '\n');
    return result;
}

module.exports = { WORKSPACE_ROOT, CLOUD_ROOT, validateProjectDirectory, validateProjectName, validateFolderName, accessProjectDirectory };
