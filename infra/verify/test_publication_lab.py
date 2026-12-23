"""No Docker, signals or service changes in these tests."""
import ast
from contextlib import redirect_stderr, redirect_stdout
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
    import publication as lab


class PublicationLab(unittest.TestCase):
    def test_check_install_refuses_missing_stale_or_redirected_code_without_running_services(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        checkout, base, units = root / "repo", root / "app", root / "units"
        with patch.object(lab, "CHECKOUT", checkout), patch.object(lab.lab, "BASE", base), \
                patch.object(lab, "UNITS", units), patch.object(subprocess, "run", side_effect=AssertionError), \
                redirect_stderr(StringIO()) as log:
            for name in lab.REQUIRED:
                for path in (checkout / name, base / name):
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(b"current")
            units.mkdir()
            services = ("educode-manager.service", "educode-web.service")
            for unit in services:
                (checkout / "infra" / unit).write_bytes(b"current")
                (units / unit).write_bytes(b"current")
            lab.check_install()
            health = base / "manager/health.js"
            health.unlink()
            with self.assertRaises(SystemExit):
                lab.check_install()
            self.assertIn("manager/health.js", log.getvalue())
            health.symlink_to(checkout / "manager/health.js")
            with self.assertRaises(SystemExit):
                lab.check_install()
            health.unlink()
            health.write_bytes(b"current")
            for unit in services:
                (units / unit).write_bytes(b"private-setting")
                with self.assertRaises(SystemExit):
                    lab.check_install()
                self.assertIn(unit, log.getvalue())
                (units / unit).write_bytes(b"current")
            self.assertNotIn("private-setting", log.getvalue())

    def test_dry_run_and_bad_args(self):
        for args, status in (([], 0), (["--dry-run"], 0), (["--apply", "7"], 2), (["--force"], 2)):
            r = subprocess.run(["bash", HERE / "publication.sh", *args], capture_output=True, timeout=5)
            self.assertEqual(r.returncode, status)
            if not status:
                self.assertIn(b"Simulare", r.stdout)

    def test_synthetic_clients_parse_and_reject_real_ids(self):
        ast.parse((HERE / "publication.py").read_text())
        subprocess.run(["node", "--check", HERE / "publication.js"], check=True, timeout=5)
        for sid in ("7", "0", "9" * 30, "9" * 32):
            result = subprocess.run(["node", HERE / "publication.js", "check", sid],
                                    capture_output=True, timeout=5)
            self.assertNotEqual(result.returncode, 0)

    def test_external_edits_require_explicit_apply_and_preflight(self):
        for args in (["--external"], ["--external", "--dry-run"], ["--external", "7"],
                     ["--external", "--apply", "7"], ["--external", "--check-install"]):
            p = subprocess.run(["bash", HERE / "publication.sh", *args], capture_output=True, timeout=5)
            if len(args) == 1 or args[1] == "--dry-run":
                self.assertEqual(p.returncode, 0)
                self.assertIn(b"terminal", p.stdout)
            else:
                self.assertEqual(p.returncode, 2)
        with patch.object(sys, "argv", ["publication.py", "--external", "--apply"]), \
                patch.object(lab.os, "geteuid", return_value=0), patch.object(lab, "check_install"), \
                patch.object(lab, "stopped_web") as stopped, \
                patch.object(lab.lab_preflight, "verify", side_effect=SystemExit("preflight")), \
                patch.object(subprocess, "run") as run:
            with self.assertRaisesRegex(SystemExit, "preflight"):
                lab.main()
            stopped.assert_called_once()
            run.assert_not_called()

    def test_writer_requires_explicit_apply_and_preflight(self):
        for args, status in (([], 0), (["--dry-run"], 0), (["7"], 2), (["--apply", "7"], 2),
                             (["--external"], 2), (["--check-install"], 2)):
            p = subprocess.run(["bash", HERE / "publication.sh", "--writer", *args],
                               capture_output=True, timeout=5)
            self.assertEqual(p.returncode, status)
            if not status:
                self.assertIn(b"descriptor", p.stdout)
        with patch.object(sys, "argv", ["publication.py", "--writer", "--apply"]), \
                patch.object(lab.os, "geteuid", return_value=0), patch.object(lab, "check_install"), \
                patch.object(lab, "stopped_web") as stopped, \
                patch.object(lab.lab_preflight, "verify", side_effect=SystemExit("preflight")), \
                patch.object(subprocess, "run") as run:
            with self.assertRaisesRegex(SystemExit, "preflight"):
                lab.main()
            stopped.assert_called_once()
            run.assert_not_called()

    def test_external_mode_never_interrupts_services_and_cleans_up_on_client_failure(self):
        from types import SimpleNamespace
        import shutil
        for mode, fail in (("external", True), ("external", False), ("writer", True), ("writer", False)):
            root = Path(self.enterContext(tempfile.TemporaryDirectory()))
            students = root / "students"
            students.mkdir()
            (root / "manager-intents").mkdir()
            helper = root / "infra/verify/publication.js"
            helper.parent.mkdir(parents=True)
            helper.touch(mode=0o600)
            sid = "9" + "0"*30
            student = SimpleNamespace(base=students/sid, home=students/sid/"home", name="edu_"+sid,
                                      network="lab", data=None,
                                      measure=lambda: {"home":{"limit_bytes":256 << 20}})
            ops = Mock(ROOT=root, STUDENTS=students)
            ops.plans.return_value = {"free":SimpleNamespace(home_bytes=256 << 20)}
            ops.Student.return_value = student
            ops.lookup.return_value = None
            def docker(*args):
                self.assertEqual(args[0], "ps")
                return "container" if student.data and args[-1] == "label=educode.managed=true" else ""
            ops.docker.side_effect = docker
            actions = []
            def client(args, **kw):
                self.assertEqual(args[-1], sid)
                self.assertEqual(kw["user"], 999)
                self.assertLessEqual(kw["timeout"], 120)
                actions.append(args[-2])
                if args[-2] == "prepare":
                    student.data = {"container":"container"}
                    (student.home / "workspace").mkdir(parents=True)
                elif args[-2] == mode and fail:
                    raise subprocess.CalledProcessError(1, args)
                elif args[-2] == "remove":
                    student.data = None
                    shutil.rmtree(student.base)
            real_lstat = Path.lstat
            def lstat(path):
                if path == helper:
                    return SimpleNamespace(st_uid=0, st_mode=0o100600)
                return real_lstat(path)
            with patch.object(sys, "argv", ["publication.py", "--" + mode, "--apply"]), \
                    patch.object(lab.os, "geteuid", return_value=0), patch.object(lab, "check_install"), \
                    patch.object(lab, "stopped_web"), patch.object(lab.lab_preflight, "verify"), \
                    patch.object(lab.lab_preflight.host, "ops", ops), patch.object(lab.lab, "BASE", root), \
                    patch.object(lab.shutil, "disk_usage", return_value=SimpleNamespace(free=3 << 30)), \
                    patch.object(lab.pwd, "getpwnam", return_value=SimpleNamespace(pw_uid=999,pw_gid=999)), \
                    patch.object(Path, "lstat", lstat), patch.object(lab.secrets, "randbelow", return_value=0), \
                    patch.dict(os.environ, EDUCODE_LOOP_FILE=str(root / "absent")), \
                    patch.object(lab.signal, "alarm"), patch.object(subprocess, "run", side_effect=client), \
                    patch.object(subprocess, "Popen", side_effect=AssertionError), redirect_stdout(StringIO()):
                if fail:
                    with self.assertRaises(subprocess.CalledProcessError):
                        lab.main()
                else:
                    lab.main()
            self.assertEqual(actions, ["prepare", mode, "remove"])
            self.assertFalse(student.base.exists())
