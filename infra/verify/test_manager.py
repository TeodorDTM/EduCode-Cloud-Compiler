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


class ManagerSetup(unittest.TestCase):
    def setUp(self):
        import manager_lab as lab
        self.lab = lab
        self.enterContext(patch.object(lab.os, "geteuid", return_value=0))
        self.users = self.enterContext(patch.object(lab.pwd, "getpwnam"))
        self.group = self.enterContext(patch.object(lab.grp, "getgrnam"))
        self.stat = self.enterContext(patch.object(lab.os, "lstat"))
        self.run = self.enterContext(patch.object(lab.subprocess, "run"))
        self.socket = self.enterContext(patch.object(lab.socket, "socket"))

    def test_missing_users_named_before_access_or_flow(self):
        for mode, missing in [("access", ["educode-web", "educode-manager"]),
                              ("access", ["nobody"]), ("flow", ["educode-web"])]:
            def lookup(name):
                if name in missing:
                    raise KeyError("private diagnostic")
                return Mock(pw_uid=102, pw_gid=103)

            self.users.side_effect = lookup
            with self.subTest(mode=mode, missing=missing), self.assertRaises(SystemExit) as result:
                self.lab.main(mode)
            self.assertIn(", ".join(missing), str(result.exception))
            self.assertIn("docs/DEPLOY-03.md", str(result.exception))
            self.assertNotIn("private diagnostic", str(result.exception))
        self.stat.assert_not_called()
        self.run.assert_not_called()
        self.socket.assert_not_called()

    def test_missing_docker_group_is_explicit(self):
        self.group.side_effect = KeyError("private diagnostic")
        with self.assertRaisesRegex(SystemExit, "grupul docker"):
            self.lab.main("access")
        self.stat.assert_not_called()
        self.socket.assert_not_called()

    def test_missing_socket_names_the_unit_without_contacting_it(self):
        self.stat.side_effect = FileNotFoundError()
        with self.assertRaisesRegex(SystemExit, r"educode-manager\.socket"):
            self.lab.main("access")
        self.run.assert_not_called()
        self.socket.assert_not_called()
