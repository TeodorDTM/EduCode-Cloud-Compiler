"""Fixed program passed to isolated Python in a file worker."""
import base64
import codecs
import ctypes
import errno
import hashlib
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
PREFIX = ".synq-part-"
stage = "resolve"
linked = False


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
                os.fsync(fd)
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


def component(name):
    if (not name.strip() or name in (".", "..") or name.startswith(PREFIX)
            or any(c in '/\\:*?"<>|' or ord(c) < 32 or ord(c) == 127 for c in name)
            or len(name.encode()) > 255):
        raise Limit("INVALID_NAME")
    return name


def info_at(fd, name):
    try:
        info = os.stat(name, dir_fd=fd, follow_symlinks=False)
    except FileNotFoundError:
        return None
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise Limit("UNSAFE")
    return info


def regular(fd, name, writable=False):
    # Pin without opening a device or FIFO, as in recovery_tree.py.
    global stage
    stage = "pin"
    pin = os.open(name, os.O_PATH | os.O_NOFOLLOW, dir_fd=fd)
    try:
        info = os.fstat(pin)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise Limit("UNSAFE")
        stage = "reopen"
        return open("/proc/self/fd/" + str(pin), "r+b" if writable else "rb")
    finally:
        os.close(pin)


def signature(info):
    return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns,
            info.st_nlink, info.st_mode)


def version(data, info):
    # Device/inode numbers may belong to a different runsc instance on the next read.
    return revision(hashlib.sha256(data), info)


def revision(digest, info):
    digest.update(f":{info.st_size}:{info.st_mtime_ns}:{info.st_mode}".encode())
    return digest.hexdigest()


def snapshot(fd, name, source):
    global stage
    stage = "snapshot"
    before = os.fstat(source.fileno())
    length(before.st_size)
    data = source.read(limits["file"] + 1)
    length(len(data))
    if len(data) != before.st_size or signature(before) != signature(info_at(fd, name)):
        raise Limit("BUSY")
    return data, version(data, before)


def move(src, name, dest, new):
    global stage
    stage = "renameat2"
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.renameat2(src, os.fsencode(name), dest, os.fsencode(new), 1):
        err = ctypes.get_errno()
        raise OSError(err, "rename")


def temporary():
    token = r.get("token") or os.urandom(16).hex()
    if len(token) != 32 or any(c not in "0123456789abcdef" for c in token):
        raise ValueError()
    return PREFIX + token


def publish(fd, name, fill, before=None, data=None, expected=None):
    """Only invoked with competing writers quiesced by the manager."""
    global stage, linked
    tmp = temporary()
    stage = "open_temp"
    raw = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=fd)
    moved = False
    try:
        with os.fdopen(raw, "wb") as target:
            stage = "chmod"
            os.fchmod(raw, 0o600)
            stage = "write"
            fill(target)
            target.flush()
            stage = "fsync_file"
            os.fsync(raw)
            stage = "verify_temp"
            staged = os.fstat(raw)
            if staged.st_size != (len(data) if data is not None else expected):
                raise Limit("INTERRUPTED")
            if stat.S_IMODE(staged.st_mode) != 0o600:
                raise Limit("UNSAFE")
        if signature(staged) != signature(info_at(fd, tmp)) or staged.st_uid != os.geteuid():
            raise Limit("UNSAFE")
        if before is None:
            try:
                move(fd, tmp, fd, name)
            except OSError as error:
                # Shared Gofer can reject RENAME_NOREPLACE. Only a fresh,
                # synced regular file may use linkat's atomic no-clobber.
                if error.errno != errno.EINVAL:
                    raise
                stage = "linkat"
                if signature(staged) != signature(info_at(fd, tmp)):
                    raise Limit("UNSAFE")
                os.link(tmp, name, src_dir_fd=fd, dst_dir_fd=fd, follow_symlinks=False)
                moved = linked = True
                stage = "cleanup"
                try:
                    os.unlink(tmp, dir_fd=fd)
                except OSError:
                    # Preserve the intent even though the public file is complete.
                    raise Limit("REAP_REQUIRED")
        else:
            stage = "verify_target"
            if signature(before) != signature(info_at(fd, name)):
                raise Limit("BUSY")
            stage = "replace"
            os.replace(tmp, name, src_dir_fd=fd, dst_dir_fd=fd)
        moved = True
        stage = "fsync_dir"
        os.fsync(fd)
        if data is not None:
            stage = "version"
            return version(data, info_at(fd, name))
    except OSError:
        if moved:
            raise Limit("UNCERTAIN")
        raise
    finally:
        if not moved:
            try:
                os.unlink(tmp, dir_fd=fd)
                os.fsync(fd)
            except OSError:
                stage = "cleanup"
                raise Limit("REAP_REQUIRED")


def alternatives(name):
    stem, ext = os.path.splitext(name)
    for i in range(1, 101):
        yield component(f"{stem} ({i}){ext}")


def digest_file(fd, name, source):
    before = os.fstat(source.fileno())
    left = length(before.st_size)
    digest = hashlib.sha256()
    while left:
        block = source.read(min(left, 65536))
        if not block:
            raise Limit("BUSY")
        digest.update(block)
        left -= len(block)
    if signature(before) != signature(info_at(fd, name)):
        raise Limit("BUSY")
    return digest, before


def staged_upload():
    home = directory(r["home"])
    token = r["stageToken"]
    if len(token) != 32 or any(c not in "0123456789abcdef" for c in token):
        raise ValueError()
    tmp = PREFIX + token
    if op == "uploadAbort":
        r["token"] = token
        reap(home, r["home"].count("/"))
        return {}

    total = length(r["total"])
    if op == "uploadStart":
        fd, name = parent(r["path"])
        info_at(fd, name)
        if os.fstat(fd).st_dev != os.fstat(home).st_dev:
            raise Limit("UNSAFE")
        raw = os.open(tmp, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600, dir_fd=home)
        try:
            # Charge real blocks and an inode now, including on Gofer without fallocate.
            with os.fdopen(raw, "wb") as target:
                os.fchmod(raw, 0o600)
                zero = bytes(65536)
                for offset in range(0, total, len(zero)):
                    target.write(zero[:total - offset])
                target.flush()
                os.fsync(raw)
                if os.fstat(raw).st_size != total:
                    raise Limit("INTERRUPTED")
            os.fsync(home)
        except Exception:
            os.unlink(tmp, dir_fd=home)
            os.fsync(home)
            raise
        return {}

    with regular(home, tmp, writable=op == "uploadChunk") as source:
        info = os.fstat(source.fileno())
        if (info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o600 or info.st_size != total
                or signature(info) != signature(info_at(home, tmp))):
            raise Limit("UNSAFE")
        if op == "uploadChunk":
            offset = r["index"] * r["chunkSize"]
            if offset < 0 or r["size"] != min(r["chunkSize"], total - offset):
                raise Limit("INTERRUPTED")
            data = payload()
            if os.pwrite(source.fileno(), data, offset) != len(data):
                raise Limit("INTERRUPTED")
            os.fsync(source.fileno())
            return {}
        if op != "uploadFinish":
            raise ValueError()
        digest = hashlib.sha256()

        def fill(target):
            for offset in range(0, total, 65536):
                block = source.read(min(total - offset, 65536))
                digest.update(block)
                target.write(block)
            if signature(info) != signature(info_at(home, tmp)) or digest.hexdigest() != r["sha256"]:
                raise Limit("HASH_MISMATCH")

        fd, name = parent(r["path"])
        result = store(fd, name, None, fill)
        if "code" in result:
            return result
        try:
            result.update(size=total, sha256=digest.hexdigest(), version=revision(digest, info_at(fd, result["fileName"])))
            os.unlink(tmp, dir_fd=home)
            os.fsync(home)
        except Exception:
            raise Limit("UNCERTAIN")
        return result


def store(fd, name, data, fill=None):
    global stage
    stage = "target"
    before = info_at(fd, name)
    choice = r.get("choice", "new")
    overwrite = op == "write" or choice == "replace"
    if overwrite and not r.get("baseVersion"):
        raise Limit("BASE_REQUIRED")
    if overwrite and before is None:
        raise Limit("MISSING")
    if before is not None:
        if choice == "keep":
            for candidate in alternatives(name):
                if info_at(fd, candidate) is None:
                    name, before = candidate, None
                    break
            else:
                raise Limit("EXISTS")
        else:
            if before.st_size > limits["file"]:
                return dict(code="CONFLICT" if overwrite else "EXISTS", version="metadata-" + version(b"", before))
            with regular(fd, name) as f:
                if fill:
                    current = revision(*digest_file(fd, name, f))
                else:
                    disk, current = snapshot(fd, name, f)
            if not overwrite:
                return dict(code="EXISTS", version=current)
            if op == "write" and disk == data:
                # Lost acknowledgement or convergent edits. No second rename.
                return dict(version=current, unchanged=True)
            if r["baseVersion"] != current:
                return dict(code="CONFLICT", version=current)
    if fill:
        token = publish(fd, name, fill, before, expected=r["total"])
    else:
        token = publish(fd, name, lambda f: f.write(data), before, data)
    return dict(result=True, fileName=name, version=token)


def public_sibling(fd, meta):
    # Never open or unlink the public name. Both names must still refer to
    # the very same regular inode in this directory, without following links.
    def matches(name):
        try:
            return os.path.samestat(meta, os.stat(component(name), dir_fd=fd, follow_symlinks=False))
        except FileNotFoundError:
            return False

    if not r.get("newName"):
        return False
    name = component(r["newName"])
    return matches(name) or (r.get("keep") is True and any(map(matches, alternatives(name))))


def reap(fd, depth):
    # Only the exact manager-issued name, never a wildcard or a student-supplied path.
    tmp = temporary()
    try:
        meta = os.stat(tmp, dir_fd=fd, follow_symlinks=False)
    except FileNotFoundError:
        meta = None
    else:
        if (not stat.S_ISREG(meta.st_mode) or meta.st_uid != os.geteuid()
                or stat.S_IMODE(meta.st_mode) != 0o600 or meta.st_nlink not in (1, 2)):
            raise Limit("UNSAFE")
    paired = meta and meta.st_nlink == 2
    confirmed = False
    if r.get("recursive") and depth > r["path"].count("/"):
        # A tree copy chooses leaf names in the worker. Check siblings
        # during the same bounded traversal of the recorded destination.
        with os.scandir(fd) as entries:
            for entry in entries:
                visit(entry.name, depth + 1)
                if entry.is_dir(follow_symlinks=False):
                    child = os.open(entry.name, D, dir_fd=fd)
                    try:
                        reap(child, depth + 1)
                    finally:
                        os.close(child)
                elif (paired and r.get("newName") == r["recursive"] and not entry.name.startswith(PREFIX)
                      and os.path.samestat(meta, entry.stat(follow_symlinks=False))):
                    component(entry.name)
                    confirmed = True
    elif paired:
        confirmed = public_sibling(fd, meta)
    if meta:
        if paired and not confirmed:
            raise Limit("UNSAFE")
        # The recursive walk may have taken time. Recheck before unlinking.
        if signature(meta) != signature(os.stat(tmp, dir_fd=fd, follow_symlinks=False)):
            raise Limit("UNSAFE")
        os.unlink(tmp, dir_fd=fd)
    os.fsync(fd)


def length(size):
    if type(size) is not int or not 0 <= size <= limits["file"]:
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
    if dest is not None:
        component(name)
        component(new)
    mode = os.stat(name, dir_fd=src, follow_symlinks=False).st_mode
    if stat.S_ISDIR(mode):
        a = os.open(name, D, dir_fd=src)
        b = None
        try:
            if dest is not None:
                os.mkdir(new, 0o700, dir_fd=dest)
                partial = True
                os.fsync(dest)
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
        with regular(src, name) as source:
            publish(dest, new, lambda target: transfer(source, target),
                    expected=os.fstat(source.fileno()).st_size)
            partial = True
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
            if item.name.startswith(PREFIX):
                continue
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
    global stage
    stage = "payload"
    size = length(r["size"])
    data = sys.stdin.buffer.read(size)
    if len(data) != size:
        raise Limit("INTERRUPTED")
    return data


def sample(fd, name, source):
    before = os.fstat(source.fileno())
    size = before.st_size
    if size > limits["file"]:
        return dict(kind="metadata", size=size, text="")
    data = os.pread(source.fileno(), min(size, 4096), 0)
    if len(data) != min(size, 4096) or signature(before) != signature(info_at(fd, name)):
        raise Limit("BUSY")
    if not size:
        return dict(kind="empty", size=0, text="")
    try:
        text = codecs.getincrementaldecoder("utf-8-sig")("strict").decode(data, final=size == len(data))
        if all(c in "\r\n\t" or ord(c) >= 32 and not 127 <= ord(c) <= 159 for c in text):
            return dict(kind="text", size=size, text=text)
    except UnicodeDecodeError:
        pass
    return dict(kind="hex", size=size, text=data.hex(" "))


def download(fd, name, source):
    # First pass binds the validator to the same pinned object as the stream.
    digest, before = digest_file(fd, name, source)
    token = revision(digest.copy(), before)
    size = before.st_size
    start, stop, status = 0, size, 200
    if "range" in r and r.get("ifRange", token) == token:
        first, last = r["range"]
        if first is None:
            start = max(0, size - last)
        else:
            start = first
            if last is not None:
                stop = min(size, last + 1)
        if start >= stop:
            start = stop = 0
            status = 416
        else:
            status = 206
    header = dict(success=True, size=size, version=token, sha256=digest.hexdigest(),
                  start=start, length=stop-start, status=status)
    source.seek(start)
    out = sys.stdout.buffer
    out.write(json.dumps(header).encode() + b"\n")
    left = stop - start
    while left:
        block = source.read(min(left, 65536))
        if not block:
            raise Limit("INTERRUPTED")
        out.write(block)
        left -= len(block)
    if signature(before) != signature(info_at(fd, name)):
        raise Limit("BUSY")
    out.flush()
    raise SystemExit(0)


def workspace(path):
    fd, name = parent(path)
    if op == "write":
        return store(fd, name, payload())
    with regular(fd, name) as f:
        size = os.fstat(f.fileno()).st_size
        if op == "sample":
            return sample(fd, name, f)
        if op == "download":
            return download(fd, name, f)
        if op == "snippet":
            data = f.read(4096)
            text = codecs.getincrementaldecoder("utf-8-sig")("strict").decode(data, final=size <= len(data))
            if any(ord(c) < 32 and ord(c) not in (9, 10, 13) for c in text):
                raise ValueError()
            return dict(content="\n".join(text.splitlines()[:14]))
        if op in ("inspect", "version") and size > limits["file"]:
            return dict(size=size, binary=True, version="metadata-" + version(b"", os.fstat(f.fileno())))
        data, token = snapshot(fd, name, f)
        if op == "version":
            return dict(version=token)
        if op == "binary":
            return dict(content=base64.b64encode(data).decode("ascii"))
        if op == "inspect":
            try:
                text = data.decode()
                if all(ord(c) >= 32 or ord(c) in (9, 10, 13) for c in text):
                    return dict(size=size, binary=False, content=text, version=token)
            except UnicodeDecodeError:
                pass
            return dict(size=size, binary=True, version=token)
        return dict(content=data.decode(), version=token)


def perform():
    global partial
    # Only the student home is persistent across workers. Reject operations
    # elsewhere instead of reporting success on a disposable directory.
    if "home" in r:
        for key in ("path", "filePath", "destination"):
            if key not in r:
                continue
            path = r[key]
            if not (path == r["home"] or path.startswith(r["home"] + "/")):
                raise ValueError()
            if len(path.encode()) > 4095 or path.count("/") > limits["depth"]:
                raise Limit("PATH_LIMIT")
            for part in path.split("/")[1:]:
                component(part)
        for key in ("name", "fileName"):
            if key in r:
                component(r[key])
    if op in ("uploadStart", "uploadChunk", "uploadFinish", "uploadAbort"):
        return staged_upload()
    if op == "reap":
        try:
            fd = directory(r["path"])
        except FileNotFoundError:
            return {}
        reap(fd, r["path"].count("/"))
        if r.get("recursive"):
            try:
                child = os.open(component(r["recursive"]), D, dir_fd=fd)
            except (FileNotFoundError, NotADirectoryError):
                return {}
            fds.append(child)
            reap(child, r["path"].count("/") + 1)
        return {}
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
            os.mkdir(r["name"], 0o700, dir_fd=fd)
            os.fsync(fd)
            partial = True
            path = os.path.join(path, r["name"])
            if data is not None:
                project = os.open(r["name"], D, dir_fd=fd)
                fds.append(project)
                try:
                    publish(project, r["fileName"], lambda f: f.write(data), expected=len(data))
                except Exception:
                    if os.stat(r["name"], dir_fd=fd, follow_symlinks=False).st_ino == os.fstat(project).st_ino:
                        try:
                            os.rmdir(r["name"], dir_fd=fd)
                            os.fsync(fd)
                            partial = False
                        except OSError:
                            pass
                    raise
        return dict(path=path)
    fd, name = parent(path)
    if op == "mkdir":
        os.mkdir(name, 0o700, dir_fd=fd)
        os.fsync(fd)
    elif op in ("create", "upload"):
        if op == "create" and info_at(fd, name):
            raise FileExistsError()
        return store(fd, name, payload())
    elif op == "delete":
        recurse(fd, name, path.count("/"))
    elif op in ("rename", "copy"):
        dest, new = parent(r["destination"])
        if op == "copy":
            recurse(fd, name, max(path.count("/"), r["destination"].count("/")), dest, new)
        else:
            if not stat.S_ISDIR(os.stat(name, dir_fd=fd, follow_symlinks=False).st_mode):
                info_at(fd, name)
            move(fd, name, dest, new)
            partial = True
            os.fsync(dest)
            os.fsync(fd)
    else:
        raise ValueError()
    return dict(result=True)


try:
    result = perform()
    if linked:
        result["publication"] = "linkat"
    print(json.dumps(dict(success="code" not in result, **result)))
    if "code" in result:
        sys.exit(75)
except Exception as error:
    code = "DESTINATION"
    if isinstance(error, Limit):
        code = str(error)
    elif isinstance(error, FileExistsError):
        code = "EXISTS"
    elif isinstance(error, OSError) and error.errno in (errno.EDQUOT, errno.ENOSPC):
        code = "NO_SPACE"
    cause = error if isinstance(error, OSError) else error.__context__
    number = errno.errorcode.get(cause.errno) if isinstance(cause, OSError) else None
    print(json.dumps(dict(success=False, code=code, partial=partial, stage=stage, errno=number)))
    sys.exit({"FILE_LIMIT": 70, "ENTRY_LIMIT": 71, "PATH_LIMIT": 72, "TIMEOUT": 73, "REAP_REQUIRED": 76}.get(code, 75))
finally:
    for fd in reversed(fds):
        os.close(fd)
