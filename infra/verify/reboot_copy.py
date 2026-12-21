"""Operator-only Kubuntu recovery. Never close the original mapping or format an existing target."""
import argparse
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import storage as s
import volume as v
from storage import require

BASE = s.LOOP.parent / "reboot"
NAME = "educode-reboot"
MAPPER = Path("/dev/mapper") / NAME
SIZE = 32 << 30
PAYLOAD = SIZE - 32768 * 512


def sync_dir(path):
    fd = os.open(path, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def write_new(path, data):
    with path.open("x") as out:
        json.dump(data, out)
        out.flush()
        os.fsync(out.fileno())
    sync_dir(path.parent)


def read_record(path):
    require(s.private_file(path).st_size <= 1024)
    data = json.loads(path.read_text())
    require(data["kind"] == "loop" and str(uuid.UUID(data["uuid"])) == data["uuid"])
    return data


def vacant(path):
    require(not os.path.lexists(path))


def provision(old):
    # This branch can never resume or format a file that survived an interruption.
    vacant(BASE)
    vacant(MAPPER)
    v.confirm("CREATE REBOOT COPY 32G")
    BASE.mkdir(mode=0o700)
    sync_dir(BASE.parent)
    target = BASE / "data.luks"
    with target.open("xb") as file:
        file.truncate(SIZE)
        os.fsync(file.fileno())
    meta = s.private_file(target)
    record = dict(kind="loop", uuid=str(uuid.uuid4()), inode=meta.st_ino,
                  original=old, original_inode=s.private_file(s.LOOP).st_ino)
    require(record["uuid"] != old["uuid"])
    write_new(BASE / "copy.json", record)
    raw = v.attach(target)
    v.blank(raw, "loop")
    s.check_loop(raw, target)
    require(s.private_file(target).st_ino == record["inode"])
    print("Creează parola LUKS NOUĂ pentru copie. Salveaz-o separat.", flush=True)
    v.format_luks(raw, record)
    s.check_header(raw, record["uuid"])
    return record


def target_proof(raw, record, *, mounted=False):
    target = BASE / "data.luks"
    meta = s.private_file(target)
    require(meta.st_ino == record["inode"] and meta.st_size == SIZE)
    device = s.SYS / s.node_id(MAPPER)
    require(s.mapping(device, record, mounted=mounted, name=NAME, loop_file=target) == raw)
    require(s.query("blockdev", "--getsize64", MAPPER) == str(PAYLOAD))


def open_target(raw, record):
    s.check_loop(raw, BASE / "data.luks")
    s.check_header(raw, record["uuid"])
    if not os.path.lexists(MAPPER):
        print("Introdu parola LUKS NOUĂ pentru copia de repornire.", flush=True)
        v.run("cryptsetup", "open", "--type", "luks2", raw, NAME, prompt=True)
        v.run("udevadm", "settle", "--timeout=10")
    target_proof(raw, record)


def close_target(raw, record):
    target_proof(raw, record)
    v.run("cryptsetup", "close", NAME)
    vacant(MAPPER)


def exact_mount(root, mapper, mode):
    number = s.node_id(mapper)
    require(s.block(root) == s.SYS / number)
    for ns in ("1", "self"):
        rows = [r for r in s.mounts(ns) if r[0] == root or root in r[0].parents]
        row, = rows
        path, dev, subtree, flags, fs, source, opts = row
        require(path == root and dev == number and subtree == "/" and fs == "xfs"
                and s.node_id(Path(source)) == number and mode in flags and mode in opts
                and ("rw" if mode == "ro" else "ro") not in flags + opts
                and {"prjquota", "pquota"}.intersection(opts))


def readonly():
    exact_mount(s.ROOT, s.MAPPER, "ro")


def logdir():
    require(s.query("findmnt", "-rn", "-T", "/run", "-o", "FSTYPE") == "tmpfs")
    return tempfile.TemporaryDirectory(dir="/run", prefix="educode-xfs-")


def clone(raw, record):
    target_proof(raw, record)
    v.blank(MAPPER, "crypt")
    with logdir() as temp:
        s.verify()
        v.run("mount", "-o", "remount,ro", s.MAPPER, s.ROOT)
        try:
            readonly()
            target_proof(raw, record)
            v.blank(MAPPER, "crypt")
            with s.stage("copy_xfs"):
                v.run("xfs_copy", "-L", Path(temp) / "copy.log", s.MAPPER, MAPPER)
        finally:
            v.run("mount", "-o", "remount,rw", s.MAPPER, s.ROOT)
        s.verify()
    write_new(BASE / "copied.json", record)


def compare(mount):
    # No guest-controlled path or diagnostic is sent to the terminal.
    for left, right in ((s.ROOT, mount), (mount, s.ROOT)):
        # Only presence of output matters. Never accumulate a diff in memory.
        with tempfile.TemporaryFile(dir=mount) as diff:
            check = subprocess.run(["rsync", "--dry-run", "-aHAXxci", "--numeric-ids", "--out-format=%i",
                                    str(left) + "/", str(right) + "/"], check=True, timeout=1800,
                                   stdin=subprocess.DEVNULL, stdout=diff, stderr=diff)
            require(not check.stdout and not check.stderr and diff.tell() == 0)


def check_copy(raw, record, *, compare_live):
    mount = BASE / "check"
    mount.mkdir(mode=0o700, exist_ok=True)
    v.trusted(mount)
    require(not any(mount.iterdir()) and mount.stat().st_dev == BASE.stat().st_dev)
    require(s.query("blkid", "-p", "-s", "TYPE", "-o", "value", MAPPER) == "xfs"
            and s.query("blkid", "-p", "-s", "LABEL", "-o", "value", MAPPER) == "EDUCODE")
    v.run("mount", "-t", "xfs", "-o", "prjquota,nodev,nosuid,noexec", MAPPER, mount)
    try:
        with s.stage("copy_mount"):
            exact_mount(mount, MAPPER, "rw")
            target_proof(raw, record, mounted=True)
            s.project_quotas(s.node_id(MAPPER), root=mount, mapper=MAPPER)
        if compare_live:
            with s.stage("copy_checksum"):
                s.verify()
                compare(mount)
    finally:
        v.run("umount", mount)


def preflight():
    v.stopped()
    s.verify()
    require(s.query("systemctl", "show", "educode-egress.service", "-p", "ActiveState", "--value")
            in ("inactive", "failed"))
    s.service_paths()
    old = s.pin()
    require(old["kind"] == "loop")
    v.trusted(BASE.parent)
    require(stat.S_IMODE(BASE.parent.stat().st_mode) == 0o700)
    require(s.query("blockdev", "--getsize64", s.MAPPER) == str(PAYLOAD))
    exact_mount(s.ROOT, s.MAPPER, "rw")
    require(all(shutil.which(x) for x in ("xfs_copy", "rsync", "udevadm")))
    if not os.path.lexists(BASE):
        require(shutil.disk_usage(BASE.parent).free > SIZE + (2 << 30))
    return old


def prepare():
    with s.stage("copy_preflight"):
        old = preflight()
    with s.stage("copy_provision"):
        if not os.path.lexists(BASE):
            record = provision(old)
        else:
            v.trusted(BASE)
            record = read_record(BASE / "copy.json")
        require(record["original"] == old and record["original_inode"] == s.private_file(s.LOOP).st_ino)
        require(record["uuid"] != old["uuid"] and s.private_file(BASE / "data.luks").st_ino == record["inode"])
        raw = v.attach(BASE / "data.luks")
    with s.stage("copy_open"):
        open_target(raw, record)
    with s.stage("copy_source"):
        if os.path.lexists(BASE / "copied.json"):
            require(read_record(BASE / "copied.json") == record)
        else:
            clone(raw, record)
    with s.stage("copy_reopen"):
        close_target(raw, record)
        open_target(raw, record)
        check_copy(raw, record, compare_live=True)
        close_target(raw, record)
        s.check_loop(raw, BASE / "data.luks")
        v.run("losetup", "-d", raw)
        require(preflight() == old)
        stamp = BASE / "verified.json"
        if os.path.lexists(stamp):
            require(read_record(stamp) == record)
        else:
            write_new(stamp, record)
    print("PASS · copie LUKS2 redeschisă, cote XFS și conținut verificate, originalul rămâne deschis")


def activate():
    # Only after reboot. Do not close a mapper, stop an app or unmount the source.
    with s.stage("activate_offline"):
        v.stopped()
        s.no_spill()
        vacant(s.MAPPER)
        v.trusted(BASE)
        v.trusted(s.PIN.parent)
        record = read_record(BASE / "verified.json")
        require(read_record(BASE / "copied.json") == read_record(BASE / "copy.json") == record)
        old = record["original"]
        new = dict(kind="loop", uuid=record["uuid"])
        require(old["kind"] == "loop" and old != new and s.pin() in (old, new))
        v.bare()
    previous = BASE / "previous.luks"
    target = BASE / "data.luks"
    with s.stage("activate_identity"):
        source = previous if os.path.lexists(previous) else s.LOOP
        require(s.private_file(source).st_ino == record["original_inode"] and not s.query("losetup", "-j", source))
        if os.path.lexists(target):
            require(s.pin() == old and s.private_file(target).st_ino == record["inode"])
            raw = v.attach(target)
            with s.stage("activate_check"):
                open_target(raw, record)
                check_copy(raw, record, compare_live=False)
                close_target(raw, record)
                s.check_loop(raw, target)
                v.run("losetup", "-d", raw)
                require(not s.query("losetup", "-j", target))
            v.confirm("ACTIVATE VERIFIED COPY")
            if source == s.LOOP:
                vacant(previous)
                s.LOOP.rename(previous)
                sync_dir(BASE)
                sync_dir(BASE.parent)
            vacant(s.LOOP)
            target.rename(s.LOOP)
            sync_dir(BASE)
            sync_dir(BASE.parent)
        require(s.private_file(previous).st_ino == record["original_inode"])
        require(s.private_file(s.LOOP).st_ino == record["inode"])
        s.check_header(v.attach(), new["uuid"])
    with s.stage("activate_record"):
        if s.pin() != new:
            require(s.pin() == old)
            with tempfile.TemporaryDirectory(dir=s.PIN.parent) as temp:
                replacement = Path(temp) / "volume.json"
                write_new(replacement, new)
                replacement.replace(s.PIN)
                sync_dir(s.PIN.parent)
        v.mount_volume("open", "loop", 32)
        s.verify()
        s.service_paths()
    print("PASS · copie activată, original păstrat, stocare reverificată")


def main(argv):
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument("verb", choices=("prepare", "activate"))
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dry-run", action="store_true")
    mode.add_argument("--apply", action="store_true")
    args = parser.parse_args(argv)
    if not args.apply:
        print("Simulare ·", args.verb, "· copie de laborator 32 GiB în", BASE)
        return
    os.environ.update(PATH="/usr/sbin:/usr/bin:/sbin:/bin", LC_ALL="C")
    try:
        with v.locked():
            (prepare if args.verb == "prepare" else activate)()
    except Exception as error:
        s.audit(args.verb, "deny", error)
        sys.exit("STOP · păstrează ambele imagini. Nu reporni dacă pregătirea nu a trecut.")
    s.audit(args.verb, "ok")


if __name__ == "__main__":
    main(sys.argv[1:])
