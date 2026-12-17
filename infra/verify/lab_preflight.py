"""Read-only checks before creating any temporary lab accounts."""
import json
import os
from pathlib import Path
import shutil
import sys

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
import checks
import egress
import sandbox_host as host


def verify():
    ops = host.ops
    stage = "root pe gazda Linux de laborator"
    try:
        ops.require(os.geteuid() == 0 and sys.platform == "linux", stage)
        stage = "probele t01–t11 și scripturile executabile"
        names = set(checks.TESTS) | {"t11-sentry"}
        ops.require(len(checks.TESTS) == 10 and names == {p.stem for p in HERE.glob("t??-*.sh")}, stage)
        for name in names | {"run-all"}:
            ops.require(os.access(HERE / (name + ".sh"), os.X_OK), stage)
        stage = "Docker local, runsc, xfsprogs, findmnt, nftables, systemd și cgroup v2"
        for command in ("docker", "runsc", "xfs_quota", "xfs_io", "findmnt", "nft", "systemctl"):
            ops.require(shutil.which(command), stage)
        host.runtime_binary()
        controllers = Path(os.environ["EDUCODE_CGROUP"], "cgroup.controllers").read_text()
        ops.require({"cpu", "memory", "pids"} <= set(controllers.split()), stage)
        stage = "stocare XFS inscriptibilă pe LUKS, cu prjquota și limite Docker/runsc active"
        ops.require(host.encrypted(host.block(ops.ROOT)) and os.access(ops.ROOT, os.W_OK), stage)
        ops.host_check(True)
        stage = "imaginea locală eccc-student-env cu /educode-init"
        image = json.loads(ops.docker("image", "inspect", ops.IMAGE))
        ops.require(image[0]["Config"]["Cmd"] == ["/educode-init"], stage)
        stage = "filtrul EduCode activ, cu DNS compatibil și excepții APT/pip"
        egress.active(ops.dns_servers())
        egress.status()
    except Exception as error:
        # Docker and host command output may contain private data.
        sys.exit(f"Laborator refuzat. Verifică {stage} ({type(error).__name__}). Vezi docs/TESTING.md.")


if __name__ == "__main__":
    verify()
