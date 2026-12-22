"""Task 04 measurements against fixtures only. No containers or lab commands."""
from contextlib import redirect_stdout, redirect_stderr
from io import StringIO
import json
import os
from pathlib import Path
import stat
import sys
import unittest
from unittest.mock import Mock, call, patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
with patch.dict(os.environ, EDUCODE_DATA_ROOT="/srv/educode", EDUCODE_IMAGE="eccc-student-env",
                EDUCODE_HOME="/home/student", EDUCODE_UID="1000", EDUCODE_RUNTIME="runsc",
                EDUCODE_LOOP_FILE="/srv/educode-vault/data.luks"):
    import isolation_lab as runner
    import containment as c
    import guest_profile as guest

ROW = {"id":"zz-test-"+"1"*20, "container_id":"a"*64}
OTHER = {"id":"zz-test-"+"2"*20, "container_id":"b"*64}
CAPS = ("chown,dac_override,fowner,fsetid,kill,setgid,setuid,setpcap,net_bind_service,"
        "net_raw,sys_chroot,mknod,audit_write,setfcap")
DUMP = ("uid: 0\neuid: 0\nno_new_privs: 0\nEffective capabilities: "+CAPS+
        "\nCapability bounding set: "+CAPS)
MOUNTS = "\n".join(f"{i} 0 0:1 / {path} rw - {kind} none rw" for i, (path, kind) in enumerate(
    [("/", "overlay"), ("/home/student","bind"), ("/dev","tmpfs"), ("/proc","proc"), ("/sys","sysfs")]))


class Containment(unittest.TestCase):
    def setUp(self):
        self.log = StringIO()
        self.enterContext(redirect_stdout(self.log))
        self.enterContext(redirect_stderr(self.log))

    def test_guest_expected_and_missing_evidence(self):
        status = "CapEff: a80425fb\nCapBnd: a80425fb\nSeccomp: 2\nNoNewPrivs: 0"
        values = {"/proc/self/status":status, "/proc/self/mountinfo":MOUNTS,
                  guest.CG+"cpu.max":"50000 100000", guest.CG+"pids.max":"256", guest.CG+"memory.max":"536870912",
                  guest.CG+"memory.swap.max":"0"}

        def usage(path):
            home = path == "/home/student"
            return Mock(f_blocks=(65536 if home else 131072), f_frsize=4096, f_files=50000 if home else 200000)

        def data(path):
            if path not in values:
                raise FileNotFoundError
            return values[path]

        system = Mock(getuid=lambda:0, geteuid=lambda:0, statvfs=usage)
        system.uname.return_value = Mock(nodename="synthetic", release="6.1.1-gvisor")
        system.readlink.side_effect = lambda name: name.split("/")[-1]+":[123]"
        devices = ["null","zero","random","urandom","pts"]
        system.listdir.side_effect = lambda path: ["student"] if path == "/home" else devices
        system.stat.return_value.st_mode = stat.S_IFCHR
        with patch.object(guest, "os", system), patch.object(guest, "read", data), \
                patch.object(guest, "absent", side_effect=lambda path: path not in values), \
                patch.object(guest.resource, "getrlimit", return_value=(1024,1024)):
            self.assertEqual(guest.observe("synthetic", OTHER["id"]), dict.fromkeys(c.ITEMS, True))
            # Reproduce the four Kubuntu findings independently of other drift.
            devices.extend(["char", "net", "fuse"])
            del values[guest.CG+"pids.max"]
            original_link = system.readlink.side_effect
            values[guest.CG+"pids/pids.max"] = "max"
            del values[guest.CG+"memory.swap.max"]

            def guest_ns(path):
                if path == "/proc/self/ns/cgroup":
                    raise FileNotFoundError()
                return path.split("/")[-1]+":[123]"

            system.readlink.side_effect = guest_ns
            observed = guest.report("synthetic", OTHER["id"])
            self.assertEqual(sum(observed["results"].values()), 26)
            for key, reason in {"devices": "dev:char,fuse,net", "swap": "missing",
                                "pids": "pids_v1_max", "ns_cgroup": "self_missing"}.items():
                self.assertFalse(observed["results"][key])
                self.assertEqual(observed["reasons"][key], reason)
            with self.assertRaises(ValueError):
                c.render(json.dumps(observed))
            self.assertIn("intrări neaprobate în /dev: char, fuse, net", self.log.getvalue())
            del devices[-3:]
            del values[guest.CG+"pids/pids.max"]
            values[guest.CG+"memory.swap.max"] = "0"
            system.readlink.side_effect = original_link

            values[guest.CG+"memory.max"] = "max"
            values["/proc/self/status"] = status.replace("a80425fb", "ffffffff").replace("Seccomp: 2", "Seccomp: 0")
            for path in ("/run/docker.sock","/home/student/peer","/srv/educode"):
                values[path] = "present"
            devices.append("other")
            system.uname.return_value.release = "6.1-host"
            report = guest.report("wrong", OTHER["id"])
            result = report["results"]
            self.assertEqual(report["reasons"]["devices"], "dev:unknown")
            devices.extend(["char", "net", "fuse"])
            mixed = guest.report("wrong", OTHER["id"])
            self.assertEqual(mixed["reasons"]["devices"], "dev:char,fuse,net,unknown")
            self.assertFalse(mixed["results"]["devices"])
            with self.assertRaises(ValueError):
                c.render(json.dumps(mixed))
            self.assertIn("char, fuse, net, alte intrări necunoscute", self.log.getvalue())
            self.assertNotIn("other", self.log.getvalue())
            del devices[-3:]
            self.assertEqual(report["reasons"]["pids"], "missing")
            self.assertEqual(report["reasons"]["memory"], "mismatch")
            with self.assertRaises(ValueError):
                c.render(json.dumps(report))
            self.assertIn("FAIL pids · 256 procese · intrare absentă", self.log.getvalue())
            self.assertIn("PASS swap", self.log.getvalue())
            devices[-1] = "net"
            for value, expected in (("max","max"), ("300","above"), ("42","below")):
                values[guest.CG+"pids/pids.max"] = value
                detail = guest.report("wrong", OTHER["id"])["reasons"]
                self.assertEqual(detail["pids"], "pids_v1_"+expected)
                self.assertEqual(detail["devices"], "dev:net")
                self.assertIn("v1", c.diagnostic("pids", detail["pids"]))
                self.assertIn("net", c.diagnostic("devices", detail["devices"]))
            devices.remove("null")
            system.readlink.side_effect = FileNotFoundError()
            self.assertEqual(guest.report("wrong", OTHER["id"])["reasons"]["ns_cgroup"], "self_missing")
            system.readlink.side_effect = PermissionError("private")
            self.assertEqual(guest.report("wrong", OTHER["id"])["reasons"]["devices"], "required_missing")
            self.assertEqual(guest.report("wrong", OTHER["id"])["reasons"]["ns_cgroup"], "denied")
            self.assertEqual({name for name, value in result.items() if not value},
                             {"effective","bounding","seccomp","memory","pids","devices","kernel",
                              "hostname","sockets","host_paths","peer"})

    def test_mount_namespaces_and_masks(self):
        for extra in ("/unexpected", "/dev/other", "/sys/other", "/proc/other", "/home/student"):
            self.assertFalse(guest.mount_profile(MOUNTS+f"\n9 0 0:1 / {extra} rw - tmpfs none rw"))
        with patch.object(guest, "os") as system, patch.object(guest, "absent", return_value=False):
            system.readlink.side_effect = ["pid:[2]", "pid:[3]"]
            self.assertFalse(guest.namespace("pid"))
            system.lstat.return_value.st_mode = stat.S_IFDIR
            system.listdir.return_value = ["one"]
            self.assertFalse(guest.masked("/test"))
            system.listdir.return_value = []
            self.assertTrue(guest.masked("/test"))

    def test_only_exact_boolean_reports_are_trusted(self):
        raw = json.dumps(dict.fromkeys(c.ITEMS, True))
        for key, code in (("devices", "dev:private"), ("devices", "dev:net,net"), ("swap", "pids_v1_max")):
            with self.assertRaises(ValueError):
                c.diagnostic(key, code)
        failure = dict.fromkeys(c.ITEMS, True)
        failure["swap"] = False
        invalid = [json.dumps({"results": failure, "reasons": reasons})
                   for reasons in ({"swap": "private"}, {"pids": "missing"}, {}, {"swap": []})]
        for bad in [*invalid, "private", "{}", raw.replace("true", "1", 1), '{"root":true,'+raw[1:],
                    raw.replace("true", "false", 1), raw[:-1]+',"private":true}']:
            self.log.seek(0)
            self.log.truncate()
            with self.assertRaises(ValueError):
                c.render(bad)
            self.assertEqual(len(self.log.getvalue().splitlines()), len(c.ITEMS))
            self.assertIn("FAIL", self.log.getvalue())
            if bad in invalid:
                self.assertNotIn("PASS", self.log.getvalue())
            self.assertNotIn("private", self.log.getvalue())

    def test_bounded_subprocess(self):
        command = [sys.executable, "-IB", "-c"]
        self.assertEqual(c.bounded([*command, "print('ok')"]), "ok")
        for code in ("print('x'*5000)", "raise SystemExit(1)", "import time; time.sleep(2)"):
            with self.assertRaises(ValueError):
                c.bounded([*command, code], timeout=.3)

    def test_verified_synthetic_live_identity_only(self):
        with patch.object(c.checks.storage,"verify"), patch.object(c.host.ops,"Student"), \
                patch.object(c.host,"verify") as verify:
            for row in (dict(ROW,id="7"), dict(ROW,container_id="abc")):
                with self.assertRaises(ValueError):
                    c.verified(row)
            verify.assert_not_called()
            verify.return_value = dict(container=ROW["container_id"], status="running", sentry=True)
            self.assertEqual(c.verified(ROW), ROW["container_id"])
            for change in (dict(sentry=False), dict(container=OTHER["container_id"]), dict(status="exited")):
                with patch.dict(verify.return_value, change), self.assertRaises(ValueError):
                    c.verified(ROW)

    def test_observer_uses_sudo_inside_guest_only(self):
        lab = Mock()
        lab.create.side_effect = [ROW, OTHER]
        with patch.object(c,"verified",side_effect=lambda row: row["container_id"]), \
                patch.object(c.checks,"healthy") as healthy, patch.object(c.os,"uname",return_value=Mock(
                    release="synthetic-host",nodename="host")), patch.object(c.checks,"inspect",return_value={
                    "Config":{"Hostname":ROW["container_id"][:12]}}), \
                patch.object(c,"bounded",return_value=json.dumps(dict.fromkeys(c.ITEMS, True))) as command:
            c.observe(lab)
            healthy.assert_called_once_with(OTHER["container_id"])
            args, = command.call_args.args
            self.assertEqual(args[:10], [*c.checks.DOCKER,"exec",ROW["container_id"],"sudo","-n",
                                         "/usr/bin/python3","-ISB","-c"])
            compile(args[10], "<guest>", "exec")
            self.assertEqual(self.log.getvalue().count("PASS"), len(c.ITEMS))
            lab.create.side_effect = [ROW, OTHER]
            command.return_value = json.dumps(dict.fromkeys(c.ITEMS, False))
            with patch.object(c, "verified", side_effect=lambda row: row["container_id"]) as verify:
                with self.assertRaises(ValueError):
                    c.observe(lab)
                self.assertEqual(verify.call_args_list[-2:], [call(ROW), call(OTHER)])

    def test_nofile_requires_exact_result_and_both_peers(self):
        lab = Mock()
        lab.create.side_effect = [ROW, OTHER]*2
        with patch.object(c,"verified",side_effect=lambda row: row["container_id"]), \
                patch.object(c.checks,"healthy") as healthy, \
                patch.object(c,"bounded",side_effect=["private","EMFILE recovered"]) as command:
            with self.assertRaises(ValueError):
                c.nofile(lab)
            c.nofile(lab)
            self.assertEqual(healthy.call_args_list, [call(ROW["container_id"]),call(OTHER["container_id"])])
            self.assertNotIn("sudo", command.call_args.args[0])
            compile(c.NOFILE, "<guest>", "exec")

    def test_setpriv_profile(self):
        c.check_setpriv(DUMP)
        c.check_setpriv(DUMP.replace("net_raw,", ""))
        for raw in (DUMP+",other", DUMP+"\nuid: 0", DUMP.replace("privs: 0","privs: 1"),
                    DUMP.replace("euid: 0","euid: 1"), DUMP.replace("chown","other",1)):
            with self.assertRaises(ValueError):
                c.check_setpriv(raw)

    def test_audit_version_pins_and_redaction(self):
        reports = [f"private\nOverall exposure level for {name}.service: 5.2 OK"
                   for name in ("docker","containerd","educode-web","educode-manager","educode-verify")]
        lab = Mock()
        with patch.object(c, "verified", return_value=ROW["container_id"]), patch.object(c,"bounded") as cmd:
            cmd.return_value = "other"
            with self.assertRaisesRegex(ValueError,"systemd_version"):
                c.audit(lab)
            lab.create.assert_not_called()
            cmd.side_effect = [c.SYSTEMD,*reports,"other"]
            with self.assertRaisesRegex(ValueError,"util_linux_version"):
                c.audit(lab)
            cmd.side_effect = [c.SYSTEMD,*reports,c.UTIL_LINUX,DUMP]
            c.audit(lab)
            self.assertIn("PASS setpriv", self.log.getvalue())
            self.assertNotIn("private", self.log.getvalue())

    def test_regression_reuses_suite_and_stops_before_t11_after_failure(self):
        def probe(lab):
            lab.checkpoint("pids", "synthetic")
        checks = c.checks
        with patch.object(checks,"TESTS",{"case":probe}), patch.object(checks,"image_stats"), \
                patch.object(checks,"write_report"), patch.object(checks,"guest") as guest_call, \
                patch.object(runner,"responsiveness") as health, patch.object(runner,"vacant") as vacant, \
                patch.object(runner.sentry_lab,"execute",return_value=0) as sentry:
            runner.regression(None)
            self.assertEqual(vacant.call_count, 2)
            guest_call.assert_called_once()
            health.assert_called_once()
            health.side_effect = ValueError()
            with self.assertRaises(ValueError):
                runner.regression(None)
            self.assertEqual(vacant.call_count, 3)
            sentry.assert_called_once()

    def test_all_new_modes_require_gate(self):
        for mode in ("observe","audit","nofile","regression"):
            with patch.object(runner,"gate",side_effect=ValueError), patch.object(c,"bounded") as command, \
                    patch.object(c.checks,"run_suite") as regression, patch.object(c.checks.Lab,"create") as create:
                self.assertEqual(runner.run(mode), 1)
                create.assert_not_called()
                regression.assert_not_called()
                command.assert_not_called()


if __name__ == "__main__":
    unittest.main()
