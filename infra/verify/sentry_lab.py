"""Operator-only integration check. Report no guest output or host identifiers."""
import json
import os
from pathlib import Path
import signal
import subprocess
import sys

here = Path(__file__).resolve().parent
sys.path[:0] = [str(here), str(here.parent)]
import checks
import sandbox_host as host


def reason(error):
    if isinstance(error, host.VerificationError):
        return error.args[0]  # Internal constant codes only.
    if isinstance(error, (subprocess.TimeoutExpired, TimeoutError)):
        return "timeout"
    if isinstance(error, KeyboardInterrupt):
        return "interrupted"
    if isinstance(error, json.JSONDecodeError):
        return "json"
    if isinstance(error, FileNotFoundError):
        return "missing"
    if isinstance(error, PermissionError):
        return "permissions"
    if isinstance(error, (AssertionError, ValueError)):
        # Administrative CLI failures may contain paths or IDs. Only classify them.
        for marker, code in (("Opțiuni runsc", "runtime"), ("XFS", "xfs"),
                             ("Imagine incompatibilă", "image"), ("filtru", "egress"),
                             ("DNS", "dns"), ("Comanda docker", "docker")):
            if marker in str(error):
                return code
        return "unconfirmed"
    if isinstance(error, (KeyError, IndexError, TypeError)):
        return "format"
    return "unexpected"


def sentry_diagnostic(cid, pid):
    # Read-only, lab only. A cgroup refusal stays fatal even if Sentry is live.
    try:
        host.probe(cid, pid)
    except (Exception, KeyboardInterrupt) as error:
        return reason(error)
    return "confirmed"


def execute(lab):
    attempt, step, reply = 0, "create", {}
    passed = False
    try:
        row = lab.create(start=False)
        cid, sid = row["container_id"], row["id"]
        step = "metadata"
        student = host.ops.Student(sid)
        step = "inspect"
        configured = checks.inspect(cid)
        step = "init"
        host.require(configured["Config"]["Cmd"] == ["/educode-init"], "image_cmd")
        host.check_init(Path(configured["GraphDriver"]["Data"]["UpperDir"]))
        previous = None
        for attempt in (1, 2):
            step = "start"
            checks.student("start", sid)
            step = "inspect"
            info = checks.inspect(cid)
            host.require(info["Id"] == cid and info["State"]["Running"] is True, "start_identity")
            host.require(info["HostConfig"]["Runtime"] == "runsc", "runtime")
            host.require(info["State"]["StartedAt"] != previous, "restart")
            previous = info["State"]["StartedAt"]
            pid = info["State"]["Pid"]
            step = "live"
            proof = host.verify(student, reply)
            reply.clear()
            host.require(proof["sentry"] and proof["container"] == cid and proof["pid"] == pid,
                         "live_identity")
            step = "pid"
            try:
                host.probe(cid, proof["pid"] + 1)
            except host.PidMismatch:
                pass
            else:
                raise host.VerificationError("wrong_pid_accepted")
            # Compatibility only, after host proof. Guest output cannot attest isolation.
            step = "sudo"
            checks.guest(cid, 'test "$(id -u)" = 1000 && test "$(sudo -n id -u)" = 0',
                         seconds=10, label="sudo în invitat")
            step = "stop"
            checks.student("stop", sid)
            step = "stopped"
            stopped = host.verify(student, reply)
            reply.clear()
            host.require(stopped["status"] == "exited" and not stopped["sentry"]
                         and stopped["container"] == cid, "stop_identity")
            print(f"PASS {attempt}/2 · Sentry, UID/GID izolate, cgroup v2, PID greșit refuzat, sudo, oprire",
                  flush=True)
        passed = True
    except (Exception, KeyboardInterrupt) as error:
        control = f" · control={reply['failure']}" if "failure" in reply else ""
        diagnostic = ""
        if step == "live" and reply.get("failure") == "cgroup" and not isinstance(error, KeyboardInterrupt):
            diagnostic = f" · sentry={sentry_diagnostic(cid, pid)}"
        print(f"FAIL t11 · {attempt}/2 · pas={step}{control} · motiv={reason(error)}{diagnostic}", file=sys.stderr)
    finally:
        try:
            cleaned = lab.clean()
        except (Exception, KeyboardInterrupt):
            cleaned = False
        if not cleaned:
            print("FAIL t11 · curățare incompletă, verifică resursele zz-test.", file=sys.stderr)
    if not passed or not cleaned:
        return 1
    print("PASS t11 · Sentry confirmat după repornire, resurse temporare șterse.")
    return 0


if __name__ == "__main__":
    if os.geteuid() != 0:
        sys.exit("Folosește t11-sentry.sh pe gazda de laborator.")
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    sys.exit(execute(checks.Lab()))
