"""Offline regressions for interrupted Kubuntu storage transitions."""
from contextlib import ExitStack, nullcontext, redirect_stderr, redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
import storage as s
import volume as v
from test_storage import Fixture
import recover_loop as recovery

# LC_ALL=C xfs_quota -x -c 'state -p' on the Kubuntu lab, xfsprogs 6.18.
REPORT = """Project quota state on /srv/educode (/dev/mapper/educode-data)
  Accounting: ON
  Enforcement: ON
  Inode: #131 (1 blocks, 1 extents)
Blocks grace time: [7 days]
Blocks max warnings: 0
Inodes grace time: [7 days]
Inodes max warnings: 0
Realtime Blocks grace time: [7 days]
Realtime Blocks max warnings: 0"""


class InterruptedSetup(unittest.TestCase):
    def setUp(self):
        stack = self.enterContext(ExitStack())
        self.f = Fixture(stack)
        self.f.outputs["xfs_quota"] = REPORT
        self.run = stack.enter_context(patch.object(v, "run"))
        self.create = stack.enter_context(patch.object(v, "create"))
        self.layout = stack.enter_context(patch.object(v, "layout"))
        stack.enter_context(patch.object(v, "trusted"))
        pin = stack.enter_context(patch.object(s, "PIN", self.f.proc / "volume.json"))
        pin.touch()

    def test_kubuntu_project_quota_state(self):
        self.assertTrue(s.encrypted(self.f.dm))

    def test_quota_device_requires_same_major_minor(self):
        self.f.outputs["xfs_quota"] = REPORT.replace(str(s.MAPPER), "/dev/dm-7")
        self.f.ids[Path("/dev/dm-7")] = "253:8"
        self.assertFalse(s.encrypted(self.f.dm))
        self.f.ids[Path("/dev/dm-7")] = "253:7"
        self.assertTrue(s.encrypted(self.f.dm))

    def test_refuse_disabled_and_wrong_mount(self):
        for field in ("Accounting", "Enforcement"):
            self.f.outputs["xfs_quota"] = REPORT.replace(field + ": ON", field + ": OFF")
            self.assertFalse(s.encrypted(self.f.dm))
        self.f.outputs["xfs_quota"] = REPORT.replace("/srv/educode", "/srv/other")
        self.assertFalse(s.encrypted(self.f.dm))

    def test_refuse_unexpected_or_incomplete_limits(self):
        for bad in (REPORT + "\nextra", REPORT + "\n" + REPORT, REPORT.rsplit("\n", 1)[0],
                    REPORT.replace("7 days", "unknown"), REPORT.replace("warnings: 0", "warnings: -1"),
                    REPORT.replace("Inodes", "Blocks"), REPORT.replace("1 extents", "unknown"),
                    REPORT.replace("  Inode: #131 (1 blocks, 1 extents)\n", "")):
            self.f.outputs["xfs_quota"] = bad
            self.assertFalse(s.encrypted(self.f.dm))

    def test_open_already_mounted_only_completes_layout(self):
        v.mount_volume("open", "loop", 32)
        self.layout.assert_called_once_with()
        self.create.assert_not_called()
        self.run.assert_not_called()

    def test_failed_open_never_creates_or_initializes(self):
        self.f.outputs["xfs_quota"] = REPORT.replace("ON", "OFF")
        with self.assertRaisesRegex(s.Failure, "xfs_quotas"):
            v.mount_volume("open", "loop", 32)
        self.layout.assert_not_called()
        self.create.assert_not_called()
        self.run.assert_not_called()

    def test_diagnose_read_only(self):
        out = StringIO()
        with redirect_stdout(out), redirect_stderr(StringIO()):
            recovery.main(["diagnose"])
        self.assertIn("PASS", out.getvalue())
        self.run.assert_not_called()
        self.create.assert_not_called()
        self.layout.assert_not_called()

    def test_diagnose_has_no_apply_path(self):
        with redirect_stderr(StringIO()), self.assertRaises(SystemExit):
            recovery.main(["diagnose", "--apply"])
        self.f.raw.assert_not_called()
        self.run.assert_not_called()

    def test_diagnostics_redact_tool_errors(self):
        for error, suffix in ((subprocess.CalledProcessError(2, ["private"]), "_exit"),
                              (subprocess.TimeoutExpired("private", 2), "_timeout"),
                              (ValueError("private"), "")):
            def probe(*args):
                if args[0] == "xfs_quota":
                    raise error
                return self.f.query(*args)
            self.f.raw.side_effect = probe
            out = StringIO()
            with redirect_stdout(out), redirect_stderr(out), self.assertRaises(SystemExit):
                recovery.main(["diagnose"])
            self.assertEqual(json.loads(out.getvalue())["stage"], "xfs_quotas" + suffix)
            self.assertNotIn("private", out.getvalue())

    def test_unparseable_state_never_logged(self):
        self.f.outputs["xfs_quota"] = "private"
        out = StringIO()
        with redirect_stdout(out), redirect_stderr(out), self.assertRaises(SystemExit):
            recovery.main(["diagnose"])
        self.assertEqual(json.loads(out.getvalue())["stage"], "xfs_quotas")
        self.assertNotIn("private", out.getvalue())


class OnlineGrowth(unittest.TestCase):
    def setUp(self):
        with patch.dict(os.environ, EDUCODE_DATA_ROOT="/srv/educode", EDUCODE_IMAGE="eccc-student-env",
                        EDUCODE_HOME="/home/student", EDUCODE_UID="1000", EDUCODE_RUNTIME="runsc",
                        EDUCODE_LOOP_FILE="/srv/educode-vault/data.luks"):
            import storage_lab as lab
        self.lab = lab
        self.raw = Path("/dev/loop9")
        dummy = Mock(spec=Path)
        self.enterContext(patch.object(s, "LOOP", dummy))
        self.enterContext(patch.object(v, "locked", return_value=nullcontext()))
        self.verify = self.enterContext(patch.object(s, "verify", return_value=self.raw))
        self.enterContext(patch.object(s, "pin", return_value={"kind": "loop"}))
        self.file = self.enterContext(patch.object(s, "private_file", return_value=Mock(st_size=33 << 30)))
        dummy.stat.return_value = self.file.return_value
        self.loop = 33
        self.dm = self.xfs = 32
        self.query = self.enterContext(patch.object(s, "query", side_effect=self.size))
        self.enterContext(patch.object(lab.shutil, "disk_usage",
            side_effect=lambda _: Mock(total=(self.xfs << 30) - (100 << 20))))
        self.run = self.enterContext(patch.object(v, "run"))
        self.main = self.enterContext(patch.object(v, "main", side_effect=self.extend))
        self.student = self.enterContext(patch.object(lab.checks, "Lab")).return_value
        self.student.create.return_value = self.row(1)
        self.student.clean.return_value = True
        self.enterContext(patch.object(lab.checks, "inspect", return_value={"State": {"StartedAt": "same"}}))
        self.plan = self.enterContext(patch.object(lab.checks, "student", return_value=self.row(2)))
        self.healthy = self.enterContext(patch.object(lab.checks, "healthy"))
        self.out = self.enterContext(redirect_stdout(StringIO()))

    @staticmethod
    def row(limit):
        return dict(id="synthetic", container_id="cid", home=dict(limit_bytes=limit, limit_inodes=limit),
                    sys=dict(limit_bytes=1, limit_inodes=1))

    def size(self, tool, option, device):
        self.assertEqual((tool, option), ("blockdev", "--getsize64"))
        return {self.raw: str(self.loop << 30), s.MAPPER: str((self.dm << 30) - (16 << 20))}[device]

    def extend(self, args):
        self.assertEqual(args, ["grow", "--size-gib", "33", "--apply"])
        self.file.return_value.st_size = 33 << 30
        self.loop = self.dm = self.xfs = 33

    def test_interrupted_resize_keeps_target_and_checks_live_quota_upgrade(self):
        self.lab.grow()
        self.main.assert_called_once()
        self.plan.assert_called_once_with("set-plan", "synthetic", "plus")
        self.healthy.assert_called_once_with("cid")
        self.student.clean.assert_called_once()

    def test_all_partial_states_finish_same_size(self):
        for file, loop, mapper in [(32, 32, 32), (33, 32, 32), (33, 33, 33)]:
            self.file.return_value.st_size, self.loop, self.dm, self.xfs = file << 30, loop, mapper, 32
            self.lab.grow()
        self.assertEqual(self.main.call_count, 3)

    def test_completed_lab_never_grows_again_or_claims_new_growth(self):
        self.dm = self.xfs = 33
        self.lab.grow()
        self.main.assert_not_called()
        self.assertIn("deja", self.out.getvalue())
        self.plan.assert_called_once()

    def test_bad_geometry_refused_before_guest(self):
        for file, loop, mapper in [(34, 33, 33), (32, 33, 32), (33, 32, 33), (33, 33, 31)]:
            self.file.return_value.st_size, self.loop, self.dm = file << 30, loop, mapper
            with self.assertRaises(ValueError):
                self.lab.grow()
        self.student.create.assert_not_called()
        self.main.assert_not_called()

    def test_no_pass_on_incomplete_growth_or_failed_authentication(self):
        self.main.side_effect = None
        with self.assertRaises(ValueError):
            self.lab.grow()
        self.main.side_effect = SystemExit(1)
        with self.assertRaises(SystemExit):
            self.lab.grow()
        self.assertEqual(self.student.clean.call_count, 2)
        self.plan.assert_not_called()
        self.assertNotIn("PASS", self.out.getvalue())

    def test_passphrase_probe_only_tests_the_verified_raw_device(self):
        self.lab.check_unlock()
        self.run.assert_called_once_with("cryptsetup", "open", "--type", "luks2", "--test-passphrase",
                                         "--tries", "1", self.raw, prompt=True)
        self.main.assert_not_called()

    def test_failed_passphrase_check_never_locks(self):
        self.run.side_effect = subprocess.CalledProcessError(2, ["cryptsetup"])
        with self.assertRaisesRegex(s.Failure, "luks_passphrase_exit"):
            self.lab.lock()
        self.assertEqual(self.run.call_count, 1)
        self.assertIn("--test-passphrase", self.run.call_args.args)
        self.main.assert_not_called()

    def test_lab_export_requires_verified_mount_and_quiet_services(self):
        with patch.object(self.lab.backup, "secret") as secret, \
                patch.object(self.lab.backup, "export_set") as export, \
                patch.object(v, "stopped") as stopped, redirect_stderr(StringIO()):
            self.verify.side_effect = ValueError()
            with self.assertRaises(ValueError):
                self.lab.export_backup()
            self.verify.side_effect = None
            stopped.side_effect = ValueError()
            with self.assertRaises(ValueError):
                self.lab.export_backup()
            secret.assert_not_called()
            export.assert_not_called()


class EgressCutover(unittest.TestCase):
    def setUp(self):
        with patch.dict(os.environ, EDUCODE_DATA_ROOT="/srv/educode", EDUCODE_IMAGE="eccc-student-env",
                        EDUCODE_HOME="/home/student", EDUCODE_UID="1000", EDUCODE_RUNTIME="runsc",
                        EDUCODE_LOOP_FILE="/srv/educode-vault/data.luks"):
            import storage_lab as lab
        self.lab = lab
        self.enterContext(patch.object(lab, "INSTALLED_EGRESS", HERE.parent / "egress.py"))
        self.temp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(lab.fw, "BASE", self.temp / "new"))
        service = self.temp / lab.fw.UNIT
        service.symlink_to(Path("/etc/educode-egress") / lab.fw.UNIT)
        wanted = self.temp / "wanted"
        wanted.symlink_to(service)
        self.enterContext(patch.object(lab.setup, "SERVICE", service))
        self.enterContext(patch.object(lab.setup, "WANTED", wanted))
        self.enterContext(patch.object(s, "verify"))
        self.enterContext(patch.object(v, "stopped"))
        self.query = self.enterContext(patch.object(s, "query", return_value="inactive"))
        self.load = self.enterContext(patch.object(lab.fw, "load", return_value={"networks": []}))
        self.table = self.enterContext(patch.object(lab.fw, "table_exists", return_value=True))
        self.verify = self.enterContext(patch.object(lab.fw, "verify"))
        self.nft = self.enterContext(patch.object(lab.fw, "nft", side_effect=AssertionError))
        self.run = self.enterContext(patch.object(v, "run", side_effect=AssertionError))
        self.stage = self.enterContext(patch.object(lab.setup, "stage", side_effect=AssertionError))

    def prepare_legacy(self):
        old = {"networks": ["b" * 64]}
        self.load.return_value = old
        self.enterContext(patch.object(s, "ROOT", self.temp))
        self.enterContext(patch.object(s, "service_paths"))
        self.enterContext(patch.object(self.lab, "INTERFACES", self.temp / "net"))
        self.lab.INTERFACES.mkdir()
        for name in ("students", "docker", "containerd"):
            (self.temp / name).mkdir()
        return old

    def test_legacy_references_only_extend_the_filter(self):
        old = self.prepare_legacy()
        policy, moved = self.lab.egress_source()
        self.assertFalse(moved)
        self.assertEqual(policy, {"networks": [], "legacy_networks": ["b" * 64]})
        self.assertEqual(old, {"networks": ["b" * 64]})
        self.verify.assert_any_call(old)
        self.verify.assert_any_call(policy)
        self.stage.assert_not_called()
        self.nft.assert_not_called()

    def test_legacy_transfer_refuses_live_or_nonempty_roots(self):
        old = self.prepare_legacy()
        for name in ("students", "docker", "containerd"):
            path = self.temp / name / "exists"
            path.touch()
            with self.assertRaisesRegex(s.Failure, "egress_new_root"):
                self.lab.egress_source()
            path.unlink()
        br = self.lab.INTERFACES / self.lab.fw.bridge_name(old["networks"][0])
        (br / "bridge").mkdir(parents=True)
        (br / "brif").mkdir()
        (br / "brif" / "peer").touch()
        with self.assertRaisesRegex(s.Failure, "egress_bridge"):
            self.lab.egress_source()
        self.stage.assert_not_called()
        self.nft.assert_not_called()

    def test_mixed_egress_versions_refuse_before_write(self):
        self.prepare_legacy()
        stale = self.temp / "egress.py"
        stale.write_text("stale")
        with patch.object(self.lab, "INSTALLED_EGRESS", stale), patch.object(v, "confirm") as confirm, \
                patch.object(v, "locked", return_value=nullcontext()), self.assertRaisesRegex(s.Failure, "egress_version"):
            self.lab.egress()
        confirm.assert_not_called()
        self.stage.assert_not_called()

    def test_transfer_rechecks_membership_after_confirmation(self):
        self.prepare_legacy()
        def change(_):
            (self.temp / "students" / "changed").touch()
        with patch.object(v, "locked", return_value=nullcontext()), patch.object(v, "confirm", side_effect=change), \
                self.assertRaisesRegex(s.Failure, "egress_new_root"):
            self.lab.egress()
        self.stage.assert_not_called()
        self.nft.assert_not_called()

    def test_egress_diagnosis_is_read_only(self):
        with redirect_stdout(StringIO()):
            self.lab.diagnose_egress()
        self.verify.assert_called_once_with(self.load.return_value)
        self.run.assert_not_called()
        self.nft.assert_not_called()
        self.stage.assert_not_called()

    def test_egress_refuses_unverified_state_before_transition(self):
        self.table.return_value = False
        with self.assertRaisesRegex(s.Failure, "egress_table_missing"):
            self.lab.diagnose_egress()
        self.table.return_value = True
        self.verify.side_effect = ValueError("private")
        with self.assertRaisesRegex(s.Failure, "^egress_rules$"):
            self.lab.diagnose_egress()
        self.verify.side_effect = None
        self.load.return_value = {"networks": ["private"]}
        with self.assertRaisesRegex(s.Failure, "^egress_networks$"):
            self.lab.diagnose_egress()
        self.lab.setup.SERVICE.unlink()
        with self.assertRaisesRegex(s.Failure, "egress_links"):
            self.lab.diagnose_egress()
        self.stage.assert_not_called()


if __name__ == "__main__":
    unittest.main()
