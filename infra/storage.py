"""One fresh host proof per operation. Never read a DM table or volume key."""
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


def require(condition):
    if not condition:
        raise ValueError("Dovadă de stocare incompletă.")


def audit(action, result):
    print(json.dumps(dict(event="educode_storage", operation=action, result=result,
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
    meta = path.lstat()
    require(path.resolve(strict=True) == path and stat.S_ISREG(meta.st_mode) and meta.st_nlink == 1
            and meta.st_uid == 0 and stat.S_IMODE(meta.st_mode) == 0o600)
    return meta


def loop_identity():
    meta = private_file(LOOP)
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
    swaps = (PROC / "swaps").read_text().splitlines()
    require(len(swaps) == 1 and swaps[0].split() == ["Filename", "Type", "Size", "Used", "Priority"])
    require((PROC / "sys/kernel/core_pattern").read_text().strip() == "|/bin/false")


def check_loop(raw):
    inode, dev = loop_identity()
    require(query("losetup", "-ln", "-O", "BACK-INO,BACK-MAJ:MIN", raw).split() == [str(inode), dev])


def check_header(raw, expected):
    require(query("cryptsetup", "isLuks", "--type", "luks2", raw) == "")
    require(query("cryptsetup", "luksUUID", raw) == expected)


def status(raw, kind, size, mounted):
    # C locale. Reject extra lines, missing fields, duplicates and extra flags.
    lines = query("cryptsetup", "status", NAME).splitlines()
    heading = f"{MAPPER} is active" + (" and is in use." if mounted else ".")
    require(lines and lines[0] == heading)
    values = {}
    for line in lines[1:]:
        field, colon, value = line.strip().partition(":")
        require(colon and value.strip() and field not in values)
        values[field] = value.strip()
    require(values.pop("keysize") in ("512 bits", "512 [bits]")
            and values.pop("key location") in ("keyring", "dm-crypt")
            and values.pop("sector size") in ("512", "512 [bytes]"))
    for name, count in (("offset", 32768), ("size", size)):
        require(values.pop(name) in (f"{count} sectors", f"{count} [512-byte units] ({count*512} [bytes])"))
    if kind == "loop":
        require(values.pop("loop") == str(LOOP))
    device = Path(values.pop("device"))
    require((device == raw or (kind == "lv" and device in (LV, Path("/dev/mapper/educode_vg-educode_data"))))
            and node_id(device) == node_id(raw))
    require(values == {"type": "LUKS2", "cipher": CIPHER, "mode": "read/write"})


def mapping(device, record, *, mounted=True):
    require(device == SYS / node_id(MAPPER))
    dm = device / "dm"
    expected = "CRYPT-LUKS2-" + record["uuid"].replace("-", "") + "-" + NAME
    require((dm / "suspended").read_text().strip() == "0" and (dm / "name").read_text().strip() == NAME
            and (dm / "uuid").read_text().strip() == expected)
    slave, = (device / "slaves").iterdir()
    raw = Path("/dev") / slave.name
    require((slave / "dev").read_text().strip() == node_id(raw))
    if record["kind"] == "loop":
        loop = slave / "loop"
        require(re.fullmatch(r"loop[0-9]+", slave.name)
                and (loop / "backing_file").read_text().rstrip("\n") == str(LOOP)
                and all((loop / attr).read_text().strip() == "0" for attr in ("offset", "sizelimit")))
        check_loop(raw)
    else:
        require(record["kind"] == "lv" and re.fullmatch(r"dm-[0-9]+", slave.name)
                and node_id(raw) == node_id(LV)
                and (slave / "dm/name").read_text().strip() == "educode_vg-educode_data"
                and (slave / "dm/suspended").read_text().strip() == "0")
    count = (device / "size").read_text().strip()
    require(re.fullmatch("[1-9][0-9]{0,18}", count)
            and query("dmsetup", "status", "--noflush", NAME).split() == ["0", count, "crypt"])
    status(raw, record["kind"], int(count), mounted)
    check_header(raw, record["uuid"])
    require((dm / "suspended").read_text().strip() == "0")
    return raw


def verify(device=None):
    no_spill()
    actual = SYS / node_id(MAPPER)
    require(device is None or device == actual)
    record = pin()
    raw = mapping(actual, record)
    for ns in ("1", "self"):
        mount_proof(ns, actual.name)
    require(block(ROOT) == actual)
    state = query("xfs_quota", "-x", "-c", "state -p", ROOT)
    proof = re.fullmatch(r"Project quota state on " + re.escape(str(ROOT)) +
                         r" \((/dev/mapper/educode-data|/dev/dm-[0-9]+)\)\n"
                         r"[ \t]*Accounting:[ \t]+ON\n[ \t]*Enforcement:[ \t]+ON"
                         r"(?:\n[ \t]*Inode: #[0-9]+ \([0-9]+ blocks, [0-9]+ extents\))?", state)
    require(proof and node_id(Path(proof.group(1))) == actual.name)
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
    for name in ("students", "private", "web", "containerd", "docker", "runtime-tmp", "backups", "recovery"):
        path = ROOT / name
        info = path.lstat()
        owner = pwd.getpwnam("educode-web").pw_uid if name == "web" else 0
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == owner and path.resolve(strict=True) == path
                and not info.st_mode & (0o022 if name == "docker" else 0o077)
                and block(path) == block(ROOT))


if __name__ == "__main__":
    try:
        verify()
        service_paths()
    except Exception:
        audit("verify", "deny")
        sys.exit(1)
