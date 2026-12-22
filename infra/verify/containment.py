"""Operator side of the fixed, bounded checks. No generic guest command entry point."""
import json
import os
from pathlib import Path
import re
import select
import subprocess
import time

import checks
from guest_profile import DEVICE_LABELS
import sandbox_host as host
from storage import require

HERE = Path(__file__).resolve().parent
ITEMS = {
    "root": "sudo UID 0", "effective": "CapEff în profil", "bounding": "CapBnd în profil",
    "seccomp": "Seccomp 2", "no_new_privs": "NoNewPrivs 0 pentru sudo",
    "mounts": "montări aprobate", "devices": "dispozitive aprobate",
    "proc": "proc sensibil absent/mascat", "sys": "sys sensibil absent/mascat",
    "hostname": "hostname sintetic", "kernel": "release gVisor",
    "sockets": "socketuri administrative absente", "host_paths": "căi gazdă absente",
    "peer": "martorul vecin absent", "nofile": "nofile 1024/1024",
    "memory": "512 MiB", "swap": "0 B swap", "pids": "256 procese", "cpu": "50000/100000",
    "home_bytes": "home 256 MiB", "home_inodes": "home 50000 inode",
    "sys_bytes": "sys 512 MiB", "sys_inodes": "sys 200000 inode",
    **{"ns_"+ns: ns+" comun cu PID 1 din invitat" for ns in ("mnt","pid","net","ipc","uts","user","cgroup")}
}
NOFILE = """
import errno, os, resource, sys
if os.geteuid() != 1000 or resource.getrlimit(resource.RLIMIT_NOFILE) != (1024, 1024):
    sys.exit(1)
files = []
try:
    for _ in range(1025):
        try:
            files.append(os.open("/dev/null", os.O_RDONLY))
        except OSError as error:
            if error.errno != errno.EMFILE or len(files) < 1000 or max(files) != 1023:
                raise
            break
    else:
        sys.exit(1)
finally:
    for fd in files:
        os.close(fd)
os.close(os.open("/dev/null", os.O_RDONLY))
print("EMFILE recovered")
"""

# Ubuntu packages, compared exactly. Never install or downgrade tools from this script.
SYSTEMD = "259.9-0ubuntu0.1"
UTIL_LINUX = "2.39.3-9ubuntu6.6"


def verified(row):
    cid, sid = row["container_id"], row["id"]
    require(re.fullmatch("zz-test-[0-9a-f]{20}", sid) and re.fullmatch("[0-9a-f]{64}", cid))
    checks.storage.verify()
    proof = host.verify(host.ops.Student(sid), {})
    require(proof["sentry"] is True and proof["container"] == cid and proof["status"] == "running")
    return cid


def bounded(args, timeout=12, maximum=4096):
    deadline = time.monotonic() + timeout
    data = bytearray()
    with subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, env={"PATH":"/usr/sbin:/usr/bin:/sbin:/bin", "LC_ALL":"C",
                          "SYSTEMD_COLORS":"0", "SYSTEMD_URLIFY":"0", "SYSTEMD_EMOJI":"0"}) as proc:
        try:
            while True:
                ready, _, _ = select.select([proc.stdout], [], [], max(0, deadline-time.monotonic()))
                require(ready and time.monotonic() < deadline)
                chunk = os.read(proc.stdout.fileno(), 4096)
                if not chunk:
                    break
                data.extend(chunk)
                require(len(data) <= maximum)
            require(proc.wait(timeout=max(0, deadline-time.monotonic())) == 0)
            return data.decode("utf-8").strip()
        finally:
            if proc.poll() is None:
                proc.kill()


REASONS = {
    "missing": "intrare absentă", "denied": "acces refuzat", "io": "eroare de citire",
    "format": "format neconfirmat", "mismatch": "valoare diferită",
    "required_missing": "lipsește o intrare obligatorie în /dev",
    "unexpected_entry": "intrare neaprobată în /dev",
}


def diagnostic(key, code):
    require(type(code) is str)
    if key == "devices" and code.startswith("dev:"):
        names = code[4:].split(",")
        require(names == sorted(set(names)) and set(names) <= DEVICE_LABELS | {"unknown"})
        return "intrări neaprobate în /dev: " + ", ".join(
            "alte intrări necunoscute" if n == "unknown" else n for n in names)
    if key.startswith("ns_") and code in ("self_missing", "init_missing"):
        return "legătură absentă la " + ("procesul curent" if code == "self_missing" else "PID 1")
    if key == "pids" and re.fullmatch("pids_v[12]_(max|below|above)", code):
        _, version, category = code.split("_")
        return "cgroup " + version + " · " + {"max": "max", "below": "sub 256", "above": "peste 256"}[category]
    require(code in REASONS)
    return REASONS[code]


def render(raw):
    reasons = {}
    try:
        results = json.loads(raw, object_pairs_hook=unique)
        if type(results) is dict and results.keys() == {"results", "reasons"}:
            reasons, results = results["reasons"], results["results"]
            require(type(reasons) is dict and reasons and type(results) is dict
                    and reasons.keys() == {k for k, v in results.items() if v is False})
            reasons = {k: diagnostic(k, v) for k, v in reasons.items()}
        require(type(results) is dict and results.keys() == ITEMS.keys()
                and all(type(value) is bool for value in results.values()))
    except (ValueError, RecursionError):
        reasons = {}
        results = dict.fromkeys(ITEMS, False)
    for key, expectation in ITEMS.items():
        detail = " · " + reasons[key] if key in reasons else ""
        print("PASS" if results[key] else "FAIL", key, "·", expectation + detail, flush=True)
    require(all(results.values()))


def unique(pairs):
    require(len(pairs) == len(dict(pairs)))
    return dict(pairs)


def observe(lab):
    row, peer = lab.create(), lab.create()
    checks.healthy(verified(peer))
    cid = verified(row)
    try:
        info = checks.inspect(cid)
        hostname = cid[:12]
        require(info["Config"]["Hostname"] == hostname and hostname != os.uname().nodename
                and not os.uname().release.endswith("-gvisor"))
        script = (HERE / "guest_profile.py").read_text() + "\nimport sys\nprint(json.dumps(report(*sys.argv[1:])))"
        raw = bounded([*checks.DOCKER, "exec", cid, "sudo", "-n", "/usr/bin/python3", "-ISB",
                       "-c", script, hostname, peer["id"]])
    except (OSError, ValueError, KeyError, subprocess.SubprocessError):
        raw = ""
    try:
        render(raw)
    finally:
        # Compare host evidence even when a guest observation fails.
        verified(row)
        verified(peer)
        print("Gazdă după observe · ambele medii reverificate", flush=True)


def nofile(lab):
    row, peer = lab.create(), lab.create()
    cid = verified(row)
    require(bounded([*checks.DOCKER, "exec", cid, "/usr/bin/python3", "-ISB", "-c", NOFILE]) == "EMFILE recovered")
    checks.healthy(verified(row))
    checks.healthy(verified(peer))
    print("PASS nofile · EMFILE la 1024, redeschidere și martor", flush=True)


def check_setpriv(output):
    fields = {}
    for line in output.splitlines():
        key, sep, value = line.partition(":")
        if sep:
            require(key not in fields)
            fields[key] = value.strip()
    require(fields["uid"] == fields["euid"] == "0" and fields["no_new_privs"] == "0")
    expected = set("chown dac_override fowner fsetid kill setgid setuid setpcap net_bind_service "
                   "net_raw sys_chroot mknod audit_write setfcap".split())
    effective, bounding = (set(fields[name].replace(",", " ").split())
                           for name in ("Effective capabilities", "Capability bounding set"))
    require(effective <= bounding and all(caps in (expected, expected - {"net_raw"})
                                          for caps in (effective, bounding)))


def audit(lab):
    with checks.storage.stage("systemd_version"):
        require(bounded(["/usr/bin/dpkg-query", "-W", "-f=${Version}", "systemd"]) == SYSTEMD)
    for unit in ("docker", "containerd", "educode-web", "educode-manager", "educode-verify"):
        report = bounded(["/usr/bin/systemd-analyze", "--no-pager", "security", unit+".service"],
                         timeout=20, maximum=131072)
        score, = re.findall(r"Overall exposure level for "+re.escape(unit)+r"\.service:\s+([0-9]+\.[0-9])\b", report)
        require(0 <= float(score) <= 10)
        print(f"PASS analiză systemd {SYSTEMD} · {unit} · expunere {score}/10 · revizie manuală", flush=True)
    row = lab.create()
    version = bounded([*checks.DOCKER, "exec", verified(row), "/usr/bin/dpkg-query",
                       "-W", "-f=${Version}", "util-linux"])
    with checks.storage.stage("util_linux_version"):
        require(version == UTIL_LINUX)
    report = bounded([*checks.DOCKER, "exec", verified(row), "sudo", "-n", "/usr/bin/env",
                      "LC_ALL=C", "/usr/bin/setpriv", "--dump", "--dump"])
    with checks.storage.stage("setpriv"):
        check_setpriv(report)
    print(f"PASS setpriv {UTIL_LINUX} · UID, NoNewPrivs și capabilități", flush=True)
