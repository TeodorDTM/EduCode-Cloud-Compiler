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

INTERFACES = Path("/sys/class/net")
INSTALLED_EGRESS = Path("/opt/educode/infra/egress.py")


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


def egress_source():
    with s.stage("egress_services"):
        v.stopped()
    s.verify()
    old = Path("/etc/educode-egress")
    moved = os.path.lexists(fw.BASE)
    if moved:
        with s.stage("egress_new_links"):
            setup.check_links()
        with s.stage("egress_new_policy"):
            policy = setup.current()
    else:
        with s.stage("egress_links"):
            require(setup.SERVICE.readlink() == old/fw.UNIT and setup.WANTED.readlink() == setup.SERVICE)
        with s.stage("egress_active"):
            require(s.query("systemctl","show",fw.UNIT,"-p","ActiveState","--value") == "inactive")
        with s.stage("egress_policy"):
            policy = fw.load(old)
    with s.stage("egress_networks"):
        require(moved or "legacy_networks" not in policy)
        fw.members(fw.protected_networks(policy))
        require(not moved or policy["networks"] == [])
    with s.stage("egress_table_missing"):
        require(fw.table_exists())
    with s.stage("egress_rules"):
        fw.verify(policy)
    if not moved and policy["networks"]:
        # A retired Docker store may still own stopped networks. Preserve
        # the kernel set exactly without authorizing any legacy endpoint.
        with s.stage("egress_new_root"):
            s.service_paths()
            for name in ("students", "docker", "containerd"):
                require(not any((s.ROOT / name).iterdir()))
        with s.stage("egress_bridge"):
            present = {path.name for path in INTERFACES.iterdir()}
            for ref in policy["networks"]:
                name = fw.bridge_name(ref)
                if name in present:
                    bridge = INTERFACES / name
                    require((bridge / "bridge").is_dir() and not any((bridge / "brif").iterdir()))
        with s.stage("egress_protection"):
            policy = dict(policy, legacy_networks=policy["networks"], networks=[])
            fw.verify(policy)
    return policy, moved


def diagnose_egress():
    policy, moved = egress_source()
    if policy.get("legacy_networks"):
        print("DIAG · bridge-uri vechi protejate separat:", len(policy["legacy_networks"]))
    print("PASS · egress verificat pe LUKS2" if moved else "PASS · politica veche poate fi transferată")


def egress():
    # Move the verified policy without deleting rules or clearing any bridge.
    with v.locked():
        policy, moved = egress_source()
        with s.stage("egress_version"):
            expected = (HERE.parent / "egress.py").read_bytes()
            require(stat.S_ISREG(INSTALLED_EGRESS.lstat().st_mode) and INSTALLED_EGRESS.read_bytes() == expected)
        if not moved:
            count = len(policy.get("legacy_networks", []))
            v.confirm(f"MOVE EGRESS KEEP {count}" if count else "MOVE EGRESS")
            with s.stage("egress_recheck"):
                require(egress_source() == (policy, False))
            setup.stage(policy)
            with tempfile.TemporaryDirectory(dir=setup.SYSTEM) as temp:
                link = Path(temp)/fw.UNIT
                link.symlink_to(fw.BASE/fw.UNIT)
                link.replace(setup.SERVICE)
        with s.stage("egress_install"):
            setup.check_links()
            require(policy == setup.current() and (fw.BASE / "egress.py").read_bytes() == expected)
        with s.stage("egress_start"):
            v.run("systemctl","daemon-reload")
            v.run("systemctl","start",fw.UNIT)
            v.run("systemctl","is-active","--quiet",fw.UNIT)
        with s.stage("egress_verify"):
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


def growth_state():
    # The lab always provisions 32 GiB. Never turn a retry into a larger
    # request. LUKS2 uses the 32768-sector offset verified by storage.status.
    raw = s.verify()
    with s.stage("grow_geometry"):
        require(s.pin()["kind"] == "loop")
        initial, target = 32 << 30, 33 << 30
        header = 32768 * 512
        size = s.private_file(s.LOOP).st_size
        loop = s.query("blockdev", "--getsize64", raw)
        mapped = s.query("blockdev", "--getsize64", s.MAPPER)
        require(size in (initial, target) and loop in (str(initial), str(target))
                and mapped in (str(initial - header), str(target - header)))
        total = shutil.disk_usage(s.ROOT).total
        require(0 < total <= int(mapped) <= int(loop) - header <= size - header)
        return total, total > initial


def grow():
    total, complete = growth_state()
    lab = checks.Lab()
    try:
        row = lab.create()
        sid, cid = row["id"],row["container_id"]
        before = checks.inspect(cid)["State"]["StartedAt"]
        if not complete:
            print("Țintă fixă 33 GiB · la cererea cryptsetup introdu parola volumului LUKS.", flush=True)
            v.main(["grow", "--size-gib", "33", "--apply"])
        current, ready = growth_state()
        with s.stage("grow_xfs_size"):
            require(ready and (current == total if complete else current > total))
        after = checks.student("set-plan",sid,"plus")
        for field in ("limit_bytes","limit_inodes"):
            require(after["home"][field] > row["home"][field] and after["sys"][field] == row["sys"][field])
        require(after["container_id"] == cid and checks.inspect(cid)["State"]["StartedAt"] == before)
        checks.healthy(cid)
    finally:
        require(lab.clean())
    result = "XFS deja extins" if complete else "XFS extins online"
    print(f"PASS · {result}, cote mărite fără repornire, sys păstrat")


def check_unlock():
    with v.locked():
        raw = s.verify()
        print("Verificare fără închidere · introdu parola volumului LUKS.", flush=True)
        with s.stage("luks_passphrase"):
            v.run("cryptsetup", "open", "--type", "luks2", "--test-passphrase", "--tries", "1",
                  raw, prompt=True)
        require(s.verify() == raw)
    print("PASS · parola LUKS verificată, volumul rămâne deschis")


def lock():
    check_unlock()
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


def export_backup():
    # Emergency copy for the lab. Only ciphertext goes beside the loop image.
    with v.locked(), s.stage("export_preflight"):
        s.verify()
        v.stopped()
        require(s.pin()["kind"] == "loop")
        outside = s.LOOP.parent
        require(outside.stat().st_dev != s.ROOT.stat().st_dev)
        for directory in (outside, s.ROOT / "backups", s.ROOT / "recovery"):
            v.trusted(directory)
            require(stat.S_IMODE(directory.stat().st_mode) == 0o700)
        dest = backup.export_set(s.ROOT, outside, backup.secret())
    s.audit("export", "ok")
    print("PASS · export GPG verificat la", dest)


if __name__ == "__main__":
    try:
        require(os.geteuid() == 0 and len(sys.argv) == 2)
        os.umask(0o077)
        {"plain":plain,"retire":retire,"provision":provision,"web":web,"grow":grow,"egress":egress,
         "lock":lock,"backup":backups,"diagnose-egress":diagnose_egress,
         "check-unlock":check_unlock,"export":export_backup}[sys.argv[1]]()
    except s.Failure as error:
        s.audit("export" if sys.argv[1:] == ["export"] else "lab", "deny", error)
        sys.exit("FAIL · proba de stocare")
    except Exception as error:
        sys.exit(f"FAIL · proba de stocare ({type(error).__name__})")
