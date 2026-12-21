"""Install only new, exclusively owned resources. Never reload the host firewall or Docker."""
import fcntl
import json
import os
from pathlib import Path
import secrets
import signal
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import egress as fw
import student as ops

SYSTEM = Path("/etc/systemd/system")
SERVICE = SYSTEM / fw.UNIT
WANTED = SYSTEM / "multi-user.target.wants" / fw.UNIT
FILES = ("egress.py", fw.UNIT, "policy.json")
SERVICE_TEXT = f"""[Unit]
Description=EduCode student egress
After=nftables.service srv-educode.mount
Requisite=srv-educode.mount
PartOf=srv-educode.mount
AssertPathIsMountPoint=/srv/educode
Before=docker.service

[Service]
Type=simple
ExecStartPre=+/usr/bin/python3 -IB /opt/educode/infra/storage.py
ExecStartPre=/usr/bin/python3 -ISB {fw.BASE}/egress.py --restore
ExecStart=/usr/bin/python3 -ISB {fw.BASE}/egress.py
Restart=on-failure
RestartSec=10
UMask=0077
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
CapabilityBoundingSet=CAP_NET_ADMIN
RestrictAddressFamilies=AF_UNIX AF_NETLINK AF_INET
"""


def inventory():
    ids = ops.docker("network", "ls", "--no-trunc", "-q", "--filter",
                     "label=educode.managed=true").splitlines()
    for ref in ids:
        fw.bridge_name(ref)
        net, = json.loads(ops.docker("network", "inspect", ref))
        owner = ops.Student(net["Labels"]["educode.student"])
        fw.require(owner.data and owner.data.get("network") == ref and owner.bridge()["Id"] == ref,
                   "Identitatea unei rețele EduCode nu se confirmă.")
        fw.check_bridge(net)
        fw.require(not net.get("Containers"), "Oprește elevii activi înainte de aplicare.")
    return sorted(ids)


def links():
    return [(SERVICE, fw.BASE / fw.UNIT), (WANTED, SERVICE)]


def check_links(*, partial=False):
    for path, target in links():
        if partial and not os.path.lexists(path):
            continue
        fw.require(path.is_symlink() and path.readlink() == target,
                   "Legătură systemd străină sau absentă.")


def vacant():
    fw.require(not fw.table_exists(), "Există deja un tabel inet educode_egress străin.")
    for path, _ in links():
        fw.require(path.parent.resolve() == path.parent and path.parent.is_dir()
                   and not os.path.lexists(path), "Cale systemd ocupată sau nesigură.")
    state = subprocess.run(["systemctl", "show", fw.UNIT, "-p", "LoadState", "--value"],
                           capture_output=True, text=True, timeout=10)
    fw.require(state.returncode in (0, 4) and state.stdout.strip() == "not-found",
               "Unitate systemd existentă sau systemd indisponibil.")


def current():
    policy = fw.load()
    fw.require({p.name for p in fw.BASE.iterdir()} == set(FILES)
               and all((fw.BASE / name).is_file() and not (fw.BASE / name).is_symlink() for name in FILES)
               and (fw.BASE / fw.UNIT).read_text() == SERVICE_TEXT,
               "Instalare egress modificată. Nu șterg fișiere necunoscute.")
    return policy


def remove():
    if not os.path.lexists(fw.BASE):
        fw.require(not any(os.path.lexists(p) for p, _ in links()), "Legături systemd fără stare EduCode.")
        return
    policy = current()
    check_links(partial=True)
    if fw.table_exists():
        fw.inspect_table(policy)
    if SERVICE.is_symlink():
        fw.run("systemctl", "daemon-reload")
        fw.run("systemctl", "stop", fw.UNIT, timeout=40)
    if fw.table_exists():
        fw.inspect_table(policy)
        fw.nft(f"delete table {fw.TABLE}\n")
    for path, _ in reversed(links()):
        path.unlink(missing_ok=True)
    fw.run("systemctl", "daemon-reload")
    with tempfile.TemporaryDirectory(dir=fw.BASE.parent, prefix=".educode-egress-") as temp:
        fw.BASE.rename(Path(temp) / "retired")


def stage(policy):
    with tempfile.TemporaryDirectory(dir=fw.BASE.parent, prefix=".educode-egress-") as temp:
        new = Path(temp) / "new"
        new.mkdir(mode=0o700)
        fw.atomic(new / "policy.json", json.dumps(policy, sort_keys=True).encode())
        fw.atomic(new / "egress.py", (HERE / "egress.py").read_bytes())
        fw.atomic(new / fw.UNIT, SERVICE_TEXT.encode(), 0o644)
        new.rename(fw.BASE)


def install(policy, batch):
    fw.nft(batch, check=True)
    try:
        stage(policy)
        fw.nft(batch)
        policy["signature"] = fw.signature(fw.inspect_table(policy))
        fw.save(policy)
        fw.verify(policy)
        for path, target in links():
            path.symlink_to(target)
        fw.run("systemctl", "daemon-reload")
        fw.run("systemctl", "start", fw.UNIT)
        fw.run("systemctl", "is-active", "--quiet", fw.UNIT)
        fw.verify(policy)
    except BaseException:
        try:
            remove()
        except Exception as error:
            raise ValueError("Revenire incompletă. Verifică resursele și repetă --remove.") from error
        raise


def plan(policy):
    print("Simulare fără modificări.")
    print("Verific rețelele Docker EduCode oprite, proprietarii, rutele locale și coliziunile.")
    print("DNS UDP/TCP 53:", ", ".join(policy["dns"]))
    for key, hosts in policy["sources"].items():
        print(key, "→", ", ".join(hosts))
    print(f"Actualizez prin dig la {fw.REFRESH} s. Excepțiile expiră după {fw.LIFETIME} s.")
    print(f"Instalez în {fw.BASE}:", ", ".join(FILES))
    for path, target in links():
        print(path, "→", target)
    print(SERVICE_TEXT)
    print(f"systemctl daemon-reload\nsystemctl start {fw.UNIT}\nsystemctl is-active --quiet {fw.UNIT}")
    print("Verific înainte cu nft --check -f - și aplic atomic cu nft -f -.")
    print("Tokenul de proprietate cu zerouri va fi aleatoriu la instalare.")


def setup(dry, offline=False):
    policy = dict(token="0" * 32 if dry else secrets.token_hex(16),
                  sources=fw.sources((HERE / "egress.conf").read_text()), dns=ops.dns_servers(),
                  networks=[] if offline else inventory())
    fw.validate(policy)
    if offline:
        plan(policy)
        print("Șablon offline. sudo --dry-run completează bridge-urile, rutele și adresele A.")
        print(fw.rules(policy))
        return
    installed = os.path.lexists(fw.BASE)
    if installed:
        previous = current()
        check_links()
        policy["token"] = previous["token"]
        fw.require(all(previous[k] == v for k, v in policy.items()) and
                   (fw.BASE / "egress.py").read_bytes() == (HERE / "egress.py").read_bytes(),
                   "Configurație schimbată. Cu elevii opriți, rulează --remove și apoi --apply.")
        policy = previous
        if fw.table_exists():
            fw.verify(policy)
    else:
        vacant()
    batch = ("" if installed and fw.table_exists() else fw.rules(policy)) + fw.refresh_batch(policy)
    if dry:
        if installed:
            print("Instalare existentă. Verific și reîmprospătez excepțiile, pornesc serviciul dacă e oprit.")
        else:
            plan(policy)
        print(batch)
        fw.nft(batch, check=True)
        return
    if installed:
        fw.nft(batch, check=True)
        fw.nft(batch)
        fw.run("systemctl", "start", fw.UNIT)
        fw.run("systemctl", "is-active", "--quiet", fw.UNIT)
        fw.verify(policy)
    else:
        install(policy, batch)
    print("Filtru EduCode instalat. Verifică preflight și t10.")


def main(args):
    fw.require(args in ([], ["--dry-run"], ["--apply"], ["--remove"]),
               "Utilizare: setup-egress.sh [--dry-run|--apply|--remove]")
    dry = not args or args == ["--dry-run"]
    if dry:
        setup(True, offline=os.geteuid() != 0)
        return
    fw.require(os.geteuid() == 0, "Este necesar sudo.")
    os.umask(0o077)
    lock = os.open(os.environ["EDUCODE_LOCK"], os.O_CREAT | os.O_RDONLY | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        for sig in (signal.SIGTERM, signal.SIGHUP):
            signal.signal(sig, lambda *_: sys.exit(1))
        if args == ["--remove"]:
            remove()
            print("Filtrul EduCode este dezinstalat.")
        else:
            import storage
            storage.verify()
            setup(False)
    finally:
        os.close(lock)


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (ValueError, KeyError, OSError, TypeError, IndexError, subprocess.SubprocessError) as error:
        msg = str(error) if type(error) is ValueError else "Verifică blocarea, Docker, nft, DNS și systemd."
        print("Eroare:", msg, file=sys.stderr)
        sys.exit(1)
