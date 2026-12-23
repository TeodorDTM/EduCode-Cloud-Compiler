"""No Docker, signals or service changes in these tests."""
import ast
from contextlib import redirect_stderr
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
