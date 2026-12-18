"""Standalone offline tests. No Docker socket, host mounts or privileged commands."""
from contextlib import ExitStack, nullcontext, redirect_stderr, redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch, Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
with patch.dict(os.environ, EDUCODE_DATA_ROOT="/srv/educode", EDUCODE_IMAGE="eccc-student-env",
                EDUCODE_HOME="/home/student", EDUCODE_UID="1000", EDUCODE_RUNTIME="runsc",
                EDUCODE_LOOP_FILE="/srv/educode.xfs"):
    import sandbox_host as host
    import sentry_lab

CID, NID = "a" * 64, "b" * 64


class DockerState(unittest.TestCase):
    def setUp(self):
        base = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.roots = [base / f"runtime-{name}" / "moby" for name in ("runc", "runsc")]
        self.files = [root / f"{CID}_sandbox:{CID}.state" for root in self.roots]
        for root in self.roots:
            root.mkdir(mode=0o700, parents=True)
        self.enterContext(patch.object(host, "RUNSC_ROOTS", self.roots))
        # Simulate root ownership only, retaining the actual file type and permissions.
        original = Path.lstat
        self.uid = 0

        def metadata(path):
            return Mock(st_mode=original(path).st_mode, st_uid=self.uid)

        self.enterContext(patch.object(Path, "lstat", metadata))
        self.enterContext(patch.object(host, "runtime_binary", return_value="/usr/bin/runsc"))
        self.command = self.enterContext(patch.object(host.subprocess, "run"))

    def test_pins_both_commands_to_the_only_matching_docker_state(self):
        for root, marker in zip(self.roots, self.files):
            with self.subTest(root=root):
                marker.touch(mode=0o600)
                self.command.reset_mock()
                self.command.side_effect = [
                    Mock(stdout=json.dumps(dict(id=CID, status="running", pid=42))),
                    Mock(stdout=json.dumps(dict(id=CID, type="stats", data=dict(pids=dict(current=1)))))]
                host.probe(CID, 42)
                self.assertEqual([call.args[0] for call in self.command.call_args_list], [
                    ["/usr/bin/runsc", "--root", root, "state", CID],
                    ["/usr/bin/runsc", "--root", root, "events", "--stats", CID]])
                marker.unlink()

    def test_missing_ambiguous_or_foreign_state_never_invokes_runtime(self):
        (self.roots[0] / f"{CID}_sandbox:{NID}.state").touch()
        with self.assertRaisesRegex(ValueError, "oci_state_missing"):
            host.probe(CID, 42)
        for marker in self.files:
            marker.touch(mode=0o600)
        with self.assertRaisesRegex(ValueError, "oci_state_ambiguous"):
            host.probe(CID, 42)
        self.command.assert_not_called()

    def test_unsafe_state_refused(self):
        marker, other = self.files
        marker.symlink_to(other)
        with self.assertRaisesRegex(ValueError, "oci_state_unsafe"):
            host.probe(CID, 42)
        marker.unlink()
        marker.touch()
        marker.chmod(0o666)
        with self.assertRaisesRegex(ValueError, "oci_state_unsafe"):
            host.probe(CID, 42)
        marker.chmod(0o600)
        self.uid = 1000
        with self.assertRaisesRegex(ValueError, "oci_state_unsafe"):
            host.probe(CID, 42)
        self.command.assert_not_called()

    def test_failure_does_not_retry_in_another_root(self):
        self.files[0].touch(mode=0o600)
        self.command.side_effect = subprocess.CalledProcessError(1, ["private"])
        with self.assertRaisesRegex(ValueError, "runsc_state_exit"):
            host.probe(CID, 42)
        self.command.assert_called_once()

    def test_bad_output_is_distinct_from_a_pid_mismatch(self):
        self.files[0].touch(mode=0o600)
        self.command.return_value.stdout = b"private"
        with self.assertRaisesRegex(host.VerificationError, "runsc_state_json"):
            host.probe(CID, 43)
        self.command.return_value.stdout = json.dumps(dict(id=CID, status="running", pid=42))
        with self.assertRaises(host.PidMismatch):
            host.probe(CID, 43)


class Sentry(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(host, "state_root", return_value=Path("/test")))
        self.state = dict(id=CID, status="running", pid=42)
        self.event = dict(id=CID, type="stats", data=dict(pids=dict(current=1)))

    def probe(self, *outputs):
        with patch.object(host, "runsc", side_effect=outputs or [self.state, self.event]) as call:
            host.probe(CID, 42)
            self.assertEqual(call.call_args_list[0].args, ("state", CID))
            self.assertEqual(call.call_args_list[1].args, ("events", "--stats", CID))

    def test_sentry_rpc_reads_guest_task_count(self):
        self.probe()

    def test_setup_profile_is_required_even_when_docker_and_disk_agree(self):
        setup = Path(host.__file__).with_name("setup-gvisor.sh").read_text()
        profile, = [line for line in setup.splitlines() if line.startswith("runtime_args=(")]
        args = profile.removeprefix("runtime_args=(").removesuffix(")").split()
        self.assertEqual(args, ["--overlay2=none", "--allow-suid=true", "--directfs=false"])

        def verify(flags):
            runtimes = {"runsc": dict(path="/mock/runsc", runtimeArgs=flags)}
            host.ops.check_runtime(dict(DefaultRuntime="runc", Runtimes=runtimes), dict(runtimes=runtimes))

        with patch.object(host.ops.shutil, "which", return_value="/mock/runsc"):
            verify(args)
            for bad in (args[:2], args[:2] + ["--directfs=true"], args + ["--directfs=true"]):
                with self.subTest(flags=bad), self.assertRaises(ValueError):
                    verify(bad)

    def test_wrong_sandbox_pid_or_status(self):
        for change in (dict(id=NID), dict(pid=43), dict(status="stopped"), dict(pid=True)):
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.probe(dict(self.state, **change), self.event)

    def test_fake_guest_markers_and_invalid_events(self):
        for event in ("4.19.0-gvisor", "Starting gVisor...", {}, dict(self.event, id=NID),
                      dict(self.event, type="error"), dict(self.event, data={}),
                      *(dict(self.event, data=dict(pids=dict(current=n))) for n in (0, -1, "1", True))):
            with self.subTest(event=event), self.assertRaises(ValueError):
                self.probe(self.state, event)

    def test_no_runtime_or_timeout(self):
        for error in (FileNotFoundError(), TimeoutError(), ValueError()):
            with self.assertRaises(type(error)):
                self.probe(self.state, error)

    def test_cgroup_and_host_uid(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            proc = root / "42"
            proc.mkdir()
            group = root / ("docker-" + CID + ".scope")
            group.mkdir()
            (proc / "cgroup").write_text("0::/" + group.name + "/sub\n")
            (proc / "status").write_text("Uid:\t65534\t65534\t65534\t65534\nGid:\t65534\t65534\t65534\t65534\n")
            for name in ("uid_map", "gid_map"):
                (proc / name).write_text("     65534      65534          1\n")
            limits = {"cpu.max": "50000 100000", "pids.max": "256", "memory.max": "536870912",
                      "memory.swap.max": "0"}
            for name, value in limits.items():
                (group / name).write_text(value)
            with patch.dict(os.environ, EDUCODE_PROC=temp, EDUCODE_CGROUP=temp):
                host.cgroups(CID, 42)
                for name, value in limits.items():
                    (group / name).write_text("max")
                    with self.subTest(name=name), self.assertRaisesRegex(ValueError, name):
                        host.cgroups(CID, 42)
                    (group / name).write_text(value)
                with self.assertRaises(ValueError):
                    host.cgroups(NID, 42)
                (proc / "status").write_text("Uid:\t0\t0\t0\t0\n")
                with self.assertRaisesRegex(ValueError, "host_uid_zero"):
                    host.cgroups(CID, 42)

    def test_sentry_credentials_must_match_nobody_in_all_fields(self):
        proc = Path(self.enterContext(tempfile.TemporaryDirectory()))
        for name in ("uid_map", "gid_map"):
            (proc / name).write_text("65534 65534 1\n")
        for label in ("Uid", "Gid"):
            for field in range(4):
                for bad in ("0", "1000"):
                    with self.subTest(label=label, field=field, bad=bad):
                        ids = {"Uid": ["65534"] * 4, "Gid": ["65534"] * 4}
                        ids[label][field] = bad
                        (proc / "status").write_text("".join(f"{key}: {' '.join(row)}\n" for key, row in ids.items()))
                        with self.assertRaisesRegex(host.VerificationError, "host_" + label.lower()):
                            host.check_sentry_credentials(proc)

    def test_uid_and_gid_mappings_must_each_be_one_unprivileged_id(self):
        proc = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (proc / "status").write_text("Uid: 65534 65534 65534 65534\nGid: 65534 65534 65534 65534\n")
        valid = "65534 65534 1\n"
        for name in ("uid_map", "gid_map"):
            (proc / name).write_text(valid)
        host.check_sentry_credentials(proc)
        for name in ("uid_map", "gid_map"):
            for mapping in ("", "0 0 4294967295", "65534 0 1", "0 65534 1", "65534 65534 2", valid + "0 0 1"):
                (proc / name).write_text(mapping)
                with self.subTest(name=name, mapping=mapping), self.assertRaisesRegex(host.VerificationError, name):
                    host.check_sentry_credentials(proc)
            (proc / name).unlink()
            with self.assertRaisesRegex(host.VerificationError, name):
                host.check_sentry_credentials(proc)
            (proc / name).write_text(valid)

    def test_writable_init_or_whiteout_refused_including_dangling_link(self):
        with tempfile.TemporaryDirectory() as temp:
            init = Path(temp) / "educode-init"
            host.check_init(init.parent)
            init.write_text("student-controlled")
            with self.assertRaises(ValueError):
                host.check_init(init.parent)
            init.unlink()
            init.symlink_to("missing")
            with self.assertRaises(ValueError):
                host.check_init(init.parent)

    def test_foreign_nested_home_mount_is_refused(self):
        target = Path("/srv/educode/students/7/home")
        with patch.object(host, "mounts", return_value=[target.parent.parent.parent]):
            host.check_mounts(target)
        for mounted in [target, target.parent, target / "folder"]:
            with patch.object(host, "mounts", return_value=[mounted]), self.assertRaises(ValueError):
                host.check_mounts(target)

    def test_only_supported_encrypted_storage(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "slaves").mkdir()
            (root / "dm").mkdir()
            uuid = root / "dm/uuid"
            uuid.write_text("LVM-plain")
            self.assertFalse(host.encrypted(root))
            layer = root / "slaves/dm-1"
            (layer / "dm").mkdir(parents=True)
            (layer / "dm/uuid").write_text("CRYPT-LUKS2-" + "7"*32 + "-disk")
            # A UUID below an unverified stack no longer suffices.
            self.assertFalse(host.encrypted(root))
            from test_storage import Fixture
            with ExitStack() as stack:
                dm = Fixture(stack).dm
                self.assertTrue(host.encrypted(dm))
                (dm / "slaves/plain/slaves").mkdir(parents=True)
                self.assertFalse(host.encrypted(dm))
            (root / "slaves/plain/slaves").mkdir(parents=True)
            self.assertFalse(host.encrypted(root))


class LabDiagnostics(unittest.TestCase):
    def setUp(self):
        self.lab = Mock()
        self.lab.create.return_value = dict(container_id=CID, id="zz-test-mocked")
        self.lab.clean.return_value = True
        self.student = self.enterContext(patch.object(sentry_lab.checks, "student"))
        self.guest = self.enterContext(patch.object(sentry_lab.checks, "guest"))
        self.enterContext(patch.object(host.ops, "Student"))
        self.enterContext(patch.object(host, "check_init"))
        self.inspect = self.enterContext(patch.object(sentry_lab.checks, "inspect"))
        self.inspect.side_effect = [
            dict(Config=dict(Cmd=["/educode-init"]), GraphDriver=dict(Data=dict(UpperDir="/private"))),
            *(dict(Id=CID, HostConfig=dict(Runtime="runsc"), State=dict(StartedAt=t, Pid=42, Running=True))
              for t in ("a", "b"))]
        self.verify = self.enterContext(patch.object(host, "verify"))
        live = dict(sentry=True, container=CID, pid=42)
        stopped = dict(sentry=False, status="exited", container=CID)
        self.verify.side_effect = [live, stopped, live, stopped]
        self.probe = self.enterContext(patch.object(host, "probe", side_effect=host.PidMismatch("runsc_pid_mismatch")))

    def report(self, expected):
        output = StringIO()
        with redirect_stdout(output), redirect_stderr(output):
            self.assertEqual(sentry_lab.execute(self.lab), expected)
        self.lab.clean.assert_called_once()
        for secret in ("private", CID, "zz-test-mocked"):
            self.assertNotIn(secret, output.getvalue())
        return output.getvalue()

    def test_two_cycles_and_cleanup(self):
        report = self.report(0)
        for step in ("PASS 1/2", "PASS 2/2", "PASS t11"):
            self.assertIn(step, report)
        self.assertEqual(self.probe.call_count, 2)
        self.assertEqual(self.guest.call_count, 2)
        self.assertIn("sudo -n", self.guest.call_args.args[1])

    def test_guest_sudo_compatibility_failure_is_fatal(self):
        self.guest.side_effect = AssertionError("private")
        self.assertIn("pas=sudo", self.report(1))
        self.verify.assert_called_once()

    def test_live_failure_reports_host_check_and_preserves_cleanup_error(self):
        def failed(student, reply):
            reply["failure"] = "cgroup"
            raise host.VerificationError("host_uid_zero")

        self.verify.side_effect = failed
        self.lab.clean.return_value = False
        self.probe.side_effect = None
        report = self.report(1)
        self.assertIn("FAIL t11 · 1/2 · pas=live · control=cgroup · motiv=host_uid_zero", report)
        self.probe.assert_called_once_with(CID, 42)
        self.assertIn("sentry=confirmed", report)
        self.guest.assert_not_called()
        self.assertIn("curățare incompletă", report)
        self.assertNotIn("PASS", report)

    def test_sentry_diagnostic_keeps_primary_refusal_and_stops_cycle(self):
        def failed(student, reply):
            reply["failure"] = "cgroup"
            raise host.VerificationError("memory.max")

        self.verify.side_effect = failed
        self.probe.side_effect = host.VerificationError("oci_state_missing")
        report = self.report(1)
        self.assertIn("control=cgroup · motiv=memory.max · sentry=oci_state_missing", report)
        self.assertNotIn("PASS", report)
        self.student.assert_called_once_with("start", "zz-test-mocked")

    def test_unrelated_value_error_does_not_pass_wrong_pid_test(self):
        self.probe.side_effect = [host.PidMismatch("runsc_pid_mismatch"), ValueError("private")]
        report = self.report(1)
        self.assertIn("FAIL t11 · 2/2 · pas=pid", report)
        self.assertNotIn("PASS 2/2", report)

    def test_early_failure_never_discloses_cli_output(self):
        self.lab.create.side_effect = AssertionError("private\n" + CID)
        self.assertIn("pas=create", self.report(1))
        self.student.assert_not_called()

    def test_start_timeout_does_not_print_command(self):
        self.student.side_effect = subprocess.TimeoutExpired(["private"], 1)
        self.assertIn("pas=start · motiv=timeout", self.report(1))
        self.verify.assert_not_called()


class Host(unittest.TestCase):
    def setUp(self):
        self.student = Mock(sid="7", home=Path("/srv/educode/students/7/home"))
        self.student.data = dict(id="7", container=CID, network=NID, instance="a"*32, phase="ready",
            original="free", plan="plus", image="sha256:"+"d"*64, project=100000000, sys_project=20,
            home=2147483648, sys=536870912, home_inodes=500000, sys_inodes=200000)
        self.info = dict(Id=CID, Image=self.student.data["image"], GraphDriver=dict(Data=dict(UpperDir="/test")),
                         State=dict(Status="running", Running=True, Pid=42, StartedAt="time"))
        labels = {"educode.student": "7", "educode.instance": "a"*32, "educode.managed": "true"}
        self.info.update(Name="/edu_7", Config={"Labels": dict(labels, **{"educode.plan": "free"})})
        self.net = dict(Id=NID, Name="educode-user-7", Labels=labels)
        self.mocked = {}
        for module, name, value in [
            (host, "read_docker", (self.info, self.net)), (host, "check_init", None),
            (host, "check_mounts", None), (host, "cgroups", None), (host, "probe", None), (host, "filter_traffic", None),
            (host.ops, "safe_dir", None), (host.ops, "project", 100000000),
            (host.ops, "upper_project", 20), (host.ops, "usage", None)]:
            self.mocked[name] = self.enterContext(patch.object(module, name, return_value=value))
        self.usage = {100000000:dict(limit_bytes=2147483648,limit_inodes=500000),
                      20:dict(limit_bytes=536870912,limit_inodes=200000)}
        self.mocked["usage"].side_effect = self.usage.__getitem__

    def verify(self):
        return host.verify(self.student, {})

    def evidence(self, action):
        with ExitStack() as locks:
            return host.evidence(action, "7", locks, {})

    def simulate(self):
        self.enterContext(patch.dict(os.environ, EDUCODE_LOCK="/test"))
        self.enterContext(patch.object(host, "locked", side_effect=lambda *args, **kwargs: nullcontext()))
        self.enterContext(patch.object(host.ops, "Student", return_value=self.student))
        self.enterContext(patch.object(host, "block"))
        self.encrypted = self.enterContext(patch.object(host, "encrypted", return_value=True))
        self.host_check = self.enterContext(patch.object(host.ops, "host_check"))
        self.enterContext(patch.object(host, "runtime_binary", return_value="/usr/bin/runsc"))
        self.lookup = self.enterContext(patch.object(host.ops, "lookup", return_value=None))
        self.managed = self.enterContext(patch.object(host.ops, "managed", create=True))

    def test_provision_can_only_create_stopped_once(self):
        self.simulate()
        data = self.student.data
        self.student.data = None
        self.info["State"].update(Status="created", Running=False, Pid=0)

        def create(student, verb, plan, limits):
            self.assertEqual((verb, plan), ("create", "free"))
            student.data = data

        self.managed.side_effect = create
        self.assertEqual(self.evidence("prepare")["status"], "created")
        self.evidence("prepare")
        self.managed.assert_called_once()
        self.mocked["probe"].assert_not_called()

    def test_lost_state_never_reprovisions_on_check_or_over_legacy(self):
        self.simulate()
        self.student.data = None
        self.lookup.return_value = {"Id": CID}
        for action in ("prepare", "check"):
            with self.assertRaises(ValueError):
                self.evidence(action)
        self.managed.assert_not_called()

    def test_missing_encryption_and_unavailable_runtime_refuse_provision(self):
        self.simulate()
        self.student.data = None
        self.encrypted.return_value = False
        with self.assertRaises(ValueError):
            self.evidence("prepare")
        self.encrypted.return_value = True
        self.host_check.side_effect = ValueError()
        with self.assertRaises(ValueError):
            self.evidence("prepare")
        self.managed.assert_not_called()

    def test_foreign_labels_do_not_produce_even_partial_proof(self):
        for labels in [self.net["Labels"], self.info["Config"]["Labels"]]:
            for key in ("educode.student", "educode.instance", "educode.managed"):
                with self.subTest(key=key), patch.dict(labels, {key:"other"}), self.assertRaises(ValueError):
                    self.verify()
        self.mocked["probe"].assert_not_called()

    def test_initial_and_current_plan_distinct(self):
        result = self.verify()
        self.assertEqual(result["initialPlan"], "free")
        self.assertEqual(result["container"], CID)
        self.assertTrue(result["verified"] and result["sentry"])
        self.mocked["probe"].assert_called_once_with(CID, 42)

    def test_stopped_preflight_does_not_claim_live_sentry(self):
        self.info["State"].update(Status="created", Running=False, Pid=0)
        self.assertFalse(self.verify()["sentry"])
        self.mocked["probe"].assert_not_called()

    def test_quota_bytes_and_inodes_on_both_projects(self):
        for usage in self.usage.values():
            for field in usage:
                with patch.dict(usage, {field:0}), self.assertRaises(ValueError):
                    self.verify()

    def test_plan_and_project_identity(self):
        for key in ("sys_project","project","home","sys","sys_inodes","home_inodes","phase","network","container"):
            with self.subTest(key=key), patch.dict(self.student.data, {key:0}), self.assertRaises(ValueError):
                self.verify()

    def test_every_external_failure_is_fatal(self):
        for name, mock in self.mocked.items():
            with self.subTest(name=name), patch.object(mock, "side_effect", ValueError("private")), self.assertRaises(ValueError):
                self.verify()

    def test_socket_protocol_rejects_arbitrary_commands_and_lab_ids(self):
        for request in (["start","7"], ["exec","7"], ["check","zz-test-a"], ["prepare","7","pro"],
                        ["delete","../7"], ["check",7], ["check","07"]):
            with self.assertRaises(ValueError):
                host.parse(json.dumps(request).encode()+b"\n")


if __name__ == "__main__":
    unittest.main()
