"""EduCode's dedicated nftables table. The installed copy runs without Docker or the checkout."""
from contextlib import contextmanager
import fcntl
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import time

BASE = Path("/etc/educode-egress")
UNIT = "educode-egress.service"
TABLE = "inet educode_egress"
REFRESH = 45
LIFETIME = 180
BRIDGE_NAME = "com.docker.network.bridge.name"
HOST = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}")
BLOCKED = tuple(map(ipaddress.IPv4Network, (
    "0.0.0.0/8", "10.0.0.0/8", "100.100.100.200/32", "127.0.0.0/8",
    "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24",
    "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24",
    "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4",
)))


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sources(text):
    result = {"apt": [], "pip": []}
    seen = set()
    for line in text.splitlines():
        parts = line.partition("#")[0].split()
        if not parts:
            continue
        require(len(parts) == 2 and parts[0] in result and len(parts[1]) <= 253
                and HOST.fullmatch(parts[1]) and parts[1] not in seen and len(seen) < 12,
                "Sursă invalidă sau repetată în egress.conf.")
        seen.add(parts[1])
        result[parts[0]].append(parts[1])
    require(all(result.values()), "Lipsesc surse apt sau pip.")
    return result


def checked_dns(servers):
    require(isinstance(servers, list) and 1 <= len(servers) <= 3 and len(set(servers)) == len(servers),
            "Sunt necesare 1–3 servere DNS IPv4 distincte.")
    for raw in servers:
        ip = ipaddress.IPv4Address(raw)
        require(str(ip) == raw and not any(ip in prefix for prefix in BLOCKED),
                "DNS interzis. Configurează EDUCODE_DNS_SERVERS cu adrese IPv4 aprobate din afara LAN.")
    return servers


def bridge_name(network_id):
    require(re.fullmatch("[0-9a-f]{64}", network_id), "ID de rețea Docker invalid.")
    return "br-" + network_id[:12]


def check_bridge(net):
    name = bridge_name(net["Id"])
    require(net["Options"].get(BRIDGE_NAME, name) == name and not net.get("EnableIPv6")
            and (Path("/sys/class/net") / name / "bridge").is_dir(),
            "Bridge Linux sau configurare IPv6 neașteptată.")
    return name


def members(ids):
    names = sorted(bridge_name(ref) for ref in ids)
    require(len(names) == len(set(names)), "Bridge duplicat.")
    return ", ".join(f'"{name}"' for name in names)


def validate(policy):
    require(re.fullmatch("[0-9a-f]{32}", policy["token"]), "Identitate egress invalidă.")
    checked_dns(policy["dns"])
    members(policy["networks"])
    mirrors = policy["sources"]
    require(mirrors == sources("\n".join(f"{key} {host}" for key in mirrors for host in mirrors[key])),
            "Surse instalate invalide.")


def rules(policy):
    validate(policy)
    bridges = members(policy["networks"])
    elements = "elements = { " + bridges + " }; " if bridges else ""
    blocked = ", ".join(map(str, BLOCKED))
    # No global default drop, source-IP selector or early established-flow exemption.
    # Check before DNAT and again on the routed packet, leaving Docker's own hooks intact.
    return f"""create table {TABLE}
table {TABLE} {{
    chain owner_{policy['token']} {{ }}
    set students {{ type ifname; {elements}}}
    set resolvers {{ type ipv4_addr; flags timeout; timeout {LIFETIME}s; }}
    set apt4 {{ type ipv4_addr; flags timeout; timeout {LIFETIME}s; }}
    set pip4 {{ type ipv4_addr; flags timeout; timeout {LIFETIME}s; }}
    set direct4 {{ type ipv4_addr; flags interval; }}
    chain student_out {{
        meta nfproto != ipv4 counter drop
        fib daddr type != unicast counter drop
        ip daddr {{ {blocked} }} counter drop
        ip daddr @direct4 counter drop
        ip daddr @resolvers udp dport 53 counter return
        ip daddr @resolvers tcp dport 53 counter return
        ip daddr 100.64.0.0/10 counter drop
        ip daddr @apt4 tcp dport {{ 80, 443 }} counter return
        ip daddr @pip4 tcp dport 443 counter return
        counter drop
    }}
    chain before_nat {{
        type filter hook prerouting priority -150; policy accept;
        iifname @students jump student_out
    }}
    chain protect_host {{
        type filter hook input priority -10; policy accept;
        iifname @students counter drop
    }}
    chain protect_forward {{
        type filter hook forward priority -10; policy accept;
        iifname @students ct status dnat counter drop
        iifname @students meta oifkind "bridge" counter drop
        iifname @students jump student_out
    }}
}}
"""


def run(*args, data=None, timeout=15):
    p = subprocess.run(args, input=data, capture_output=True, text=True, timeout=timeout)
    require(p.returncode == 0, f"Comanda {args[0]} {args[1]} a eșuat (cod {p.returncode}).")
    return p.stdout


def nft(batch, *, check=False):
    run("nft", *(["--check"] if check else []), "-f", "-", data=batch)


def directly_connected():
    routes = json.loads(run("ip", "-j", "-4", "route", "show", "table", "all"))
    prefixes = []
    for row in routes:
        dst = row.get("dst", "default")
        if dst != "default" and (row.get("scope") in ("link", "host") or
                                 row.get("type") in ("local", "broadcast")):
            prefixes.append(ipaddress.IPv4Network(dst))
    require(prefixes, "Nu se pot confirma rutele locale.")
    return list(ipaddress.collapse_addresses(prefixes))


def answers(server, host, direct):
    # dig returns CNAMEs before A records. Never pass its output straight to nft.
    text = run("dig", "-r", "-4", "@" + server, host + ".", "A", "+short",
               "+time=2", "+tries=1", timeout=5)
    result = set()
    for raw in text.splitlines():
        if raw.endswith(".") and HOST.fullmatch(raw[:-1].lower()):
            continue
        ip = ipaddress.IPv4Address(raw)
        require(ip.is_global and not any(ip in prefix for prefix in (*BLOCKED, *direct)),
                "Adresă de pachet nepublică sau locală.")
        result.add(str(ip))
    require(0 < len(result) <= 64, "Răspuns DNS gol sau excesiv.")
    return result


def refresh_batch(policy):
    validate(policy)
    direct = directly_connected()
    require(not any(ipaddress.IPv4Address(ip) in net for ip in policy["dns"] for net in direct),
            "DNS pe gazdă sau în LAN. Alege alte adrese EDUCODE_DNS_SERVERS.")
    sets = {"direct4": list(map(str, direct)), "resolvers": policy["dns"]}
    for key, hosts in policy["sources"].items():
        ips = set()
        for host in hosts:
            for server in policy["dns"]:
                try:
                    ips.update(answers(server, host, direct))
                    break
                except (ValueError, subprocess.TimeoutExpired):
                    continue
            else:
                raise ValueError(f"Rezolvare eșuată pentru {host}.")
        sets[key + "4"] = sorted(ips)
    return "".join(f"flush set {TABLE} {name}\nadd element {TABLE} {name} {{ {', '.join(items)} }}\n"
                   for name, items in sets.items())


def table_exists():
    return "table " + TABLE in run("nft", "list", "tables").splitlines()


def inspect_table(policy):
    rows = json.loads(run("nft", "-j", "-n", "list", "table", *TABLE.split()))["nftables"]
    require(any(r.get("chain", {}).get("name") == "owner_" + policy["token"] for r in rows),
            "Tabel nft străin. Operație refuzată.")
    return rows


def signature(rows):
    # Bind the actual kernel representation at install. Counters, handles and
    # mutable sets change independently. Membership is checked separately.
    fixed = []
    for row in rows:
        if "metainfo" in row:
            continue
        kind, obj = next(iter(row.items()))
        obj = obj.copy()
        obj.pop("handle", None)
        if kind == "set":
            obj.pop("elem", None)
        if kind == "rule":
            obj["expr"] = [{"counter": None} if "counter" in expr else expr for expr in obj["expr"]]
        fixed.append({kind: obj})
    return hashlib.sha256(json.dumps(fixed, sort_keys=True).encode()).hexdigest()


def verify(policy):
    rows = inspect_table(policy)
    actual = next(r["set"] for r in rows if r.get("set", {}).get("name") == "students")
    require(signature(rows) == policy["signature"]
            and sorted(actual.get("elem", [])) == sorted(map(bridge_name, policy["networks"])),
            "Politica nft sau lista bridge-urilor s-a modificat.")
    dns = next(r["set"] for r in rows if r.get("set", {}).get("name") == "resolvers")
    addresses = [entry["elem"]["val"] if isinstance(entry, dict) else entry for entry in dns.get("elem", [])]
    require(set(addresses) <= set(policy["dns"]), "Resolver neaprobat în nft.")
    return rows


def atomic(path, content, mode=0o600):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        try:
            os.fchmod(out.fileno(), mode)
            out.write(content)
            out.flush()
            os.fsync(out.fileno())
            os.replace(out.name, path)
        finally:
            Path(out.name).unlink(missing_ok=True)
    fd = os.open(path.parent, os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def save(policy):
    validate(policy)
    atomic(BASE / "policy.json", json.dumps(policy, sort_keys=True).encode())


def load():
    s = BASE.lstat()
    require(stat.S_ISDIR(s.st_mode) and s.st_uid == 0 and not s.st_mode & 0o077,
            "Director egress nesigur.")
    path = BASE / "policy.json"
    require(stat.S_ISREG(path.lstat().st_mode), "Stare egress nesigură.")
    policy = json.loads(path.read_text())
    validate(policy)
    return policy


def restore(policy):
    if not table_exists():
        nft(rules(policy))
    verify(policy)


@contextmanager
def locked():
    fd = os.open(BASE, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield load()
    finally:
        os.close(fd)


def membership(ref, add):
    # The caller also holds the student lock. A new endpoint cannot be started
    # until both the durable snapshot and the live set agree.
    bridge_name(ref)
    with locked() as policy:
        restore(policy)
        ids = set(policy["networks"])
        if (ref in ids) == add:
            return
        (ids.add if add else ids.remove)(ref)
        updated = dict(policy, networks=sorted(ids))
        names = members(ids)
        batch = f"flush set {TABLE} students\n"
        if names:
            batch += f"add element {TABLE} students {{ {names} }}\n"
        save(updated)
        try:
            nft(batch)
        except BaseException:
            save(policy)
            raise
        verify(updated)


def active(servers, ref=None):
    require(os.path.lexists(BASE), "Lipsește filtrul. Verifică setup-egress.sh --dry-run.")
    with locked() as policy:
        require(policy["dns"] == checked_dns(servers), "DNS diferă de politica instalată.")
        require(ref is None or ref in policy["networks"], "Rețea neînregistrată în filtru.")
        run("systemctl", "is-active", "--quiet", UNIT)
        verify(policy)
        return policy


def status():
    with locked() as policy:
        run("systemctl", "is-active", "--quiet", UNIT)
        rows = verify(policy)
        counts = {r["set"]["name"]: len(r["set"].get("elem", [])) for r in rows if "set" in r}
        print(f"Egress activ: {counts['students']} bridge-uri, {counts['resolvers']} DNS, "
              f"{counts['apt4']} adrese APT, {counts['pip4']} adrese pip.")
        require(all(counts[k] for k in ("resolvers", "apt4", "pip4")), "Excepții lipsă sau expirate.")


def serve():
    # Rebuild a missing table with all exceptions empty, before doing DNS I/O.
    while True:
        with locked() as policy:
            restore(policy)
        try:
            nft(refresh_batch(policy))
        except (ValueError, OSError, subprocess.SubprocessError):
            print("Actualizare egress eșuată. Excepțiile vor expira.", file=sys.stderr, flush=True)
        time.sleep(REFRESH)


if __name__ == "__main__":
    if sys.argv[1:] == ["--status"]:
        try:
            status()
        except (ValueError, StopIteration, KeyError, OSError, TypeError, subprocess.SubprocessError):
            sys.exit("Filtrul nu este confirmat. Verifică setup-egress.sh și serviciul educode-egress.")
    elif Path(__file__).resolve().parent == BASE and len(sys.argv) == 1:
        serve()
    else:
        sys.exit("Folosește setup-egress.sh.")
