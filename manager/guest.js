'use strict';
// Fixed programs, invoked only inside the verified student sandbox.
// Traverse using directory descriptors and O_NOFOLLOW, including the root.
// All access uses the container's student account and rejects symlink redirection.
const FILE_SCRIPT = `
import os, sys, json, stat, base64, codecs
request = json.loads(sys.stdin.buffer.readline())
size = request.get('size', 0)
payload = sys.stdin.buffer.read(size)
if len(payload) != size: raise ValueError('Incomplete data')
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
                data = payload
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

// Open every path component without following symlinks. mkdir is exclusive:
// creating a project can never overwrite an existing folder or source file.
const PROJECT_DIRECTORY_SCRIPT = `
import os, sys, json, stat, errno
request = json.loads(sys.stdin.buffer.readline())
size = request.get('size', 0)
payload = sys.stdin.buffer.read(size)
if len(payload) != size: raise ValueError('Incomplete data')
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
                source.write(payload.decode('utf8'))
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

const SCRIPT=String.raw`
import os,sys,json,stat,shutil,ctypes
r=json.loads(sys.stdin.buffer.readline())
if r['operation']=='create':
    payload=sys.stdin.buffer.read(r['size'])
    if len(payload)!=r['size']: raise ValueError('Incomplete data')
D=os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW
fds=[]
def directory(path):
    fd=os.open('/',D);fds.append(fd)
    for part in path.strip('/').split('/'):
        if not part: continue
        fd=os.open(part,D,dir_fd=fd);fds.append(fd)
    return fd
def parent(path):
    base,name=os.path.split(path)
    if not name or name in ('.','..'): raise ValueError('Invalid name')
    return directory(base),name
def regular(fd,name,flags,mode=0o600):
    target=os.open(name,flags|os.O_NOFOLLOW|os.O_NONBLOCK,mode,dir_fd=fd)
    if not stat.S_ISREG(os.fstat(target).st_mode):
        os.close(target);raise ValueError('Only regular files are supported')
    return target
def remove(fd,name):
    entry=os.stat(name,dir_fd=fd,follow_symlinks=False)
    if stat.S_ISDIR(entry.st_mode):
        child=os.open(name,D,dir_fd=fd)
        try:
            for item in os.listdir(child): remove(child,item)
        finally: os.close(child)
        os.rmdir(name,dir_fd=fd)
    else: os.unlink(name,dir_fd=fd)
def copy(src,name,dst,new,depth=0):
    if depth>64: raise ValueError('Folder nesting limit exceeded')
    entry=os.stat(name,dir_fd=src,follow_symlinks=False)
    if stat.S_ISDIR(entry.st_mode):
        a=os.open(name,D,dir_fd=src);b=None
        try:
            os.mkdir(new,0o700,dir_fd=dst);b=os.open(new,D,dir_fd=dst)
            for item in os.listdir(a):copy(a,item,b,item,depth+1)
        finally:
            os.close(a)
            if b is not None:os.close(b)
    elif stat.S_ISREG(entry.st_mode):
        a=regular(src,name,os.O_RDONLY);b=None
        try:
            b=regular(dst,new,os.O_WRONLY|os.O_CREAT|os.O_EXCL)
            with os.fdopen(a,'rb',closefd=False) as source,os.fdopen(b,'wb',closefd=False) as target:shutil.copyfileobj(source,target,65536)
        finally:
            os.close(a)
            if b is not None:os.close(b)
    else:raise ValueError('Symlinks and special files cannot be copied')
try:
    op=r['operation'];p=r['path'];result=True
    if op=='list':
        fd=directory(p);result=[]
        for name in os.listdir(fd):
            info=os.stat(name,dir_fd=fd,follow_symlinks=False)
            if stat.S_ISDIR(info.st_mode) or stat.S_ISREG(info.st_mode):result.append(dict(name=name,isDir=stat.S_ISDIR(info.st_mode),size=info.st_size,mtime=int(info.st_mtime)))
        result.sort(key=lambda v:(not v['isDir'],v['name'].lower()))
    else:
        fd,name=parent(p)
        if op=='mkdir':os.mkdir(name,0o700,dir_fd=fd)
        elif op=='create':
            with os.fdopen(regular(fd,name,os.O_WRONLY|os.O_CREAT|os.O_EXCL),'wb') as f:f.write(payload)
        elif op=='upload':
            # Opening and type validation precede truncation; no root tar extraction.
            with os.fdopen(regular(fd,name,os.O_WRONLY|os.O_CREAT),'wb') as f:
                f.truncate(0);left=r['size']
                while left:
                    data=sys.stdin.buffer.read(min(65536,left))
                    if not data:raise ValueError('Incomplete upload')
                    f.write(data);left-=len(data)
        elif op=='delete':remove(fd,name)
        elif op in ('rename','copy'):
            dest,new=parent(r['destination'])
            if op=='copy':copy(fd,name,dest,new)
            else:
                libc=ctypes.CDLL(None,use_errno=True)
                if libc.renameat2(fd,os.fsencode(name),dest,os.fsencode(new),1)!=0:raise OSError(ctypes.get_errno(),'Cannot move file (destination must not exist)')
        else:raise ValueError('Unknown operation')
    print(json.dumps(dict(success=True,result=result)))
except Exception as error:
    print(json.dumps(dict(success=False,error=str(error))));sys.exit(1)
finally:
    for fd in reversed(fds):os.close(fd)
`;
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
const script = `import sys
try:
    if len(sys.argv) > 2:
        data = sys.stdin.buffer.read(int(sys.argv[2]))
        if len(data) != int(sys.argv[2]): sys.exit(1)
        source = data.decode('utf8')
    else:
        with open(sys.argv[1], encoding='utf-8') as f: source = f.read()
    compile(source, sys.argv[1], 'exec')
except SyntaxError as e:
    print(f"{sys.argv[1]}:{e.lineno}:{e.offset or 1}: error: {e.msg}")
    sys.exit(1)
`;

module.exports={FILE_SCRIPT,PROJECT_DIRECTORY_SCRIPT,SCRIPT,LANGUAGE_SUPERVISOR,bashrc,script};
