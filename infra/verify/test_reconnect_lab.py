"""Exercise the entry points only. No daemon or systemd operations."""
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
with patch.dict(os.environ, EDUCODE_DATA_ROOT="/srv/educode", EDUCODE_IMAGE="eccc-student-env",
                EDUCODE_HOME="/home/student", EDUCODE_UID="1000", EDUCODE_RUNTIME="runsc",
                EDUCODE_LOOP_FILE="/srv/educode-vault/data.luks"):
    import reconnect


class ReconnectLab(unittest.TestCase):
    def test_check_install_only_reports_the_check_and_never_touches_services(self):
        with patch.object(sys, "argv", ["reconnect.py", "--check-install"]), \
                patch.object(os, "geteuid", return_value=1000), patch.object(reconnect, "check_install") as check, \
                patch.object(reconnect, "stopped_web", side_effect=AssertionError), \
                patch.object(reconnect.lab_preflight, "verify", side_effect=AssertionError), \
                patch.object(subprocess, "Popen", side_effect=AssertionError), redirect_stdout(StringIO()) as log:
            reconnect.main()
            check.assert_called_once_with()
            self.assertIn("PASS · instalare", log.getvalue())
            self.assertNotIn("PASS 14+15", log.getvalue())

    def test_check_install_lists_old_and_new_mismatches_together_and_checks_permissions(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        checkout, base, units = root / "repo", root / "app", root / "units"
        pub = reconnect.publication
        original = Path.lstat

        def metadata(path):
            entry = list(original(path))
            entry[4] = 0  # root-owned synthetic installation
            return os.stat_result(entry)

        with patch.object(pub, "CHECKOUT", checkout), patch.object(pub.lab, "BASE", base), \
                patch.object(pub, "UNITS", units), patch.object(Path, "lstat", metadata), \
                patch.object(subprocess, "Popen", side_effect=AssertionError), redirect_stderr(StringIO()) as log:
            for name in (*pub.REQUIRED, *reconnect.REQUIRED):
                for path in (checkout / name, base / name):
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(b"current")
                    path.chmod(0o644)
            units.mkdir()
            for unit in ("educode-manager.service", "educode-web.service"):
                (checkout / "infra" / unit).write_bytes(b"current")
                (units / unit).write_bytes(b"current")
            reconnect.check_install()
            (base / "manager/interactive.js").chmod(0o666)
            (base / "infra/verify/reconnect.js").unlink()
            (base / "frontend/js/workspace-tabs.js").write_bytes(b"private-setting")
            with self.assertRaises(SystemExit):
                reconnect.check_install()
            for name in ("manager/interactive.js", "infra/verify/reconnect.js", "frontend/js/workspace-tabs.js"):
                self.assertEqual(log.getvalue().count(name), 1)
            self.assertNotIn("private-setting", log.getvalue())

    def test_strict_arguments_and_no_unticketed_client(self):
        for args in ([], ["--dry-run"], ["--apply", "7"], ["--force"], ["--apply", "--apply"],
                     ["--check-install", "--apply"], ["--apply", "--check-install"]):
            result = subprocess.run(["bash", HERE / "reconnect.sh", *args], capture_output=True, timeout=5)
            if args in ([], ["--dry-run"]):
                self.assertEqual(result.returncode, 0)
                self.assertIn(b"Simulare", result.stdout)
            else:
                self.assertEqual(result.returncode, 2)
        subprocess.run(["node", "--check", HERE / "reconnect.js"], check=True, timeout=5)
        for sid in ("7", "9"*31):
            result = subprocess.run(["node", HERE / "reconnect.js", "prepare", sid], input=b"",
                                    capture_output=True, timeout=5)
            self.assertNotEqual(result.returncode, 0)

    def test_preflight_refusal_starts_nothing(self):
        with patch.object(sys, "argv", ["reconnect.py", "--apply"]), patch.object(os, "geteuid", return_value=0), \
                patch.object(reconnect, "check_install"), patch.object(reconnect, "stopped_web"), \
                patch.object(reconnect.lab_preflight, "verify", side_effect=SystemExit("preflight")), \
                patch.object(subprocess, "Popen", side_effect=AssertionError) as launch:
            with self.assertRaisesRegex(SystemExit, "preflight"):
                reconnect.main()
            launch.assert_not_called()
