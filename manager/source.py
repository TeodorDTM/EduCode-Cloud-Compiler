"""Fixed launcher in an immutable worker. Never import from home during checks."""
import json
import os
import stat
import subprocess
import sys

mode, path, lang, size = sys.argv[1:]
if mode == 'run' and lang != 'python':
    # Do not let a buffered read consume interactive stdin.
    left = int(size)
    with open('/tmp/run', 'xb') as f:
        while left:
            chunk = os.read(0, min(left, 65536))
            if not chunk:
                sys.exit(1)
            f.write(chunk)
            left -= len(chunk)
    os.chmod('/tmp/run', 0o700)
    os.execl('/tmp/run', '/tmp/run')

if size:
    data = sys.stdin.buffer.read(int(size))
    if len(data) != int(size):
        sys.exit(1)
else:
    d = os.O_DIRECTORY | os.O_NOFOLLOW
    fd = os.open('/', d)
    parts = path.split('/')[1:]
    for part in parts[:-1]:
        child = os.open(part, d, dir_fd=fd)
        os.close(fd)
        fd = child
    source = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
    os.close(fd)
    if not stat.S_ISREG(os.fstat(source).st_mode):
        sys.exit(1)
    with os.fdopen(source, 'rb') as f:
        data = f.read(5242881)
    if len(data) > 5242880:
        sys.exit(70)

if lang == 'python':
    try:
        program = compile(data, path, 'exec')
    except SyntaxError as e:
        print(f"{path}:{e.lineno}:{e.offset or 1}: error: {e.msg}")
        sys.exit(1)
    if mode == 'run':
        sys.argv = [path]
        sys.path.insert(0, os.path.dirname(path))
        namespace = vars(sys.modules['__main__'])
        namespace['__file__'] = path
        exec(program, namespace)
else:
    compiler = '/usr/bin/g++' if lang == 'cpp' else '/usr/bin/gcc'
    flags = [compiler, '-x', 'c++' if lang == 'cpp' else 'c', '-iquote', os.path.dirname(path),
             '-Wall', '-fmax-errors=50', '-', '-o', '/tmp/run']
    header = ('#line 1 ' + json.dumps(path, ensure_ascii=False) + '\n').encode()
    result = subprocess.run(flags, input=header+data, stdout=sys.stderr)
    if result.returncode:
        sys.exit(1)
    if mode == 'artifact':
        with open('/tmp/run', 'rb') as f:
            while chunk := f.read(65536):
                sys.stdout.buffer.write(chunk)
