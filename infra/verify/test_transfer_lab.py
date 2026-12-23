"""Only simulate entry-point validation, never launch the lab."""
from contextlib import redirect_stdout
from io import StringIO
import os
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
with patch.dict(os.environ, EDUCODE_DATA_ROOT="/srv/educode", EDUCODE_IMAGE="eccc-student-env",
                EDUCODE_HOME="/home/student", EDUCODE_UID="1000", EDUCODE_RUNTIME="runsc",
                EDUCODE_LOOP_FILE="/srv/educode-vault/data.luks"):
    import publication as lab


class TransferLab(unittest.TestCase):
    def test_explicit_mode_and_synthetic_client(self):
        for args in ([], ["--dry-run"], ["--apply", "7"], ["7"], ["--force"]):
            result = subprocess.run(["bash", HERE / "transfers.sh", *args], capture_output=True, timeout=5)
            if args in ([], ["--dry-run"]):
                self.assertEqual(result.returncode, 0)
                self.assertIn(b"Simulare", result.stdout)
            else:
                self.assertEqual(result.returncode, 2)
        subprocess.run(["node", "--check", HERE / "transfers.js"], check=True, timeout=5)
        for sid in ("7", "0", "9"*31):
            result = subprocess.run(["node", HERE / "transfers.js", "stall", sid], input=b"",
                                    capture_output=True, timeout=5)
            self.assertNotEqual(result.returncode, 0)

    def test_failed_preflight_precedes_every_worker_and_fault(self):
        with patch.object(sys, "argv", ["publication.py", "--transfers", "--apply"]), \
                patch.object(lab.os, "geteuid", return_value=0), patch.object(lab, "check_install"), \
                patch.object(lab, "stopped_web") as stopped, redirect_stdout(StringIO()), \
                patch.object(lab.lab_preflight, "verify", side_effect=SystemExit("preflight")), \
                patch.object(subprocess, "Popen", side_effect=AssertionError) as launch:
            with self.assertRaisesRegex(SystemExit, "preflight"):
                lab.main()
            stopped.assert_called_once()
            launch.assert_not_called()
