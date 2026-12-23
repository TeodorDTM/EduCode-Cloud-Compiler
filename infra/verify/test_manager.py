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
                patch.object(host, "block"), patch.object(host, "encrypted", return_value=True), \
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

    def test_web_access_follows_exec_with_all_isolation_checks_enabled(self):
        unit = (Path(__file__).resolve().parents[1] / "educode-web.service").read_text().splitlines()
        self.assertEqual([line for line in unit if line.startswith("Type=")], ["Type=exec"])
        self.assertIn("ExecStart=/usr/bin/node /opt/educode/backend/server.js", unit)
        self.assertIn("NoNewPrivileges=true", unit)
        self.assertIn("CapabilityBoundingSet=", unit)
        self.assertIn("User=educode-web", unit)
        self.assertIn("Group=educode-web", unit)

    def test_web_identity_names_each_failed_check_without_disclosing_status(self):
        web, manager = Mock(pw_uid=997, pw_gid=973), Mock(pw_gid=972)
        status = dict(Uid="997 997 997 997", Gid="973 973 973 973", Groups="973 ",
                      CapEff="0000000000000000", NoNewPrivs="1")
        verify = self.lab.check_web_identity
        verify(web, manager, 974, [973], status)
        verify(web, manager, 974, [973], dict(status, Groups=""))
        for field, value in (("Uid", "997 0 997 997"), ("Gid", "973 973 0 973"),
                             ("Groups", "973 974"), ("CapEff", "0000000000000001"),
                             ("NoNewPrivs", "0")):
            for bad in (value, "private diagnostic"):
                with self.subTest(field=field, bad=bad), self.assertRaises(SystemExit) as result:
                    verify(web, manager, 974, [973], {**status, field:bad})
                self.assertIn(field, str(result.exception))
                self.assertNotIn("private", str(result.exception))
        with self.assertRaisesRegex(SystemExit, "grupurile contului"):
            verify(web, manager, 974, [973, 974], status)
        for other in (973, 974):
            with self.assertRaisesRegex(SystemExit, "grup privat"):
                verify(web, Mock(pw_gid=other), 973 if other == 974 else 974, [973], status)
        self.socket.assert_not_called()
        self.run.assert_not_called()


class ManagerFlow(unittest.TestCase):
    def setUp(self):
        import manager_lab as lab
        self.lab = lab
        self.sid = "9" + "0" * 30
        self.enterContext(patch.dict(os.environ, EDUCODE_DATA_ROOT="/srv/educode",
                                     EDUCODE_LOOP_FILE="/srv/educode.xfs", EDUCODE_HOME="/home/student",
                                     EDUCODE_IMAGE="eccc-student-env"))
        self.block = self.enterContext(patch.object(host, "block"))
        self.encrypted = self.enterContext(patch.object(host, "encrypted", return_value=True))
        self.host_check = self.enterContext(patch.object(host.ops, "host_check"))
        self.student = self.enterContext(patch.object(host.ops, "Student"))
        self.lookup = self.enterContext(patch.object(host.ops, "lookup", return_value=None))
        self.run = self.enterContext(patch.object(lab.subprocess, "run"))
        self.journal = self.enterContext(patch.object(lab.subprocess, "check_output"))

    def test_missing_luks_refuses_before_creating_a_student(self):
        self.encrypted.return_value = False
        with self.assertRaisesRegex(SystemExit, "LUKS"):
            self.lab.flow(Mock())
        self.student.assert_not_called()
        self.run.assert_not_called()

    def test_read_only_diagnostic_filters_other_students_and_untrusted_output(self):
        import json
        from contextlib import redirect_stdout
        from io import StringIO
        row = dict(event="sandbox_verification", student=self.sid, result="deny",
                   operation="open", failedChecks=["storage", "private diagnostic"])
        self.journal.return_value = "\n".join(["bad", "null", json.dumps(row),
            json.dumps(dict(row, student="7", failedChecks=["egress"])),
            json.dumps(dict(row, operation="private diagnostic", failedChecks=["memory"])),
            json.dumps(dict(row, failedChecks=[{}, "unknown"]))])
        output = StringIO()
        with redirect_stdout(output):
            self.lab.diagnose(self.sid)
        self.assertIn("open", output.getvalue())
        self.assertIn("storage", output.getvalue())
        self.assertNotRegex(output.getvalue(), "private|egress|memory|unknown")
        self.journal.assert_called_once()
        self.encrypted.assert_called_once()
        self.run.assert_not_called()
        self.student.assert_not_called()
        self.host_check.assert_not_called()

    def test_failed_start_reports_action_and_still_checks_cleanup(self):
        import subprocess
        self.student.return_value.data = None
        self.student.return_value.base.exists.return_value = False
        self.run.side_effect = subprocess.CalledProcessError(1, ["private diagnostic"])
        self.journal.side_effect = OSError("private diagnostic")
        with patch("builtins.print"), self.assertRaisesRegex(SystemExit, "start") as result:
            self.lab.flow(Mock())
        self.assertNotIn("private", str(result.exception))
        self.assertEqual(self.lookup.call_count, 5)

    def test_worker_denial_report_uses_only_known_operation_and_reason_for_this_student(self):
        import json
        from contextlib import redirect_stdout
        from io import StringIO
        row = dict(event="manager", student=self.sid, result="deny",
                   operation="create", reason="NONZERO_EXIT", id="private")
        self.journal.return_value = "\n".join(map(json.dumps, [
            row, dict(row, student="7", operation="read"),
            dict(row, operation="private"), dict(row, reason="private"),
            dict(row, operation=[]), dict(row, reason={}), dict(row, result="allow", operation="write")]))
        output = StringIO()
        with redirect_stdout(output):
            self.lab.report_denial(self.sid)
        self.assertEqual(output.getvalue(), "Refuz în jurnal · create · NONZERO_EXIT\n")

    def test_diagnostic_rejects_non_lab_ids_without_reading_the_journal(self):
        for sid in ("7", self.sid + "\n", ".*", self.sid + "0"):
            with self.assertRaisesRegex(SystemExit, "ID sintetic"):
                self.lab.diagnose(sid)
        self.journal.assert_not_called()
        self.block.assert_not_called()
        self.run.assert_not_called()
