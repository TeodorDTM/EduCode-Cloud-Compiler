"""Task 04. Check operator-side evidence and offline, synthetic recovery only."""
import fcntl
import json
import os
from pathlib import Path
import re
import secrets
import signal
import socket
import subprocess
import sys
import tarfile
import time

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
import backup
import checks
import containment
import egress
import lab_preflight
import manager_lab
import sentry_lab
import sandbox_host as host
import storage
from storage import require

MARKER = Path("/run/educode-lab-04")
PROFILE = ["--overlay2=none", "--allow-suid=true", "--directfs=false"]
ops = host.ops


def gate():
    require(os.geteuid() == 0 and ops.ROOT == storage.ROOT == checks.ROOT == Path("/srv/educode")
            and storage.LOOP == checks.LOOP == Path("/srv/educode-vault/data.luks"))
    marker = b"SYNTHETIC-04\n"
    require(storage.private_file(MARKER).st_size == len(marker) and MARKER.read_bytes() == marker)
    lab_preflight.verify()
    storage.service_paths()
    vacant()
    checks.room(512 * checks.MIB)


def vacant():
    require(not ops.docker("container", "ls", "-aq", "--no-trunc"))
    with os.scandir(ops.STUDENTS) as rows:
        for row in rows:
            require(row.name == ".next")
            storage.private_file(ops.STUDENTS / row.name)
    require(egress.active(ops.dns_servers())["networks"] == [])


def responsiveness():
    # A rejected root peer must still get a complete, timely protocol response.
    start = time.monotonic()
    manager_lab.reply("BAD_PEER")
    middle = time.monotonic()
    result = subprocess.run([HERE.parent / "setup-storage.sh", "health"], timeout=20,
                            capture_output=True, check=True, stdin=subprocess.DEVNULL)
    health = json.loads(result.stdout)
    require(health["encrypted"] is True and health["mapping"] == "active")
    print(f"PASS disponibilitate · manager-refuz={round(1000*(middle-start))} ms "
          f"health={round(1000*(time.monotonic()-middle))} ms", flush=True)


def runtime_docs():
    binary = host.runtime_binary()

    def read(*args):
        p = subprocess.run([binary, *args], stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                           stdin=subprocess.DEVNULL, timeout=5)
        require(p.returncode == 0 and 0 < len(p.stdout) <= 1 << 20)
        return p.stdout.decode("utf-8")

    version = read("--version").splitlines()[0]
    require(re.fullmatch(r"runsc [a-zA-Z0-9._+ -]{1,100}", version))
    help_text = read("--help") + "\n" + read("flags")
    registration = json.loads(ops.docker("info", "--format", "{{json .Runtimes}}"))["runsc"]
    require(registration["path"] == str(binary) and registration["runtimeArgs"] == PROFILE)
    print("PASS înregistrare ·", version, *PROFILE, flush=True)
    return help_text


def check_flags(help_text, args):
    # The installed binary is authoritative. Never print raw argv or a value
    # outside the recognized policy. Do not infer the selected platform from auto.
    sections = {}
    for part in re.split(r"(?m)^[ \t]*(?=--?[a-z])", help_text):
        flag = re.match(r"--?([a-z0-9_-]+)\b", part)
        if flag:
            sections[flag[1]] = part
    values = {}
    for arg in args:
        if arg.startswith("-"):
            key, _, value = arg.lstrip("-").partition("=")
            values.setdefault(key, []).append(value)
    for name in ("allow-suid", "directfs", "overlay2", "host-uds", "host-fifo", "platform"):
        require(name in sections)
    require("boot" in args and values.get("directfs") == ["false"])
    for name, safe in (("host-uds", "none"), ("host-fifo", "none"),
                       ("character-device-policy", "emulated-only"), ("device-cgroup", "enforce")):
        if name in sections:
            section = sections[name]
            if name == "character-device-policy":
                # runsc release-20261207.4 describes ENXIO in prose before
                # declaring the actual default. Still require an explicit value.
                section = section.replace("ENXIO (default and more secure)", "ENXIO")
            defaults = re.findall(r"""\bdefault[:= ]+["']?([a-z-]+)["']?(?=[\s),]|$)""", section)
            require(defaults and set(defaults) == {safe}
                    and len(defaults) == len(re.findall(r"\bdefault\b", section)))
        if name in values:
            require(values[name] == [safe])
    for name in ("profile", "debug", "allow-flag-override", "ignore-cgroups",
                 "disable-seccomp", "host-uds-open", "net-raw"):
        require(values.get(name, ["false"]) == ["false"])
    for name, value in (("directfs","false"), ("allow-suid","true"), ("overlay2","none"),
                        ("network","sandbox"), ("oci-seccomp","true")):
        if name in values:
            require(values[name] == [value])
    platform = values.get("platform")
    if platform is None:
        platform = re.findall(r'\bdefault[:= ]+["\x27]?([a-z-]+)', sections["platform"])
    require(len(platform) == 1 and platform[0] in ("systrap", "ptrace", "kvm"))
    return platform[0]


def check_config(info, sid):
    h, cfg = info["HostConfig"], info["Config"]
    require(h["Runtime"] == "runsc" and h["Privileged"] is False and cfg["User"] == "student")
    require(not any(h.get(k) for k in ("Binds", "VolumesFrom", "Devices", "DeviceRequests",
                "DeviceCgroupRules", "CapAdd", "CapDrop", "SecurityOpt", "PortBindings", "Tmpfs",
                "PublishAllPorts", "Sysctls", "Annotations", "OomKillDisable", "Links", "ExtraHosts",
                "Dns", "DnsOptions", "DnsSearch")))
    require(h["IpcMode"] == "private" and all(h[k] in ("", "private") for k in
            ("PidMode", "UsernsMode", "UTSMode", "CgroupnsMode")))
    require(h["CpuQuota"] == 50000 and h["CpuPeriod"] == 100000 and h["PidsLimit"] == 256
            and h["Memory"] == h["MemorySwap"] == 536870912
            and h["Ulimits"] == [dict(Name="nofile", Soft=1024, Hard=1024)])
    require(info["Path"] == "/educode-init" and not info["Args"] and cfg["Cmd"] == ["/educode-init"]
            and not cfg.get("Entrypoint") and not cfg.get("Healthcheck") and not h.get("Init")
            and h["RestartPolicy"]["Name"] == "no" and h["LogConfig"]["Type"] == "none")
    mount, = info["Mounts"]
    require(mount["Type"] == "bind" and mount["Destination"] == "/home/student"
            and mount["Source"] == str(ops.STUDENTS / sid / "home")
            and mount["Propagation"] == "rprivate" and mount["RW"] is True)
    require(h["NetworkMode"] == "educode-user-" + sid and
            list(info["NetworkSettings"]["Networks"]) == [h["NetworkMode"]])


def profile(lab):
    with storage.stage("runsc_help"):
        help_text = runtime_docs()
    rows = [lab.create(start=False) for _ in range(2)]
    require(len({row[key]["project_id"] for row in rows for key in ("home", "sys")}) == 4)
    for row in rows:
        check_config(checks.inspect(row["container_id"]), row["id"])
    print("PASS profil · un singur home, fără dispozitive ori privilegii adăugate, "
          "namespace-uri private, init fix, limite și patru proiecte distincte", flush=True)
    generations = {}
    for row in (*rows, rows[0]):
        cid, sid = row["container_id"], row["id"]
        if sid in generations:
            checks.student("stop", sid)
        checks.student("start", sid)
        info = checks.inspect(cid)
        check_config(info, sid)
        proof = host.verify(ops.Student(sid), {})
        pid = proof["pid"]
        require(proof["sentry"] is True and proof["container"] == cid and pid == info["State"]["Pid"]
                and info["State"]["StartedAt"] != generations.get(sid))
        generations[sid] = info["State"]["StartedAt"]
        proc = Path("/proc") / str(pid)
        status = (proc / "status").read_text().splitlines()
        for field in ("Uid", "Gid"):
            require([line.split()[1:] for line in status if line.startswith(field+":")] == [["65534"]*4])
        require([line.split()[1:] for line in status if line.startswith("Seccomp:")] == [["2"]])
        with (proc / "cmdline").open("rb") as stream:
            raw = stream.read(65537)
        require(0 < len(raw) <= 65536 and raw.endswith(b"\0"))
        with storage.stage("runsc_flags"):
            platform = check_flags(help_text, os.fsdecode(raw).split("\0"))
        network = ops.Student(sid).bridge()
        require(set(network["Containers"]) == {cid} and network["Id"] == proof["network"])
        policy = egress.active(ops.dns_servers(), network["Id"])
        require(len(policy["networks"]) == 2)
        host.probe(cid, pid)
        print(f"PASS Sentry · platform={platform}, UID/GID, seccomp, cgroup, "
              "UDS/FIFO, bridge și filtru activ", flush=True)
    require(checks.inspect(rows[1]["container_id"])["State"]["StartedAt"] == generations[rows[1]["id"]])


def denied(action):
    try:
        action()
    except (ValueError, OSError):
        return
    raise AssertionError()


def content(lab):
    # A never-started, quota-limited test home. No real vault, header or account
    # is ever selected. There is no guest process during the recovery exercise.
    row = lab.create(start=False)
    who = ops.Student(row["id"])
    proof = host.verify(who, {})
    require(proof["status"] == "created" and proof["container"] == row["container_id"])
    root = who.home / "fixture-04"
    root.mkdir(mode=0o700)
    for name in (*backup.PLATFORM, "backups", "recovery", "outside"):
        (root/name).mkdir(mode=0o700)
    home = root / "students/7/home"
    home.mkdir(parents=True)
    guard = root / "guard"
    guard.write_bytes(b"synthetic")
    (home / "link").symlink_to(guard)
    os.link(guard, home / "alias")
    denied(lambda: backup.tree(home, False))
    (home / "alias").unlink()
    os.mkfifo(home / "pipe")
    file = home / os.fsdecode(b"line\n\xff")
    file.write_bytes(b"sample")
    os.setxattr(file, "user.fixture", b"untrusted")
    os.link(file, home / ("n"*255))
    key = secrets.token_urlsafe(32).encode()
    with socket.socket(socket.AF_UNIX) as sock:
        sock.bind(str(home/"sock"))
        name = backup.snapshot(root, key)
        restored = backup.restore(root, name, key, "7")
        require(set(os.listdir(restored)) == {"link", file.name, "n"*255}
                and os.readlink(restored/"link") == str(guard)
                and (restored/file.name).read_bytes() == b"sample"
                and (restored/file.name).stat().st_mode & 0o7777 == 0o600
                and "user.fixture" not in os.listxattr(restored/file.name))
        header = root / "backups" / ("header-" + backup.now() + ".gpg")
        backup.crypt(root, key, guard, header)
        backup.export_set(root, root/"outside", key)
    broken = root / "students/9"
    broken.mkdir()
    (broken/"home").symlink_to(home)
    partial = backup.snapshot(root, key)
    require(storage.coverage(root/"backups", partial) ==
            dict(backup_status="partial", failed_homes={"9":"unverified"}))
    restored = backup.restore(root, partial, key, "7")
    require((restored/file.name).read_bytes() == b"sample")
    denied(lambda: backup.restore(root, partial, key, "9"))
    print("PASS set incomplet · home refuzat, vecin restaurat", flush=True)
    print("PASS conținut · backup, restaurare și export sintetice, legături, FIFO, socket, nume și xattr", flush=True)
    for n, (path, kind) in enumerate((("../guard", tarfile.REGTYPE), ("device", tarfile.CHRTYPE),
                                       ("pipe", tarfile.FIFOTYPE), ("mode", tarfile.REGTYPE))):
        archive = root / "fixture.tar"
        with tarfile.open(archive, "w") as out:
            item = tarfile.TarInfo(path)
            item.type, item.mode = kind, 0o6755
            out.addfile(item)
        dest = root / f"case-{n}"
        if path == "mode":
            backup.extract(archive, dest)
            require((dest / path).stat().st_mode & 0o7777 == 0o600)
        else:
            denied(lambda: backup.extract(archive, dest))
    require(guard.read_bytes() == b"synthetic")
    require(checks.student("usage", row["id"])["home"]["used_inodes"] > row["home"]["used_inodes"])
    print("PASS restaurare · traversare și noduri speciale refuzate, mod privat, contorizare XFS", flush=True)


def regression(_lab):
    def observe_limit(label):
        print("Control după limită ·", label, flush=True)
        responsiveness()

    def cleaned():
        vacant()
        print("PASS curățare · inventar gol", flush=True)

    require(checks.run_suite("run-all", checks.TESTS, on_limit=observe_limit, after_cleanup=cleaned) == 0)
    require(sentry_lab.execute(checks.Lab()) == 0)
    cleaned()


MODES = ("preflight", "regression", "profile", "observe", "nofile", "audit", "content")


def run(mode):
    lab = checks.Lab()
    stage = "preflight"
    ok = False
    try:
        signal.alarm(3600 if mode == "regression" else 300)
        gate()
        print("PASS preflight · laborator dedicat gol, LUKS2, XFS, runsc și egress", flush=True)
        stage = "disponibilitate"
        responsiveness()
        if mode != "preflight":
            stage = mode
            {"regression": regression, "profile": profile, "content": content,
             "observe": containment.observe, "nofile": containment.nofile, "audit": containment.audit}[mode](lab)
            stage = "disponibilitate"
            responsiveness()
        ok = True
    except (Exception, KeyboardInterrupt, SystemExit) as exc:
        reason = str(exc) if isinstance(exc, storage.Failure) else type(exc).__name__
        print(f"FAIL 04 · {stage} ({reason})", file=sys.stderr)
    finally:
        signal.alarm(0)
        if lab.ids:
            try:
                with checks.defer_signals():
                    signal.alarm(240)
                    require(lab.clean())
                    vacant()
                    print("PASS curățare · inventar gol", flush=True)
            except (Exception, KeyboardInterrupt, SystemExit):
                print("FAIL 04 · curățare neconfirmată", file=sys.stderr)
                ok = False
            finally:
                signal.alarm(0)
    return 0 if ok else 1


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] not in MODES or sys.argv[2] != "--apply":
        sys.exit("Folosește isolation-04.sh.")
    for sig in (signal.SIGTERM, signal.SIGHUP, signal.SIGALRM):
        signal.signal(sig, signal.default_int_handler)
    try:
        lock = os.open(HERE, os.O_DIRECTORY | os.O_NOFOLLOW)
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        sys.exit("FAIL 04 · blocarea laboratorului")
    sys.exit(run(sys.argv[1]))
