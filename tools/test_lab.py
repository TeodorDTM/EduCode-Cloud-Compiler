"""No Docker, network operations, privilege changes or real lab runners."""
from contextlib import ExitStack
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

VERIFY = Path(__file__).resolve().parents[1] / "infra/verify"
sys.path.insert(0, str(VERIFY))
with patch.dict(os.environ, EDUCODE_DATA_ROOT="/srv/educode", EDUCODE_IMAGE="eccc-student-env",
                EDUCODE_HOME="/home/student", EDUCODE_UID="1000", EDUCODE_RUNTIME="runsc",
                EDUCODE_LOOP_FILE="/srv/educode.xfs"):
    import lab_preflight as lab


class LabGate(unittest.TestCase):
    def test_explicit_confirmation_required_even_on_root(self):
        for args in ([], ["--unknown"], ["--apply", "extra"]):
            result = subprocess.run([VERIFY / "lab.sh", *args], text=True, capture_output=True, timeout=5)
            self.assertEqual(result.returncode, 2)
            for requirement in ("--apply", "root", "runsc", "XFS", "nftables"):
                self.assertIn(requirement, result.stderr)

    def test_preflight_refuses_before_host_access_as_normal_user(self):
        with patch.object(os, "geteuid", return_value=1000), patch.object(lab.host, "runtime_binary") as run:
            with self.assertRaisesRegex(SystemExit, "root"):
                lab.verify()
            run.assert_not_called()

    def test_closed_volume_after_reboot_reports_only_fixed_hints_without_retrying(self):
        with patch.object(lab.host, "encrypted", return_value=False) as proof, \
                patch.object(lab.storage, "no_spill") as policy, \
                patch.object(Path, "is_block_device", return_value=False) as mapped, \
                patch.object(Path, "is_mount", return_value=False) as mounted, \
                patch.object(subprocess, "run", side_effect=AssertionError):
            policy.side_effect = lab.storage.Failure("swap_active")
            with self.assertRaises(SystemExit) as failure:
                lab.require_luks(Path("/private"))
            message = str(failure.exception)
            for hint in ("swap_active", "mapper_node", "mount_identity", "STORAGE-07.md"):
                self.assertIn(hint, message)
            self.assertNotIn("private", message)
            proof.assert_called_once()
            policy.side_effect = lab.storage.Failure("private diagnostic")
            mapped.return_value = mounted.return_value = True
            with self.assertRaisesRegex(SystemExit, "LUKS") as failure:
                lab.require_luks(Path("/private"))
            self.assertNotRegex(str(failure.exception), "private|swap_active|mapper_node|mount_identity")
            proof.return_value = True
            policy.reset_mock()
            lab.require_luks(Path("/private"))
            policy.assert_not_called()

    def test_every_missing_guarantee_stops_preflight(self):
        host = lab.host
        with ExitStack() as stack:
            mock = lambda *a, **kw: stack.enter_context(patch.object(*a, **kw))
            mock(os, "geteuid", return_value=0)
            mock(os, "access", return_value=True)
            stack.enter_context(patch.dict(os.environ, EDUCODE_CGROUP="/fake"))
            mock(lab.shutil, "which", return_value="/fake")
            mock(host, "runtime_binary")
            mock(Path, "read_text", return_value="cpu memory pids")
            block = mock(host, "block")
            original_encrypted = host.encrypted
            encrypted = mock(host, "encrypted", return_value=True)
            runtime = mock(host.ops, "host_check")
            image = mock(host.ops, "docker", return_value='[{"Config":{"Cmd":["/educode-init"]}}]')
            mock(host.ops, "dns_servers", return_value=[])
            active = mock(lab.egress, "active")
            status = mock(lab.egress, "status")
            lab.verify()
            runtime.assert_called_once_with(True)
            status.assert_called_once()
            for check in (encrypted, runtime, image, active, status):
                check.side_effect = ValueError("private diagnostic")
                with self.assertRaises(SystemExit) as failure:
                    lab.verify()
                self.assertNotIn("private diagnostic", str(failure.exception))
                check.side_effect = None
            encrypted.return_value = False
            with self.assertRaisesRegex(SystemExit, "LUKS"):
                lab.verify()
            # A physical partition can have a partition marker but no slaves directory.
            with tempfile.TemporaryDirectory() as temp:
                device = Path(temp)
                (device / "partition").write_text("3\n")
                block.return_value = device
                encrypted.side_effect = original_encrypted
                runtime.reset_mock()
                with self.assertRaisesRegex(SystemExit, "LUKS.*loop") as refusal:
                    lab.verify()
                self.assertNotIn("FileNotFoundError", str(refusal.exception))
                self.assertNotIn(temp, str(refusal.exception))
                runtime.assert_not_called()
