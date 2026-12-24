"""Private temporary trees and simulated host calls only."""
from pathlib import Path
import os
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import account_lifecycle as life
import backup
with patch.dict(os.environ, EDUCODE_DATA_ROOT="/srv/educode", EDUCODE_IMAGE="eccc-student-env",
                EDUCODE_HOME="/home/student", EDUCODE_UID="1000", EDUCODE_RUNTIME="runsc"):
    import student as ops
    import egress


class Retirement(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        for name in (*backup.PLATFORM, "backups", "recovery"):
            (self.root / name).mkdir()
        self.enterContext(patch.object(ops, "STUDENTS", self.root / "students"))
        self.enterContext(patch.object(ops, "safe_dir"))
        self.objects = {}
        self.quota = self.enterContext(patch.object(ops, "quota"))
        self.filter = self.enterContext(patch.object(egress, "membership"))
        self.enterContext(patch.object(ops, "report", return_value=dict(
            used_bytes=0, limit_bytes=0, soft_inodes=0, used_inodes=0, limit_inodes=0)))
        self.policy = self.enterContext(patch.object(ops, "check_policy", return_value=8))
        self.enterContext(patch.object(ops, "project", return_value=ops.MIN_HOME))
        self.enterContext(patch.object(ops, "lookup", side_effect=lambda kind, name: self.objects.get(kind)))
        self.enterContext(patch.object(ops, "remove_home", side_effect=lambda path: path.rmdir()))
        self.enterContext(patch.object(ops, "docker", side_effect=self.docker))
        s = ops.Student("7")
        s.base.mkdir()
        s.home.mkdir()
        s.data = {}
        s.save(id="7", phase="ready", instance="c"*32, container="a"*64, network="b"*64,
               project=ops.MIN_HOME, sys_project=8, sys=123, image="image", original="free")
        self.objects.update(container=dict(Id="a"*64, Image="image", Config=dict(Labels={**s.labels, "educode.plan": "free"}),
                            HostConfig=dict(Runtime="runsc"), State=dict(Running=True)),
                            network=dict(Id="b"*64, Labels=s.labels))
        (ops.STUDENTS / "8" / "home").mkdir(parents=True)
        self.verify = Mock()

    def docker(self, *args):
        if args[:2] in (("container", "ls"), ("network", "ls")):
            self.assertEqual(args[-1], "id=" + ("a" if args[0] == "container" else "b") * 64)
            return ""
        if args[0] == "ps":
            self.assertEqual(args[-1], "label=educode.student=7")
            return ""
        if args[0] == "stop":
            self.objects["container"]["State"]["Running"] = False
        elif args[0] == "rm":
            self.objects.pop("container")
        else:
            self.assertEqual(args, ("network", "rm", "b"*64))
            self.objects.pop("network")
            return
        self.assertEqual(args[-1], "a"*64)

    def step(self, action):
        if not life.retired(ops, "7", action):
            life.step(ops, ops.Student("7"), action, self.verify)

    def test_repeat_every_phase_and_block_reuse(self):
        for action in ("holdAccount", "releaseAccount", "holdAccount", *life.ACTIONS[2:]):
            self.step(action)
            self.step(action)
        self.assertEqual(self.objects, {})
        self.filter.assert_called_with("b"*64, False)
        self.assertFalse((ops.STUDENTS / "7").exists())
        self.assertTrue((ops.STUDENTS / "8" / "home").is_dir())
        with self.assertRaises(ValueError):
            ops.Student("7").create("free", None)
        with self.assertRaises(ValueError):
            life.retired(ops, "7", "prepare")

    def test_never_skip_hold_or_accept_wrong_ownership(self):
        for action in life.ACTIONS[2:]:
            with self.assertRaises(ValueError):
                self.step(action)
        self.objects["container"]["Config"]["Labels"]["educode.student"] = "8"
        with self.assertRaises(ValueError):
            self.step("holdAccount")
        self.quota.assert_not_called()
        self.assertTrue(self.objects["container"]["State"]["Running"])

    def test_deny_unverified_policy_renamed_container_and_nonempty_layer(self):
        self.policy.side_effect = ValueError()
        with self.assertRaises(ValueError):
            self.step("holdAccount")
        self.policy.side_effect = None
        self.step("holdAccount")
        self.step("stopAccount")
        original = self.objects.pop("container")
        with patch.object(ops, "docker", side_effect=lambda *a: "a"*64 if a[0] == "container" else ""):
            with self.assertRaises(ValueError):
                self.step("purgeContainer")
        self.objects["container"] = original
        with patch.object(ops, "report", return_value=dict(used_bytes=1, used_inodes=1, limit_inodes=0, soft_inodes=0)):
            with self.assertRaises(ValueError):
                self.step("purgeContainer")
        self.assertEqual(ops.Student("7").data["phase"], "sealed")
        self.step("purgeContainer")
        self.assertEqual(ops.Student("7").data["phase"], "layerGone")

    def test_exclude_from_new_backups_and_block_old_restore(self):
        import secrets
        key = secrets.token_urlsafe(32).encode()
        old = backup.snapshot(self.root, key)
        for action in ("holdAccount", *life.ACTIONS[2:]):
            self.step(action)
        new = backup.snapshot(self.root, key)
        self.assertNotIn("home-7", backup.restore(self.root, new, key, test=True))
        self.assertIn("home-7", backup.restore(self.root, old, key, test=True))
        with self.assertRaisesRegex(ValueError, "account_retired"):
            backup.restore(self.root, old, key, "7")
        self.assertTrue(backup.restore(self.root, old, key, "8").is_dir())
        (ops.STUDENTS / "7" / "home").mkdir(parents=True)
        with self.assertRaises(ValueError):
            backup.sources(self.root)


class LabGuards(unittest.TestCase):
    def test_only_dry_run_without_explicit_apply(self):
        import subprocess
        here = Path(__file__).resolve().parent
        for args in ([], ["--dry-run"], ["--apply", "7"], ["--force"], ["--apply", "--apply"]):
            result = subprocess.run(["bash", here/"deletion.sh", *args], capture_output=True, timeout=5)
            if args in ([], ["--dry-run"]):
                self.assertEqual(result.returncode, 0)
                self.assertIn(b"Simulare", result.stdout)
            else:
                self.assertEqual(result.returncode, 2)
        for sid in ("7", "9"*31):
            result = subprocess.run(["node", here/"deletion.js", "--apply", "prepare", sid],
                                    input=b"", capture_output=True, timeout=5)
            self.assertNotEqual(result.returncode, 0)

    def test_preflight_refusal_starts_no_client(self):
        with patch.dict(os.environ, EDUCODE_DATA_ROOT="/srv/educode", EDUCODE_IMAGE="eccc-student-env",
                        EDUCODE_HOME="/home/student", EDUCODE_LOOP_FILE="/srv/educode-vault/data.luks"):
            import deletion
        with patch.object(sys, "argv", ["deletion.py", "--apply"]), patch.object(os, "geteuid", return_value=0), \
                patch.object(deletion.publication, "check_install"), patch.object(deletion, "stopped_web"), \
                patch.object(deletion.lab_preflight, "verify", side_effect=SystemExit("preflight")), \
                patch.object(deletion.subprocess, "Popen", side_effect=AssertionError):
            with self.assertRaisesRegex(SystemExit, "preflight"):
                deletion.main()
