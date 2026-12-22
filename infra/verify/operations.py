"""Operator-side assertions only. The web UID uses the installed manager client."""
from pathlib import Path
import os
import pwd
import re
import secrets
import signal
import select
import subprocess
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import manager_lab as lab


def require(ok):
    if not ok:
        raise ValueError()


def stopped_web():
    state = subprocess.check_output(["systemctl", "show", "educode-web.service", "-p", "ActiveState", "--value"],
                                    timeout=5, text=True)
    require(state.strip() == "inactive")


def main(n):
    require(os.geteuid() == 0 and 2 <= n <= 30)
    stopped_web()
    ops = lab.check_storage()
    ops.host_check(True)
    web = pwd.getpwnam("educode-web")
    require(web.pw_uid > 0 and web.pw_gid > 0)
    # No existing accounts, even stopped, on this dedicated disposable lab.
    require(not any(p.name != ".next" for p in ops.STUDENTS.iterdir()))
    ids = []

    def workers():
        return ops.docker("ps", "-aq", "--no-trunc", "--filter", "label=educode.worker=v1").splitlines()

    def empty():
        for _ in range(20):
            if not workers():
                return
            time.sleep(.25)
        raise ValueError()

    def client(action, students, timeout=60):
        require(students and all(re.fullmatch("9[0-9]{30}", sid) and sid in ids for sid in students))
        args = ["/usr/bin/node", str(lab.BASE / "infra/verify/operations.js"), action, *students]
        params = dict(user=web.pw_uid, group=web.pw_gid, extra_groups=[],
                      env={"PATH": "/usr/bin:/bin"}, cwd=lab.BASE, stdin=subprocess.DEVNULL)
        if action == "restart":
            return subprocess.Popen(args, stdout=subprocess.PIPE, **params)
        return subprocess.run(args, check=True, timeout=timeout, **params)

    empty()
    try:
        for _ in range(n):
            sid = "9" + str(secrets.randbelow(10**30)).zfill(30)
            s = ops.Student(sid)
            require(sid not in ids and s.data is None and not s.base.exists() and
                    not ops.lookup("container", s.name) and not ops.lookup("network", s.network) and
                    not ops.lookup("container", "eccc-user-" + sid))
            ids.append(sid)
            print("Temporar", sid, flush=True)
            client("prepare", [sid])
        client("class", ids, 200)
        empty()
        for case in ("files", "native", "stdin", "inherited", "output", "memory", "pids", "stop", "disconnect"):
            client(case, ids[:1], 120)
            empty()
            print("PASS", case, flush=True)

        stopped_web()
        require(set(p.name for p in ops.STUDENTS.iterdir() if p.name != ".next") == set(ids))
        with client("restart", ids[:1]) as child:
            try:
                require(select.select([child.stdout], [], [], 30)[0] and child.stdout.read(1) == b"R")
                require(len(workers()) == 1)
                started = time.monotonic()
                subprocess.run(["systemctl", "restart", "educode-manager.service"], timeout=30, check=True)
                require(child.wait(timeout=10) == 0)
            finally:
                if child.poll() is None:
                    child.kill()
        empty()
        print("PASS restart · reap_ms", round((time.monotonic()-started)*1000), flush=True)
        client("witness", ids[1:2])
    finally:
        signal.alarm(60 + 50*len(ids))
        failed = False
        for sid in reversed(ids):
            try:
                student = ops.Student(sid)
                if student.data is not None:
                    for attempt in range(3):
                        try:
                            client("remove", [sid], 15)
                            break
                        except subprocess.SubprocessError:
                            if attempt == 2:
                                raise
                            time.sleep(1)
                require(not student.base.exists() and not ops.lookup("container", student.name)
                        and not ops.lookup("network", student.network))
            except Exception:
                failed = True
                print("FAIL curățare · verifică ID-ul sintetic", sid, flush=True)
        empty()
        require(not failed)
        print("PASS curățare", flush=True)


def expire(*_):
    raise TimeoutError()


if __name__ == "__main__":
    try:
        require(len(sys.argv) == 3 and sys.argv[1] == "--apply" and re.fullmatch("[0-9]{1,2}", sys.argv[2]))
        signal.signal(signal.SIGALRM, expire)
        signal.signal(signal.SIGTERM, expire)
        signal.alarm(900 + int(sys.argv[2])*75)
        main(int(sys.argv[2]))
        print("PASS 08+09")
    except Exception as error:
        sys.exit(f"FAIL 08+09 · {type(error).__name__}. Verifică jurnalul managerului și curățarea.")
