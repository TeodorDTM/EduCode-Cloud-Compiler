"""Administrative boundaries, entirely local. No service or container operations."""
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
with patch.dict(os.environ, EDUCODE_DATA_ROOT="/srv/educode", EDUCODE_IMAGE="eccc-student-env",
                EDUCODE_HOME="/home/student", EDUCODE_UID="1000", EDUCODE_RUNTIME="runsc"):
    import sandbox_host as host
    import student as ops


class Admin(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.students = self.root / "students"
        self.students.mkdir()
        self.enterContext(patch.object(ops, "ROOT", self.root))
        self.enterContext(patch.object(ops, "STUDENTS", self.students))
        self.account = ops.Student("zz-test-admin")
        self.home = self.account.home
        self.home.mkdir(parents=True)
        self.guard = self.root / "outside"
        self.guard.write_bytes(b"untouched")
        self.enterContext(patch.object(ops, "run", return_value=""))

    def test_accounting_rejects_all_metadata_aliases(self):
        for path in (self.students / ".next", self.account.path):
            for create in (lambda: os.link(self.guard, path), lambda: path.symlink_to(self.guard),
                           lambda: os.mkfifo(path), lambda: path.write_bytes(b"x"*17000)):
                create()
                with self.assertRaises((ValueError, OSError)):
                    ops.read_metadata(path)
                path.unlink()
        self.assertEqual(self.guard.read_bytes(), b"untouched")

    def test_project_rejects_symlink_before_external_utility(self):
        (self.home / "redirect").symlink_to(self.root)
        with patch.object(ops, "run", side_effect=AssertionError), self.assertRaises(ValueError):
            ops.project(self.home / "redirect" / "students")

    def test_delete_unlinks_names_without_touching_targets(self):
        os.mkfifo(self.home / "pipe")
        (self.home / "link").symlink_to(self.root)
        folder = self.home / "a\nb"
        folder.mkdir()
        os.link(self.guard, folder / os.fsdecode(b"\xff"))
        (folder / ("x"*255)).touch()
        ops.remove_home(self.home)
        self.assertFalse(self.home.exists())
        self.assertEqual(self.guard.read_bytes(), b"untouched")

    def test_redirected_or_mounted_root_refused(self):
        self.home.rmdir()
        self.home.symlink_to(self.root)
        with self.assertRaises((ValueError, OSError)):
            ops.remove_home(self.home)
        self.assertEqual(self.guard.read_bytes(), b"untouched")
        self.home.unlink()
        self.home.mkdir()
        with patch.object(ops, "run", return_value=str(self.home/"nested")), self.assertRaises(ValueError):
            ops.remove_home(self.home)
        self.assertTrue(self.home.exists())

    def test_deletion_budget_preserves_state_and_quota_for_retry(self):
        account = self.account
        account.data = {}
        account.save(id=account.sid, phase="ready", project=ops.MIN_HOME)
        (account.home / "file").touch()
        with patch.object(account, "owned", return_value=None), patch.object(ops, "quota") as quota, \
                patch.object(ops, "project", return_value=ops.MIN_HOME), patch.object(ops, "run", return_value=""), \
                patch.object(ops, "MAX_DELETE_ENTRIES", 0), self.assertRaises(ValueError):
            account.delete()
        quota.assert_not_called()
        self.assertEqual(ops.read_metadata(account.path)["phase"], "deleting")

    def test_cli_writable_init_and_entrypoint_refused_before_start(self):
        cid = "a"*64
        info = dict(Id=cid, Path="/educode-init", Args=[], Config=dict(Cmd=["/educode-init"]),
                    HostConfig=dict(RestartPolicy=dict(Name="no", MaximumRetryCount=0), LogConfig=dict(Type="none")),
                    GraphDriver=dict(Data=dict(UpperDir=str(self.home))), State=dict(Running=False))
        with patch.object(self.account, "container_project", return_value=(info, 7)), \
                patch.object(host, "runtime_binary"), patch.object(ops, "docker", side_effect=AssertionError):
            self.account.check_boot()
            for field in ("Entrypoint", "Healthcheck"):
                with patch.dict(info["Config"], {field: ["other"]}), self.assertRaises(ValueError):
                    self.account.check_boot()
            (self.home/"educode-init").symlink_to("missing")
            with self.assertRaises(ValueError):
                self.account.check_boot()

    def test_cli_live_failure_stops_before_dns(self):
        account = self.account
        account.data = dict(phase="ready", network="n")
        rows = [dict(container_id="c", status=status) for status in ("created", "running")]
        with patch.object(account, "bridge", return_value=dict(Id="n")), patch("egress.check_bridge"), \
                patch("egress.active"), patch.object(ops, "dns_servers", return_value=["9.9.9.9"]), \
                patch.object(account, "check_boot", side_effect=[None, ValueError()]), \
                patch.object(account, "measure", side_effect=rows), patch.object(ops, "docker") as daemon, \
                patch.object(ops, "configure_dns", side_effect=AssertionError), self.assertRaises(ValueError):
            ops.managed(account, "start", None, None)
        self.assertEqual([call.args for call in daemon.call_args_list], [("start","c"), ("stop","c")])


if __name__ == "__main__":
    unittest.main()
