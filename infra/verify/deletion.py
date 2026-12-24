"""Refuse nonempty labs. Never accept student IDs or paths from the command line."""
import os
from pathlib import Path
import pwd
import re
import secrets
import shutil
import select
import signal
import subprocess
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import lab_preflight
import manager_lab as lab
import publication
from operations import expire, require, stopped_web

PROTECTED = ("shared/lifecycle.js", "shared/audit.js", "manager/interactive.js", "backend/services/security.js",
             "backend/services/accountDeletion.js", "infra/account_lifecycle.py", "infra/verify/deletion.js")
STAGES = ("held", "restored", "active", "drained", "stopAccount", "purgeContainer", "purgeNetwork",
          "purgeHome", "purgeQuota", "completed")


def main():
    require(os.geteuid() == 0 and sys.argv[1:] == ["--apply"])
    publication.check_install(protected=PROTECTED, guide="docs/RESULTS-1617.md")
    stopped_web()
    lab_preflight.verify()
    ops = lab_preflight.host.ops
    require(shutil.disk_usage(ops.ROOT).free >= 2 << 30)
    backing = Path(os.environ["EDUCODE_LOOP_FILE"])
    if backing.exists():
        require(shutil.disk_usage(backing.parent).free >= 2 << 30)
    web = pwd.getpwnam("educode-web")
    require(web.pw_uid > 0 and web.pw_gid > 0)
    intents = ops.ROOT / "manager-intents"

    def containers(label):
        return set(ops.docker("ps", "-aq", "--no-trunc", "--filter", "label=" + label).splitlines())

    def empty():
        require(not any(p.name != ".next" for p in ops.STUDENTS.iterdir()))
        require(not containers("educode.worker=v1") and not containers("educode.managed=true"))
        require(not any(intents.iterdir()))

    empty()
    ids = []
    params = dict(cwd=lab.BASE, user=web.pw_uid, group=web.pw_gid, extra_groups=[],
                  env={"PATH": "/usr/bin:/bin"}, stderr=subprocess.DEVNULL)

    def args(sid, op):
        require(sid in ids and re.fullmatch(r"9[0-9]{30}", sid))
        return ["/usr/bin/node", str(lab.BASE / "infra/verify/deletion.js"), "--apply", op, sid]

    def call(sid, op):
        subprocess.run(args(sid, op), input=("!" + sid + "\n").encode(), stdout=subprocess.DEVNULL,
                       check=True, timeout=40, **params)

    def verify_absence(sid):
        require(not os.path.lexists(ops.STUDENTS / sid))
        require(not ops.lookup("container", "edu_" + sid) and not ops.lookup("network", "educode-user-" + sid))
        require(not containers("educode.student=" + sid))

    def cleanup(sid):
        marker = ops.STUDENTS / (".retired-" + sid)
        call_for_phase = {"held": "stopAccount", "sealed": "purgeContainer", "layerGone": "purgeNetwork",
                          "networkGone": "purgeHome", "homeGone": "purgeQuota", "released": "retireAccount"}
        for _ in range(10):
            if os.path.lexists(marker):
                call(sid, "retireAccount")
                verify_absence(sid)
                require(ops.read_metadata(marker) == {"retired": sid})
                marker.unlink()  # only this disposable, freshly generated lab receipt
                return
            data = ops.Student(sid).data
            if data is None:
                verify_absence(sid)
                return
            require(data["id"] == sid)
            call(sid, call_for_phase.get(data["phase"], "remove"))
        raise ValueError()

    try:
        for _ in range(2):
            sid = "9" + str(secrets.randbelow(10**30)).zfill(30)
            require(sid not in ids and not ops.lookup("container", "eccc-user-" + sid))
            verify_absence(sid)
            require(not os.path.lexists(ops.STUDENTS / (".retired-" + sid)))
            ids.append(sid)
            call(sid, "prepare")
        target, witness = ids
        original = ops.Student(target).data
        neighbor = ops.Student(witness).data
        started = ops.Student(target).owned("container")["State"]["StartedAt"]
        with subprocess.Popen(args(target, "exercise"), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              bufsize=0, **params) as child:
            try:
                child.stdin.write(("!" + target + "\n").encode())
                for stage in STAGES:
                    for _ in range(20):
                        require(select.select([child.stdout], [], [], 55)[0])
                        data = child.stdout.readline(512)
                        if data.startswith(b"#"):
                            break
                        require(data.startswith(b'{"timestamp":'))
                    require(data == ("#" + stage + "\n").encode())
                    stopped_web()
                    require(ops.Student(witness).data == neighbor)
                    require(ops.Student(witness).owned("container")["Id"] == neighbor["container"])
                    if stage in ("held", "drained"):
                        require(not ops.Student(target).owned("container")["State"]["Running"])
                        require(not containers("educode.worker=v1"))
                    if stage == "restored":
                        c = ops.Student(target).owned("container")
                        require(c["Id"] == original["container"] and c["State"]["Running"])
                        require(c["State"]["StartedAt"] != started)
                    if stage == "active":
                        require(len(containers("educode.kind=run") & containers("educode.student=" + target)) == 1)
                        require((intents / ("shell-" + target)).exists())
                        require(any(intents.glob("upload-*")))
                    elif stage not in ("restored", "completed"):
                        subprocess.run(["systemctl", "restart", "educode-manager.service"], check=True, timeout=25)
                    print("PASS", stage, flush=True)
                    child.stdin.write(b"continue\n")
                require(child.wait(timeout=10) == 0)
            finally:
                if child.poll() is None:
                    child.kill()
                    child.wait(timeout=5)
        verify_absence(target)
        require(not any(intents.iterdir()) and not containers("educode.worker=v1"))
        pid = original["project"]
        blocks, files = ops.report(pid), ops.report(pid, inodes=True)
        require(not blocks or blocks["limit_bytes"] == blocks["used_bytes"] == 0)
        require(not files or files["limit_inodes"] == files["used_inodes"] == files["soft_inodes"] == 0)
        pid = original["sys_project"]
        blocks, files = ops.report(pid), ops.report(pid, inodes=True)
        require(not blocks or blocks["used_bytes"] == 0)
        require(not files or files["used_inodes"] == files["limit_inodes"] == files["soft_inodes"] == 0)
        with lab_preflight.egress.locked() as policy:
            require(original["network"] not in policy["networks"] and neighbor["network"] in policy["networks"])
            lab_preflight.egress.verify(policy)
        call(witness, "witness")
        print("PASS resurse, cote, filtru și martor", flush=True)
    finally:
        def cleanup_timeout(*_):
            # A retry must not swallow the outer deadline.
            raise SystemExit("FAIL 16+17 · termen de curățare depășit.")
        signal.signal(signal.SIGALRM, cleanup_timeout)
        signal.alarm(180)
        failed = False
        for sid in ids:
            for attempt in range(3):
                try:
                    cleanup(sid)
                    break
                except Exception:
                    if attempt == 2:
                        failed = True
                    time.sleep(1)
        require(not failed)
        empty()
        print("PASS curățare", flush=True)


if __name__ == "__main__":
    signal.signal(signal.SIGALRM, expire)
    signal.signal(signal.SIGTERM, expire)
    signal.alarm(470)
    try:
        main()
    except Exception:
        sys.exit("FAIL 16+17 · verifică starea laboratorului și curățarea.")
