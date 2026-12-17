"""Operator-only integration check. Report no guest output or host identifiers."""
import os
from pathlib import Path
import signal
import sys

here = Path(__file__).resolve().parent
sys.path[:0] = [str(here), str(here.parent)]
import checks
import sandbox_host as host


def run(lab):
    row = lab.create(start=False)
    cid, sid = row["container_id"], row["id"]
    student = host.ops.Student(sid)
    configured = checks.inspect(cid)
    checks.check(configured["Config"]["Cmd"] == ["/educode-init"], "init")
    host.check_init(Path(configured["GraphDriver"]["Data"]["UpperDir"]))
    previous = None
    for attempt in range(2):
        checks.student("start", sid)
        info = checks.inspect(cid)
        checks.check(info["HostConfig"]["Runtime"] == "runsc" and
                     info["State"]["StartedAt"] != previous, "start")
        previous = info["State"]["StartedAt"]
        proof = host.verify(student, {})
        checks.check(proof["sentry"] and proof["container"] == cid, "sentry")
        try:
            host.probe(cid, proof["pid"] + 1)
        except ValueError:
            pass
        else:
            raise AssertionError("pid")
        checks.student("stop", sid)
        stopped = host.verify(student, {})
        checks.check(stopped["status"] == "exited" and not stopped["sentry"], "stop")
        print(f"PASS {attempt + 1}/2 · runsc, Sentry, cgroup v2, PID greșit refuzat, oprire")


if __name__ == "__main__":
    if os.geteuid() != 0:
        sys.exit("Folosește t11-sentry.sh pe gazda de laborator.")
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    lab = checks.Lab()
    try:
        run(lab)
    except (Exception, KeyboardInterrupt):
        sys.exit("FAIL t11 · verifică imaginea, starea runsc, cgroup v2, cotele și filtrul.")
    finally:
        if not lab.clean():
            sys.exit("FAIL t11 · curățare incompletă, verifică resursele zz-test.")
    print("PASS t11 · Sentry confirmat după repornire, resurse temporare șterse.")
