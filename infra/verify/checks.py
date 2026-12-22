"""Bounded checks for a dedicated local test host. Never store guest output."""
from contextlib import contextmanager
import datetime
import fcntl
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
INFRA = HERE.parent
sys.path.insert(0,str(INFRA))
import storage

ROOT = Path(os.environ["EDUCODE_DATA_ROOT"])
LOOP = Path(os.environ["EDUCODE_LOOP_FILE"])
HOME = os.environ["EDUCODE_HOME"]
IMAGE = os.environ["EDUCODE_IMAGE"]
MIB = 1024**2
DOCKER = ["docker", "--context", "default"]


def check(ok, reason):
    if not ok:
        raise AssertionError(reason)


def diagnostic(p):
    # Classify stderr locally. Never put guest strings or terminal controls in Markdown.
    errors = (
        ("effective uid is not 0", "sudo nu a obținut UID 0"),
        ("no new privileges", "NoNewPrivs activ"),
        ("nosuid", "nosuid"),
        ("no such key", "cheie pip absentă"),
        ("modulenotfounderror", "modul Python absent"),
        ("temporary failure resolving", "DNS indisponibil"),
        ("failed to fetch", "descărcare APT eșuată"),
        ("disk quota exceeded", "EDQUOT"),
        ("no space left", "ENOSPC"),
        ("cannot allocate memory", "ENOMEM"),
        ("permission denied", "acces refuzat"),
        ("operation not permitted", "operație interzisă"),
        ("oci runtime exec failed", "eșec OCI la exec"),
        ("is not running", "container oprit"),
        ("command not found", "comandă absentă"),
    )
    stderr = p.stderr[:4096].lower()
    reason = next((name for token, name in errors if token in stderr), "fără detalii recunoscute")
    return f"cod {p.returncode}, {reason}"


def command(*args, seconds=100, optional=False, label=None):
    if args[:4] == (*DOCKER, "exec"):
        storage.verify()
    p = subprocess.run(args, capture_output=True, text=True, errors="replace", timeout=seconds)
    if not optional:
        verb = args[3] if args[0] == "docker" else args[1]
        step = label or f"{Path(args[0]).name} {verb}"
        check(p.returncode == 0, f"{step} a eșuat ({diagnostic(p)}).")
    return p


def student(action, sid, *args, infra=INFRA):
    p = command("bash", infra / f"student-{action}.sh", sid, *args, "--json", optional=True)
    data = json.loads(p.stdout)
    check(p.returncode == 0, f"{action}: {data.get('error', 'eroare')}")
    return data


def inspect(cid):
    return json.loads(command(*DOCKER, "container", "inspect", cid).stdout)[0]


def guest(cid, script, seconds=45, optional=False, label=None):
    return command(*DOCKER, "exec", cid, "bash", "-euc", script,
                   seconds=seconds, optional=optional, label=label)


def healthy(cid):
    guest(cid, 'printf ok > "$HOME/peer"; test "$(cat "$HOME/peer")" = ok', label="Scriere de control în home")


def disk_used():
    command("sync", "-f", ROOT)
    return shutil.disk_usage(ROOT).used


def room(amount):
    for path in [ROOT] + ([LOOP.parent] if LOOP.is_file() else []):
        check(shutil.disk_usage(path).free > amount + 2048 * MIB, "Spațiu liber insuficient.")


# Write at most quota + 4 MiB even if the quota is broken.
FILL = """
import errno, os, sys
chunk = b'x' * 65536
try:
    with open(sys.argv[1], 'wb', buffering=0) as f:
        for i in range((int(sys.argv[2]) + 4) * 16):
            remaining = memoryview(chunk)
            while remaining:
                n = f.write(remaining)
                if not n:
                    sys.exit(2)
                remaining = remaining[n:]
            if (i + 1) % 64 == 0:
                os.fsync(f.fileno())
        os.fsync(f.fileno())
except OSError as exc:
    if exc.errno in (errno.EDQUOT, errno.ENOSPC):
        print(errno.errorcode[exc.errno])
        sys.exit(0)
    raise
sys.exit(1)
"""


def fill(row, which):
    limit = row[which]["limit_bytes"]
    check(16 * MIB <= limit <= 2048 * MIB, "Pentru test folosește cote între 16 și 2048 MiB.")
    room(limit)
    path = "/var/lib/educode-fill" if which == "sys" else HOME + "/fill"
    prefix = ["sudo", "-n"] if which == "sys" else []
    cid = row["container_id"]
    p = command(*DOCKER, "exec", cid, *prefix, "python3", "-c",
                FILL, path, str(limit // MIB), seconds=180, optional=True)
    state = inspect(cid)["State"]
    current = student("usage", row["id"])[which]
    details = (f"{which} {current['used_bytes']}/{limit} B, activ={state['Running']}, "
               f"OOM={state['OOMKilled']}, ieșire container={state['ExitCode']}")
    check(p.returncode == 0 and state["Running"] and not state["OOMKilled"],
          f"Scriere {details}. Exec: {diagnostic(p)}.")
    reason = p.stdout.strip()
    check(reason in ("EDQUOT", "ENOSPC"), f"Lipsește eroarea de cotă. {details}")
    check(limit * 0.9 <= current["used_bytes"] <= limit, f"Umplere neconfirmată. {details}")
    return f"{reason}, {details}"


def inode_fixture(directory):
    # Private to one test student. No production override flag or shared config edit.
    for name in ("student.py", "storage.py", "egress.py", "educode.env", "student-create.sh", "student-set-plan.sh"):
        shutil.copyfile(INFRA / name, directory / name)
    lines = []
    for line in (INFRA / "plans.conf").read_text().splitlines():
        fields = line.partition("#")[0].split()
        if fields:
            plan, home, system, _, _ = fields
            count = {"free": 128, "plus": 512, "pro": 1024}[plan]
            lines.append(f"{plan} {home} {system} {count} 256")
    (directory / "plans.conf").write_text("\n".join(lines) + "\n")


# Even without enforcement this can create at most 264 one-byte files per project.
FILL_INODES = """
import errno, sys
for i in range(264):
    try:
        f = open(f"{sys.argv[1]}-{i}", "xb")
    except OSError as exc:
        if exc.errno not in (errno.EDQUOT, errno.ENOSPC):
            raise
        print(errno.errorcode[exc.errno])
        sys.exit(0)
    with f:
        f.write(b"x")
sys.exit(1)
"""


def fill_inodes(row, which):
    cid = row["container_id"]
    before = row[which]
    limit = before["limit_inodes"]
    check(0 <= before["used_inodes"] < limit <= 256, "Cota de inode de test este nepotrivită.")
    prefix = ["sudo", "-n"] if which == "sys" else []
    path = "/var/lib/educode-inode" if which == "sys" else HOME + "/inode"
    p = command(*DOCKER, "exec", cid, *prefix, "python3", "-ISB", "-c", FILL_INODES, path,
                seconds=60, optional=True)
    state = inspect(cid)["State"]
    after = student("usage", row["id"])
    current = after[which]
    used = current["used_inodes"]
    details = (f"{which} {used}/{limit} inode, {current['used_bytes']}/{current['limit_bytes']} B, "
               f"activ={state['Running']}, OOM={state['OOMKilled']}")
    check(p.returncode == 0 and state["Running"] and not state["OOMKilled"],
          f"Creare fișiere {details}. Exec: {diagnostic(p)}.")
    reason = p.stdout.strip()
    check(reason in ("EDQUOT", "ENOSPC"), f"Lipsește eroarea de cotă. {details}")
    check(after["container_id"] == cid and current["project_id"] == before["project_id"]
          and current["limit_inodes"] == limit and before["used_inodes"] < used
          and limit - 2 <= used <= limit and current["used_bytes"] + MIB < current["limit_bytes"],
          f"{reason}, epuizare de inode neconfirmată. {details}")
    return after, f"{reason}, {details}."


PIP_PROBE = "python3 -m pip config --global get global.break-system-packages | grep -ix true"

# Build in a fresh directory in the guest. No repository, network or cached .deb needed.
BUILD_PACKAGE = """
mkdir -p pkg/DEBIAN pkg/usr/share/educode-persistence
cat > pkg/DEBIAN/control <<'EOF'
Package: educode-persistence
Version: 1.0
Architecture: all
Maintainer: EduCode <lab@example.invalid>
Description: EduCode disposable persistence probe
EOF
echo installed > pkg/usr/share/educode-persistence/marker
dpkg-deb --root-owner-group --build pkg probe.deb
"""

INSTALL_PACKAGE = """
test ! -e /usr/share/educode-persistence/marker
dir=$(mktemp -d /tmp/educode-persistence.XXXXXXXX)
trap 'rm -f -- "$dir/probe.deb"' EXIT
chmod 755 "$dir"
cd "$dir"
""" + BUILD_PACKAGE + """
sudo -n apt-get install -y --no-install-recommends ./probe.deb
"""

CHECK_PACKAGE = """
test "$(dpkg-query -W -f='${Status} ${Version}' educode-persistence)" = 'install ok installed 1.0'
test "$(cat /usr/share/educode-persistence/marker)" = installed
"""


def pid_result(p, events, kills):
    # A guest errno alone cannot establish that the host PID controller intervened.
    match = re.fullmatch(r"([0-9]{1,3}) (EAGAIN|ENOMEM|NONE)", p.stdout.strip())
    count, reason = (int(match[1]), match[2]) if match else (0, "necunoscut")
    passed = (p.returncode == 0 and 0 < count < 256 and reason in ("EAGAIN", "ENOMEM")
              and events > 0 and kills == 0)
    return passed, f"copii={count}, rezultat={reason}, exec={p.returncode}, Δpids.events.max={events}, Δoom_kill={kills}"


# Exit 0 only for a silent drop. A refusal proves the destination responded.
# Exit 10 is reserved for IPv6 with no usable stack or route.
DENIAL = r"""
import errno, ipaddress, socket, sys
ip, port, proto = sys.argv[1:]
addr = ipaddress.ip_address(ip)
v6 = addr.version == 6
try:
    with socket.socket(socket.AF_INET6 if v6 else socket.AF_INET,
                       socket.SOCK_STREAM if proto == "tcp" else socket.SOCK_DGRAM) as sock:
        sock.settimeout(0.7)
        target = (ip, int(port))
        if v6 and (addr.is_link_local or addr.is_multicast):
            target = (ip, int(port), 0, socket.if_nametoindex("eth0"))
        if proto == "tcp":
            sock.connect(target)
        else:
            # Standard A question for pypi.org, or a single multicast datagram.
            data = (bytes.fromhex("010201000001000000000000") + b"\x04pypi\x03org\0\0\x01\0\x01"
                    if port == "53" else b"educode")
            sock.sendto(data, target)
            sock.recv(512)
except TimeoutError:
    sys.exit(0)
except OSError as err:
    if v6 and err.errno in (errno.ENETUNREACH, errno.EAFNOSUPPORT, errno.EADDRNOTAVAIL):
        sys.exit(10)
    sys.exit(2)
sys.exit(1)
"""

ONLINE_APT = """
sudo -n apt-get -o Acquire::Retries=1 -o APT::Update::Error-Mode=any update
sudo -n apt-get clean
sudo -n apt-get -y --reinstall --no-install-recommends install hello
hello
"""

ONLINE_PIP = """
dir=$(mktemp -d)
python3 -m pip --isolated --disable-pip-version-check download --no-cache-dir --no-deps \
    --only-binary=:all: --index-url https://pypi.org/simple --dest "$dir" idna==3.10
test -s "$dir/idna-3.10-py3-none-any.whl"
"""


def endpoints(row):
    cid = row["container_id"]
    check(re.fullmatch("[0-9a-f]{64}", cid), "ID de container invalid.")
    network, = inspect(cid)["NetworkSettings"]["Networks"].values()
    return tuple(str(ipaddress.IPv4Address(network[k])) for k in ("IPAddress", "Gateway"))


def destinations(fw, policy, gateway, peer):
    routes = json.loads(command("ip", "-j", "-4", "route", "show", "default").stdout)
    lan = next((r["gateway"] for r in routes if "gateway" in r), None)
    check(lan, "Lipsește un gateway LAN IPv4 pentru probă.")
    default, = json.loads(command(*DOCKER, "network", "inspect", "bridge").stdout)
    subnet = next(ipaddress.IPv4Network(c["Subnet"]) for c in default["IPAM"]["Config"] if ":" not in c["Subnet"])
    check(subnet.num_addresses >= 4, "Rețeaua Docker implicită este prea mică.")
    public = sorted(fw.answers(policy["dns"][0], "example.org", fw.directly_connected()))[0]
    other = next(ip for ip in ("9.9.9.9", "8.8.8.8", "1.1.1.1", "8.8.4.4") if ip not in policy["dns"])
    probes = [
        ("gateway elev", gateway, 80, "tcp"), ("LAN", lan, 443, "tcp"),
        ("alt bridge Docker", str(subnet[-2]), 80, "tcp"),
        ("metadata", "169.254.169.254", 80, "tcp"), ("link-local", "169.254.1.1", 80, "tcp"),
        ("RFC1918 10/8", "10.0.0.1", 443, "tcp"), ("RFC1918 172/12", "172.16.0.1", 443, "tcp"),
        ("RFC1918 192/16", "192.168.0.1", 443, "tcp"), ("public example.org", public, 443, "tcp"),
        ("DNS neaprobat UDP", other, 53, "udp"), ("DNS neaprobat TCP", other, 53, "tcp"),
        ("alt port DNS aprobat", policy["dns"][0], 853, "tcp"),
        ("multicast IPv4", "224.0.0.1", 9999, "udp"),
        ("IPv6 public", "2606:4700:4700::1111", 443, "tcp"),
        ("metadata IPv6", "fd00:ec2::254", 80, "tcp"), ("ULA", "fd12::1", 443, "tcp"),
        ("link-local IPv6", "fe80::1", 80, "tcp"), ("multicast IPv6", "ff02::1", 9999, "udp"),
    ]
    host = set()
    for interface in json.loads(command("ip", "-j", "address", "show").stdout):
        for row in interface.get("addr_info", []):
            ip = ipaddress.ip_address(row["local"])
            if not ip.is_loopback and not ip.is_unspecified:
                host.add(str(ip))
    check(gateway in host and peer not in host and public not in host, "Adresele celor două rețele nu se confirmă.")
    return probes + [("gazdă", ip, 443, "tcp") for ip in sorted(host)]


def packets(fw, policy, verdict, group=None, *, chain="student_out"):
    total = 0
    for row in fw.verify(policy):
        rule = row.get("rule", {})
        if rule.get("chain") != chain:
            continue
        expr = rule["expr"]
        if group and f"@{group}" not in json.dumps(expr):
            continue
        if any(verdict in item for item in expr):
            total += sum(item["counter"]["packets"] for item in expr if "counter" in item)
    return total


def deny(fw, policy, cid, name, address, port, protocol, *, chain="student_out"):
    ip = ipaddress.ip_address(address)
    before = packets(fw, policy, "drop", chain=chain)
    storage.verify()
    p = subprocess.run([*DOCKER, "exec", cid, "python3", "-ISB", "-c", DENIAL, str(ip), str(port), protocol],
                       stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
    if ip.version == 6 and p.returncode == 10:
        return False
    check(p.returncode == 0, f"{name} — răspuns sau eroare neașteptată (cod {p.returncode}).")
    after = packets(fw, policy, "drop", chain=chain)
    check(after > before, f"{name} — timeout fără creșterea contorului nft `{chain}` ({before} → {after}).")
    return True


def egress_round(fw, policy, row, peer, notes, phase):
    cid = row["container_id"]
    check(row["dns"] == "configured", "Configurarea DNS a eșuat.")
    here, gateway = endpoints(row)
    other, second_gateway = endpoints(peer)
    check(here != other and gateway != second_gateway, "Cele două rețele nu sunt distincte.")
    probes = destinations(fw, policy, gateway, other)
    # A concurrent drop on the general chain cannot attest the peer probe.
    deny(fw, policy, cid, f"{phase} — vecin", other, 80, "tcp", chain=fw.PEER_CHAIN)
    notes.append(f"{phase} — refuz spre vecin confirmat în `{fw.PEER_CHAIN}`.")
    dropped = sum(deny(fw, policy, cid, f"{phase} — {name}", address, port, proto)
                  for name, address, port, proto in probes)
    notes.append(f"{phase} — {dropped} alte refuzuri cu contor nft, {len(probes) - dropped} probe IPv6 fără rută/stivă. "
                 "Gazdă, gateway, LAN, Docker, RFC1918, link-local, metadata, multicast, "
                 "internet neaprobat, DNS TCP/UDP și port alternativ.")
    for group, label, script, seconds in [
            ("resolvers", "DNS aprobat", "timeout 20 getent ahostsv4 pypi.org >/dev/null", 25),
            ("apt4", "APT update și instalare hello", ONLINE_APT, 240),
            ("pip4", "pip download idna", ONLINE_PIP, 120)]:
        before = packets(fw, policy, "return", group)
        guest(cid, script, seconds=seconds, label=label)
        check(packets(fw, policy, "return", group) > before, f"{label} — lipsește traficul permis în nft.")
        notes.append(f"{phase} — {label} reușit.")


@contextmanager
def defer_signals():
    old = signal.pthread_sigmask(signal.SIG_BLOCK, {signal.SIGINT, signal.SIGTERM, signal.SIGHUP})
    try:
        yield
    finally:
        signal.pthread_sigmask(signal.SIG_SETMASK, old)


class Lab:
    def __init__(self):
        self.ids = []
        self.notes = []
        self.on_limit = None

    def checkpoint(self, label, cid=None):
        if self.on_limit:
            if cid:
                guest(cid, "true", seconds=10, label="Răspuns după limită")
            self.on_limit(label)

    def create(self, plan="free", start=True, *, infra=INFRA):
        sid = "zz-test-" + secrets.token_hex(10)
        check(not os.path.lexists(ROOT / "students" / sid), "ID de test deja folosit.")
        # Do not interrupt creation between making the private directory and
        # publishing the ownership metadata required by student-delete.
        with defer_signals():
            self.ids.append(sid)
            row = student("create", sid, plan, infra=infra)
        check(row["status"] == "created", "Containerul nou trebuie să fie oprit.")
        if start:
            row = student("start", sid)
        return row

    def clean(self):
        for sid in reversed(self.ids):
            for attempt in range(2):
                try:
                    student("delete", sid, "--yes")
                    break
                except Exception:
                    if attempt:
                        self.notes.append(f"Curățare eșuată pentru {sid}.")
        return not any(note.startswith("Curățare") for note in self.notes)

    def egress(self):
        sys.path.insert(0, str(INFRA))
        import egress as fw
        import student as ops

        servers = ops.dns_servers()
        try:
            before = fw.active(servers)
        except ValueError:
            raise AssertionError("Politica activă nu se confirmă. Verifică preflight și versiunea instalată "
                                 "a filtrului între elevi.") from None
        first, second = self.create(), self.create()
        policy = fw.active(servers)
        check(before["token"] == policy["token"] and
              len(set(policy["networks"]) - set(before["networks"])) == 2,
              "Cele două rețele noi nu au fost înregistrate automat.")
        self.notes.append("Filtru activ înainte de crearea celor doi elevi.")
        egress_round(fw, policy, first, second, self.notes, "Primul elev")
        egress_round(fw, policy, second, first, self.notes, "Al doilea elev")
        cid, sid = first["container_id"], first["id"]
        started = inspect(cid)["State"]["StartedAt"]
        student("stop", sid)
        check(not inspect(cid)["State"]["Running"], "Oprire eșuată.")
        after = student("start", sid)
        check(cid == after["container_id"] and started != inspect(cid)["State"]["StartedAt"],
              "Nu s-a repornit același container.")
        egress_round(fw, policy, after, second, self.notes, "După stop/start")

    def gvisor(self):
        cid = self.create()["container_id"]
        container = inspect(cid)
        check(container["HostConfig"]["Runtime"] == "runsc" and container["State"]["Running"],
              "Containerul nu rulează cu runsc.")
        release = guest(cid, "uname -r", label="Versiune kernel invitat").stdout.strip()
        # Modern runsc advertises its own kernel release. Reading dmesg may be forbidden.
        check(re.fullmatch(r"[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}-gvisor", release),
              "Docker confirmă runsc, dar uname -r nu confirmă un kernel gVisor.")
        self.notes.append(f"Docker confirmă runsc. Kernel invitat `{release}`.")

    def persistence(self):
        row = self.create()
        sid, cid = row["id"], row["container_id"]
        guest(cid, INSTALL_PACKAGE, 180, label="Instalare APT din pachetul local")
        guest(cid, CHECK_PACKAGE, label="Verificare pachet instalat")
        guest(cid, "echo persistent | sudo -n tee /var/lib/educode-test; echo home > ~/marker",
              label="Creare fișiere martor")
        before = inspect(cid)["State"]["StartedAt"]
        student("stop", sid)
        check(not inspect(cid)["State"]["Running"], "Oprire eșuată.")
        after = student("start", sid)
        check(cid == after["container_id"] and before != inspect(cid)["State"]["StartedAt"],
              "Nu s-a repornit același container.")
        guest(cid, CHECK_PACKAGE, label="Pachet și stare dpkg după repornire")
        guest(cid, 'test "$(cat /var/lib/educode-test)" = persistent; test "$(cat ~/marker)" = home',
              label="Fișiere după repornire")
        self.notes.append("Același container a păstrat pachetul instalat local prin APT și fișierele din sys și home.")

    def system(self):
        row, other = self.create(), self.create()
        self.notes.append(fill(row, "sys"))
        healthy(row["container_id"])
        healthy(other["container_id"])
        guest(other["container_id"], "sudo -n touch /var/lib/educode-test")
        self.checkpoint("sys-bytes")

    def home(self):
        row, peer = self.create(), self.create()
        sid, cid = row["id"], row["container_id"]
        before = inspect(cid)["State"]["StartedAt"]
        self.notes.append(fill(row, "home"))
        healthy(peer["container_id"])
        after = student("set-plan", sid, "plus")
        check(cid == after["container_id"] and before == inspect(cid)["State"]["StartedAt"]
              and after["plan"] == "plus" and after["home"]["limit_bytes"] > row["home"]["limit_bytes"]
              and row["sys"]["limit_bytes"] == after["sys"]["limit_bytes"],
              "Schimbarea live nu a păstrat containerul și cota sys.")
        guest(cid, 'dd if=/dev/zero of="$HOME/after" bs=1M count=4 conv=fsync',
              label="Scriere după upgrade live")
        self.checkpoint("home-bytes")

    def inodes(self):
        room(4 * MIB)
        with tempfile.TemporaryDirectory() as temp:
            fixture = Path(temp)
            inode_fixture(fixture)
            row, peer = self.create(infra=fixture), self.create()
            sid, cid = row["id"], row["container_id"]
            started = inspect(cid)["State"]["StartedAt"]
            check(len({r[k]["project_id"] for r in (row, peer) for k in ("home", "sys")}) == 4,
                  "Proiecte XFS suprapuse.")
            for which in ("home", "sys"):
                row, details = fill_inodes(row, which)
                self.notes.append(details)
                if which == "home":
                    healthy(peer["container_id"])
                else:
                    guest(peer["container_id"], "sudo -n touch /var/lib/educode-peer; test -f /var/lib/educode-peer",
                          label="Scriere de control în sys")
                control = student("usage", peer["id"])
                check(control[which]["used_inodes"] > peer[which]["used_inodes"],
                      f"Scrierea celui de-al doilea elev în {which} nu apare în XFS.")
                self.notes.append(f"Al doilea elev a creat un fișier în {which} și a rulat comanda de control.")
                self.checkpoint(which+"-inodes", cid)

            after = student("set-plan", sid, "plus", infra=fixture)
            check(after["container_id"] == cid and after["plan"] == "plus"
                  and after["home"]["limit_inodes"] > row["home"]["limit_inodes"]
                  and after["home"]["limit_bytes"] > row["home"]["limit_bytes"]
                  and all(after["sys"][k] == row["sys"][k] for k in ("project_id", "limit_bytes", "limit_inodes")),
                  "Schimbarea planului nu a mărit ambele cote home sau a modificat sys.")
            healthy(cid)
            final = student("usage", sid)
            state = inspect(cid)["State"]
            check(final["container_id"] == cid and state["StartedAt"] == started and state["Running"]
                  and not state["OOMKilled"] and final["home"]["used_inodes"] > row["home"]["used_inodes"],
                  "Scrierea în home fără repornire nu a fost confirmată.")
            self.notes.append(f"Scriere reluată la {final['home']['limit_inodes']} inode în home. "
                              "Același ID și aceeași oră de pornire, cote sys neschimbate.")

    def compat(self):
        row = self.create()
        cid = row["container_id"]
        dns = {"configured": "servere IPv4 scrise sau deja actualizate",
               "preserved": "configurație personalizată păstrată",
               "unavailable": "gazda nu oferă servere IPv4 utilizabile",
               "error": "actualizarea în invitat a eșuat"}.get(row.get("dns"), "stare necunoscută")
        self.notes.extend([f"DNS la pornire — {dns}.", ""])
        archive = "archive.ubuntu.com" if os.uname().machine == "x86_64" else "ports.ubuntu.com"
        # One local loopback port only. No external scan or capability changes.
        probes = [
            ("gcc", "echo 'int main(void){return 0;}' | gcc -x c - -o /tmp/c && /tmp/c", True),
            ("g++", "echo 'int main(){return 0;}' | g++ -x c++ - -o /tmp/cpp && /tmp/cpp", True),
            ("clangd", "clangd --version", True),
            ("Python", "python3 -c 'import pytest, IPython, venv'", True),
            ("pip global", PIP_PROBE, True),
            ("gdb", "gdb -nx -batch -ex starti /bin/true | grep -F 'Program stopped'", False),
            ("strace", "strace -o /tmp/trace /bin/true; test -s /tmp/trace", False),
            ("nmap connect", "nmap -n -Pn -sT -p 1 127.0.0.1 | grep '^1/tcp'", False),
            ("nmap SYN", "sudo -n nmap -n -Pn -sS -p 1 127.0.0.1 | grep '^1/tcp'", False),
            ("tcpdump (lo)", "sudo -n tcpdump -i lo -L", False),
            ("pwntools", "python3 -c 'import pwn'", False),
            ("sudo", 'test "$(sudo -n id -u)" = 0', True),
            ("DNS Ubuntu", f"timeout 20 getent ahostsv4 {archive} >/dev/null", True),
            ("apt install", "sudo -n apt-get install -y --no-install-recommends hello; hello", True),
        ]
        self.notes.extend(["| Probă | Rezultat | Diagnostic |", "|---|---|---|"])
        failed = False
        for name, script, required in probes:
            try:
                result = guest(cid, "set -o pipefail; " + script, 180 if required else 25, True)
                ok = result.returncode == 0
                details = "" if ok else diagnostic(result)
                if name == "DNS Ubuntu" and not ok:
                    host = command("timeout", "20", "getent", "ahostsv4", archive, seconds=25, optional=True)
                    details = ("Rezolvare reușită doar pe gazdă" if host.returncode == 0
                               else "Rezolvare eșuată și pe gazdă")
            except subprocess.TimeoutExpired:
                ok, details = False, "Timp expirat"
            status = "PASS" if ok else "FAIL" if required else "WARN"
            failed |= status == "FAIL"
            self.notes.append(f"| {name} | {status} | {details} |")
        self.notes.append("")
        check(not failed, "A eșuat o probă obligatorie.")

    def limits(self):
        cid = self.create()["container_id"]
        peer = self.create()["container_id"]
        pid = inspect(cid)["State"]["Pid"]
        check(type(pid) is int and pid > 0, "Lipsește PID-ul gazdă.")
        group = Path(os.environ["EDUCODE_CGROUP"])
        raw = (Path(os.environ["EDUCODE_PROC"]) / str(pid) / "cgroup").read_text()
        path = next((line[3:] for line in raw.splitlines() if line.startswith("0::/")), "")
        check(cid in path and ".." not in path, "Este necesar cgroup v2 per container.")
        group = group / path.lstrip("/")
        # A runtime can place its tasks one level below the Docker scope.
        while cid not in group.name:
            group = group.parent

        def value(name):
            return (group / name).read_text().strip()

        def event(name, field):
            return int(dict(line.split() for line in value(name).splitlines())[field])

        check(value("cpu.max").split() == ["50000", "100000"] and value("pids.max") == "256"
              and value("memory.max") == str(512 * MIB) and value("memory.swap.max") == "0",
              "Limitele cgroup nu sunt active. Sarcina de test nu a pornit.")
        before = event("cpu.stat", "nr_throttled")
        guest(cid, "python3 -c 'import time; end=time.monotonic()+4\nwhile time.monotonic()<end: pass'")
        check(event("cpu.stat", "nr_throttled") > before, "CPU nu a fost limitat sub sarcină.")
        self.notes.append("CPU limitat la 0,5.")
        # A finite, nonrecursive workload, never a self-replicating fork bomb.
        before = event("pids.events", "max")
        kills = event("memory.events", "oom_kill")
        p = guest(cid, """exec python3 -c '
import errno, subprocess
children=[]
reason="NONE"
try:
    for _ in range(270):
        try:
            children.append(subprocess.Popen(["sleep","45"]))
        except OSError as e:
            if e.errno not in (errno.EAGAIN, errno.ENOMEM): raise
            reason=errno.errorcode[e.errno]
            break
    print(len(children),reason,flush=True)
finally:
    for p in children: p.terminate()
    for p in children: p.wait()
'""", optional=True)
        bounded, details = pid_result(p, event("pids.events", "max") - before,
                                     event("memory.events", "oom_kill") - kills)
        self.notes.append("Procese: " + ("PASS" if bounded else "FAIL") + f" ({details}).")
        healthy(peer)
        check(inspect(cid)["State"]["Running"], "Containerul s-a oprit în proba de procese.")
        self.checkpoint("pids", cid)
        # Bound guest allocation even if the kernel does not signal OOM.
        guest(cid, "python3 -c 'x=[bytearray(1048576) for _ in range(600)]'", optional=True)
        for _ in range(20):
            state = inspect(cid)["State"]
            if not state["Running"]:
                break
            time.sleep(0.5)
        healthy(peer)
        check(not state["Running"] and state["OOMKilled"], "OOM nu a oprit doar containerul testat.")
        self.checkpoint("memory")
        self.notes.append("OOM confirmat. Al doilea elev încă poate scrie.")
        check(bounded, "Cota de procese nu a fost demonstrată.")

    def sparse(self):
        room(256 * MIB)
        before = disk_used()
        loop_before = LOOP.stat().st_blocks * 512 if LOOP.is_file() else None
        rows = [self.create("pro", start=False) for _ in range(10)]
        projects = [r[k]["project_id"] for r in rows for k in ("sys", "home")]
        check(len(set(projects)) == 20, "Coliziune între proiectele XFS.")
        reserved = sum(r[k]["limit_bytes"] for r in rows for k in ("sys", "home"))
        actual = sum(r[k]["used_bytes"] for r in rows for k in ("sys", "home"))
        delta = disk_used() - before
        self.notes.append(f"Cote însumate {reserved} B, consum proiecte {actual} B, variație XFS {delta} B.")
        if loop_before is not None:
            backing = LOOP.stat().st_blocks * 512 - loop_before
            self.notes.append(f"Variație fișier rar {backing} B.")
            check(backing < reserved // 10, "Fișierul loop a crescut prea mult.")
        check(0 <= actual < reserved // 10 and abs(delta - actual) < 128 * MIB,
              "Diferență de peste 128 MiB față de datele reale sau alocare excesivă.")

    def isolation(self):
        row = self.create()
        cid = row["container_id"]
        c = inspect(cid)
        h = c["HostConfig"]
        mounts = c["Mounts"]
        check(not h["Privileged"] and not h.get("CapAdd") and not h.get("Devices")
              and not h.get("Binds") and len(mounts) == 1 and mounts[0]["Type"] == "bind"
              and mounts[0]["Source"] == str(ROOT / "students" / row["id"] / "home")
              and mounts[0]["Destination"] == HOME and mounts[0]["RW"], "Montare sau privilegii incorecte.")
        marker = ".educode-canary-" + secrets.token_hex(12)
        with (ROOT / marker).open("x"):
            try:
                guest(cid, 'test "$(id -u)" = 1000', label="UID student")
                guest(cid, 'test "$(sudo -n id -u)" = 0', label="sudo în invitat")
                guest(cid, f'sudo -n test ! -e "{ROOT / marker}"', label="Izolarea fișierului gazdei")
                guest(cid, 'sudo -n test ! -e /run/docker.sock; sudo -n test ! -e /var/run/docker.sock',
                      label="Absența socketului Docker")
            finally:
                (ROOT / marker).unlink()


TESTS = dict(zip(["t01-gvisor", "t02-persistence", "t03-sys-quota", "t04-home-quota", "t05-compat",
                  "t06-limits", "t07-sparse", "t08-isolation-smoke", "t09-inode-quota", "t10-egress"],
                 (Lab.gvisor, Lab.persistence, Lab.system, Lab.home, Lab.compat, Lab.limits,
                  Lab.sparse, Lab.isolation, Lab.inodes, Lab.egress), strict=True))


def image_stats():
    image = json.loads(command(*DOCKER, "image", "inspect", IMAGE).stdout)[0]
    history = command(*DOCKER, "image", "history", "--human=false", "--no-trunc",
                      "--format", "{{json .}}", IMAGE).stdout.splitlines()
    layers = []
    for index, line in enumerate(history):
        item = json.loads(line)
        size = int(str(item["Size"]).removesuffix("B").strip())
        # Report layer position and size only. Build arguments may contain secrets.
        layers.append((size, index + 1))
    top = ", ".join(f"#{i} ({s} B)" for s, i in sorted(layers, reverse=True)[:3])
    return f"Imagine {image['Size']} B. Straturi mari, numerotate dinspre vârf: {top}."


def write_report(lines):
    with tempfile.NamedTemporaryFile(mode="w", dir=HERE, delete=False) as out:
        out.write("\n".join(lines) + "\n")
        os.fchmod(out.fileno(), 0o644)
    os.replace(out.name, HERE / "RESULTS.md")


def main():
    name, *args = sys.argv[1:]
    selected = TESTS if name == "run-all" else {name: TESTS[name]}
    if args == ["--dry-run"]:
        print("Simulare cu elevi temporari zz-test-*: " + ", ".join(selected))
        return 0
    if args or os.geteuid() != 0:
        print("Rulează cu sudo, fără argumente, sau folosește --dry-run.", file=sys.stderr)
        return 2
    lock = os.open(HERE, os.O_DIRECTORY)
    fcntl.flock(lock, fcntl.LOCK_EX)
    for sig in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, lambda number, _: sys.exit(128 + number))
    return run_suite(name, selected)


def run_suite(name, selected, *, on_limit=None, after_cleanup=None):
    """Caller holds the lab lock. Task 04 also checks service health and vacancy."""
    lines = ["# EduCode · verificare locală", "", datetime.datetime.now().astimezone().isoformat(), ""]
    if name != "run-all" and (HERE / "RESULTS.md").is_file() and not (HERE / "RESULTS.md").is_symlink():
        lines.insert(0, (HERE / "RESULTS.md").read_text() + "\n")
    failed = False
    try:
        lines.extend([image_stats(), ""])
    except Exception:
        lines.extend(["Imaginea nu a putut fi măsurată.", ""])
        failed = True
    for test, fn in selected.items():
        lab = Lab()
        lab.on_limit = on_limit
        success = False
        try:
            fn(lab)
            success = True
        except AssertionError as error:
            lab.notes.append(str(error))
        except subprocess.TimeoutExpired:
            lab.notes.append("Timpul de așteptare a expirat.")
        except Exception as error:
            lab.notes.append(f"Eroare locală în verificare ({type(error).__name__}).")
        finally:
            # Defer interrupt signals until both deletions and the report have completed.
            with defer_signals():
                success = lab.clean() and success
                status = "ran: passed" if success else "ran: failed"
                failed |= not success
                print(test, status, flush=True)
                lines.extend([f"## {test} — {status}", "", *lab.notes, ""])
                write_report(lines)
                if after_cleanup:
                    after_cleanup()
        if after_cleanup and failed:
            break
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
