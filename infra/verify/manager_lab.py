"""Operator-only integration probes. Never print environment or guest output."""
import errno
import grp
import json
import os
from pathlib import Path
import pwd
import re
import secrets
import socket
import stat
import subprocess
import sys

BASE = Path("/opt/educode")
MANAGER = "/run/educode-manager.sock"
VERIFY = "/run/educode-verify.sock"


def check(ok, reason):
    if not ok:
        raise SystemExit("FAIL · " + reason)


def reply(code, send=False):
    with socket.socket(socket.AF_UNIX) as channel:
        channel.settimeout(8)
        channel.connect(MANAGER)
        if send:
            channel.sendall(b'{"op":"invalid","student":"7"}\n')
        with channel.makefile("rb") as reader:
            header = reader.read(5)
            size = int.from_bytes(header[1:], "big")
            check(len(header) == 5 and header[0] == 4 and 0 < size <= 64 and
                  json.loads(reader.read(size)) == code, "răspuns neașteptat de la manager")


def web_checks():
    for path in ("/run/docker.sock", "/var/run/docker.sock", VERIFY):
        with socket.socket(socket.AF_UNIX) as channel:
            channel.settimeout(3)
            check(channel.connect_ex(path) == errno.EACCES, "accesul web nu a fost refuzat la " + path)
    for path in (BASE, BASE / "shared", BASE / "manager", BASE / "infra"):
        check(not os.access(path, os.W_OK), "cod modificabil de web")
    reply("UNKNOWN_OPERATION", True)


def probe_as(uid, gid, groups, action):
    child = os.fork()
    if child == 0:
        try:
            os.setgroups(groups)
            os.setgid(gid)
            os.setuid(uid)
            action()
        except BaseException:
            os._exit(1)
        os._exit(0)
    return os.waitpid(child, 0)[1] == 0


def check_web_identity(web, manager, docker_gid, groups, status):
    # Report only the names of failed checks, never raw process data.
    checks = (
        ("cont fără privilegii", web.pw_uid > 0 and web.pw_gid > 0),
        ("grup privat", web.pw_gid not in (manager.pw_gid, docker_gid)),
        ("grupurile contului", set(groups) == {web.pw_gid}),
        ("Uid", status["Uid"].split() == [str(web.pw_uid)] * 4),
        ("Gid", status["Gid"].split() == [str(web.pw_gid)] * 4),
        ("Groups", set(status["Groups"].split()) <= {str(web.pw_gid)}),
        ("CapEff", re.fullmatch("0+", status["CapEff"].strip())),
        ("NoNewPrivs", status["NoNewPrivs"].strip() == "1"),
    )
    failed = [name for name, ok in checks if not ok]
    check(not failed, "identitatea procesului web · " + ", ".join(failed))


def access(web, manager, other):
    try:
        docker_gid = grp.getgrnam("docker").gr_gid
    except KeyError:
        sys.exit("FAIL · lipsește grupul docker. Verifică instalarea Docker Engine din docs/DEPLOY-03.md.")
    for path, group in [(MANAGER, web.pw_gid), (VERIFY, manager.pw_gid)]:
        try:
            meta = os.lstat(path)
        except FileNotFoundError:
            unit = Path(path).stem + ".socket"
            sys.exit(f"FAIL · lipsește {path}. Verifică instalarea și activarea unității {unit} în docs/DEPLOY-03.md.")
        check(stat.S_ISSOCK(meta.st_mode) and meta.st_uid == 0 and meta.st_gid == group
              and stat.S_IMODE(meta.st_mode) == 0o660, "proprietar sau mod incorect la " + path)
    print("PASS · socketuri root:educode-web și root:educode-manager, 0660")
    pid = int(subprocess.check_output(["systemctl", "show", "-p", "MainPID", "--value",
                                       "educode-web.service"], timeout=8))
    check(pid > 1, "pornește educode-web.service")
    proc = Path("/proc") / str(pid)
    status = dict(line.split(":", 1) for line in (proc / "status").read_text().splitlines())
    for field in ("Uid", "Gid", "Groups", "CapEff", "NoNewPrivs"):
        check(field in status, f"lipsește câmpul {field} din /proc/{pid}/status")
    groups = os.getgrouplist("educode-web", web.pw_gid)
    check_web_identity(web, manager, docker_gid, groups, status)
    check(not any(item.startswith((b"DOCKER_", b"SSH_AUTH_SOCK="))
                  for item in (proc / "environ").read_bytes().split(b"\0")), "variabile Docker în web")
    for directory in (Path(web.pw_dir), BASE, BASE / "data"):
        check(not (directory / ".docker").exists(), "configurație Docker în directorul web")
    listeners = subprocess.check_output(["ss", "-H", "-ltnp"], text=True, timeout=8)
    check("dockerd" not in listeners and not re.search(r":237[56]\s", listeners), "Docker expus prin TCP")
    unix = subprocess.check_output(["ss", "-H", "-lxnp"], text=True, timeout=8)
    for line in unix.splitlines():
        if '"dockerd"' in line:
            endpoints = [p for p in line.split() if p.startswith(("/", "@"))]
            check(endpoints and all(p in ("/run/docker.sock", "/var/run/docker.sock") or
                  p.startswith(("/run/docker/", "/var/run/docker/")) for p in endpoints),
                  "socket Docker suplimentar")
    check(probe_as(web.pw_uid, web.pw_gid, groups, web_checks), "drepturi web sau manager indisponibil")
    print("PASS · web fără acces la Docker și verificator, manager accesibil")
    # Keep DAC access in both cases so denials actually exercise SO_PEERCRED.
    for uid, gid in [(other.pw_uid, web.pw_gid), (web.pw_uid, other.pw_gid)]:
        check(probe_as(uid, gid, [web.pw_gid], lambda: reply("BAD_PEER")), "SO_PEERCRED")
    print("PASS · UID și GID străine refuzate de manager")


def check_storage():
    # Same read-only LUKS probe as the full lab. The manager still requires
    # its own independent proof for every operation.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import lab_preflight
    host = lab_preflight.host
    try:
        lab_preflight.require_luks(host.block(host.ops.ROOT))
    except (OSError, ValueError, KeyError):
        sys.exit("FAIL · nu se poate confirma LUKS. Verifică montarea XFS și suportul fișierului loop.")
    print("PASS · suportul stocării EduCode este protejat prin LUKS", flush=True)
    return host.ops


def report_denial(sid):
    # Keep only known checks for this one synthetic account. Do not copy raw
    # journal records, error strings or container identifiers to the console.
    checks = set(("storage metadata runtime legacy provision quota egress cgroup sentry init inspect "
                  "identity timeout host binding changed start state privilege lifecycle capabilities "
                  "security namespaces devices mounts ports network bridge peers cpu memory pids nofile "
                  "dns exec_create exec_binding exec_start terminal_generation not_running").split())
    try:
        log = subprocess.check_output(
            ["/usr/bin/journalctl", "--no-pager", "-u", "educode-manager.service",
             "-o", "cat", "-n", "200", "--grep", f'"student":"{sid}"'],
            text=True, errors="replace", stderr=subprocess.DEVNULL, timeout=5)
    except (OSError, subprocess.SubprocessError):
        log = ""
    operations = ("open", "init", "create", "version", "write", "read", "terminal", "resume",
                  "build", "run", "remove")
    reasons = ("NONZERO_EXIT", "CLEANUP_FAILED", "TIMEOUT", "BUSY", "DISCONNECTED", "RATE_LIMIT",
               "SANDBOX_UNVERIFIED", "SANDBOX_RESTART", "UNCERTAIN", "INVALID_REQUEST", "FILE_LIMIT",
               "ENTRY_LIMIT", "PATH_LIMIT", "TOO_LARGE", "OUTPUT_LIMIT", "IDLE", "SESSION_EXPIRED")
    refusal = None
    for line in reversed(log.splitlines()):
        try:
            row = json.loads(line)
        except (ValueError, RecursionError):
            continue
        if not isinstance(row, dict) or row.get("student") != sid or row.get("result") != "deny":
            continue
        if (not refusal and row.get("event") == "manager" and row.get("operation") in operations
                and row.get("reason") in reasons):
            refusal = f"Refuz în jurnal · {row['operation']} · {row['reason']}"
        if (row.get("event") != "sandbox_verification"
                or row.get("operation") not in ("open", "live", "exec", "attach")
                or not isinstance(row.get("failedChecks"), list)):
            continue
        failed = sorted({key for key in row["failedChecks"] if isinstance(key, str) and key in checks})
        if failed:
            print(f"Refuz în jurnal · {row['operation']} · {', '.join(failed)}", flush=True)
            return
    print(refusal or "Nu am găsit un refuz cunoscut pentru acest ID în jurnalul accesibil.", flush=True)


def diagnose(sid):
    check(re.fullmatch(r"9[0-9]{30}", sid), "ID sintetic invalid")
    report_denial(sid)
    check_storage()


def flow(web):
    ops = check_storage()
    # 31 decimal digits, outside SQLite's rowid space. The web API rejects
    # nonnumeric lab prefixes. No real account or database is used.
    sid = "9" + str(secrets.randbelow(10**30)).zfill(30)
    ops.host_check(True)
    student = ops.Student(sid)
    check(student.data is None and not ops.lookup("container", student.name)
          and not ops.lookup("network", student.network)
          and not ops.lookup("container", "eccc-user-" + sid), "coliziune de identificator")

    def client(action):
        try:
            subprocess.run(["/usr/bin/node", str(BASE / "infra/verify/manager_flow.js"), action, sid],
                           check=True, timeout=180, user=web.pw_uid, group=web.pw_gid, extra_groups=[],
                           env={"PATH": "/usr/bin:/bin"}, cwd=BASE, stdin=subprocess.DEVNULL)
        except (OSError, subprocess.SubprocessError) as error:
            report_denial(sid)
            reason = "termen depășit" if isinstance(error, subprocess.TimeoutExpired) else "clientul a eșuat"
            sys.exit(f"FAIL · etapa {action} · {reason}")

    print("Cont sintetic temporar", sid, flush=True)
    try:
        client("start")
        container = ops.Student(sid).owned("container")
        check(container and container["HostConfig"]["Runtime"] == "runsc" and
              container["State"]["Running"], "pornire runsc")
        print("PASS · pornire runsc prin manager", flush=True)
        client("exercise")
    finally:
        if ops.Student(sid).data is not None:
            client("remove")
        check(not student.base.exists() and not ops.lookup("container", student.name)
              and not ops.lookup("network", student.network), "curățarea contului " + sid)
        print("PASS · resurse temporare șterse")


def main(mode):
    check(os.geteuid() == 0, "este necesar root în laborator")
    check(mode in ("access", "flow"), "probă necunoscută")
    names = ["educode-web", "educode-manager"]
    if mode == "access":
        names.append("nobody")
    users, missing = {}, []
    for name in names:
        try:
            users[name] = pwd.getpwnam(name)
        except KeyError:
            missing.append(name)
    check(not missing, "conturi de sistem negăsite — " + ", ".join(missing) +
          ". Verifică secțiunea „Instalare de laborator” din docs/DEPLOY-03.md.")
    if mode == "access":
        access(users["educode-web"], users["educode-manager"], users["nobody"])
    else:
        flow(users["educode-web"])


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else None
    try:
        if mode == "diagnose" and len(sys.argv) == 3:
            check(os.geteuid() == 0, "este necesar root în laborator")
            diagnose(sys.argv[2])
        else:
            main(mode if len(sys.argv) == 2 else None)
    except Exception as error:
        hint = "verifică serviciile și eventualele resurse temporare" if mode == "flow" else "verifică serviciile și permisiunile"
        sys.exit(f"FAIL · {hint} ({type(error).__name__})")
