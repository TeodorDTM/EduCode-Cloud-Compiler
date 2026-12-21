"""Linux only. Offline, locked source and fresh private quarantine on verified storage."""
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import stat
import tarfile
import time
from typing import NamedTuple

from storage import require

PLATFORM = ("web", "docker", "containerd", "educode-egress", "students")
MAX_FILE = 8 << 30
MAX_TOTAL = 64 << 30
MAX_ENTRIES = 2_100_000
MAX_PENDING = 100_000
MAX_LINKS = 100_000
MAX_DEPTH = 128
MAX_HOLES = 64 << 20
MAX_DUPLICATED = 64 << 20
MAX_HEADER = 128 << 10
CHUNK = 1 << 20
DIRECTORY = os.O_DIRECTORY | os.O_NOFOLLOW
PIN = os.O_PATH | os.O_NOFOLLOW


class HomeLimits(NamedTuple):
    size: int = 8 << 30
    entries: int = 2_100_000
    depth: int = 96
    seconds: int = 1800


class HomeLimit(ValueError):
    """Fixed reason codes for a refused home."""


class Budget:
    def __init__(self, limits=None):
        self.limits = limits
        self.deadline = time.monotonic() + (limits.seconds if limits else 7200)
        self.entries = self.total = self.holes = self.pending = self.duplicated = 0

    def check(self):
        if time.monotonic() >= self.deadline:
            raise HomeLimit("time")

    def visit(self, path):
        self.check()
        self.entries += 1
        if self.limits:
            if self.entries > self.limits.entries:
                raise HomeLimit("entries")
            if len(path.parts) > self.limits.depth:
                raise HomeLimit("depth")
        require(self.entries <= MAX_ENTRIES and len(path.parts) <= MAX_DEPTH
                and len(os.fsencode(path)) <= 4095)

    def charge(self, size, allocated):
        if self.limits and self.total + size > self.limits.size:
            raise HomeLimit("size")
        require(0 <= size <= MAX_FILE)
        self.total += size
        self.holes += max(0, size - allocated)
        require(self.total <= MAX_TOTAL and self.holes <= MAX_HOLES)

    def duplicate(self, size):
        self.duplicated += size
        require(self.duplicated <= MAX_DUPLICATED)

    def children(self, directory):
        names = []
        with os.scandir(directory) as entries:
            for entry in entries:
                self.check()
                self.pending += 1
                require(self.pending <= MAX_PENDING)
                names.append(entry.name)
        names.sort(reverse=True)
        return names


@contextmanager
def opened(name, flags, parent=None):
    fd = os.open(name, flags, 0o600, dir_fd=parent)
    try:
        yield fd
    finally:
        os.close(fd)


@contextmanager
def descend(root, parts):
    """Walk one component at a time, never resolving a link, including at the root."""
    fd = os.dup(root)
    try:
        for part in parts:
            require(part not in ("", ".", "..") and "/" not in part)
            child = os.open(part, DIRECTORY, dir_fd=fd)
            os.close(fd)
            fd = child
        yield fd
    finally:
        os.close(fd)


@contextmanager
def directory(path):
    require(path.is_absolute())
    with opened("/", DIRECTORY) as root, descend(root, path.parts[1:]) as fd:
        yield fd


def excluded(rel):
    return len(rel.parts) >= 3 and rel.parts[0] == "students" and rel.parts[2] == "home"


def walk(root, platform, budget, visit):
    device = os.fstat(root).st_dev

    def step(parent, name, rel):
        if platform and excluded(rel):
            return
        budget.visit(rel)
        with opened(name, PIN, parent) as fd:
            meta = os.fstat(fd)
            require(meta.st_dev == device)
            visit(fd, meta, rel)
            if stat.S_ISDIR(meta.st_mode):
                with opened(".", DIRECTORY, fd) as folder:
                    names = budget.children(folder)
                    while names:
                        child = names.pop()
                        budget.pending -= 1
                        step(folder, child, rel/child)

    for name in PLATFORM if platform else (".",):
        step(root, name, Path(name))


def regular(fd, meta):
    # Reopen the pinned inode, never a pathname supplied by the student. O_PATH
    # collects type information without opening a device, pipe or endpoint for I/O.
    require(stat.S_ISREG(meta.st_mode))
    return open(f"/proc/self/fd/{fd}", "rb")


@contextmanager
def input_file(path):
    with directory(path.parent) as parent, opened(path.name, PIN, parent) as fd:
        meta = os.fstat(fd)
        require(meta.st_nlink == 1)
        with regular(fd, meta) as source:
            yield source


def link_scope(rel):
    # The legacy migration sees the whole XFS tree. Never count an alias
    # in a different student's home or another writable layer as local.
    parts = rel.parts
    if excluded(rel):
        return parts[:3]
    if parts[:2] == ("docker", "overlay2") and parts[3:4] == ("diff",):
        return parts[:4]
    return ()


class HashingReader:
    def __init__(self, source, budget):
        self.source = source
        self.budget = budget
        self.digest = hashlib.sha256()

    def read(self, size):
        self.budget.check()
        block = self.source.read(size)
        self.digest.update(block)
        return block


def transfer(src, size, budget, target=None):
    digest = hashlib.sha256()
    while size:
        budget.check()
        block = src.read(min(size, CHUNK))
        require(block)
        size -= len(block)
        digest.update(block)
        if target is not None:
            target.write(block)
    return digest.hexdigest()


def tree(base, platform, *, archive=None, copy_to=None, omitted=None, limits=None, legacy_nodes=None):
    """Inventory before data I/O. Preserve the Task 07 digest for data and symlinks."""
    links = {}
    digest = hashlib.sha256()
    scan = Budget(limits)
    data = Budget(limits)

    def inventory(fd, meta, rel):
        if stat.S_ISREG(meta.st_mode):
            scan.charge(meta.st_size, meta.st_blocks * 512)
            if meta.st_nlink > 1:
                group = links.setdefault((meta.st_ino, link_scope(rel)), [meta.st_nlink, 0])
                require(len(links) <= MAX_LINKS and group[0] == meta.st_nlink)
                if group[1]:
                    scan.duplicate(meta.st_size)
                group[1] += 1

    def save(fd, meta, rel):
        info = tarfile.TarInfo(str(rel))
        value = None
        kind = stat.S_IFMT(meta.st_mode)
        if legacy_nodes and rel in legacy_nodes:
            require(not archive and not copy_to and stat.S_ISREG(meta.st_mode)
                    and meta.st_nlink == 1 and meta.st_size == 0)
            kind, value = legacy_nodes[rel]
        elif stat.S_ISDIR(meta.st_mode):
            info.type, info.mode = tarfile.DIRTYPE, 0o700
            if copy_to and rel.parts:
                (copy_to/rel).mkdir(mode=0o700)
        elif stat.S_ISLNK(meta.st_mode):
            value = os.readlink("", dir_fd=fd)
            info.type, info.linkname = tarfile.SYMTYPE, value
            if copy_to:
                (copy_to/rel).symlink_to(value)
        elif stat.S_ISREG(meta.st_mode):
            if meta.st_nlink > 1:
                require(links.get((meta.st_ino, link_scope(rel))) == [meta.st_nlink, meta.st_nlink])
            info.size, info.mode = meta.st_size, 0o600
            data.charge(info.size, meta.st_blocks * 512)
            with regular(fd, meta) as source:
                if archive:
                    reader = HashingReader(source, data)
                    archive.addfile(info, reader)
                    value = reader.digest.hexdigest()
                elif copy_to:
                    with open(copy_to/rel, "xb", opener=private_open) as out:
                        value = transfer(source, info.size, data, out)
                else:
                    value = transfer(source, info.size, data)
                current = os.fstat(fd)
                require(current.st_ctime_ns == meta.st_ctime_ns and current.st_size == info.size)
        else:
            if omitted is not None:
                omitted["endpoints"] += 1
            return
        if archive:
            if not info.isreg():
                archive.addfile(info)
            archive.members.clear()
        digest.update(json.dumps([str(rel),kind,value]).encode()+b"\n")

    require(not (copy_to and archive))
    with directory(base.parent) as parent:
        require(stat.S_ISDIR(os.stat(base.name, dir_fd=parent, follow_symlinks=False).st_mode))
    with directory(base) as root:
        walk(root, platform, scan, inventory)
        require(all(count == seen for count, seen in links.values()))
        if copy_to:
            copy_to.mkdir(mode=0o700)
        data.deadline = scan.deadline
        walk(root, platform, data, save)
    require(data.entries == scan.entries and data.total == scan.total)
    return digest.hexdigest()


def private_open(name, flags):
    return os.open(name, flags | os.O_NOFOLLOW, 0o600)


def safe_member(name):
    require(name and "\0" not in name and len(os.fsencode(name)) <= 4095)
    path = Path(name)
    require(not path.is_absolute() and ".." not in path.parts and len(path.parts) <= MAX_DEPTH
            and all(len(os.fsencode(part)) <= 255 for part in path.parts))
    return path


class ArchiveReader:
    """Bound even extension records read by tarfile before a member is returned."""
    def __init__(self, source):
        self.read_left = MAX_HEADER
        self.source = source
        self.seek, self.tell = source.seek, source.tell

    def read(self, size):
        require(0 <= size <= self.read_left)
        self.read_left -= size
        return self.source.read(size)


def extract(archive, dest, platform=False, *, legacy_nodes=None, strict_links=False):
    """Use one parser. Create only data, private directories and inert link text."""
    budget = Budget()
    dest.mkdir(mode=0o700)
    seen_root = False
    with directory(dest) as root, input_file(archive) as source:
        reader = ArchiveReader(source)
        with tarfile.open(fileobj=reader, mode="r:") as entries:
            while (entry := entries.next()) is not None:
                entries.members.clear()
                rel = safe_member(entry.name)
                budget.visit(rel)
                if platform:
                    require(rel.parts and rel.parts[0] in PLATFORM and not excluded(rel))
                require(entry.size >= 0 and (entry.isreg() or entry.size == 0))
                reader.read_left = entry.size
                if not rel.parts:
                    require(entry.isdir() and not seen_root)
                    seen_root = True
                else:
                    with descend(root, rel.parts[:-1]) as parent:
                        if legacy_nodes is not None and (entry.issym() or entry.isdev()):
                            # Preserve old digest inputs without ever materializing a
                            # link, FIFO or device. Exclusive empty files reserve names.
                            require(len(legacy_nodes) < 4096)
                            if entry.issym():
                                require(0 < len(os.fsencode(entry.linkname)) <= 4095)
                                node = stat.S_IFLNK, entry.linkname
                            elif entry.isfifo():
                                node = stat.S_IFIFO, None
                            else:
                                require(entry.ischr() or entry.isblk())
                                node = (stat.S_IFCHR if entry.ischr() else stat.S_IFBLK,
                                        os.makedev(entry.devmajor, entry.devminor))
                            with opened(rel.name, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, parent) as fd:
                                os.fchmod(fd, 0o600)
                            legacy_nodes[rel] = node
                        else:
                            if strict_links and entry.issym():
                                safe_member(entry.linkname)
                            if legacy_nodes is not None and entry.islnk():
                                require(safe_member(entry.linkname) not in legacy_nodes)
                            restore_member(root, parent, rel.name, entry, entries, budget)
                reader.read_left = MAX_HEADER


def discard_placeholders(dest, nodes):
    with directory(dest) as root:
        for path in nodes:
            with descend(root, path.parts[:-1]) as parent:
                os.unlink(path.name, dir_fd=parent)


def restore_member(root, parent, name, entry, entries, budget):
    if entry.isdir():
        os.mkdir(name, 0o700, dir_fd=parent)
    elif entry.issym():
        require(0 < len(os.fsencode(entry.linkname)) <= 4095)
        os.symlink(entry.linkname, name, dir_fd=parent)
    else:
        require(entry.type in (tarfile.REGTYPE, tarfile.AREGTYPE, tarfile.GNUTYPE_SPARSE, tarfile.LNKTYPE))
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW
        with os.fdopen(os.open(name, flags, 0o600, dir_fd=parent), "wb") as out:
            if entry.islnk():
                # Legacy GNU tar. Only copy an already materialized regular file.
                target = safe_member(entry.linkname)
                require(target.parts and link_scope(target) == link_scope(safe_member(entry.name)))
                with descend(root, target.parts[:-1]) as directory_fd, opened(target.name, PIN, directory_fd) as fd:
                    meta = os.fstat(fd)
                    require(meta.st_ino != os.fstat(out.fileno()).st_ino)
                    budget.charge(meta.st_size, meta.st_blocks * 512)
                    budget.duplicate(meta.st_size)
                    with regular(fd, meta) as src:
                        transfer(src, meta.st_size, budget, out)
            else:
                allocated = entry.size
                if entry.sparse is not None:
                    allocated = end = 0
                    for offset, size in entry.sparse:
                        if size:
                            require(end <= offset <= offset + size <= entry.size)
                            end = offset + size
                            allocated += size
                budget.charge(entry.size, allocated)
                with entries.extractfile(entry) as src:
                    transfer(src, entry.size, budget, out)
