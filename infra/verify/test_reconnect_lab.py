"""Exercise the entry points only. No daemon or systemd operations."""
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
    import reconnect


class ReconnectLab(unittest.TestCase):
    def test_strict_arguments_and_no_unticketed_client(self):
        for args in ([], ["--dry-run"], ["--apply", "7"], ["--force"], ["--apply", "--apply"]):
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
