"""Offline regression for a Kubuntu first mount interrupted before layout()."""
from contextlib import ExitStack, nullcontext, redirect_stderr, redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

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
