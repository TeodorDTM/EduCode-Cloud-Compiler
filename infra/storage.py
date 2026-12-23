"""One fresh host proof per operation. Never read a DM table or volume key."""
from contextlib import contextmanager
import datetime
import json
import os
from pathlib import Path
import re
import pwd
import stat
import subprocess
import sys
import uuid

ROOT = Path(os.environ.get("EDUCODE_DATA_ROOT", "/srv/educode"))
LOOP = Path(os.environ.get("EDUCODE_LOOP_FILE", "/srv/educode-vault/data.luks"))
LV = Path("/dev/educode_vg/educode_data")
NAME = "educode-data"
MAPPER = Path("/dev/mapper") / NAME
PIN = Path("/etc/educode/volume.json")
PROC = Path("/proc")
SYS = Path("/sys/dev/block")
CIPHER = "aes-xts-plain64"


class Failure(ValueError):
    """Fixed diagnostic codes only, never raw command output."""


@contextmanager
def stage(code):
    try:
        yield
    except Failure:
        raise
    except subprocess.TimeoutExpired:
        raise Failure(code + "_timeout") from None
    except subprocess.CalledProcessError:
        raise Failure(code + "_exit") from None
    except (OSError, KeyError, TypeError, ValueError):
        raise Failure(code) from None


def require(condition):
    if not condition:
        raise ValueError("Dovadă de stocare incompletă.")


def audit(action, result, error=None):
    print(json.dumps(dict(event="educode_storage", operation=action, result=result,
                          stage=str(error) if isinstance(error, Failure) else None,
                          time=datetime.datetime.now(datetime.timezone.utc).isoformat())),
          file=sys.stderr, flush=True)


def query(*args):
    result = subprocess.run(args, stdin=subprocess.DEVNULL, capture_output=True, timeout=2, check=True,
                            env={"LC_ALL": "C", "PATH": "/usr/sbin:/usr/bin:/sbin:/bin"})
    require(not result.stderr and len(result.stdout) <= 65536)
    return result.stdout.decode("ascii").strip()


def devnum(dev):
    return f"{os.major(dev)}:{os.minor(dev)}"


def block(path):
    return SYS / devnum(path.stat().st_dev)


def node_id(path):
    meta = path.stat()
    require(stat.S_ISBLK(meta.st_mode))
    return devnum(meta.st_rdev)


def private_file(path):
    require(path.is_absolute() and ".." not in path.parts)
    for parent in reversed(path.parents):
        require(stat.S_ISDIR(parent.lstat().st_mode))
    meta = path.lstat()
    require(stat.S_ISREG(meta.st_mode) and meta.st_nlink == 1
            and meta.st_uid == 0 and stat.S_IMODE(meta.st_mode) == 0o600)
    return meta


def last_success(vault):
    path = vault / "last-success"
    meta = private_file(path)
    require(meta.st_size < 60)
    fd = os.open(path, os.O_PATH | os.O_NOFOLLOW)
    try:
        require(os.path.samestat(meta, os.fstat(fd)) and stat.S_ISREG(meta.st_mode))
        with open(f"/proc/self/fd/{fd}", "rb") as source:
            raw = source.read(60)
        require(re.fullmatch(rb"[0-9]{8}T[0-9]{12}Z\n?", raw))
        return raw.strip().decode("ascii")
    finally:
        os.close(fd)


def validate_failures(failed):
    require(type(failed) is dict and len(failed) < 10_000)
    for sid, reason in failed.items():
        require(re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,31}", sid)
                and reason in ("size", "entries", "depth", "time", "unverified"))


def coverage(vault, name):
    path = vault / "last-coverage"
    if not os.path.lexists(path):
        return dict(backup_status="unknown", failed_homes=None)
    meta = private_file(path)
    require(meta.st_size <= 1 << 20)
    fd = os.open(path, os.O_PATH | os.O_NOFOLLOW)
    try:
        require(os.path.samestat(meta, os.fstat(fd)) and stat.S_ISREG(meta.st_mode))
        with open(f"/proc/self/fd/{fd}", "rb") as source:
            raw = source.read((1 << 20) + 1)
        require(len(raw) == meta.st_size)
    finally:
        os.close(fd)
    data = json.loads(raw)
    require(set(data) == {"set", "failed_homes"} and data["set"] == name)
    failed = data["failed_homes"]
    validate_failures(failed)
    return dict(backup_status="partial" if failed else "complete", failed_homes=failed)


def loop_identity(loop_file=None):
    meta = private_file(LOOP if loop_file is None else loop_file)
    return meta.st_ino, devnum(meta.st_dev)


def pin():
    require(private_file(PIN).st_size <= 256)
    data = json.loads(PIN.read_text())
    require(isinstance(data, dict) and set(data) == {"kind", "uuid"} and data["kind"] in ("loop", "lv")
            and isinstance(data["uuid"], str) and str(uuid.UUID(data["uuid"])) == data["uuid"])
    return data


def mounts(namespace):
    # Read PID 1 as well as our own namespace (systemd filesystem protections).
    for line in (PROC / namespace / "mountinfo").read_text().splitlines():
        left, right = line.split(" - ", 1)
        fields = left.split()
        fs, source, options = right.split()
        require(len(fields) >= 6 and re.fullmatch(r"[0-9]+:[0-9]+", fields[2])
                and fields[0].isdigit() and fields[1].isdigit() and fields[4].startswith("/"))
        yield Path(fields[4]), fields[2], fields[3], fields[5].split(","), fs, source, options.split(",")


def mount_proof(namespace, number):
    found = []
    for path, dev, subtree, flags, fs, source, options in mounts(namespace):
        if path == ROOT:
            require(dev == number and subtree == "/" and fs == "xfs" and "rw" in flags
                    and "ro" not in flags and "rw" in options and {"prjquota", "pquota"}.intersection(options)
                    and not {"ro", "noquota", "pqnoenforce"}.intersection(options)
                    and (source == str(MAPPER) or re.fullmatch(r"/dev/dm-[0-9]+", source))
                    and node_id(Path(source)) == number)
            found.append(path)
        elif ROOT in path.parents:
            # Only Docker's ephemeral mounts, never a bind over data or an upperdir.
            rel = str(path.relative_to(ROOT))
            require((fs == "overlay" and re.fullmatch(r"docker/overlay2/[a-zA-Z0-9_-]+/merged", rel))
                    or (fs == "tmpfs" and re.fullmatch(r"docker/containers/[0-9a-f]{64}/mounts/shm", rel)))
    require(found == [ROOT])


def no_spill():
    with stage("swap_status"):
        swaps = (PROC / "swaps").read_text().splitlines()
        require(swaps and swaps[0].split() == ["Filename", "Type", "Size", "Used", "Priority"])
        if len(swaps) != 1:
            raise Failure("swap_active")
    with stage("core_pattern"):
        require((PROC / "sys/kernel/core_pattern").read_text().strip() == "|/bin/false")


def check_loop(raw, loop_file=None):
    inode, dev = loop_identity(loop_file)
    require(query("losetup", "-ln", "-O", "BACK-INO,BACK-MAJ:MIN", raw).split() == [str(inode), dev])


def check_header(raw, expected):
    require(query("cryptsetup", "isLuks", "--type", "luks2", raw) == "")
    require(query("cryptsetup", "luksUUID", raw) == expected)


def status(raw, kind, size, mounted, *, name=NAME, loop_file=None):
    # C locale. Reject extra lines, missing fields, duplicates and extra flags.
    mapper = MAPPER if name == NAME else Path("/dev/mapper") / name
    lines = query("cryptsetup", "status", name).splitlines()
    heading = f"{mapper} is active" + (" and is in use." if mounted else ".")
    if not mounted and lines and lines[0] == f"{mapper} is active and is in use.":
        raise Failure("mapper_busy")
    require(lines and lines[0] == heading)
    values = {}
    for line in lines[1:]:
        field, colon, value = line.strip().partition(":")
        require(colon and value.strip() and field not in values)
        values[field] = value.strip()
    with stage("status_parameters"):
        require(values.pop("keysize") in ("512 bits", "512 [bits]")
                and values.pop("key location") in ("keyring", "dm-crypt")
                and values.pop("sector size") in ("512", "512 [bytes]"))
    with stage("status_geometry"):
        for name, count in (("offset", 32768), ("size", size)):
            require(values.pop(name) in (f"{count} sectors", f"{count} [512-byte units] ({count*512} [bytes])"))
    with stage("status_loop"):
        if kind == "loop":
            require(values.pop("loop") == str(LOOP if loop_file is None else loop_file))
    with stage("status_device"):
        device = Path(values.pop("device"))
        require((device == raw or (kind == "lv" and device in (LV, Path("/dev/mapper/educode_vg-educode_data"))))
                and node_id(device) == node_id(raw))
    with stage("status_cipher_mode"):
        require(values == {"type": "LUKS2", "cipher": CIPHER, "mode": "read/write"})


def mapping(device, record, *, mounted=True, name=NAME, loop_file=None):
    mapper = MAPPER if name == NAME else Path("/dev/mapper") / name
    backing = LOOP if loop_file is None else loop_file
    with stage("mapper_identity"):
        require(device == SYS / node_id(mapper))
        dm = device / "dm"
        expected = "CRYPT-LUKS2-" + record["uuid"].replace("-", "") + "-" + name
        require((dm / "suspended").read_text().strip() == "0" and (dm / "name").read_text().strip() == name
                and (dm / "uuid").read_text().strip() == expected)
    with stage("mapper_slave"):
        slave, = (device / "slaves").iterdir()
        raw = Path("/dev") / slave.name
        require((slave / "dev").read_text().strip() == node_id(raw))
    with stage("backing_device"):
        if record["kind"] == "loop":
            loop = slave / "loop"
            require(re.fullmatch(r"loop[0-9]+", slave.name)
                    and (loop / "backing_file").read_text().rstrip("\n") == str(backing)
                    and all((loop / attr).read_text().strip() == "0" for attr in ("offset", "sizelimit")))
            check_loop(raw, backing)
        else:
            require(record["kind"] == "lv" and re.fullmatch(r"dm-[0-9]+", slave.name)
                    and node_id(raw) == node_id(LV)
                    and (slave / "dm/name").read_text().strip() == "educode_vg-educode_data"
                    and (slave / "dm/suspended").read_text().strip() == "0")
    with stage("dm_target"):
        count = (device / "size").read_text().strip()
        require(re.fullmatch("[1-9][0-9]{0,18}", count)
                and query("dmsetup", "status", "--noflush", name).split() == ["0", count, "crypt"])
    with stage("cryptsetup_status"):
        status(raw, record["kind"], int(count), mounted, name=name, loop_file=backing)
    with stage("luks_header"):
        check_header(raw, record["uuid"])
    with stage("mapper_recheck"):
        require((dm / "suspended").read_text().strip() == "0")
    return raw


def project_quotas(number, *, root=None, mapper=None):
    root = ROOT if root is None else root
    mapper = MAPPER if mapper is None else mapper
    lines = query("xfs_quota", "-x", "-c", "state -p", root).split("\n")
    require(len(lines) in (3, 4, 10))
    proof = re.fullmatch(r"Project quota state on " + re.escape(str(root)) +
                         r" \((" + re.escape(str(mapper)) + r"|/dev/dm-[0-9]+)\)", lines[0])
    require(proof and node_id(Path(proof.group(1))) == number)
    require(re.fullmatch(r"[ \t]*Accounting:[ \t]+ON", lines[1])
            and re.fullmatch(r"[ \t]*Enforcement:[ \t]+ON", lines[2]))
    if len(lines) >= 4:
        require(re.fullmatch(r"[ \t]*Inode: #[0-9]+ \([0-9]+ blocks, [0-9]+ extents\)", lines[3]))
    # xfsprogs 6.18 on Kubuntu prints three pairs after the quota inode.
    # Accept a complete, ordered summary only. Never ignore trailing records.
    if len(lines) == 10:
        for i, resource in enumerate(("Blocks", "Inodes", "Realtime Blocks")):
            prefix = r"[ \t]*" + resource
            require(re.fullmatch(prefix + r" grace time: \[[0-9]+ days?\]", lines[4 + 2 * i])
                    and re.fullmatch(prefix + r" max warnings: [0-9]+", lines[5 + 2 * i]))


def verify(device=None):
    no_spill()
    with stage("mapper_node"):
        actual = SYS / node_id(MAPPER)
        require(device is None or device == actual)
    with stage("volume_record"):
        record = pin()
    raw = mapping(actual, record)
    with stage("mount_identity"):
        for ns in ("1", "self"):
            mount_proof(ns, actual.name)
        require(block(ROOT) == actual)
    with stage("xfs_quotas"):
        project_quotas(actual.name)
    with stage("mapper_recheck"):
        require((actual / "dm/suspended").read_text().strip() == "0" and actual == SYS / node_id(MAPPER))
    return raw


def encrypted(device):
    try:
        require(isinstance(device, Path) and device.parent == SYS)
        verify(device)
        return True
    except (OSError, KeyError, TypeError, ValueError, subprocess.SubprocessError):
        return False


def service_paths():
    # Confirm the installed daemon will not fall back to /var/lib/docker.
    config = json.loads(Path("/etc/docker/daemon.json").read_text())
    require(config.get("data-root") == str(ROOT/"docker") and config.get("storage-driver") == "overlay2"
            and config["features"].get("containerd-snapshotter") is False
            and not config.get("live-restore", False))
    for name in ("students", "private", "web", "containerd", "docker", "runtime-tmp", "backups", "recovery", "manager-intents"):
        path = ROOT / name
        info = path.lstat()
        service = {"web": "educode-web", "manager-intents": "educode-manager"}.get(name)
        owner = pwd.getpwnam(service).pw_uid if service else 0
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == owner and path.resolve(strict=True) == path
                and not info.st_mode & (0o022 if name == "docker" else 0o077)
                and block(path) == block(ROOT))


if __name__ == "__main__":
    try:
        verify()
        with stage("service_paths"):
            service_paths()
    except Exception as error:
        audit("verify", "deny", error)
        sys.exit(1)
