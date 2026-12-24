"""Destructive fault injection exclusively for the empty, dedicated lab."""
from pathlib import Path
import os
import pwd
import re
import secrets
import select
import shutil
import signal
import stat
import subprocess
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import lab_preflight
import manager_lab as lab
from operations import expire, require, stopped_web

CHECKOUT = Path(__file__).resolve().parents[2]
UNITS = Path("/etc/systemd/system")
REQUIRED = (
    "manager/uploads.js", "backend/services/transfers.js", "backend/services/downloads.js",
    "frontend/js/file-download.js", "frontend/js/transfer-hash.js", "frontend/js/file-preview.js",
    "frontend/js/workspace-tabs.js", "frontend/js/audio-preview.js", "frontend/css/file-upload.css", "infra/verify/transfers.js",
    "manager/health.js", "manager/publication.js", "manager/main.js", "manager/jobs.js",
    "manager/server.js", "manager/containerRuntime.js", "manager/engine.js", "manager/workers.js",
    "manager/limits.js", "manager/files.py", "manager/source.py", "manager/scheduler.js",
    "manager/artifacts.js", "manager/guest.js", "manager/sandboxHost.js", "manager/sandboxPolicy.js",
    "shared/paths.js", "shared/protocol.js", "backend/server.js", "backend/middleware/httpSecurity.js",
    "backend/services/containerRuntime.js", "backend/services/capture.js", "backend/services/dockerService.js",
    "backend/services/workspaceFiles.js", "backend/services/fileManagement.js", "backend/services/operationScope.js",
    "infra/storage.py", "infra/student.py", "infra/sandbox_host.py", "infra/verify/manager_flow.js",
    "infra/verify/operations.js", "infra/verify/publication.js", "frontend/workspace.html", "frontend/explorer.html",
    "frontend/js/workspace-state.js", "frontend/js/workspace-conflict.js",
    "frontend/js/file-upload.js", "frontend/js/script_workspace.js", "frontend/js/script_explorer.js",
)


def check_install(*, protected=(), guide="docs/RESULTS-1011.md"):
    """Compare only public program files. Do not query Docker or start any units."""
    pairs = [(name, lab.BASE / name) for name in dict.fromkeys((*REQUIRED, *protected))]
    for unit in ("educode-manager.service", "educode-web.service"):
        pairs.append(("infra/" + unit, UNITS / unit))
    stale = []
    for name, installed in pairs:
        source = CHECKOUT / name
        try:
            for path in (source, installed):
                meta = path.lstat()
                require(stat.S_ISREG(meta.st_mode) and meta.st_size <= 1 << 20 and path.resolve(strict=True) == path)
                if path == installed and name in protected:
                    require(meta.st_uid == 0 and not meta.st_mode & 0o022 and meta.st_size < 1 << 20)
            require(source.read_bytes() == installed.read_bytes())
        except (OSError, ValueError, RuntimeError):
            stale.append(name)
    if stale:
        print("Instalare incompletă sau diferită ·", ", ".join(stale), file=sys.stderr)
        sys.exit(f"Verifică actualizarea din {guide} înainte de probe.")


def main():
    probe = {("--transfers", "--apply"): "transfers", ("--external", "--apply"): "external", ("--writer", "--apply"): "writer"}.get(tuple(sys.argv[1:]))
    require((probe or sys.argv[1:] == ["--apply"]) and os.geteuid() == 0)
    check_install()
    stopped_web()
    lab_preflight.verify()
    ops = lab_preflight.host.ops
    require(ops.plans()["free"].home_bytes == 256 << 20)
    require(shutil.disk_usage(ops.ROOT).free >= 2 << 30)
    backing = Path(os.environ["EDUCODE_LOOP_FILE"])
    if backing.exists():
        require(shutil.disk_usage(backing.parent).free >= 2 << 30)
    web = pwd.getpwnam("educode-web")
    helper = lab.BASE / "infra/verify/publication.js"
    m = helper.lstat()
    require(web.pw_uid > 0 and web.pw_gid > 0 and m.st_uid == 0 and stat.S_ISREG(m.st_mode)
            and not m.st_mode & 0o022 and helper.resolve() == helper)
    transfers = probe == "transfers"
    if transfers:
        client_path = lab.BASE / "infra/verify/transfers.js"
        meta = client_path.lstat()
        require(client_path.resolve() == client_path and stat.S_ISREG(meta.st_mode)
                and meta.st_uid == 0 and not meta.st_mode & 0o022)
    sid = "9" + str(secrets.randbelow(10**30)).zfill(30)
    student = ops.Student(sid)
    intents = ops.ROOT / "manager-intents"
    require(not any(intents.iterdir()) and student.data is None and not student.base.exists()
            and not ops.lookup("container", student.name) and not ops.lookup("network", student.network)
            and not ops.lookup("container", "eccc-user-" + sid))

    def inventory(expected):
        stopped_web()
        require({p.name for p in ops.STUDENTS.iterdir() if p.name != ".next"} == expected)
        ids = ops.docker("ps", "-aq", "--no-trunc", "--filter", "label=educode.managed=true").splitlines()
        require(set(ids) == ({ops.Student(sid).data["container"]} if expected else set()))

    def workers():
        return ops.docker("ps", "-aq", "--no-trunc", "--filter", "label=educode.worker=v1").splitlines()

    def empty():
        for _ in range(24):
            if not workers():
                return
            time.sleep(.5)
        raise ValueError()

    def client(action, timeout=60):
        require(re.fullmatch(r"9[0-9]{30}", sid))
        args = ["/usr/bin/node", str(helper), action, sid]
        opts = dict(user=web.pw_uid, group=web.pw_gid, extra_groups=[], env={"PATH": "/usr/bin:/bin"},
                    cwd=lab.BASE, stdin=subprocess.DEVNULL)
        if transfers and action in ("stall", "resume", "slow", "quota"):
            args[1] = str(client_path)
            opts["stdin"] = subprocess.PIPE
            child = subprocess.Popen(args, stdout=subprocess.PIPE if action == "stall" else None, **opts)
            try:
                child.stdin.write(("!" + sid).encode())
                child.stdin.close()
                if action == "stall":
                    return child
                require(child.wait(timeout=timeout) == 0)
                return
            finally:
                if action != "stall" and child.poll() is None:
                    child.kill()
                    child.wait(timeout=5)
        if action == "stall":
            return subprocess.Popen(args, stdout=subprocess.PIPE, **opts)
        subprocess.run(args, check=True, timeout=timeout, **opts)

    def verify_directory():
        empty()
        # Read names only, through pinned directories, independently of Explorer filtering.
        flags = os.O_DIRECTORY | os.O_NOFOLLOW
        home = os.open(student.home, flags)
        try:
            workspace = os.open("workspace", flags, dir_fd=home)
            try:
                with os.scandir(workspace) as entries:
                    for n, entry in enumerate(entries):
                        require(n < 64 and not entry.name.startswith(".synq-part-"))
            finally:
                os.close(workspace)
        finally:
            os.close(home)
        require(not any(intents.iterdir()))

    inventory(set())
    empty()
    print("Cont sintetic temporar", sid, flush=True)
    try:
        client("prepare")
        inventory({sid})
        require(ops.Student(sid).measure()["home"]["limit_bytes"] == 256 << 20)
        if probe and not transfers:
            client(probe, 120)
            verify_directory()
            print("PASS", probe, flush=True)
            return probe
        for mode in (("manager",) if transfers else ("manager", "sandbox")):
            with client("stall") as child:
                try:
                    require(select.select([child.stdout], [], [], 40)[0] and child.stdout.read(1) == b"R")
                    inventory({sid})
                    live = ops.Student(sid).owned("container")
                    require(live["State"]["Running"] and live["HostConfig"]["Runtime"] == "runsc")
                    jobs = workers()
                    require(len(jobs) == 1 and jobs == ops.docker("ps", "-q", "--no-trunc", "--filter",
                            "label=educode.student=" + sid, "--filter", "label=educode.kind=file").splitlines())
                    if mode == "manager":
                        subprocess.run(["systemctl", "kill", "--kill-whom=main", "--signal=KILL",
                                        "educode-manager.service"], check=True, timeout=8)
                    else:
                        require(re.fullmatch("[0-9a-f]{64}", live["Id"]))
                        ops.docker("kill", "--signal=KILL", live["Id"])
                    require(child.wait(timeout=20) == 0)
                finally:
                    if child.poll() is None:
                        child.kill()
            empty()
            client("check")
            if transfers:
                print("PASS conexiune și manager întrerupte", flush=True)
                inventory({sid})
                client("resume", 180)
                inventory({sid})
                client("slow", 90)
                peak = subprocess.check_output(["systemctl", "show", "educode-manager.service",
                                                "-p", "MemoryPeak", "--value"], timeout=5, text=True).strip()
                require(peak.isdecimal() and 0 < int(peak) < 384 << 20)
                print("PASS manager MemoryPeak", peak, flush=True)
                inventory({sid})
                client("quota", 420)
                empty()
                return probe
            verify_directory()
            print("PASS", mode, flush=True)
        for mode in ("race", "quota"):
            inventory({sid})
            client(mode, 300)
            verify_directory()
            print("PASS", mode, flush=True)
    finally:
        signal.alarm(100)
        for i in range(3):
            try:
                if ops.Student(sid).data is not None:
                    client("remove", 20)
                break
            except subprocess.SubprocessError:
                if i == 2:
                    raise
                time.sleep(2)
        require(not student.base.exists() and not ops.lookup("container", student.name)
                and not ops.lookup("network", student.network) and not any(intents.iterdir()))
        empty()
        print("PASS curățare", flush=True)


if __name__ == "__main__":
    signal.signal(signal.SIGALRM, expire)
    signal.signal(signal.SIGTERM, expire)
    signal.alarm(900)
    try:
        if sys.argv[1:] == ["--check-install"]:
            signal.alarm(10)
            check_install()
            print("PASS · codul verificat și unitățile manager și web corespund checkout-ului")
            sys.exit(0)
        scenario = main()
        print("PASS 12+13" if scenario == "transfers" else "PASS 10+11" + (" " + scenario if scenario else ""))
    except Exception as error:
        sys.exit(f"FAIL publicare · {type(error).__name__}. Verifică jurnalul și curățarea contului sintetic.")
