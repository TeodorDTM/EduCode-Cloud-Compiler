"""Offline checks for the manager-only verifier door."""
import os
from pathlib import Path
import socket
import struct
import sys
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
with patch.dict(os.environ, EDUCODE_DATA_ROOT="/srv/educode", EDUCODE_IMAGE="eccc-student-env",
                EDUCODE_HOME="/home/student", EDUCODE_UID="1000", EDUCODE_RUNTIME="runsc"):
    import sandbox_host as host


class ManagerBoundary(unittest.TestCase):
    def test_only_the_manager_peer_may_ask_for_host_evidence(self):
        for uid, gid, allowed in [(102, 103, True), (104, 103, False), (102, 105, False), (0, 0, False)]:
            channel = Mock()
            channel.getsockopt.return_value = struct.pack("3i", 42, uid, gid)
            with patch.object(host.pwd, "getpwnam", return_value=Mock(pw_uid=102, pw_gid=103)):
                self.assertEqual(host.manager_peer(channel), allowed)
            channel.getsockopt.assert_called_once_with(socket.SOL_SOCKET, socket.SO_PEERCRED, 12)

    def test_delete_requires_private_state_and_managed_ownership(self):
        from contextlib import ExitStack, nullcontext
        student = Mock(data=None, name="edu_7")
        with patch.dict(os.environ, EDUCODE_LOCK="/test"), \
                patch.object(host, "locked", return_value=nullcontext()), \
                patch.object(host.ops, "safe_dir"), patch.object(host.ops, "Student", return_value=student), \
                patch.object(host.ops, "host_check"), patch.object(host.ops, "lookup", return_value=None), \
                patch.object(host.ops, "managed") as managed, ExitStack() as locks:
            with self.assertRaises(ValueError):
                host.evidence("delete", "7", locks, {})
            managed.assert_not_called()
            student.data = {"container": "a" * 64, "network": "b" * 64, "id": "7", "instance": "c" * 32}
            student.owned.side_effect = ValueError()
            with self.assertRaises(ValueError):
                host.evidence("delete", "7", locks, {})
            managed.assert_not_called()
