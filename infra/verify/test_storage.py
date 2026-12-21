"""Fake both mount namespaces, device nodes, sysfs and every host utility."""
from contextlib import ExitStack
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import storage as s

UUID = "12345678-1234-1234-1234-123456789abc"
ROOT = Path("/srv/educode")
LOOP = Path("/srv/educode-vault/data.luks")
MOUNT = "45 1 253:7 / /srv/educode rw,relatime - xfs /dev/mapper/educode-data rw,prjquota\n"
STATUS = """/dev/mapper/educode-data is active and is in use.
  type:    LUKS2
  cipher:  aes-xts-plain64
  keysize: 512 bits
  key location: keyring
  device:  /dev/loop8
  loop:    /srv/educode-vault/data.luks
  sector size:  512
  offset:  32768 sectors
  size:    8388608 sectors
  mode:    read/write
"""


class Fixture:
    def __init__(self, stack, lv=False):
        base = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        self.dm = base / "253:7"
        self.slave = self.dm / "slaves" / ("dm-8" if lv else "loop8")
        self.device = "/dev/dm-8" if lv else "/dev/loop8"
        self.status = STATUS
        self.proc = base / "proc"
        self.mounts = [self.proc / p / "mountinfo" for p in ("1", "self")]
        for p in self.mounts:
            p.parent.mkdir(parents=True)
            p.write_text(MOUNT)
        (self.proc / "swaps").write_text("Filename Type Size Used Priority\n")
        (self.proc / "sys/kernel").mkdir(parents=True)
        (self.proc / "sys/kernel/core_pattern").write_text("|/bin/false\n")
        (self.dm / "dm").mkdir(parents=True)
        (self.dm / "dm/name").write_text(s.NAME)
        (self.dm / "dm/uuid").write_text("CRYPT-LUKS2-" + UUID.replace("-", "") + "-" + s.NAME)
        (self.dm / "dm/suspended").write_text("0")
        (self.dm / "size").write_text("8388608")
        self.slave.mkdir(parents=True)
        (self.slave / "dev").write_text("253:8" if lv else "7:8")
        if lv:
            self.status = self.status.replace("/dev/loop8", self.device).replace("  loop:    " + str(LOOP) + "\n", "")
            (self.slave / "dm").mkdir()
            (self.slave / "dm/name").write_text("educode_vg-educode_data")
            (self.slave / "dm/suspended").write_text("0")
        else:
            (self.slave / "loop").mkdir()
            (self.slave / "loop/backing_file").write_text(str(LOOP))
            for attr in ("offset", "sizelimit"):
                (self.slave / "loop" / attr).write_text("0")
        self.outputs = {"isLuks": "", "luksUUID": UUID, "dmsetup": "0 8388608 crypt",
                        "losetup": "4123 8:2", "xfs_quota":
                        "Project quota state on /srv/educode (/dev/mapper/educode-data)\n  Accounting: ON\n  Enforcement: ON"}
        self.pin = {"uuid": UUID, "kind": "lv" if lv else "loop"}
        for k, v in (("SYS", base), ("PROC", self.proc), ("ROOT", ROOT), ("LOOP", LOOP)):
            stack.enter_context(patch.object(s, k, v))
        self.ids = {s.MAPPER: "253:7", Path(self.device): "253:8" if lv else "7:8", s.LV: "253:8"}
        stack.enter_context(patch.object(s, "node_id", side_effect=self.ids.__getitem__))
        stack.enter_context(patch.object(s, "block", return_value=self.dm))
        stack.enter_context(patch.object(s, "pin", return_value=self.pin))
        stack.enter_context(patch.object(s, "loop_identity", return_value=(4123, "8:2")))
        self.raw = stack.enter_context(patch.object(s, "query", side_effect=self.query))

    def query(self, *args):
        if args[:2] == ("cryptsetup", "status"):
            return self.status.strip()
        return self.outputs[args[1] if args[0] == "cryptsetup" else args[0]]


class Storage(unittest.TestCase):
    def setUp(self):
        self.f = Fixture(self.enterContext(ExitStack()))

    def test_loop_on_plain_ext4_and_lv(self):
        self.f.outputs["xfs_quota"] += "\n  Inode: #131 (4 blocks, 1 extents)"
        self.assertTrue(s.encrypted(self.f.dm))
        with ExitStack() as stack:
            self.assertTrue(s.encrypted(Fixture(stack, lv=True).dm))

    def test_new_cryptsetup_units(self):
        self.f.status = STATUS.replace(" bits", " [bits]").replace(" 512\n", " 512 [bytes]\n")
        for size in (32768, 8388608):
            self.f.status = self.f.status.replace(f"{size} sectors", f"{size} [512-byte units] ({size*512} [bytes])")
        self.assertTrue(s.encrypted(self.f.dm))

    def test_plain_loop_plain_partition_wrong_device_or_suspended(self):
        f = self.f
        for path in (f.slave, f.dm.parent / "8:2"):
            self.assertFalse(s.encrypted(path))
        (f.dm / "dm/suspended").write_text("1")
        self.assertFalse(s.encrypted(f.dm))
        f.raw.assert_not_called()

    def test_mount_or_quota_substitution(self):
        for mount in self.f.mounts:
            for changed in (MOUNT * 2, "", "garbage", MOUNT.replace("xfs", "ext4"), MOUNT.replace("253:7", "7:8"),
                            MOUNT.replace("prjquota", "noquota"), MOUNT.replace(" / ", " /other "),
                            MOUNT.replace("rw,", "ro,"), MOUNT.replace("educode-data", "other"),
                            MOUNT + MOUNT.replace("/srv/educode ", "/srv/educode/students/7/home "),
                            MOUNT + MOUNT.replace("/srv/educode ", "/srv/educode/docker/overlay2/id/diff ")):
                mount.write_text(changed)
                self.assertFalse(s.encrypted(self.f.dm), changed)
            mount.write_text(MOUNT)

    def test_status_not_a_loose_substring(self):
        for a,b in (("LUKS2", "LUKS1"), ("aes", "other"), ("512 bits", "256 bits"),
                    ("read/write", "read/write (suspended)"), ("loop8", "loop9"), ("active", "inactive"),
                    ("sector size", "cipher"), ("8388608", "1024"), ("512 bits", "512 bits\n  x: extra")):
            self.f.status = STATUS.replace(a, b)
            self.assertFalse(s.encrypted(self.f.dm), a)

    def test_header_live_target_quota_or_backing_not_confirmed(self):
        f = self.f
        for key in f.outputs:
            with patch.dict(f.outputs, {key:"garbage"}):
                self.assertFalse(s.encrypted(f.dm), key)
        for key,value in (("dmsetup","0 8388608 linear"), ("luksUUID", UUID[::-1]),
                          ("losetup","4124 8:2"), ("xfs_quota",f.outputs["xfs_quota"].replace("ON","OFF"))):
            with patch.dict(f.outputs, {key:value}):
                self.assertFalse(s.encrypted(f.dm))
        (f.slave / "loop/backing_file").write_text("/srv/educode.xfs")
        self.assertFalse(s.encrypted(f.dm))

    def test_bad_dm_uuid_and_no_stale_success(self):
        self.assertTrue(s.encrypted(self.f.dm))
        p = self.f.dm / "dm/uuid"
        p.write_text(p.read_text().replace("LUKS2", "LUKS1"))
        self.assertFalse(s.encrypted(self.f.dm))

    def test_errors_timeout_and_unparseable_output(self):
        for failure in (OSError(), ValueError(), subprocess.TimeoutExpired("probe", 1),
                        subprocess.CalledProcessError(1, ["probe"])):
            self.f.raw.side_effect = failure
            self.assertFalse(s.encrypted(self.f.dm))

    def test_swap_and_core_dumps(self):
        for file in ("swaps", "sys/kernel/core_pattern"):
            path = self.f.proc / file
            old = path.read_text()
            path.write_text(old + "unexpected\n")
            self.assertFalse(s.encrypted(self.f.dm))
            path.write_text(old)

    def test_quota_state_includes_exact_device_and_no_other_text(self):
        value = self.f.outputs["xfs_quota"]
        for invalid in (value.replace("educode-data","foreign"),value+"\ngarbage"):
            self.f.outputs["xfs_quota"] = invalid
            self.assertFalse(s.encrypted(self.f.dm))

    def test_loop_permissions_links_and_ownership(self):
        from unittest.mock import Mock
        import stat
        path = self.f.proc/"file"
        path.touch()
        for uid,mode,links in ((1000,0o600,1),(0,0o644,1),(0,0o600,2)):
            meta = Mock(st_mode=stat.S_IFREG|mode,st_uid=uid,st_nlink=links)
            with patch.object(Path,"lstat",return_value=meta), self.assertRaises(ValueError):
                s.private_file(path)

    def test_direct_lab_exec_requires_storage(self):
        with patch.dict(os.environ, EDUCODE_DATA_ROOT=str(ROOT), EDUCODE_LOOP_FILE=str(LOOP),
                        EDUCODE_HOME="/home/student", EDUCODE_IMAGE="eccc-student-env"):
            sys.path.insert(0,str(Path(__file__).parent))
            import checks
        with patch.object(s,"verify",side_effect=ValueError), patch.object(subprocess,"run") as run:
            with self.assertRaises(ValueError):
                checks.guest("id","true")
            run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
