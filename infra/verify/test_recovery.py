"""Offline regression for a Kubuntu first mount interrupted before layout()."""
from contextlib import ExitStack, redirect_stderr, redirect_stdout
from io import StringIO
import json
from pathlib import Path
import subprocess
import sys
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


if __name__ == "__main__":
    unittest.main()
