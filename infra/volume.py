"""Dedicated EduCode volume. No arbitrary path or format-existing-device interface."""
import argparse
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import pwd
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import termios
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent))
import storage as s
from storage import require

SERVICES = ("educode-web.service", "educode-manager.socket", "educode-manager.service",
            "educode-verify.socket", "educode-verify.service", "docker.socket",
            "docker.service", "containerd.service")


def run(*args, prompt=False):
    # cryptsetup owns the controlling terminal. No shell, interpolated key or diagnostic replay.
    subprocess.run(args, timeout=600, check=True, stdin=None if prompt else subprocess.DEVNULL,
                   stdout=None if prompt else subprocess.DEVNULL, stderr=None if prompt else subprocess.DEVNULL)


def confirm(operation):
    with open("/dev/tty", "w", encoding="utf-8") as tty:
        tty.write(f'Confirmă în laborator. Scrie exact „{operation}”\n')
    with open("/dev/tty", "r", encoding="utf-8") as tty:
        require(tty.readline().rstrip("\n") == operation)


@contextmanager
def locked():
    with s.stage("setup_context"):
        require(os.geteuid() == 0 and s.ROOT == Path("/srv/educode")
                and s.LOOP == Path("/srv/educode-vault/data.luks"))
        os.umask(0o077)
        fd = os.open("/run/educode-setup.lock", os.O_NOFOLLOW | os.O_CREAT | os.O_RDONLY, 0o600)
    try:
        with s.stage("setup_lock"):
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield
    finally:
        os.close(fd)


def stopped():
    for unit in SERVICES:
        require(s.query("systemctl", "show", unit, "-p", "ActiveState", "--value") in ("inactive", "failed"))


def trusted(path):
    for directory in reversed((path, *path.parents)):
        meta = directory.lstat()
        require(stat.S_ISDIR(meta.st_mode) and meta.st_uid == 0 and not meta.st_mode & 0o022)


def bare():
    root = s.ROOT
    trusted(root.parent)
    require(not any(p == root or root in p.parents for p, *_ in s.mounts("1")))
    require(not any(line.split()[1:2] == [str(root)] for line in Path("/etc/fstab").read_text().splitlines()
                    if not line.lstrip().startswith("#")))
    root.mkdir(mode=0, exist_ok=True)
    trusted(root)
    require(not any(root.iterdir()))
    root.chmod(0)


def blank(node, kind):
    require(s.query("lsblk", "-nr", "-o", "TYPE,FSTYPE,MOUNTPOINTS", node) == kind)
    require(s.query("wipefs", "--no-act", "--noheadings", "--output", "TYPE", node) == "")
    number = s.node_id(node)
    require(not any(dev == number for _, dev, *_ in s.mounts("1")))
    require(not any((s.SYS / number / "holders").iterdir()))


def attach(loop_file=None):
    backing = s.LOOP if loop_file is None else loop_file
    s.loop_identity(backing)
    current = s.query("losetup", "-ln", "-O", "NAME", "-j", backing)
    path = current or s.query("losetup", "--find", "--show", "--nooverlap", "--direct-io=on", backing)
    require(re.fullmatch(r"/dev/loop[0-9]+", path))
    node = Path(path)
    s.check_loop(node, backing)
    return node


def format_luks(raw, record):
    run("cryptsetup", "luksFormat", "--type", "luks2", "--uuid", record["uuid"],
        "--cipher", s.CIPHER, "--key-size", "512", "--sector-size", "512", "--offset", "32768",
        "--pbkdf", "argon2id", "--pbkdf-memory", "262144", "--pbkdf-parallel", "2",
        "--iter-time", "2000", "--verify-passphrase", raw, prompt=True)


def create(kind, size):
    target = s.LV if kind == "lv" else s.LOOP
    require(not os.path.lexists(target) and not os.path.lexists(s.MAPPER))
    confirm(f"CREATE {target} {size}G")
    if kind == "lv":
        # No implicit zeroing or signature removal, even on newly allocated extents.
        run("lvcreate", "--zero", "n", "--wipesignatures", "n", "-L", f"{size}G",
            "-n", "educode_data", "educode_vg")
        raw = s.LV
        require((s.SYS / s.node_id(raw) / "dm/name").read_text().strip() == "educode_vg-educode_data")
    else:
        trusted(target.parent.parent)
        target.parent.mkdir(mode=0o700, exist_ok=True)
        trusted(target.parent)
        require(stat.S_IMODE(target.parent.stat().st_mode) == 0o700)
        with target.open("xb") as file:
            file.truncate(size << 30)
            os.fsync(file.fileno())
        raw = attach()
    blank(raw, "lvm" if kind == "lv" else "loop")
    record = dict(kind=kind, uuid=str(uuid.uuid4()))
    format_luks(raw, record)
    unlock(raw, record)
    with s.stage("xfs_blank"):
        blank(s.MAPPER, "crypt")
    with s.stage("xfs_create"):
        run("mkfs.xfs", "-K", "-L", "EDUCODE", s.MAPPER)
    with s.stage("volume_record_write"), s.PIN.open("x") as out:
        json.dump(record, out)
        out.flush()
        os.fsync(out.fileno())


class TerminalFailure(s.Failure):
    def __init__(self, hint):
        super().__init__("luks_terminal")
        self.hint = hint


@contextmanager
def private_prompt(*, probe=False):
    # cryptsetup alone reads the passphrase. Disable echo before it can
    # display its prompt and discard typeahead on both transitions.
    try:
        fd = sys.stdin.fileno()
        if not os.isatty(fd):
            raise TerminalFailure("Intrarea nu este un terminal interactiv.")
        if os.tcgetpgrp(fd) != os.getpgrp():
            if not os.isatty(1):
                raise TerminalFailure("Comanda trebuie să ruleze în prim-plan. Ieșirea este redirecționată. "
                                      "Deschide o fereastră Konsole nouă din meniu și copiază doar comenzile.")
            raise TerminalFailure("Comanda trebuie să ruleze în prim-plan.")
        original = termios.tcgetattr(fd)
    except TerminalFailure:
        raise
    except (OSError, ValueError, termios.error):
        raise TerminalFailure("Terminalul de control nu este disponibil.") from None
    hidden = original.copy()
    hidden[3] &= ~(termios.ECHO | termios.ECHONL)
    mode = termios.TCSANOW if probe else termios.TCSAFLUSH
    try:
        try:
            termios.tcsetattr(fd, mode, hidden)
            if termios.tcgetattr(fd)[3] & (termios.ECHO | termios.ECHONL):
                raise TerminalFailure("Terminalul nu a dezactivat afișarea caracterelor.")
            if not probe:
                print("Așteaptă promptul LUKS. Tastează parola local și apasă Enter. Caracterele rămân ascunse.",
                      file=sys.stderr, flush=True)
            yield
        finally:
            termios.tcsetattr(fd, mode, original)
            mask = termios.ECHO | termios.ECHONL
            if (termios.tcgetattr(fd)[3] & mask) != (original[3] & mask):
                raise TerminalFailure("Restabilirea terminalului a eșuat. Deschide o fereastră nouă.")
    except termios.error:
        raise TerminalFailure("Nu s-a putut configura terminalul. Deschide o fereastră nouă.") from None


def unlock(raw, record):
    s.check_header(raw, record["uuid"])
    require(not os.path.lexists(s.MAPPER))
    with private_prompt():
        run("cryptsetup", "open", "--type", "luks2", raw, s.NAME, prompt=True)
    s.mapping(s.SYS / s.node_id(s.MAPPER), record, mounted=False)


def layout():
    # A previous installation can own the contents. Never recursively chown.
    root = s.ROOT
    trusted(root)
    root.chmod(0o711)
    for name in ("students", "private", "docker", "containerd", "backups", "recovery", "runtime-tmp", "web", "manager-intents"):
        path = root / name
        service = {"web": "educode-web", "manager-intents": "educode-manager"}.get(name)
        if not os.path.lexists(path):
            path.mkdir(mode=0o700)
            if service:
                account = pwd.getpwnam(service)
                os.chown(path, account.pw_uid, account.pw_gid)
        meta = path.lstat()
        uid = pwd.getpwnam(service).pw_uid if service else 0
        require(stat.S_ISDIR(meta.st_mode) and meta.st_uid == uid and meta.st_dev == root.stat().st_dev
                and not meta.st_mode & (0o022 if name == "docker" else 0o077))


def mount_volume(action, kind, size):
    s.no_spill()
    with s.stage("volume_record"):
        trusted(s.PIN.parent)
        registered = os.path.lexists(s.PIN)
        if registered:
            record = s.pin()
            require(action == "open" or record["kind"] == kind)
        else:
            require(action == "create")
    if registered:
        with s.stage("mount_identity"):
            mounted = any(path == s.ROOT for path, *_ in s.mounts("1"))
        if mounted:
            s.verify()
            with s.stage("layout"):
                layout()
            return
        with s.stage("mountpoint"):
            bare()
        if os.path.lexists(s.MAPPER):
            with s.stage("mapper_node"):
                s.mapping(s.SYS / s.node_id(s.MAPPER), record, mounted=False)
        else:
            with s.stage("backing_device"):
                raw = attach() if record["kind"] == "loop" else s.LV
            with s.stage("luks_open"):
                try:
                    unlock(raw, record)
                except KeyboardInterrupt:
                    raise s.Failure("luks_open_cancelled") from None
    else:
        with s.stage("mountpoint"):
            bare()
        create(kind, size)
    with s.stage("xfs_identity"):
        require(s.query("blkid", "-p", "-s", "TYPE", "-o", "value", s.MAPPER) == "xfs"
                and s.query("blkid", "-p", "-s", "LABEL", "-o", "value", s.MAPPER) == "EDUCODE")
    with s.stage("xfs_mount"):
        run("mount", "-t", "xfs", "-o", "prjquota", s.MAPPER, s.ROOT)
    s.verify()
    with s.stage("layout"):
        layout()


def close():
    stopped()
    record = s.pin()
    if any(path == s.ROOT for path, *_ in s.mounts("1")):
        s.verify()
        run("umount", s.ROOT)
    if os.path.lexists(s.MAPPER):
        raw = s.mapping(s.SYS / s.node_id(s.MAPPER), record, mounted=False)
        run("cryptsetup", "close", s.NAME)
        if record["kind"] == "loop":
            s.check_loop(raw)
            run("losetup", "-d", raw)
    bare()


def grow(raw, size):
    lv = raw == s.LV or re.fullmatch(r"/dev/dm-[0-9]+", str(raw))
    target = s.LV if lv else s.LOOP
    requested = size << 30
    current = int(s.query("blockdev", "--getsize64", raw)) if lv else s.private_file(target).st_size
    require(0 < current <= requested)
    if current < requested:
        confirm(f"GROW {target} {size}G")
        if lv:
            run("lvextend", "-L", f"{size}G", s.LV)
        else:
            with target.open("r+b") as file:
                file.truncate(requested)
                os.fsync(file.fileno())
    with s.stage("grow_capacity"):
        if not lv:
            run("losetup", "--set-capacity", raw)
        require(s.query("blockdev", "--getsize64", raw) == str(requested))
    with s.stage("grow_luks"):
        run("cryptsetup", "resize", s.NAME, prompt=True)
    with s.stage("grow_xfs"):
        run("xfs_growfs", s.ROOT)
    s.verify()


def migrate():
    """Stage an offline lab copy only. Never activate old Docker or SQLite state."""
    stopped()
    s.verify()
    old = Path("/srv/educode.xfs")
    s.private_file(old)
    require(not s.query("losetup", "-j", old))
    dest = s.ROOT / "recovery" / "legacy"
    trusted(dest.parent)
    require(not os.path.lexists(dest))
    confirm("COPY LEGACY")
    dest.mkdir(mode=0o700)
    temp = tempfile.mkdtemp(dir="/run", prefix="educode-old-")
    try:
        run("mount", "-t", "xfs", "-o", "loop,ro,norecovery,nosuid,nodev,noexec", old, temp)
        try:
            for src, name in ((Path(temp), "xfs"), (Path("/opt/educode/data"), "web")):
                if not os.path.lexists(src):
                    require(name == "web")
                    continue
                from recovery_tree import tree
                to = dest / name
                omitted = {"endpoints": 0}
                digest = tree(src, False, copy_to=to, omitted=omitted)
                require(tree(to, False) == digest)
                if omitted["endpoints"]:
                    print("Noduri speciale omise:", omitted["endpoints"], file=sys.stderr)
        finally:
            run("umount", temp)
    finally:
        os.rmdir(temp)


def health():
    result = dict(encrypted=False, cipher=None, mapping="closed", free_bytes=None, last_backup=None,
                  aes_ni=bool(re.search(r"^flags\s*:.*\baes\b", (s.PROC/"cpuinfo").read_text(), re.M)))
    try:
        if os.path.lexists(s.MAPPER):
            result["mapping"] = "unverified"
            dm = s.SYS / s.node_id(s.MAPPER)
            if (dm/"dm/suspended").read_text().strip() == "1":
                result["mapping"] = "suspended"
        s.verify()
        result.update(encrypted=True, cipher=s.CIPHER, mapping="active", free_bytes=shutil.disk_usage(s.ROOT).free)
        vault = s.ROOT / "backups"
        trusted(vault)
        result.update(backup_status="missing", failed_homes=None)
        if os.path.lexists(vault / "last-success"):
            name = s.last_success(vault)
            result.update(last_backup=name, **s.coverage(vault, name))
        if s.pin()["kind"] == "loop":
            result.update(backing_free_bytes=shutil.disk_usage(s.LOOP.parent).free)
    finally:
        print(json.dumps(result))


def main(argv):
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument("action", choices=("create","open","close","grow","check","health","migrate","check-terminal"),
                        nargs="?", default="create")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dev", action="store_true")
    mode.add_argument("--new-lv", choices=[str(s.LV)])
    parser.add_argument("--size-gib", type=int)
    flags = parser.add_mutually_exclusive_group()
    flags.add_argument("--apply", action="store_true")
    flags.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)
    action = args.action
    if action == "check-terminal":
        if argv != ["check-terminal"]:
            parser.error("check-terminal se rulează fără alte opțiuni.")
        try:
            with private_prompt(probe=True):
                pass
        except TerminalFailure as error:
            sys.exit("luks_terminal · " + error.hint)
        print("PASS · terminal interactiv, afișarea caracterelor poate fi oprită și restabilită.")
        return
    if ((action != "create" and (args.new_lv or args.dev)) or (action == "grow" and args.size_gib is None)
            or (args.size_gib is not None and (not 2 <= args.size_gib <= 65536 or action not in ("grow","create")))):
        parser.error("Dimensiune sau mod incompatibil.")
    kind = "lv" if args.new_lv else "loop"
    if args.dry_run or (not args.apply and action not in ("check","health")):
        print("Simulare", action, (args.new_lv or s.LOOP) if action == "create" else s.MAPPER,
              args.size_gib or ("32 GiB" if action == "create" else ""), "LUKS2 → XFS prjquota")
        return
    try:
        with locked():
            if action in ("create", "open"):
                mount_volume(action, kind, args.size_gib or 32)
            elif action == "grow":
                grow(s.verify(), args.size_gib)
            elif action == "migrate":
                migrate()
            elif action == "close":
                close()
            elif action == "health":
                health()
            else:
                s.verify()
    except Exception as error:
        s.audit(action, "deny", error)
        if isinstance(error, s.Failure) and str(error) == "luks_open_cancelled":
            print("Deschidere întreruptă. Lasă serviciile oprite și reia open când ești pregătit.", file=sys.stderr)
            sys.exit(130)
        if isinstance(error, TerminalFailure):
            sys.exit(error.hint + " Verifică docs/STORAGE-07.md.")
        if isinstance(error, s.Failure) and str(error) == "swap_active":
            sys.exit("Swap activ. Verifică memoria cu free -h și urmează pornirea din docs/STORAGE-07.md.")
        if isinstance(error, s.Failure) and str(error) == "core_pattern":
            sys.exit("Protecția pentru core dump nu este confirmată. Verifică profilul din docs/DEPLOY-07.md.")
        sys.exit("Operație refuzată. Verifică docs/STORAGE-07.md.")
    s.audit(action, "ok")


if __name__ == "__main__":
    main(sys.argv[1:])
