"""Local lab administration only. No shell evaluation of Docker or XFS data."""
import fcntl
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import stat
import subprocess
import sys
import tempfile

ROOT = Path(os.environ["EDUCODE_DATA_ROOT"])
STUDENTS = ROOT / "students"
TARGET = os.environ["EDUCODE_HOME"]
IMAGE = os.environ["EDUCODE_IMAGE"]
UID = int(os.environ["EDUCODE_UID"])
RUNTIME = os.environ["EDUCODE_RUNTIME"]
MIN_HOME = 100_000_000
ICC = "com.docker.network.bridge.enable_icc"
ID = re.compile(r"[a-z0-9][a-z0-9_-]{0,31}")
OPS = {"create": "creare", "set-plan": "schimbare plan", "usage": "consum",
       "start": "pornire", "stop": "oprire", "delete": "ștergere"}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def parse_args(op, argv):
    allowed = {"--json", "--dry-run"}
    if op == "delete":
        allowed.add("--yes")
    flags = [x for x in argv if x.startswith("--")]
    args = [x for x in argv if not x.startswith("--")]
    require(op in OPS and set(flags) <= allowed and len(flags) == len(set(flags)),
            "Opțiune necunoscută sau repetată.")
    counts = [0, 1] if op == "usage" else [2] if op in ("create", "set-plan") else [1]
    require(len(args) in counts, "Număr incorect de argumente.")
    require(not args or ID.fullmatch(args[0]), "Identificator invalid.")
    require(len(args) < 2 or args[1] in ("free", "plus", "pro"), "Plan invalid.")
    require(op != "delete" or "--yes" in flags, "Ștergerea necesită --yes.")
    sid, plan = (args + [None, None])[:2]
    return sid, plan, "--dry-run" in flags


def plans():
    values = {}
    for line in Path(__file__).with_name("plans.conf").read_text().splitlines():
        fields = line.partition("#")[0].split()
        if not fields:
            continue
        require(len(fields) == 3 and fields[0] not in values and
                all(re.fullmatch(r"[1-9][0-9]{0,5}[MG]", x) for x in fields[1:]),
                "Linie invalidă în plans.conf.")
        values[fields[0]] = tuple(int(x[:-1]) << (20 if x[-1] == "M" else 30)
                                  for x in fields[1:])
    require(set(values) == {"free", "plus", "pro"} and
            len({v[1] for v in values.values()}) == 1 and
            values["free"][0] < values["plus"][0] < values["pro"][0],
            "Planurile cer cote home crescătoare și sys identic.")
    return values


def run(*args):
    result = subprocess.run(args, text=True, capture_output=True, timeout=90)
    if result.returncode:
        # Keep daemon diagnostics out of structured output and logs.
        verb = args[3] if args[0] == "docker" else args[1]
        raise ValueError(f"Comanda {args[0]} {verb} a eșuat (cod {result.returncode}).")
    return result.stdout.strip()


def docker(*args):
    return run("docker", "--context", "default", *args)


def quota(command):
    return run("xfs_quota", "-x", "-D", os.devnull, "-P", os.devnull,
               "-c", command, str(ROOT))


def parse_report(text):
    rows = {}
    for line in text.splitlines():
        fields = line.split()
        if not fields:
            continue
        require(len(fields) >= 4 and fields[0].lstrip("#").isdigit()
                and all(x.isdigit() for x in fields[1:4]), "Raport XFS necunoscut.")
        pid = int(fields[0].lstrip("#"))
        require(pid not in rows, "Proiect XFS duplicat.")
        rows[pid] = dict(project_id=pid, used_bytes=int(fields[1]) * 1024,
                         limit_bytes=int(fields[3]) * 1024)
    return rows


def usage(pid):
    row = parse_report(quota(f"report -p -b -n -N -L {pid} -U {pid}")).get(pid)
    require(row is not None, f"Lipsește proiectul XFS {pid}.")
    return row


def project(path):
    data = run("xfs_io", "-r", "-c", "stat", str(path))
    flags = re.search(r"^fsxattr\.xflags = (0x[\da-fA-F]+)", data, re.M)
    pid = re.search(r"^fsxattr\.projid = (\d+)$", data, re.M)
    require(flags and pid and int(flags[1], 16) & 0x200, "Lipsește moștenirea proiectului XFS.")
    return int(pid[1])


def atomic(path, value):
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", delete=False) as f:
        json.dump(value, f)
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name, path)
    fd = os.open(path.parent, os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def allocate():
    # The root-only directory lock serializes the cursor and all quota changes.
    cursor = STUDENTS / ".next"
    pid = json.loads(cursor.read_text()) if cursor.exists() else MIN_HOME
    require(type(pid) is int and MIN_HOME <= pid < 2**31, "Contor de proiecte invalid.")
    occupied = parse_report(quota("report -p -b -n -N"))
    require(occupied, "Raport XFS gol.")
    while pid in occupied:
        pid += 1
    require(pid < 2**31, "Nu mai sunt ID-uri libere.")
    atomic(cursor, pid + 1)
    return pid


def safe_dir(path, private=False):
    require(path.is_dir() and path.resolve() == path and
            path.stat().st_dev == ROOT.stat().st_dev, "Director invalid sau redirecționat.")
    if private:
        s = path.stat()
        require(s.st_uid == 0 and not stat.S_IMODE(s.st_mode) & 0o077,
                "Directorul de administrare trebuie să fie privat, deținut de root.")


def check_runtime(info, config):
    registered = (info.get("Runtimes") or {}).get(RUNTIME) or {}
    spec = (config.get("runtimes") or {}).get(RUNTIME) or {}
    binary = shutil.which("runsc")
    required = ["--overlay2=none", "--allow-suid=true"]
    require(RUNTIME == "runsc" and info.get("DefaultRuntime") == "runc" and binary
            and all(item.get("path") == binary and item.get("runtimeArgs") == required
                    for item in (spec, registered))
            and UID == 1000 and TARGET == "/home/student",
            "Opțiuni runsc neconfirmate. Verifică setup-gvisor.sh --configure-only --dry-run.")


def host_check(runtime):
    require(re.fullmatch(r"(/[a-zA-Z0-9_][a-zA-Z0-9_.-]*)+", str(ROOT))
            and ROOT.resolve() == ROOT, "Rădăcină invalidă.")
    mount = run("findmnt", "-rn", "-M", str(ROOT), "-t", "xfs", "-o", "OPTIONS")
    require({"prjquota", "pquota"} & set(mount.split(",")), "Lipsește XFS cu prjquota.")
    state = quota("state -p")
    require(all(re.search(k + r":\s+ON", state) for k in ("Accounting", "Enforcement")),
            "Cote XFS inactive.")
    safe_dir(STUDENTS, private=True)
    safe_dir(ROOT / "docker")
    info = json.loads(docker("info", "--format", "{{json .}}"))
    require(info["DockerRootDir"] == str(ROOT / "docker") and info["Driver"] == "overlay2",
            "Docker nu folosește overlay2 pe XFS EduCode.")
    if runtime:
        require(all(info.get(k) for k in ("MemoryLimit", "SwapLimit", "CpuCfsQuota",
                                          "CpuCfsPeriod", "PidsLimit")),
                "Docker nu confirmă suportul pentru limitele CPU, RAM, swap și procese.")
        check_runtime(info, json.loads(Path(os.environ["EDUCODE_DAEMON"]).read_text()))


def lookup(kind, name):
    args = ["container", "ls", "-a"] if kind == "container" else ["network", "ls"]
    target = "/" + name if kind == "container" else name
    ref = docker(*args, "--no-trunc", "-q", "--filter", f"name=^{target}$")
    if not ref:
        return None
    require(re.fullmatch("[a-f0-9]{64}", ref), "Rezultat Docker ambiguu.")
    info, = json.loads(docker(kind, "inspect", ref))
    require(info["Id"] == ref and info["Name"] == target, "Identitate Docker neașteptată.")
    return info


def net_create(name, labels):
    args = ["network", "create", "--driver", "bridge", "--opt", ICC + "=false"]
    for key, value in labels.items():
        args.extend(["--label", key + "=" + value])
    return docker(*args, name)


def dns_servers():
    """Pass only numeric upstream addresses, never host search domains or options."""
    setting = os.environ["EDUCODE_DNS_SERVERS"].strip()
    if setting == "auto":
        def nameservers(key):
            try:
                lines = Path(os.environ[key]).read_text(errors="replace").splitlines()
            except OSError:
                return []
            return [parts[1] for line in lines if len(parts := line.split()) >= 2
                    and parts[0] == "nameserver"]
        candidates = nameservers("EDUCODE_HOST_RESOLV")
        if candidates in (["127.0.0.53"], ["127.0.0.54"]):
            candidates = nameservers("EDUCODE_RESOLVED_UPSTREAM")
    else:
        candidates = setting.split()
    servers = []
    for candidate in candidates:
        try:
            ip = ipaddress.IPv4Address(candidate)
        except ValueError:
            continue
        if (ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved
                or int(ip) < 1 << 24 or str(ip) in servers):
            continue
        servers.append(str(ip))
    if setting != "auto":
        require(1 <= len(servers) <= 3 and servers == candidates,
                "EDUCODE_DNS_SERVERS trebuie să conțină auto sau 1–3 adrese IPv4 distincte utilizabile.")
    return servers[:3]


# Runs only in the sandbox. Docker mounts this file, so replace its contents in place.
# A checksum distinguishes a previous automatic edit from a student's custom resolver.
GUEST_DNS = r"""
import hashlib, os, stat, sys
def header(body):
    return b"# EduCode DNS " + hashlib.sha256(body).hexdigest().encode()
fd = os.open(sys.argv[1], os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK)
with os.fdopen(fd, 'r+b') as f:
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        sys.exit(1)
    original = f.read(8193)
    if len(original) > 8192:
        sys.exit(10)
    first, _, body = original.partition(b"\n")
    if first.startswith(b"# EduCode DNS "):
        if first != header(body):
            sys.exit(10)
    else:
        body = original
        entries = [line.split() for line in body.splitlines() if line.split()[:1] == [b"nameserver"]]
        if entries != [[b"nameserver", b"127.0.0.11"]]:
            sys.exit(10)
    rest = b"".join(line for line in body.splitlines(True) if line.split()[:1] != [b"nameserver"])
    updated = b"".join(b"nameserver " + ip.encode("ascii") + b"\n" for ip in sys.argv[2:]) + rest
    content = header(updated) + b"\n" + updated
    if original != content:
        f.seek(0)
        f.write(content)
        f.truncate()
"""


def configure_dns(cid, servers):
    if not servers:
        return "unavailable"
    # Treat even sudo and python in a persistent guest as untrusted. No host paths,
    # interactive input, output capture or parsing of guest-controlled strings.
    try:
        task = subprocess.run(["docker", "--context", "default", "exec", "--workdir", "/", cid,
                               "sudo", "-n", "python3", "-ISB", "-c", GUEST_DNS, "/etc/resolv.conf", *servers],
                              stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return "error"
    return {0: "configured", 10: "preserved"}.get(task.returncode, "error")


def check_policy(c, network, home, size):
    h = c["HostConfig"]
    mounts = c.get("Mounts") or []
    requested = h.get("Mounts") or []
    require(len(mounts) == len(requested) == 1 and mounts[0]["Type"] == "bind"
            and mounts[0]["Source"] == str(home) and mounts[0]["Destination"] == TARGET
            and mounts[0]["RW"] and mounts[0]["Propagation"] == "rprivate"
            and requested[0]["Type"] == "bind" and requested[0]["Target"] == TARGET
            and requested[0]["Source"] == str(home), "Montare neașteptată.")
    require(h["Runtime"] == RUNTIME and not h["Privileged"] and not h["AutoRemove"]
            and c["Config"]["User"] == "student" and h["NetworkMode"] == network
            and set(c["NetworkSettings"]["Networks"]) == {network}
            and not any(h.get(k) for k in ("Binds", "VolumesFrom", "Devices", "DeviceRequests",
                "DeviceCgroupRules", "CapAdd", "SecurityOpt", "PortBindings", "PublishAllPorts", "Tmpfs"))
            and all(h.get(k) in (None, "", "private") for k in
                    ("PidMode", "IpcMode", "UTSMode", "UsernsMode", "CgroupnsMode")),
            "Politica de izolare nu corespunde.")
    require(h.get("StorageOpt", {}).get("size") == str(size)
            and h["CpuQuota"] == 50000 and (h["CpuPeriod"] or 100000) == 100000
            and h["Memory"] == h["MemorySwap"] == 512 * 1024**2 and h["PidsLimit"] == 256
            and any(u["Name"] == "nofile" and u["Soft"] == u["Hard"] == 1024
                    for u in h["Ulimits"]), "Limite Docker incorecte.")
    upper = Path(c["GraphDriver"]["Data"]["UpperDir"])
    require(upper.parent.parent == ROOT / "docker" / "overlay2" and upper.name == "diff",
            "Cale overlay2 incorectă.")
    safe_dir(upper)
    pid = project(upper)
    require(0 < pid < MIN_HOME, "Proiect Docker lipsă sau coliziune cu home.")
    row = usage(pid)
    require(row["limit_bytes"] == size, "Cota sys efectivă este incorectă.")
    return row


class Student:
    def __init__(self, sid):
        require(ID.fullmatch(sid), "Identificator invalid.")
        self.sid = sid
        self.name = "edu_" + sid
        self.network = "educode-user-" + sid
        self.base = STUDENTS / sid
        self.home = self.base / "home"
        self.path = self.base / "state.json"
        self.data = None
        if self.base.exists() or self.base.is_symlink():
            safe_dir(self.base, private=True)
            require(self.path.is_file() and not self.path.is_symlink(), "Lipsesc metadatele sigure.")
            self.data = json.loads(self.path.read_text())
            require(self.data["id"] == sid and type(self.data["project"]) is int
                    and MIN_HOME <= self.data["project"] < 2**31, "Metadate incompatibile.")

    def save(self, **fields):
        self.data.update(fields)
        atomic(self.path, self.data)

    @property
    def labels(self):
        return {"educode.student": self.sid, "educode.managed": "true",
                "educode.instance": self.data["instance"]}

    def owned(self, kind):
        is_net = kind == "network"
        obj = lookup(kind, self.network if is_net else self.name)
        if obj:
            labels = (obj if is_net else obj["Config"])["Labels"] or {}
            require(self.labels.items() <= labels.items() and
                    self.data.get(kind, obj["Id"]) == obj["Id"], "Resursă Docker străină.")
        return obj

    def bridge(self):
        net = self.owned("network")
        require(net and net["Driver"] == "bridge" and not net["Internal"]
                and net["Options"].get(ICC) == "false"
                and set(net.get("Containers") or {}) <= {self.data.get("container")},
                "Rețea lipsă, partajată sau configurată incorect.")

    def set_quota(self, limit):
        pid = self.data["project"]
        require(project(self.home) == pid, "Proiect home greșit.")
        quota(f"limit -p bhard={limit // 1024}k {pid}")
        require(usage(pid)["limit_bytes"] == limit, "Cota home nu a fost aplicată.")

    def create(self, plan, limits):
        home_size, sys_size = limits
        if self.data is None:
            require(not lookup("container", self.name) and not lookup("network", self.network),
                    "Nume Docker deja folosit.")
            image, = json.loads(docker("image", "inspect", IMAGE))
            require(image["Config"]["User"] == "student" and not image["Config"].get("Volumes"),
                    "Imagine incompatibilă.")
            pid = allocate()
            self.base.mkdir(mode=0o700)
            self.data = {}
            self.save(id=self.sid, project=pid, plan=plan, original=plan, instance=secrets.token_hex(16),
                      phase="creating", home=home_size, sys=sys_size, image=image["Id"])
        d = self.data
        require(d["phase"] != "deleting" and d["plan"] == plan, "Reia ștergerea sau folosește set-plan.")
        if d["phase"] == "ready":
            return self.measure()
        if d["phase"] == "creating":
            self.home.mkdir(mode=0o700, exist_ok=True)
            safe_dir(self.home)
            # Only initialize an unexposed directory. Never recurse into an active home.
            quota(f"project -s -d 0 -p {self.home} {d['project']}")
            self.set_quota(d["home"])
            for folder in ("workspace", "cloud"):
                path = self.home / folder
                path.mkdir(exist_ok=True)
                safe_dir(path)
                os.chown(path, UID, UID)
            os.chown(self.home, UID, UID)
            self.save(phase="provisioned")
        require(d["phase"] == "provisioned", "Stare de creare incorectă.")
        safe_dir(self.home)
        require(project(self.home) == d["project"], "Proiect home redirecționat.")
        if not self.owned("network"):
            self.save(network=net_create(self.network, self.labels))
        elif "network" not in d:
            self.save(network=self.owned("network")["Id"])
        self.bridge()
        c = self.owned("container")
        if not c:
            args = ["create", "--name", self.name, "--runtime=" + RUNTIME,
                    "--network", self.network, "--user", "student", "--ipc=private",
                    "--cpu-period=100000", "--cpu-quota=50000", "--pids-limit=256",
                    "--memory=512m", "--memory-swap=512m", "--ulimit=nofile=1024:1024",
                    "--storage-opt", f"size={d['sys']}", "--log-driver=none",
                    "--mount", f"type=bind,source={self.home},target={TARGET},bind-propagation=rprivate"]
            for key, value in {**self.labels, "educode.plan": plan}.items():
                args.extend(["--label", key + "=" + value])
            self.save(container=docker(*args, d["image"]))
        else:
            self.save(container=c["Id"])
        result = self.measure()
        require(result["status"] == "created", "Containerul nou nu este oprit.")
        self.save(phase="ready")
        return result

    def measure(self):
        d = self.data
        self.bridge()
        safe_dir(self.home)
        require(project(self.home) == d["project"], "ID proiect home incorect.")
        home = usage(d["project"])
        require(home["limit_bytes"] == d["home"], "Cota home diferă de metadate.")
        c = self.owned("container")
        require(c and c["Image"] == d["image"] and c["Config"]["Labels"].get("educode.plan") == d["original"],
                "Container sau imagine incompatibilă.")
        system = check_policy(c, self.network, self.home, d["sys"])
        return dict(id=self.sid, plan=d["plan"], initial_plan=d["original"], container_id=c["Id"],
                    status=c["State"]["Status"], home=home, sys=system)

    def change(self, plan, limits):
        limit, system = limits
        require(system == self.data["sys"], "Cota sys este fixă.")
        if self.data["phase"] == "ready":
            old = self.measure()["home"]
            require(old["used_bytes"] <= limit, "Consumul depășește noua cotă.")
            self.save(phase="changing", pending=plan, pending_bytes=limit)
        require(self.data["phase"] == "changing" and self.data["pending"] == plan
                and self.data["pending_bytes"] == limit, "Reia schimbarea inițială.")
        safe_dir(self.home)
        self.set_quota(limit)
        self.save(home=limit, plan=plan, phase="ready", pending=None, pending_bytes=None)
        return self.measure()

    def delete(self):
        if self.data is not None:
            c = self.owned("container")
            net = self.owned("network")
            if net:
                require(set(net.get("Containers") or {}) <= {c["Id"] if c else None},
                        "Rețeaua este folosită de alt container.")
            if self.home.exists() or self.home.is_symlink():
                safe_dir(self.home)
                if self.data["phase"] != "creating":
                    require(project(self.home) == self.data["project"], "Proiect home străin.")
            self.save(phase="deleting")
            if c:
                if c["State"]["Running"]:
                    docker("stop", c["Id"])
                docker("rm", c["Id"])
            if net:
                docker("network", "rm", net["Id"])
            if self.home.exists():
                mounts = run("findmnt", "-rn", "-o", "TARGET").splitlines()
                require(not any(m == str(self.home) or m.startswith(str(self.home) + "/") for m in mounts)
                        and self.home.parent.parent == STUDENTS and shutil.rmtree.avoids_symlink_attacks,
                        "Ștergere nesigură.")
                shutil.rmtree(self.home)
            pid = self.data["project"]
            quota(f"limit -p bsoft=0 bhard=0 {pid}")
            rows = parse_report(quota(f"report -p -b -n -N -L {pid} -U {pid}"))
            require(pid not in rows or not rows[pid]["limit_bytes"], "Cota nu s-a eliberat.")
            self.path.unlink()
            self.base.rmdir()
        else:
            require(not lookup("container", self.name) and not lookup("network", self.network),
                    "Resurse fără metadate. Ștergerea este blocată.")
        return dict(id=self.sid, status="deleted")

    def operate(self, op, plan, limits):
        if op == "delete":
            return self.delete()
        if op == "create":
            return self.create(plan, limits)
        require(self.data, "Elev inexistent.")
        if op == "set-plan":
            return self.change(plan, limits)
        if op == "stop":
            c = self.owned("container")
            require(c, "Lipsește containerul.")
            if c["State"]["Running"]:
                docker("stop", c["Id"])
            return dict(id=self.sid, status=self.owned("container")["State"]["Status"],
                        container_id=c["Id"])
        require(self.data["phase"] == "ready", "Operație incompletă. Reia ultima comandă.")
        result = self.measure()
        if op == "start" and result["status"] != "running":
            require(result["status"] in ("created", "exited"), "Stare incompatibilă cu pornirea.")
            servers = dns_servers()
            docker("start", result["container_id"])
            try:
                result = self.measure()
                require(result["status"] == "running", "Pornire eșuată.")
                result["dns"] = configure_dns(result["container_id"], servers)
            except Exception:
                docker("stop", result["container_id"])
                raise
        return result


def main(op, argv):
    sid, plan, dry = parse_args(op, argv)
    limits = plans()[plan] if plan else None
    if dry:
        return dict(dry_run=True, action=OPS[op], id=sid, plan=plan,
                    home_bytes=limits[0] if limits else None, sys_bytes=limits[1] if limits else None)
    os.umask(0o077)
    os.environ["LC_ALL"] = "C"
    require(os.geteuid() == 0, "Este necesar sudo.")
    # Exclude daemon reconfiguration while inspecting or changing resources.
    config_lock = os.open(os.environ["EDUCODE_LOCK"], os.O_CREAT | os.O_RDONLY | os.O_NOFOLLOW, 0o600)
    fcntl.flock(config_lock, fcntl.LOCK_SH)
    host_check(op in ("create", "start"))
    lock = os.open(STUDENTS, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(lock, fcntl.LOCK_SH if op == "usage" else fcntl.LOCK_EX)
        if sid is None:
            return [Student(p.name).operate("usage", None, None)
                    for p in sorted(STUDENTS.iterdir()) if ID.fullmatch(p.name)]
        return Student(sid).operate(op, plan, limits)
    finally:
        os.close(lock)
        os.close(config_lock)


if __name__ == "__main__":
    try:
        output = main(sys.argv[1], sys.argv[2:])
        if "--json" in sys.argv:
            print(json.dumps(output, ensure_ascii=False))
        elif isinstance(output, dict) and output.get("dry_run"):
            print("Simulare:", output["action"], output["id"] or "toți elevii", output["plan"] or "")
            if output["home_bytes"]:
                print(f"home: {output['home_bytes']} octeți, sys: {output['sys_bytes']} octeți")
        else:
            for item in output if isinstance(output, list) else [output]:
                print(item["id"], item["status"], item.get("plan", ""))
                if "dns" in item:
                    print("  DNS:", {"configured": "configurat", "preserved": "configurație păstrată",
                                     "unavailable": "lipsesc servere IPv4", "error": "configurare eșuată"}[item["dns"]])
                for key in ("home", "sys"):
                    if key in item:
                        print(f"  {key}: {item[key]['used_bytes']} / {item[key]['limit_bytes']} octeți")
    except (ValueError, KeyError, OSError, TypeError, IndexError, subprocess.SubprocessError) as error:
        message = str(error) if type(error) is ValueError else "Verifică Docker, XFS și metadatele locale."
        if "--json" in sys.argv:
            print(json.dumps({"error": message}, ensure_ascii=False))
        else:
            print("Eroare:", message, file=sys.stderr)
        sys.exit(1)
