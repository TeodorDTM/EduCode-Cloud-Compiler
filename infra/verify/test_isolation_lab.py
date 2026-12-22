"""Simulate the lab gate and evidence. Never start the lab runner with --apply."""
from contextlib import redirect_stdout, redirect_stderr
from io import StringIO
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
with patch.dict(os.environ, EDUCODE_DATA_ROOT="/srv/educode", EDUCODE_IMAGE="eccc-student-env",
                EDUCODE_HOME="/home/student", EDUCODE_UID="1000", EDUCODE_RUNTIME="runsc",
                EDUCODE_LOOP_FILE="/srv/educode-vault/data.luks"):
    import isolation_lab as lab

FLAGS = """  -allow-suid
  -directfs
  -overlay2 value
  -platform string
        platform (default "auto")
  -host-uds value
        UDS (default none)
  -host-fifo value
        FIFO, default: none
  -character-device-policy value
        device (default emulated-only)
"""


class IsolationLab(unittest.TestCase):
    def setUp(self):
        self.log = StringIO()
        self.enterContext(redirect_stdout(self.log))
        self.enterContext(redirect_stderr(self.log))

    def test_explicit_mode_and_dry_run(self):
        for mode in ("preflight", "regression", "profile", "observe", "nofile", "audit", "content"):
            for args in ([], ["--dry-run"], ["--apply", "extra"], ["--app"]):
                result = subprocess.run([HERE / "isolation-04.sh", mode, *args], capture_output=True, timeout=3)
                self.assertEqual(result.returncode, 0 if args in ([], ["--dry-run"]) else 2)
                if not result.returncode:
                    self.assertIn(b"Simulare", result.stdout)

    def test_missing_marker_or_storage_blocks_before_any_accounts(self):
        marker = Path(self.enterContext(tempfile.TemporaryDirectory())) / "marker"
        with patch.object(lab, "MARKER", marker), patch.object(lab.os, "geteuid", return_value=0), \
                patch.object(lab.storage, "private_file", side_effect=lambda path: path.lstat()), \
                patch.object(lab.storage, "LOOP", Path("/srv/educode-vault/data.luks")), \
                patch.object(lab.checks, "LOOP", lab.storage.LOOP), \
                patch.object(lab.lab_preflight, "verify", side_effect=SystemExit("private")) as verify, \
                patch.object(lab.checks.Lab, "create", side_effect=AssertionError) as create:
            self.assertEqual(lab.run("profile"), 1)
            marker.write_bytes(b"not synthetic")
            self.assertEqual(lab.run("profile"), 1)
            verify.assert_not_called()
            marker.write_bytes(b"SYNTHETIC-04\n")
            self.assertEqual(lab.run("profile"), 1)
            verify.assert_called_once()
            create.assert_not_called()
        self.assertNotIn("private", self.log.getvalue())

    def test_existing_student_or_container_blocks(self):
        base = Path(self.enterContext(tempfile.TemporaryDirectory()))
        with patch.object(lab.ops, "STUDENTS", base), patch.object(lab.ops, "docker", return_value="container") as docker:
            with self.assertRaises(ValueError):
                lab.vacant()
            docker.return_value = ""
            (base/"7").mkdir()
            with self.assertRaises(ValueError):
                lab.vacant()

    def test_live_flags_and_unknown_platform(self):
        good = ["runsc", "--platform=systrap", *lab.PROFILE, "boot"]
        self.assertEqual(lab.check_flags(FLAGS, good), "systrap")
        description = ("ENXIO (default and more secure); other policies. "
                       "Values: emulated-only|prefer-emulated|passthrough, default: ")
        def device_docs(value):
            return FLAGS.replace("device (default emulated-only)", description + value)

        self.assertEqual(lab.check_flags(device_docs("emulated-only"), good), "systrap")
        for value in ("", "passthrough", "prefer-emulated", "emulated-only_extra",
                      "emulated-only, default: passthrough"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                lab.check_flags(device_docs(value), good)
        for arg in ("--host-uds=all", "--host-fifo=open", "--directfs=true", "--network=host",
                    "--allow-flag-override", "--profile=true", "--character-device-policy=passthrough"):
            with self.subTest(arg=arg), self.assertRaises(ValueError):
                lab.check_flags(FLAGS, [*good, arg])
        for bad in ([], ["boot", "--platform=systrap"], [*lab.PROFILE, "boot", "--platform=auto"],
                    [*lab.PROFILE, "boot", "--platform=unknown"]):
            with self.assertRaises(ValueError):
                lab.check_flags(FLAGS, bad)
        for docs in (FLAGS.replace("default none", "default all"), FLAGS.replace("host-fifo", "absent")):
            with self.assertRaises(ValueError):
                lab.check_flags(docs, good)

    def test_configuration_rejects_drift(self):
        sid = "zz-test-1"
        network = "educode-user-" + sid
        h = dict(Runtime="runsc", Privileged=False, IpcMode="private", PidMode="", UsernsMode="",
                 UTSMode="", CgroupnsMode="private", CpuQuota=50000, CpuPeriod=100000, PidsLimit=256,
                 Memory=536870912, MemorySwap=536870912, Ulimits=[dict(Name="nofile", Soft=1024, Hard=1024)],
                 RestartPolicy=dict(Name="no"), LogConfig=dict(Type="none"), NetworkMode=network)
        mount = dict(Type="bind", Destination="/home/student", Source=str(lab.ops.STUDENTS / sid / "home"),
                     Propagation="rprivate", RW=True)
        info = dict(HostConfig=h, Config=dict(User="student", Cmd=["/educode-init"]), Path="/educode-init",
                    Args=[], Mounts=[mount], NetworkSettings=dict(Networks={network: {}}))
        lab.check_config(info, sid)
        for obj, change in [(h, dict(CapAdd=["ALL"])), (h, dict(Devices=["other"])), (h, dict(PidMode="host")),
                            (h, dict(PidsLimit=0)), (h, dict(Ulimits=[])), (mount, dict(Source="/invalid")),
                            (info, dict(Path="/other")), (h, dict(NetworkMode="host"))]:
            with patch.dict(obj, change), self.assertRaises(ValueError):
                lab.check_config(info, sid)

    def test_timeout_interruption_and_missing_cleanup_are_failures(self):
        for failure, clean in ((TimeoutError("private"), True), (KeyboardInterrupt(), True), (None, False)):
            instance = Mock(ids=["zz-test-synthetic"])
            instance.clean.return_value = clean
            with patch.object(lab.checks, "Lab", return_value=instance), patch.object(lab, "gate"), \
                    patch.object(lab, "profile", side_effect=failure), patch.object(lab, "responsiveness"), \
                    patch.object(lab, "vacant"), patch.object(lab.signal, "alarm") as alarm:
                self.assertEqual(lab.run("profile"), 1)
                instance.clean.assert_called_once()
                alarm.assert_called_with(0)
        self.assertIn("curățare neconfirmată", self.log.getvalue())
        self.assertNotIn("private", self.log.getvalue())

    def test_unavailable_manager_or_health_blocks(self):
        with patch.object(lab.manager_lab, "reply", side_effect=SystemExit) as reply, \
                patch.object(lab.subprocess, "run", return_value=Mock(stdout=b'{"encrypted":false}')) as health:
            with self.assertRaises(SystemExit):
                lab.responsiveness()
            health.assert_not_called()
            reply.side_effect = None
            with self.assertRaises(ValueError):
                lab.responsiveness()
            self.assertEqual(health.call_args.kwargs["timeout"], 20)


if __name__ == "__main__":
    unittest.main()
