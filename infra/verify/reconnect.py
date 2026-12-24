"""Single synthetic owner. Production web stays off throughout the probe."""
from pathlib import Path
import os
import pwd
import re
import secrets
import select
import signal
import stat
import subprocess
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import lab_preflight
import manager_lab as lab
import publication
from operations import expire, require, stopped_web


def check_install():
    publication.check_install()
    for name in ("manager/interactive.js", "backend/services/interactive.js", "backend/services/terminalSessions.js",
                 "frontend/js/live.js", "frontend/js/workspace-terminals.js", "frontend/js/script_terminal.js",
                 "frontend/terminal.html", "frontend/css/live.css", "infra/verify/reconnect.js"):
        path = lab.BASE / name
        m = path.lstat()
        require(m.st_uid == 0 and stat.S_ISREG(m.st_mode) and not m.st_mode & 0o022 and
                m.st_size < 1 << 20 and path.resolve() == path and
                path.read_bytes() == (publication.CHECKOUT / name).read_bytes())


def main():
    require(sys.argv[1:] == ["--apply"] and os.geteuid() == 0)
    check_install()
    stopped_web()
    lab_preflight.verify()
    ops = lab_preflight.host.ops
    web = pwd.getpwnam("educode-web")
    require(web.pw_uid > 0 and web.pw_gid > 0)
    sid = "9" + str(secrets.randbelow(10**30)).zfill(30)
    student = ops.Student(sid)
    intents = ops.ROOT / "manager-intents"

    def containers(label):
        return ops.docker("ps", "-aq", "--no-trunc", "--filter", "label=" + label).splitlines()

    def inventory(present):
        stopped_web()
        require({p.name for p in ops.STUDENTS.iterdir() if p.name != ".next"} == ({sid} if present else set()))
        expected = [ops.Student(sid).data["container"]] if present else []
        require(containers("educode.managed=true") == expected)

    def empty():
        for _ in range(40):
            if not containers("educode.worker=v1") and not any(intents.iterdir()):
                return
            time.sleep(.25)
        raise ValueError()

    def client(mode, ticket=b"", fault=False):
        args = ["/usr/bin/node", str(lab.BASE / "infra/verify/reconnect.js"), mode, sid]
        with subprocess.Popen(args, user=web.pw_uid, group=web.pw_gid, extra_groups=[],
                              cwd=lab.BASE, env={"PATH": "/usr/bin:/bin"}, stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as child:
            try:
                child.stdin.write(b"!" + sid.encode() + ticket)
                child.stdin.close()
                if not fault:
                    require(child.wait(timeout=115 if mode == "storm" else 45) == 0)
                    return
                require(select.select([child.stdout], [], [], 40)[0])
                # Fixed pipe message. No guest output, arbitrary arguments or log of IDs.
                state = os.read(child.stdout.fileno(), 256)
                require(re.fullmatch(rb"[a-f0-9]{64},[1-9][0-9]{0,7},[a-f0-9]{64},[1-9][0-9]{0,7}", state))
                inventory(True)
                jobs = containers("educode.worker=v1")
                require(len(jobs) == 1 and jobs == ops.docker("ps", "-q", "--no-trunc", "--filter",
                        "label=educode.student=" + sid, "--filter", "label=educode.kind=run").splitlines())
                require([p.name for p in intents.iterdir()] == ["shell-" + sid])
                live = ops.Student(sid).owned("container")
                require(live["State"]["Running"] and live["HostConfig"]["Runtime"] == "runsc")
                if mode == "web":
                    child.kill()  # only this disposable unprivileged loopback web process
                    require(child.wait(timeout=5) == -signal.SIGKILL)
                else:
                    require(mode == "manager")
                    subprocess.run(["systemctl", "restart", "educode-manager.service"], timeout=30, check=True)
                    require(child.wait(timeout=10) == 0)
                return state, live["State"]["StartedAt"]
            finally:
                if child.poll() is None:
                    child.kill()
                    child.wait(timeout=5)

    inventory(False)
    require(not any(intents.iterdir()) and student.data is None and not student.base.exists()
            and not ops.lookup("container", student.name) and not ops.lookup("network", student.network)
            and not ops.lookup("container", "eccc-user-" + sid) and not containers("educode.worker=v1"))
    print("Cont sintetic temporar", sid, flush=True)
    try:
        client("prepare")
        for mode in ("inside", "outside", "web", "manager", "storm"):
            inventory(True)
            if mode in ("web", "manager"):
                state, before = client(mode, fault=True)
                client("resume" if mode == "web" else "interrupted", state)
                empty()
                live = ops.Student(sid).owned("container")
                require(live["State"]["Running"] and live["State"]["StartedAt"] != before)
            else:
                client(mode)
            empty()
            print("PASS", mode, flush=True)
    finally:
        signal.alarm(110)
        if ops.Student(sid).data is not None:
            client("forget")
            empty()
            client("remove")
        inventory(False)
        require(not student.base.exists() and not ops.lookup("container", student.name)
                and not ops.lookup("network", student.network))
        empty()
        print("PASS curățare", flush=True)


if __name__ == "__main__":
    signal.signal(signal.SIGALRM, expire)
    signal.signal(signal.SIGTERM, expire)
    signal.alarm(360)
    try:
        main()
        print("PASS 14+15")
    except Exception as error:
        sys.exit(f"FAIL 14+15 · {type(error).__name__}. Verifică jurnalul și contul sintetic.")
