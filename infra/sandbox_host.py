"""Operator-side evidence for containerRuntime. Never accepts a Docker command or path."""
from contextlib import contextmanager, ExitStack
import fcntl
import json
import os
import pwd
import struct
from pathlib import Path
import re
import shutil
import signal
import socket
import socketserver
import stat
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import student as ops
import account_lifecycle as lifecycle
from storage import block, encrypted, audit

SOCKET = "/run/educode-verify.sock"
RUNSC_ROOTS = (Path("/run/docker/runtime-runc/moby"), Path("/run/docker/runtime-runsc/moby"))
REF = re.compile("[0-9a-f]{64}")


class VerificationError(ValueError):
    """Only internal constant codes. Never copy daemon or guest strings here."""


class PidMismatch(VerificationError):
    """A valid running state was returned for a different PID."""


def require(ok, code="unconfirmed"):
    if not ok:
        raise VerificationError(code)


def runtime_binary():
    binary = Path(shutil.which("runsc") or "")
    info = binary.lstat()
    require(binary.is_absolute() and stat.S_ISREG(info.st_mode) and info.st_uid == 0 and
            not info.st_mode & 0o022 and os.access(binary, os.X_OK), "runsc_binary")
    return binary


def state_root(cid):
    # Docker's shim may use the stock runtime's directory for path-based
    # registrations. Only accept one full-ID runsc state in a trusted root.
    found = None
    for root in RUNSC_ROOTS:
        try:
            marker = (root / f"{cid}_sandbox:{cid}.state").lstat()
        except FileNotFoundError:
            continue
        directory = root.lstat()
        require(stat.S_ISREG(marker.st_mode) and stat.S_ISDIR(directory.st_mode)
                and root.resolve(strict=True) == root
                and all(s.st_uid == 0 and not s.st_mode & 0o022 for s in (directory, marker)),
                "oci_state_unsafe")
        require(found is None, "oci_state_ambiguous")
        found = root
    require(found is not None, "oci_state_missing")
    return found


def runsc(*args, root):
    binary = runtime_binary()
    step = "runsc_state" if args[0] == "state" else "runsc_events"
    try:
        result = subprocess.run([binary, "--root", root, *args], stdin=subprocess.DEVNULL,
                                capture_output=True, timeout=2, check=True)
    except subprocess.CalledProcessError:
        raise VerificationError(step + "_exit") from None
    require(0 < len(result.stdout) <= 65536, step + "_size")
    try:
        return json.loads(result.stdout)
    except ValueError:
        raise VerificationError(step + "_json") from None


def probe(cid, pid):
    """Match Docker's sandbox PID, then ask the live Sentry for the guest task count."""
    require(isinstance(cid, str) and REF.fullmatch(cid) and type(pid) is int and pid > 0)
    root = state_root(cid)
    state = runsc("state", cid, root=root)
    require(isinstance(state, dict) and state.get("id") == cid, "runsc_state_id")
    require(state.get("status") == "running", "runsc_state_status")
    require(type(state.get("pid")) is int and state["pid"] > 0, "runsc_state_pid")
    if state["pid"] != pid:
        raise PidMismatch("runsc_pid_mismatch")
    event = runsc("events", "--stats", cid, root=root)
    require(isinstance(event, dict) and event.get("type") == "stats" and event.get("id") == cid,
            "runsc_events_identity")
    data = event.get("data")
    require(isinstance(data, dict) and isinstance(data.get("pids"), dict), "runsc_events_pids")
    count = data["pids"].get("current")
    require(type(count) is int and count > 0, "runsc_events_count")


def check_sentry_credentials(proc):
    # Rootful Docker, runsc with DirectFS disabled. Check the Sentry process
    # from the host, including its namespace mappings, never the guest's /proc.
    status = (proc / "status").read_text().splitlines()
    for label in ("Uid", "Gid"):
        code = "host_" + label.lower()
        fields = [line.split()[1:] for line in status if line.startswith(label + ":")]
        require(len(fields) == 1 and len(fields[0]) == 4, code + "_format")
        require("0" not in fields[0], code + "_zero")
        require(fields[0] == ["65534"] * 4, code + "_unexpected")
    for name in ("uid_map", "gid_map"):
        try:
            mapping = (proc / name).read_text().splitlines()
        except OSError:
            raise VerificationError(name + "_unavailable") from None
        require(len(mapping) == 1 and mapping[0].split() == ["65534", "65534", "1"], name)


def cgroups(cid, pid, *, memory=536870912, pids=256):
    require(type(pid) is int and pid > 0)
    proc = Path(os.environ["EDUCODE_PROC"]) / str(pid)
    check_sentry_credentials(proc)
    raw = (proc / "cgroup").read_text()
    path = next((line[3:] for line in raw.splitlines() if line.startswith("0::/")), "")
    require(path and ".." not in path and not path.startswith("//"), "cgroup_v2")
    group = Path(os.environ["EDUCODE_CGROUP"])
    for part in Path(path[1:]).parts:
        group /= part
        if part in {cid, "docker-" + cid + ".scope"}:
            break
    else:
        raise VerificationError("cgroup_scope")
    for field, value in (("cpu.max", ["50000", "100000"]), ("pids.max", [str(pids)]),
                         ("memory.max", [str(memory)]), ("memory.swap.max", ["0"])):
        require((group / field).read_text().split() == value, field)


def check_init(upper):
    # A student with sudo can replace even an absolute path, its interpreter or
    # dynamic loader. Only allow the image's static, root-level PID 1.
    try:
        (upper / "educode-init").lstat()
    except FileNotFoundError:
        return
    raise ValueError("Writable init")


def mounts():
    # Read the host namespace, even with systemd filesystem protections.
    with (Path(os.environ["EDUCODE_PROC"]) / "1/mountinfo").open() as entries:
        for line in entries:
            yield Path(line.split()[4])


def check_mounts(home):
    # st_dev alone cannot detect another bind on the same filesystem.
    for path in mounts():
        require(path not in (ops.STUDENTS, home.parent, home) and home not in path.parents)


def read_docker(cid, nid):
    # One CLI process for both pinned objects. Never resolve a student name here.
    container, network = json.loads(ops.docker("inspect", cid, nid))
    return container, network


def filter_traffic(network):
    import egress
    egress.check_bridge(network)
    servers = ops.dns_servers()
    egress.active(servers, network["Id"])
    return servers


def verify(student, reply, *, bootstrap=False, phase="ready"):
    d = student.data
    reply["failure"] = "metadata"
    require(d and d["phase"] == phase and d["id"] == student.sid)
    for key in ("container", "network"):
        require(isinstance(d[key], str) and REF.fullmatch(d[key]))
    require(d["original"] in ("free", "plus", "pro") and d["plan"] in ("free", "plus", "pro"))
    plan = ops.plans()[d["plan"]]
    require(tuple(d[key] for key in ("home", "sys", "home_inodes", "sys_inodes")) == tuple(plan))
    reply["failure"] = "inspect"
    container, network = read_docker(d["container"], d["network"])
    require(container["Id"] == d["container"] and network["Id"] == d["network"] and
            container["Image"] == d["image"])
    reply["failure"] = "identity"
    labels = {"educode.student": student.sid, "educode.instance": d["instance"], "educode.managed": "true"}
    require(container["Name"] == "/edu_" + student.sid and network["Name"] == "educode-user-" + student.sid
            and labels.items() <= network["Labels"].items()
            and labels.items() <= container["Config"]["Labels"].items()
            and container["Config"]["Labels"]["educode.plan"] == d["original"])
    reply["failure"] = "quota"
    ops.safe_dir(student.home)
    check_mounts(student.home)
    require(ops.project(student.home) == d["project"] and ops.upper_project(container) == d["sys_project"])
    for key, project in (("home", d["project"]), ("sys", d["sys_project"])):
        require(ops.limits_of(ops.usage(project)) == (d[key], d[key + "_inodes"]))
    reply["failure"] = "init"
    check_init(Path(container["GraphDriver"]["Data"]["UpperDir"]))
    reply["failure"] = "egress"
    servers = filter_traffic(network)
    state = container["State"]
    live = state["Running"]
    require(type(live) is bool and live == (state["Status"] == "running"))
    if live:
        reply["failure"] = "cgroup"
        cgroups(d["container"], state["Pid"])
        reply["failure"] = "sentry"
        probe(d["container"], state["Pid"])
    result = dict(v=1, verified=True, student=student.sid, container=d["container"], network=d["network"],
                instance=d["instance"], image=d["image"], initialPlan=d["original"], activePlan=d["plan"], sys=d["sys"],
                root=str(ops.ROOT), pid=state["Pid"], started=state["StartedAt"], status=state["Status"],
                sentry=live)
    if bootstrap and live:
        result.update(dns=servers, dnsScript=ops.GUEST_DNS)
    return result


def parse(line):
    require(len(line) <= 96 and line.endswith(b"\n"))
    payload = json.loads(line)
    require(type(payload) is list and len(payload) == 2)
    action, sid = payload
    require(action in ("prepare", "check", "live", "delete", "plan") + lifecycle.ACTIONS and type(sid) is str and
            re.fullmatch(r"[1-9][0-9]{0,31}", sid))
    return action, sid


@contextmanager
def locked(path, mode, *, create=False):
    flags = os.O_CREAT if create else os.O_DIRECTORY
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | flags, 0o600)
    try:
        fcntl.flock(fd, mode)
        yield
    finally:
        os.close(fd)


def evidence(action, sid, locks, reply):
    reply["failure"] = "storage"
    locks.enter_context(locked(os.environ["EDUCODE_LOCK"], fcntl.LOCK_SH, create=True))
    require(encrypted(block(ops.ROOT)))
    if action == "plan":
        # Admission hint only. The live proof must repeat this exact plan.
        ops.safe_dir(ops.STUDENTS, private=True)
        data = ops.Student(sid).data
        require(data and data["id"] == sid and data["phase"] == "ready" and data["plan"] in ops.plans())
        return dict(v=1, student=sid, activePlan=data["plan"])
    ops.safe_dir(ops.STUDENTS, private=True)
    locks.enter_context(locked(ops.STUDENTS, fcntl.LOCK_SH if action in ("check", "live") else fcntl.LOCK_EX))
    if lifecycle.retired(ops, sid, action):
        return dict(v=1, student=sid, action=action)
    student = ops.Student(sid)
    if action in lifecycle.ACTIONS:
        reply["failure"] = "metadata"
        ops.host_check(True)
        runtime_binary()
        lifecycle.step(ops, student, action,
                       lambda: verify(student, reply, phase=student.data["phase"]))
        return dict(v=1, student=sid, action=action)
    if student.data:
        cid = student.data.get("container")
        if isinstance(cid, str) and REF.fullmatch(cid):
            reply["container"] = cid
    if action == "delete":
        # Only the managed branch can delete the bind and release its XFS projects.
        ops.host_check(False)
        state = student.data
        require(state and state["id"] == sid and re.fullmatch("[a-f0-9]{32}", state["instance"]))
        for kind in ("container", "network"):
            require(REF.fullmatch(state[kind]))
            student.owned(kind)  # labels, instance and full ID, repeated inside managed()
        ops.managed(student, "delete", None, None)
        return dict(v=1, student=sid, deleted=True)

    reply["failure"] = "runtime"
    ops.host_check(True)
    runtime_binary()
    if student.data is None:
        reply["failure"] = "legacy"
        require(action == "prepare" and not ops.lookup("container", "eccc-user-" + sid))
        reply["failure"] = "provision"
        # Registration, quotas and creation only. Never invoke the lab's start or exec.
        ops.managed(student, "create", "free", ops.plans()["free"])
        require(student.data and REF.fullmatch(student.data["container"]))
        reply["container"] = student.data["container"]
    require(student.data is not None)
    # Serialize backend requests per account while allowing parallel verified
    # execs across students. Administrative changes need the parent EX lock.
    locks.enter_context(locked(student.base, fcntl.LOCK_EX))
    return verify(student, reply, bootstrap=action == "live")


def manager_peer(channel):
    service = pwd.getpwnam("educode-manager")
    pid, uid, gid = struct.unpack("3i", channel.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
    return pid > 0 and uid > 0 and gid > 0 and (uid, gid) == (service.pw_uid, service.pw_gid)


def worker_evidence(cid, proof, live):
    """Two fixed lookups within the original locked verification lease."""
    require(REF.fullmatch(cid) and cid != proof["container"])
    worker = json.loads(ops.docker("container", "inspect", cid))[0]
    h, state = worker["HostConfig"], worker["State"]
    labels = worker["Config"]["Labels"]
    require(worker["Id"] == cid and worker["Image"] == proof["image"]
            and labels["educode.worker"] == "v1" and labels["educode.student"] == proof["student"]
            and labels["educode.instance"] == proof["instance"] and labels["educode.parent"] == proof["container"]
            and h["Runtime"] == "runsc" and h["NetworkMode"] == "none" and h["ReadonlyRootfs"] is True
            and state["Status"] == ("running" if live else "created") and state["Running"] is live)
    check_init(Path(worker["GraphDriver"]["Data"]["UpperDir"]))
    project = ops.upper_project(worker)
    require(ops.report(project)["limit_bytes"] == proof["sys"])
    if live:
        require(h["Memory"] in (192 << 20, 256 << 20, 512 << 20) and h["PidsLimit"] in (96, 128))
        cgroups(cid, state["Pid"], memory=h["Memory"], pids=h["PidsLimit"])
        probe(cid, state["Pid"])
    return dict(worker=cid, pid=state["Pid"], started=state["StartedAt"], live=live)


class Request(socketserver.StreamRequestHandler):
    def handle(self):
        signal.alarm(15)
        if not manager_peer(self.request):
            print('{"event":"verifier","result":"deny","reason":"BAD_PEER"}', file=sys.stderr)
            return
        self.request.settimeout(12)
        with ExitStack() as locks:
            try:
                action, sid = parse(self.rfile.readline(97))
                reply = dict(v=1, student=sid, failure="host")
                try:
                    result = evidence(action, sid, locks, reply)
                except subprocess.TimeoutExpired:
                    result = dict(reply, failure="timeout")
                except Exception:
                    result = reply
                if result.get("failure") == "storage":
                    audit("verify", "deny")
                self.wfile.write(json.dumps(result, separators=(",", ":")).encode() + b"\n")
                # The manager releases the proof as soon as Docker dispatches.
                if action == "check" and result.get("sentry") is True:
                    for live in (False, True):
                        line = self.rfile.readline(66)
                        if not line:
                            return
                        # A fresh lease may revalidate one already-running
                        # worker. It cannot authorize its creation or start.
                        if not live and line.startswith(b"@"):
                            require(len(line) == 66 and line.endswith(b"\n"))
                            confirmation = worker_evidence(line[1:-1].decode("ascii"), result, True)
                            self.wfile.write(json.dumps(confirmation).encode() + b"\n")
                            break
                        require(len(line) == 65 and line.endswith(b"\n"))
                        cid = line[:-1].decode("ascii")
                        require(not live or cid == first)
                        first = cid
                        confirmation = worker_evidence(cid, result, live)
                        self.wfile.write(json.dumps(confirmation).encode() + b"\n")
                self.rfile.read(1)
            except (OSError, ValueError, subprocess.SubprocessError):
                return


class Server(socketserver.ForkingMixIn, socketserver.UnixStreamServer):
    max_children = 16
    request_queue_size = 64

    def handle_error(self, request, client_address):
        print("Verificarea gazdei a eșuat.", file=sys.stderr)


if __name__ == "__main__":
    require(os.geteuid() == 0 and os.environ.get("LISTEN_PID") == str(os.getpid()) and
            os.environ.get("LISTEN_FDS") == "1")
    os.umask(0o077)
    os.environ.update(LC_ALL="C", PATH="/usr/sbin:/usr/bin:/sbin:/bin")
    # systemd creates and owns the socket. Never unlink or bind a caller's path.
    with Server(SOCKET, Request, bind_and_activate=False) as server:
        server.socket.close()
        server.socket = socket.socket(fileno=3)
        require(server.socket.family == socket.AF_UNIX and server.socket.getsockname() == SOCKET)
        server.serve_forever()
