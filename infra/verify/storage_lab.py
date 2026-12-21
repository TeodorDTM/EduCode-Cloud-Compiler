"""Operator-only integration probes. No automatic creation of a plain test disk."""
import datetime
import os
from pathlib import Path
import secrets
import shutil
import stat
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
import backup
import checks
import egress as fw
import setup_egress as setup
import storage as s
import volume as v
from storage import require


def plain():
    device = s.block(s.ROOT)
    old = Path("/srv/educode.xfs")
    s.private_file(old)
    require((device/"loop/backing_file").read_text().strip() == str(old))
    require(s.query("findmnt","-rn","-M",s.ROOT,"-o","FSTYPE") == "xfs")
    require(not (device/"dm").exists() and not s.encrypted(device))
    print("PASS · XFS pe loop simplu refuzat")


def retire():
    # Accept only the exact old lab mount line. Leave the image, policy and SQLite untouched.
    with v.locked():
        v.stopped()
        plain()
        source = Path("/etc/fstab")
        require(stat.S_ISREG(source.lstat().st_mode))
        lines = source.read_text().splitlines(keepends=True)
        line, = [line for line in lines if line.split()[1:2] == [str(s.ROOT)]
                 and not line.lstrip().startswith("#")]
        require(line.split() == "/srv/educode.xfs /srv/educode xfs loop,prjquota,discard,nofail 0 0".split())
        v.confirm("RETIRE PLAIN LOOP")
        copy = source.with_name("fstab.educode.bak."+datetime.datetime.now().strftime("%Y%m%d%H%M%S"))
        require(not os.path.lexists(copy))
        shutil.copy2(source,copy)
        with tempfile.TemporaryDirectory(dir=source.parent) as temp:
            path = Path(temp)/"fstab"
            path.write_text("".join("# EduCode 07 "+row if row == line else row for row in lines))
            shutil.copystat(source,path)
            v.run("umount",s.ROOT)
            path.replace(source)
        v.bare()
        v.run("systemctl","daemon-reload")
    print("PASS · imaginea veche păstrată, intrarea fstab dezactivată")


def egress():
    # Relocate the already verified empty Task 05 installation. No rule deletion.
    with v.locked():
        v.stopped()
        s.verify()
        old = Path("/etc/educode-egress")
        if not os.path.lexists(fw.BASE):
            require(setup.SERVICE.readlink() == old/fw.UNIT and setup.WANTED.readlink() == setup.SERVICE)
            require(s.query("systemctl","show",fw.UNIT,"-p","ActiveState","--value") == "inactive")
            policy = fw.load(old)
            require(not policy["networks"])
            fw.verify(policy)
            v.confirm("MOVE EGRESS")
            setup.stage(policy)
            with tempfile.TemporaryDirectory(dir=setup.SYSTEM) as temp:
                link = Path(temp)/fw.UNIT
                link.symlink_to(fw.BASE/fw.UNIT)
                link.replace(setup.SERVICE)
        setup.check_links()
        policy = setup.current()
        v.run("systemctl","daemon-reload")
        v.run("systemctl","start",fw.UNIT)
        fw.verify(policy)
    print("PASS · politică egress pe LUKS2, reguli active")


def provision():
    v.main(["create","--dev","--apply"])
    raw = s.verify()
    require(s.pin()["kind"] == "loop" and s.query("losetup","-ln","-O","DIO",raw) == "1")
    print("PASS · loop EduCode, LUKS2 activ, aes-xts-plain64, XFS prjquota")


def web():
    with v.locked():
        v.stopped()
        s.verify()
        dest = s.ROOT/"private/web.env"
        v.trusted(dest.parent)
        if not os.path.lexists(dest):
            with dest.open("x") as f:
                f.write("APP_URL=https://localhost\nJWT_SECRET=" + secrets.token_hex(32) + "\n")
        s.private_file(dest)
    print("PASS · configurație privată pe volumul criptat")


def grow():
    s.verify()
    require(s.pin()["kind"] == "loop")
    lab = checks.Lab()
    try:
        row = lab.create()
        sid, cid = row["id"],row["container_id"]
        before = checks.inspect(cid)["State"]["StartedAt"]
        total = shutil.disk_usage(s.ROOT).total
        target = s.LOOP.stat().st_size // (1 << 30) + 1
        v.main(["grow","--size-gib",str(target),"--apply"])
        require(shutil.disk_usage(s.ROOT).total > total)
        after = checks.student("set-plan",sid,"plus")
        for field in ("limit_bytes","limit_inodes"):
            require(after["home"][field] > row["home"][field] and after["sys"][field] == row["sys"][field])
        require(after["container_id"] == cid and checks.inspect(cid)["State"]["StartedAt"] == before)
        checks.healthy(cid)
    finally:
        require(lab.clean())
    print("PASS · XFS extins online, cote mărite fără repornire, sys păstrat")


def lock():
    # A missing drop-in could let a root daemon populate the unmounted directory.
    for daemon in ("docker","containerd"):
        dropin = setup.SYSTEM / f"{daemon}.service.d/educode.conf"
        require(dropin.read_bytes() == (HERE.parent/f"{daemon}-storage.conf").read_bytes())
    for name in v.SERVICES:
        if name.startswith("educode-"):
            require((setup.SYSTEM/name).read_bytes() == (HERE.parent/name).read_bytes())
    v.run("systemctl","daemon-reload")
    v.main(["close","--apply"])
    require(not os.path.lexists(s.MAPPER) and not s.encrypted(s.block(s.ROOT)))
    for unit in v.SERVICES:
        if unit == "docker.socket":
            continue
        result = subprocess.run(["systemctl","start",unit], capture_output=True, timeout=20)
        require(result.returncode != 0 and
                s.query("systemctl","show",unit,"-p","ActiveState","--value") in ("inactive","failed"))
    v.run("systemctl","stop","docker.socket")
    require(not any(s.ROOT.iterdir()) and stat.S_IMODE(s.ROOT.stat().st_mode) == 0)
    print("PASS · servicii refuzate la blocare, directorul gol")
    v.main(["open","--apply"])
    v.run("systemctl","daemon-reload")
    s.verify()
    print("PASS · deblocare manuală, volum reverificat")


def backups():
    for verb in ("backup","tamper","restore-test"):
        backup.main([verb,"--apply"])


if __name__ == "__main__":
    try:
        require(os.geteuid() == 0 and len(sys.argv) == 2)
        os.umask(0o077)
        {"plain":plain,"retire":retire,"provision":provision,"web":web,"grow":grow,"egress":egress,
         "lock":lock,"backup":backups}[sys.argv[1]]()
    except Exception as error:
        sys.exit(f"FAIL · proba de stocare ({type(error).__name__})")
