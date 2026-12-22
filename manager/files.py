"""Fixed program passed to isolated Python in a file worker."""
import base64
import codecs
import ctypes
import json
import os
import stat
import sys
import time

r = json.loads(sys.argv[1] if len(sys.argv) == 2 else sys.stdin.buffer.readline(32768))
op = r["operation"]
limits = r["limits"]
deadline = time.monotonic() + limits["ms"] / 1000
remaining = limits["entries"]
budget = limits["bytes"]
partial = False
D = os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY
fds = []


class Limit(Exception):
    pass


def visit(name, depth):
    global remaining
    if time.monotonic() >= deadline:
        raise Limit("TIMEOUT")
    if depth > limits["depth"] or len(os.fsencode(name)) > limits["name"]:
        raise Limit("PATH_LIMIT")
    remaining -= 1
    if remaining < 0:
        raise Limit("ENTRY_LIMIT")


def directory(path, create=False):
    fd = os.open("/", D)
    fds.append(fd)
    for part in filter(None, path.split("/")):
        if create:
            try:
                os.mkdir(part, 0o700, dir_fd=fd)
            except FileExistsError:
                pass
        fd = os.open(part, D, dir_fd=fd)
        fds.append(fd)
    return fd


def parent(path):
    base, name = os.path.split(path)
    if name in ("", ".", ".."):
        raise ValueError()
    return directory(base), name


def regular(fd, name, flags):
    target = os.open(name, flags | os.O_NONBLOCK | os.O_NOFOLLOW, 0o600, dir_fd=fd)
    if not stat.S_ISREG(os.fstat(target).st_mode):
        os.close(target)
        raise ValueError()
    return os.fdopen(target, 'rb' if flags == os.O_RDONLY else 'r+b' if flags & os.O_RDWR else 'wb')


def length(size):
    if size > limits["file"]:
        raise Limit("FILE_LIMIT")
    return size


def transfer(src, target):
    global budget
    if length(os.fstat(src.fileno()).st_size) > budget:
        raise Limit("FILE_LIMIT")
    total = 0
    while True:
        chunk = src.read(65536)
        if not chunk:
            return
        total = length(total + len(chunk))
        budget -= len(chunk)
        if budget < 0:
            raise Limit("FILE_LIMIT")
        target.write(chunk)


def recurse(src, name, depth, dest=None, new=None):
    global partial
    visit(name, depth)
    mode = os.stat(name, dir_fd=src, follow_symlinks=False).st_mode
    if stat.S_ISDIR(mode):
        a = os.open(name, D, dir_fd=src)
        b = None
        try:
            if dest is not None:
                os.mkdir(new, 0o700, dir_fd=dest)
                partial = True
                b = os.open(new, D, dir_fd=dest)
            with os.scandir(a) as entries:
                for entry in entries:
                    recurse(a, entry.name, depth + 1, b, entry.name)
        finally:
            os.close(a)
            if b is not None:
                os.close(b)
        if dest is None:
            os.rmdir(name, dir_fd=src)
            partial = True
    elif dest is None:
        os.unlink(name, dir_fd=src)
        partial = True
    elif stat.S_ISREG(mode):
        with regular(src, name, os.O_RDONLY) as source:
            length(os.fstat(source.fileno()).st_size)
            with regular(dest, new, os.O_CREAT | os.O_EXCL | os.O_WRONLY) as target:
                partial = True
                transfer(source, target)
    else:
        raise ValueError()


def listing(path, projects):
    fd = directory(path)
    rows = []
    with os.scandir(fd) as entries:
        for index, item in enumerate(entries):
            if index >= limits["listing"]:
                raise Limit("ENTRY_LIMIT")
            visit(item.name, path.rstrip('/').count('/') + 1)
            info = item.stat(follow_symlinks=False)
            folder = stat.S_ISDIR(info.st_mode)
            if projects:
                if folder:
                    rows.append(dict(name=item.name, path=os.path.join(path, item.name)))
            elif folder or stat.S_ISREG(info.st_mode):
                rows.append(dict(name=item.name, isDir=folder, size=info.st_size, mtime=int(info.st_mtime)))
    rows.sort(key=lambda i: (not i.get("isDir", True), i["name"].casefold()))
    if projects:
        return dict(path=path, directories=rows, writable=os.access(".", os.W_OK | os.X_OK, dir_fd=fd, effective_ids=True))
    return dict(result=rows)


def payload():
    size = length(r["size"])
    data = sys.stdin.buffer.read(size)
    if len(data) != size:
        raise ValueError()
    return data


def workspace(path):
    fd, name = parent(path)
    with regular(fd, name, os.O_RDWR if op == "write" else os.O_RDONLY) as f:
        size = os.fstat(f.fileno()).st_size
        if op == "write":
            f.write(payload())
            f.truncate()
            f.flush()
            os.fsync(f.fileno())
            return {}
        if op == "snippet":
            data = f.read(4096)
            text = codecs.getincrementaldecoder("utf-8-sig")("strict").decode(data, final=size <= len(data))
            if any(ord(c) < 32 and ord(c) not in (9, 10, 13) for c in text):
                raise ValueError()
            return dict(content="\n".join(text.splitlines()[:14]))
        if op == "inspect" and size > limits["file"]:
            return dict(size=size, binary=True)
        length(size)
        data = f.read(limits["file"] + 1)
        length(len(data))
        if op == "binary":
            return dict(content=base64.b64encode(data).decode("ascii"))
        if op == "inspect":
            try:
                text = data.decode()
                if all(ord(c) >= 32 or ord(c) in (9, 10, 13) for c in text):
                    return dict(size=size, binary=False, content=text)
            except UnicodeDecodeError:
                pass
            return dict(size=size, binary=True)
        return dict(content=data.decode())


def perform():
    global partial
    # Only the student home is persistent across workers. Reject operations
    # elsewhere instead of reporting success on a disposable directory.
    if "home" in r:
        for path in (r["path"], r.get("destination", r["path"])):
            if not (path == r["home"] or path.startswith(r["home"] + "/")):
                raise ValueError()
    if "filePath" in r:
        return workspace(r["filePath"])
    path = r["path"]
    if op in ("init", "mkdirWorkspace"):
        directory(path, True)
        if op == "init":
            directory("/home/student/cloud", True)
        return {}
    if op in ("list", "projectList"):
        return listing(path, op == "projectList")
    if op.startswith("project"):
        fd = directory(path)
        if op != "projectInspect":
            data = payload() if op == "projectCreate" else None
            os.mkdir(r["name"], 0o755, dir_fd=fd)
            partial = True
            path = os.path.join(path, r["name"])
            if data is not None:
                project = os.open(r["name"], D, dir_fd=fd)
                fds.append(project)
                try:
                    with regular(project, r["fileName"], os.O_CREAT | os.O_WRONLY | os.O_EXCL) as target:
                        target.write(data)
                except Exception:
                    if os.stat(r["name"], dir_fd=fd, follow_symlinks=False).st_ino == os.fstat(project).st_ino:
                        os.rmdir(r["name"], dir_fd=fd)
                    raise
        return dict(path=path)
    fd, name = parent(path)
    if op == "mkdir":
        os.mkdir(name, 0o700, dir_fd=fd)
    elif op == "create":
        data = payload()
        with regular(fd, name, os.O_CREAT | os.O_WRONLY | os.O_EXCL) as f:
            f.write(data)
    elif op == "upload":
        left = length(r["size"])
        with regular(fd, name, os.O_WRONLY | os.O_CREAT) as f:
            f.truncate(0)
            partial = True
            while left:
                chunk = sys.stdin.buffer.read(min(65536, left))
                if not chunk:
                    raise ValueError()
                f.write(chunk)
                left -= len(chunk)
    elif op == "delete":
        recurse(fd, name, path.count("/"))
    elif op in ("rename", "copy"):
        dest, new = parent(r["destination"])
        if op == "copy":
            recurse(fd, name, max(path.count("/"), r["destination"].count("/")), dest, new)
        elif ctypes.CDLL(None).renameat2(fd, os.fsencode(name), dest, os.fsencode(new), 1):
            raise OSError()
    else:
        raise ValueError()
    return dict(result=True)


try:
    print(json.dumps(dict(success=True, **perform())))
except Exception as error:
    code = str(error) if isinstance(error, Limit) else "EXISTS" if isinstance(error, FileExistsError) else "DESTINATION"
    print(json.dumps(dict(success=False, code=code, partial=partial)))
    sys.exit({"FILE_LIMIT": 70, "ENTRY_LIMIT": 71, "PATH_LIMIT": 72, "TIMEOUT": 73}.get(code, 1))
finally:
    for fd in reversed(fds):
        os.close(fd)
