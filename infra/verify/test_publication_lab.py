"""No Docker, signals or service changes in these tests."""
import ast
from pathlib import Path
import subprocess
import unittest

HERE = Path(__file__).resolve().parent


class PublicationLab(unittest.TestCase):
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
