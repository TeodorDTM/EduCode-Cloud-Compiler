"""Run with python3 -IB infra/verify/test_offline.py. No host configuration."""
import copy
from contextlib import ExitStack, nullcontext, redirect_stdout
import io
import ipaddress
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

INFRA = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("student", INFRA / "student.py")
ops = importlib.util.module_from_spec(spec)
verify_spec = importlib.util.spec_from_file_location("checks", INFRA / "verify" / "checks.py")
checks = importlib.util.module_from_spec(verify_spec)
with patch.dict(os.environ, EDUCODE_DATA_ROOT="/srv/educode", EDUCODE_IMAGE="eccc-student-env",
                EDUCODE_HOME="/home/student", EDUCODE_UID="1000", EDUCODE_RUNTIME="runsc",
                EDUCODE_LOOP_FILE="/srv/educode.xfs"):
    spec.loader.exec_module(ops)
    verify_spec.loader.exec_module(checks)
    sys.path.insert(0, str(INFRA))
    import egress as fw
    import setup_egress as setup


def cli(op, *args):
    return subprocess.run([INFRA / f"student-{op}.sh", *args, "--json"],
                          capture_output=True, text=True, timeout=5)


class ProjectQuotas:
    """Model the two numeric XFS reports and Docker's initial block limit."""
    def __init__(self):
        self.home = dict(bhard=0, used_bytes=4096, used_inodes=3, isoft=0, ihard=0)
        self.system = dict(bhard=512 * checks.MIB, used_bytes=8192, used_inodes=7, isoft=0, ihard=0)
        self.writes = []

    def __call__(self, cmd):
        if cmd.startswith("project -s "):
            return ""
        fields = cmd.split()
        pid = int(fields[-1])
        row = {ops.MIN_HOME: self.home, 7: self.system}[pid]
        if fields[0] == "limit":
            self.writes.append(cmd)
            for setting in fields[2:-1]:
                key, raw = setting.split("=")
                row[key] = int(raw[:-1]) * 1024 if raw.endswith("k") else int(raw)
            return ""
        if "-i" in fields:
            return f"#{pid} {row['used_inodes']} {row['isoft']} {row['ihard']} 00 [------]"
        return f"#{pid} {row['used_bytes'] // 1024} 0 {row['bhard'] // 1024} 00 [------]"


def container_config(home, network):
    return dict(Config=dict(User="student"), NetworkSettings=dict(Networks={network: {}}),
                Mounts=[dict(Type="bind", Source=str(home), Destination=ops.TARGET,
                             RW=True, Propagation="rprivate")],
                GraphDriver=dict(Data=dict(UpperDir=str(ops.ROOT / "docker/overlay2/layer/diff"))),
                HostConfig=dict(Mounts=[dict(Type="bind", Source=str(home), Target=ops.TARGET)],
                                Runtime="runsc", Privileged=False, AutoRemove=False,
                                NetworkMode=network, StorageOpt={"size": "536870912"},
                                CpuQuota=50000, CpuPeriod=100000, Memory=536870912, MemorySwap=536870912,
                                PidsLimit=256, Ulimits=[dict(Name="nofile", Soft=1024, Hard=1024)]))


class Offline(unittest.TestCase):
    def test_upstream_dns_selection(self):
        with tempfile.TemporaryDirectory() as temp:
            host, upstream = Path(temp, "host"), Path(temp, "upstream")
            host.write_text("nameserver 127.0.0.53\noptions edns0\n")
            upstream.write_text("search private.invalid\nnameserver 100.64.0.1\nnameserver 100.64.0.1\n"
                                "nameserver ::1\nnameserver 169.254.1.1\nnameserver 10.1.1.1 # local\n")
            with patch.dict(os.environ, EDUCODE_DNS_SERVERS="auto", EDUCODE_HOST_RESOLV=str(host),
                            EDUCODE_RESOLVED_UPSTREAM=str(upstream)):
                self.assertEqual(ops.dns_servers(), ["100.64.0.1", "10.1.1.1"])
                host.write_text("nameserver 192.168.10.1\n")
                self.assertEqual(ops.dns_servers(), ["192.168.10.1"])
                host.write_text("nameserver 127.0.0.1\n")
                self.assertEqual(ops.dns_servers(), [])
                os.environ["EDUCODE_DNS_SERVERS"] = "10.0.1.1 10.0.1.2"
                self.assertEqual(ops.dns_servers(), ["10.0.1.1", "10.0.1.2"])
                for bad in ["127.0.0.11", "169.254.169.254", "0.0.0.0", "224.1.2.3", "::1",
                            "10.0.0.1 --extra", "192.168.0.1 192.168.0.1", "10.0.0.1;echo"]:
                    os.environ["EDUCODE_DNS_SERVERS"] = bad
                    with self.assertRaises(ValueError):
                        ops.dns_servers()

    def test_guest_dns_replaces_only_docker_or_unchanged_managed_file(self):
        with tempfile.TemporaryDirectory() as temp:
            target = Path(temp, "resolv.conf")
            def edit(*ips):
                return subprocess.run([sys.executable, "-ISB", "-c", ops.GUEST_DNS, target, *ips],
                                      timeout=5, capture_output=True).returncode
            target.write_text("# Docker\nnameserver 127.0.0.11\noptions ndots:0\n")
            inode = target.stat().st_ino
            self.assertEqual(edit("192.168.1.1", "10.1.2.3"), 0)
            content = target.read_text()
            self.assertIn("nameserver 192.168.1.1\nnameserver 10.1.2.3\n", content)
            self.assertIn("options ndots:0", content)
            self.assertNotIn("127.0.0.11", content)
            self.assertEqual(edit("192.168.1.1", "10.1.2.3"), 0)
            self.assertEqual(target.read_text(), content)
            self.assertEqual(edit("10.2.2.2"), 0)
            self.assertNotIn("10.1.2.3", target.read_text())
            self.assertIn("nameserver 10.2.2.2", target.read_text())
            self.assertEqual(target.stat().st_ino, inode)
            for custom in [content + "search changed.invalid\n", "nameserver 10.1.1.1\n",
                           "nameserver 127.0.0.11\nnameserver 10.1.1.1\n", "# " * 5000]:
                target.write_text(custom)
                self.assertEqual(edit("10.2.2.2"), 10)
                self.assertEqual(target.read_text(), custom)
            other = Path(temp, "other")
            target.rename(other)
            target.symlink_to(other)
            self.assertNotEqual(edit("10.2.2.2"), 0)

    def test_dns_hook_is_scoped_and_output_is_discarded(self):
        with patch.object(ops.subprocess, "run") as run:
            self.assertEqual(ops.configure_dns("cid", []), "unavailable")
            run.assert_not_called()
            run.return_value.returncode = 0
            self.assertEqual(ops.configure_dns("cid", ["10.1.1.1"]), "configured")
            argv, = run.call_args.args
            self.assertEqual(argv[:9], ["docker", "--context", "default", "exec", "--workdir", "/",
                                        "cid", "sudo", "-n"])
            self.assertEqual(argv[-2:], ["/etc/resolv.conf", "10.1.1.1"])
            for stream in ("stdin", "stdout", "stderr"):
                self.assertEqual(run.call_args.kwargs[stream], subprocess.DEVNULL)
            run.side_effect = subprocess.TimeoutExpired("exec", 10)
            self.assertEqual(ops.configure_dns("cid", ["10.1.1.1"]), "error")

    def test_compat_still_requires_both_dns_and_online_install(self):
        row = dict(container_id="id", dns="configured")
        for failure in ("getent", "apt-get"):
            lab = checks.Lab()
            def result(_cid, script, *_args):
                return subprocess.CompletedProcess([], int(failure in script), "", "guest text")
            with patch.object(lab, "create", return_value=row), patch.object(checks, "guest", side_effect=result), \
                    patch.object(checks, "command", return_value=subprocess.CompletedProcess([], 0)):
                with self.assertRaises(AssertionError):
                    lab.compat()
            text = "\n".join(lab.notes)
            self.assertIn("| DNS Ubuntu | " + ("FAIL" if failure == "getent" else "PASS"), text)
            self.assertIn("| apt install | " + ("FAIL" if failure == "apt-get" else "PASS"), text)
            self.assertNotIn("guest text", text)

    @unittest.skipUnless(shutil.which("dpkg-deb") and shutil.which("apt-get"), "APT indisponibil")
    def test_persistence_fixture_is_a_local_installable_package(self):
        with tempfile.TemporaryDirectory() as temp:
            def local(*args):
                return subprocess.run(args, cwd=temp, capture_output=True, text=True,
                                      check=True, timeout=15, env={"PATH": os.environ["PATH"], "LC_ALL": "C"})
            local("bash", "-euc", checks.BUILD_PACKAGE)
            self.assertEqual(local("dpkg-deb", "-f", "probe.deb", "Package").stdout.strip(),
                             "educode-persistence")
            local("dpkg-deb", "-x", "probe.deb", "contents")
            marker = Path(temp, "contents/usr/share/educode-persistence/marker")
            self.assertEqual(marker.read_text(), "installed\n")
            simulation = local("apt-get", "-s", "install", "--no-install-recommends", "./probe.deb")
            self.assertIn("Inst educode-persistence ", simulation.stdout)
            for script in (checks.INSTALL_PACKAGE, checks.CHECK_PACKAGE):
                local("bash", "-n", "-c", script)

    def test_gvisor_needs_both_runtime_and_guest_kernel(self):
        lab = checks.Lab()
        container = {"HostConfig": {"Runtime": "runsc"}, "State": {"Running": True}}
        with patch.object(lab, "create", return_value={"container_id": "id"}), \
                patch.object(checks, "inspect", return_value=container), \
                patch.object(checks, "guest") as guest:
            for release in ("4.19.0-gvisor", "5.15.0-gvisor"):
                guest.return_value.stdout = release + "\n"
                lab.gvisor()
                guest.assert_called_with("id", "uname -r", label="Versiune kernel invitat")
            for release in ("6.8.0-generic", "4.19.0-gvisor\n## PASS", "", "foo-gvisor"):
                guest.return_value.stdout = release
                with self.assertRaises(AssertionError):
                    lab.gvisor()
            guest.return_value.stdout = "4.19.0-gvisor"
            for runtime, running in [("runc", True), ("runsc", False)]:
                container["HostConfig"]["Runtime"] = runtime
                container["State"]["Running"] = running
                with self.assertRaises(AssertionError):
                    lab.gvisor()

    def test_loop_identity_before_direct_io(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            backing = root / "educode.xfs"
            backing.touch()
            for name, response in [("findmnt", "/dev/loop42"), ("losetup", str(backing))]:
                stub = root / name
                stub.write_text(f"#!/bin/sh\necho '{response}'\n")
                stub.chmod(0o700)
            env = {"PATH": f"{root}:{os.environ['PATH']}"}
            args = [INFRA / "loop-io.sh", "--dry-run", root, backing]
            subprocess.run(args, env=env, check=True, capture_output=True, timeout=5)
            other = root / "unrelated.xfs"
            other.touch()
            p = subprocess.run([*args[:-1], other], env=env, capture_output=True, timeout=5)
            self.assertNotEqual(p.returncode, 0)
            self.assertIn("nu corespunde", p.stderr.decode())

    @unittest.skipUnless(importlib.util.find_spec("pip"), "pip indisponibil pe gazda de test")
    def test_global_pip_configuration(self):
        with tempfile.TemporaryDirectory() as temp:
            config = Path(temp) / "pip" / "pip.conf"
            config.parent.mkdir()
            config.write_text("[global]\nbreak-system-packages = true\n")
            env = {"HOME": temp, "XDG_CONFIG_DIRS": temp, "PATH": os.environ["PATH"]}
            subprocess.run(["bash", "-euc", "set -o pipefail; " + checks.PIP_PROBE],
                           env=env, timeout=10, capture_output=True, check=True)

    def test_pid_evidence(self):
        for err, events, kills, success in [
                ("110 EAGAIN", 1, 0, True), ("110 ENOMEM", 1, 0, True),
                ("110 ENOMEM", 0, 0, False), ("110 ENOMEM", 1, 1, False),
                ("270 NONE", 1, 0, False), ("256 EAGAIN", 1, 0, False),
                ("untrusted", 1, 0, False)]:
            p = subprocess.CompletedProcess([], 0, err, "")
            self.assertEqual(checks.pid_result(p, events, kills)[0], success)

    def test_quota_probe_is_bounded(self):
        with tempfile.TemporaryDirectory() as temp:
            file = Path(temp) / "fill"
            p = subprocess.run([sys.executable, "-IB", "-c", checks.FILL, file, "1"],
                               timeout=10, capture_output=True)
            self.assertEqual(p.returncode, 1)
            self.assertEqual(file.stat().st_size, 5 * checks.MIB)

    def test_quota_error_needs_live_container_and_xfs_confirmation(self):
        limit = 16 * checks.MIB
        row = dict(id="demo", container_id="abc", home=dict(limit_bytes=limit))
        state = {"Running": True, "OOMKilled": False, "ExitCode": 0}
        with patch.object(checks, "room"), patch.object(checks, "command") as command, \
                patch.object(checks, "inspect", return_value={"State": state}), \
                patch.object(checks, "student") as usage:
            usage.return_value = {"home": {"used_bytes": limit}}
            command.return_value = subprocess.CompletedProcess([], 0, "EDQUOT", "")
            self.assertIn("EDQUOT", checks.fill(row, "home"))
            usage.return_value = {"home": {"used_bytes": 0}}
            with self.assertRaises(AssertionError):
                checks.fill(row, "home")
            state.update(Running=False, OOMKilled=True, ExitCode=137)
            command.return_value = subprocess.CompletedProcess([], 128, "", "private guest data")
            with self.assertRaisesRegex(AssertionError, "OOM=True.*128") as caught:
                checks.fill(row, "home")
            self.assertNotIn("private guest data", str(caught.exception))

    def test_diagnostics_do_not_repeat_guest_output(self):
        p = subprocess.CompletedProcess([], 1, "", "sudo: effective uid is not 0, secret\n## PASS")
        self.assertIn("sudo", checks.diagnostic(p))
        self.assertNotIn("secret", checks.diagnostic(p))
        self.assertNotIn("PASS", checks.diagnostic(p))

    def test_runtime_requires_active_guest_sudo_and_persistence(self):
        args = ["--overlay2=none", "--allow-suid=true", "--directfs=false"]
        runtime = {"path": "/usr/bin/runsc", "runtimeArgs": args}
        config = {"runtimes": {"runsc": runtime}}
        info = {"DefaultRuntime": "runc", "Runtimes": {"runsc": runtime}}
        with patch.object(ops.shutil, "which", return_value="/usr/bin/runsc"):
            ops.check_runtime(info, config)
            for value in ([], args[:1], args[:2], args[1:], args[::2], args[:2] + ["--directfs=true"], args + ["--debug"]):
                drift = {"runsc": {**runtime, "runtimeArgs": value}}
                with self.assertRaises(ValueError):
                    ops.check_runtime({**info, "Runtimes": drift}, config)
                with self.assertRaises(ValueError):
                    ops.check_runtime(info, {"runtimes": drift})
            with self.assertRaises(ValueError):
                ops.check_runtime({**info, "DefaultRuntime": "runsc"}, config)
            with self.assertRaises(ValueError):
                ops.check_runtime({**info, "Runtimes": {"runsc": {"path": runtime["path"]}}}, config)

    def test_strict_inputs_before_access(self):
        for op, args in [("delete", ["a"]), ("delete", ["../../etc", "--yes"]),
                         ("usage", ["a", "b"]), ("start", ["A"]), ("stop", ["a\n"]),
                         ("create", ["a", "vip"]), ("set-plan", ["a", "-p"]),
                         ("start", ["a" * 33]), ("usage", ["--unknown"])]:
            p = cli(op, *args, "--dry-run")
            self.assertNotEqual(p.returncode, 0)
            self.assertIn("error", json.loads(p.stdout))

    def test_dry_runs(self):
        for op, args in [("create", ["a-1", "free"]), ("set-plan", ["a-1", "pro"]),
                         ("start", ["1"]), ("stop", ["s_1"]), ("usage", []),
                         ("usage", ["a" * 32]), ("delete", ["a", "--yes"])]:
            p = cli(op, "--dry-run", *args)
            self.assertEqual(p.returncode, 0)
            self.assertTrue(json.loads(p.stdout)["dry_run"])

    def test_storage_options(self):
        for args in [["--dev", "--device", "/dev/example"], ["--prod"],
                     ["--prod", "--device", "/dev/example", "--format-empty-device", "/dev/wrong"],
                     ["--apply", "--dry-run"]]:
            p = subprocess.run([INFRA / "setup-storage.sh", *args, "--dry-run"], capture_output=True)
            self.assertNotEqual(p.returncode, 0)

    def test_quota_units(self):
        rows = ops.parse_report("#102     4 0 262144   00 [------]\n103 0 0 512 00 [------]")
        self.assertEqual(rows[102]["used_bytes"], 4096)
        self.assertEqual(rows[102]["limit_bytes"], 256 * 1024**2)
        self.assertEqual(rows[103]["limit_bytes"], 524288)
        for text in ("bad data", "#1 0 0 0\n#1 0 0 0"):
            with self.assertRaises(ValueError):
                ops.parse_report(text)

    def test_inode_plan_syntax_bounds_and_order(self):
        sizes = ops.plans()
        self.assertEqual([sizes[p].home_inodes for p in ("free", "plus", "pro")], [50000, 500000, 2000000])
        self.assertEqual({s.sys_inodes for s in sizes.values()}, {200000})
        config = "free 1M 1G 1 999999999\nplus 2M 1G 2 999999999\npro 3M 1G 3 999999999\n"
        with patch.object(Path, "read_text", return_value=config) as read:
            self.assertEqual(ops.plans()["free"].home_inodes, 1)
            for value in ("", "0", "01", "-1", "+1", "2k", "2.0", "1_000", "1000000000", "1 5"):
                read.return_value = config.replace("3M 1G 3", f"3M 1G {value}")
                with self.subTest(value=value), self.assertRaises(ValueError):
                    ops.plans()
            for bad in ("1 999999999", "4 999999999", "2 500", "2 0", "2"):
                read.return_value = config.replace("2M 1G 2 999999999", "2M 1G " + bad)
                with self.subTest(row=bad), self.assertRaises(ValueError):
                    ops.plans()

    def test_numeric_inode_report_must_match_requested_project(self):
        row = ops.parse_report("#7 12 50 50 00 [------]", inodes=True)[7]
        self.assertEqual(row, dict(project_id=7, used_inodes=12, soft_inodes=50, limit_inodes=50))
        for bad in ("", "7 1 50", "7 -1 50 50", "7 1 0k 50", "7 1 50 50K", "##7 1 50 50",
                    "8 1 50 50", "7 1 50 50\n8 1 50 50", "7 1 50 50\n#7 1 50 50"):
            with self.subTest(row=bad), patch.object(ops, "quota", side_effect=["7 4 0 512", bad]), \
                    self.assertRaises(ValueError):
                ops.usage(7)

    def test_inode_only_project_is_reserved(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(ops, "STUDENTS", Path(temp)), \
                patch.object(ops, "quota", side_effect=["#7 4 0 512", "#100000000 0 40 40"]):
            self.assertEqual(ops.allocate(), ops.MIN_HOME + 1)

    def test_project_collision(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(ops, "STUDENTS", Path(temp)), \
                patch.object(ops, "quota", return_value="#100000000 4 0 0 00 [-]"):
            self.assertEqual(ops.allocate(), 100000001)
            self.assertEqual(ops.allocate(), 100000002)

    def test_symlink_refused(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(ops, "STUDENTS", Path(temp)):
            (Path(temp) / "demo").symlink_to(temp)
            with self.assertRaises(ValueError):
                ops.Student("demo")

    def test_policy_and_drift(self):
        home = ops.STUDENTS / "demo" / "home"
        c = container_config(home, "bridge-demo")
        with patch.object(ops, "safe_dir"), patch.object(ops, "project", return_value=7) as proj:
            self.assertEqual(ops.check_policy(c, "bridge-demo", home, 536870912), 7)
            for key, value in [("Privileged", True), ("Runtime", "runc"), ("AutoRemove", True),
                               ("PidsLimit", 0), ("CpuQuota", 0), ("Memory", 0), ("Binds", ["/tmp"]),
                               ("IpcMode", "host"), ("StorageOpt", {}), ("NetworkMode", "other")]:
                altered = copy.deepcopy(c)
                altered["HostConfig"][key] = value
                with self.assertRaises(ValueError):
                    ops.check_policy(altered, "bridge-demo", home, 536870912)
            proj.return_value = ops.MIN_HOME
            with self.assertRaises(ValueError):
                ops.check_policy(c, "bridge-demo", home, 536870912)

    def test_lifecycle_and_retry(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(ops, "STUDENTS", Path(temp)), \
                patch.object(ops, "safe_dir"), patch.object(ops.os, "chown"), \
                patch.object(ops, "allocate", return_value=ops.MIN_HOME), \
                patch.object(ops, "project", return_value=ops.MIN_HOME), \
                patch.object(ops, "check_policy", return_value=7), patch.object(ops, "upper_project", return_value=7):
            objects, events, quota = {}, [], ProjectQuotas()
            sizes = ops.plans()
            def docker(*args):
                events.append(args[0])
                if args[:2] == ("image", "inspect"):
                    return '[{"Id":"test","Config":{"User":"student"}}]'
                if args[:2] == ("network", "create"):
                    objects["network"] = dict(Driver="bridge", Id="n", Labels=a.labels, Internal=False,
                                               Options={ops.ICC: "false"}, Containers={})
                    return "n"
                if args[0] == "create":
                    self.assertIn("--runtime=runsc", args)
                    self.assertIn(f"size={sizes['free'][1]}", args)
                    self.assertEqual(args.count("--mount"), 1)
                    self.assertNotIn("--rm", args)
                    objects["container"] = dict(Image="test", Id="c", State={"Status": "created", "Running": False},
                                                 Config={"Labels": {**a.labels, "educode.plan": "free"}})
                    return "c"
                if args[0] in ("start", "stop"):
                    running = args[0] == "start"
                    objects["container"]["State"] = dict(Status="running" if running else "exited", Running=running)
                elif args[0] == "rm":
                    del objects["container"]
                elif args[:2] == ("network", "rm"):
                    del objects["network"]
                else:
                    self.fail("Unexpected Docker operation")
            with patch.object(ops, "docker", side_effect=docker), patch.object(ops, "quota", side_effect=quota), \
                    patch.object(ops, "lookup", side_effect=lambda kind, _: objects.get(kind)), \
                    patch.object(ops, "dns_servers", return_value=["10.1.1.1"]), \
                    patch.object(ops, "configure_dns", return_value="configured") as dns, \
                    patch.object(ops, "run", return_value=""):
                a = ops.Student("demo")
                for _ in range(2):
                    self.assertEqual(a.create("free", sizes["free"])["status"], "created")
                self.assertEqual(events.count("create"), 1)
                self.assertEqual(len(quota.writes), 2)
                self.assertIn("bhard=262144k isoft=50000 ihard=50000", quota.writes[0])
                self.assertIn("bhard=524288k isoft=200000 ihard=200000", quota.writes[1])
                dns.assert_not_called()
                self.assertEqual(a.operate("start", None, None)["dns"], "configured")
                self.assertEqual(a.operate("start", None, None)["status"], "running")
                dns.assert_called_once_with("c", ["10.1.1.1"])
                with patch.object(a, "set_quota", side_effect=ValueError("interrupted")):
                    with self.assertRaises(ValueError):
                        a.change("plus", sizes["plus"])
                a = ops.Student("demo")
                current = a.change("plus", sizes["plus"])
                self.assertEqual(current["status"], "running")
                self.assertEqual(current["plan"], "plus")
                self.assertEqual(current["home"]["limit_bytes"], sizes["plus"][0])
                self.assertEqual(current["home"]["limit_inodes"], sizes["plus"].home_inodes)
                self.assertEqual(current["sys"]["limit_inodes"], sizes["free"].sys_inodes)
                self.assertEqual(len(quota.writes), 3)
                self.assertEqual(events.count("start"), 1)
                self.assertNotIn("stop", events)
                objects["container"]["Config"]["Labels"]["educode.student"] = "other"
                with self.assertRaises(ValueError):
                    a.delete()
                self.assertNotIn("rm", events)
                objects["container"]["Config"]["Labels"]["educode.student"] = "demo"
                a.delete()
                ops.Student("demo").delete()
                self.assertFalse(objects)
                self.assertFalse(a.base.exists())
                for row in (quota.home, quota.system):
                    self.assertEqual((row["isoft"], row["ihard"]), (0, 0))


class InodeProbe(unittest.TestCase):
    def test_isolated_small_plan_and_bounded_guest_script(self):
        source = (INFRA / "plans.conf").read_bytes()
        with tempfile.TemporaryDirectory() as temp:
            fixture = Path(temp)
            checks.inode_fixture(fixture)
            for action, plan, count in (("create", "free", 128), ("set-plan", "plus", 512)):
                row = checks.student(action, "zz-test-demo", plan, "--dry-run", infra=fixture)
                self.assertEqual((row["home_inodes"], row["sys_inodes"]), (count, 256))
                self.assertEqual(row["home_bytes"], ops.plans()[plan].home_bytes)
            p = subprocess.run([sys.executable, "-ISB", "-c", checks.FILL_INODES, fixture / "probe"],
                               timeout=10, capture_output=True)
            self.assertEqual(p.returncode, 1)
            self.assertEqual([f.stat().st_size for f in fixture.glob("probe-*")], [1] * 264)
        self.assertEqual((INFRA / "plans.conf").read_bytes(), source)

    def test_refusal_needs_xfs_inode_evidence_and_live_container(self):
        row = dict(id="zz-test-demo", container_id="cid", home=dict(project_id=99, used_inodes=3, limit_inodes=128))
        current = dict(row["home"], used_inodes=127, used_bytes=4096, limit_bytes=256 * checks.MIB)
        state = dict(Running=True, OOMKilled=False)
        p = subprocess.CompletedProcess([], 0, "EDQUOT", "guest text")
        with patch.object(checks, "command", return_value=p), \
                patch.object(checks, "inspect", return_value=dict(State=state)), \
                patch.object(checks, "student", return_value=dict(container_id="cid", home=current)):
            for reason in ("ENOSPC", "EDQUOT"):
                p.stdout = reason
                self.assertIn(reason, checks.fill_inodes(row, "home")[1])
            for drift in (dict(used_inodes=4), dict(used_inodes=129), dict(project_id=98),
                          dict(limit_inodes=129), dict(used_bytes=current["limit_bytes"])):
                with patch.dict(current, drift), self.assertRaises(AssertionError):
                    checks.fill_inodes(row, "home")
            for drift in (dict(Running=False), dict(OOMKilled=True)):
                with patch.dict(state, drift), self.assertRaises(AssertionError):
                    checks.fill_inodes(row, "home")
            p.stdout = "EDQUOT\n## guest text"
            with self.assertRaises(AssertionError) as caught:
                checks.fill_inodes(row, "home")
            self.assertNotIn("guest text", str(caught.exception))

    def test_t09_registration_and_cleanup_after_failure(self):
        name = "t09-inode-quota"
        for script in (name, "run-all"):
            out = subprocess.check_output([INFRA / "verify" / f"{script}.sh", "--dry-run"], text=True, timeout=5)
            self.assertEqual(out.count(name), 1)
        deleted = []
        def student(action, sid, *args, **kwargs):
            if action == "delete":
                deleted.append((sid, args))
                return {}
            return dict(id=sid, container_id=sid, status="created" if action == "create" else "running",
                        home=dict(project_id=sid + "h"), sys=dict(project_id=sid + "s"))
        with tempfile.TemporaryDirectory() as temp, patch.object(checks, "ROOT", Path(temp)), \
                patch.object(checks, "room"), patch.object(checks, "student", side_effect=student), \
                patch.object(checks, "inspect", return_value=dict(State=dict(StartedAt="before"))), \
                patch.object(checks, "fill_inodes", side_effect=AssertionError("stop")):
            lab = checks.Lab()
            try:
                with self.assertRaisesRegex(AssertionError, "stop"):
                    checks.TESTS[name](lab)
            finally:
                self.assertTrue(lab.clean())
            self.assertEqual(len(lab.ids), 2)
            self.assertTrue(all(sid.startswith("zz-test-") for sid in lab.ids))
            self.assertEqual(deleted, [(sid, ("--yes",)) for sid in reversed(lab.ids)])


class InodeQuotas(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        enter = stack.enter_context
        root = Path(enter(tempfile.TemporaryDirectory()))
        enter(patch.object(ops, "STUDENTS", root))
        enter(patch.object(ops, "safe_dir"))
        enter(patch.object(ops.Student, "bridge"))
        self.docker = enter(patch.object(ops, "docker"))
        self.quota = ProjectQuotas()
        enter(patch.object(ops, "quota", side_effect=self.quota))
        self.free, self.plus = ops.plans()["free"], ops.plans()["plus"]
        self.quota.home.update(bhard=self.plus.home_bytes, isoft=self.plus.home_inodes, ihard=self.plus.home_inodes)
        self.quota.system.update(isoft=self.plus.sys_inodes, ihard=self.plus.sys_inodes)
        a = self.student = ops.Student("demo")
        a.home.mkdir(parents=True)
        a.data = {}
        a.save(id=a.sid, plan="plus", original="plus", phase="ready", project=ops.MIN_HOME, sys_project=7,
               home=self.plus.home_bytes, sys=self.plus.sys_bytes, home_inodes=self.plus.home_inodes,
               sys_inodes=self.plus.sys_inodes, image="img", instance="instance", container="cid")
        self.container = container_config(a.home, a.network)
        self.container.update(Image="img", Id="cid", State=dict(Status="created", Running=False))
        self.container["Config"]["Labels"] = {**a.labels, "educode.plan": "plus"}
        enter(patch.object(ops, "lookup", return_value=self.container))
        self.upper = 7
        enter(patch.object(ops, "project", side_effect=lambda path: ops.MIN_HOME if path == a.home else self.upper))

    def test_usage_list_and_object_include_measured_counts(self):
        with patch.dict(os.environ, EDUCODE_LOCK=str(ops.STUDENTS / ".lock")), \
                patch.object(ops.os, "geteuid", return_value=0), patch.object(ops.os, "umask"), \
                patch("storage.encrypted", return_value=True), patch.object(ops, "host_check"):
            single = json.loads(json.dumps(ops.main("usage", ["demo", "--json"])))
            all_rows = json.loads(json.dumps(ops.main("usage", ["--json"])))
        self.assertEqual(all_rows, [single])
        self.assertEqual(single, dict(id="demo", container_id="cid", status="created", plan="plus",
                                     initial_plan="plus", home=dict(project_id=ops.MIN_HOME, used_bytes=4096,
                                         limit_bytes=self.plus.home_bytes, used_inodes=3, limit_inodes=500000),
                                     sys=dict(project_id=7, used_bytes=8192, limit_bytes=self.plus.sys_bytes,
                                              used_inodes=7, limit_inodes=200000)))

    def refused_start(self):
        with self.assertRaises(ValueError):
            self.student.operate("start", None, None)
        self.docker.assert_not_called()
        self.assertFalse(self.quota.writes)

    def test_start_rejects_missing_or_drifting_limits_on_either_project(self):
        for row in (self.quota.home, self.quota.system):
            for drift in (dict(isoft=0), dict(ihard=0), dict(isoft=0, ihard=0), dict(isoft=5),
                          dict(ihard=5), dict(isoft=5, ihard=5), dict(bhard=0), dict(bhard=1024)):
                with self.subTest(drift=drift), patch.dict(row, drift):
                    self.refused_start()
        for key in ("home_inodes", "sys_inodes", "sys_project"):
            with patch.dict(self.student.data):
                del self.student.data[key]
                self.refused_start()

    def test_start_rejects_overlapping_or_reassigned_upper_project(self):
        for self.upper in (ops.MIN_HOME, ops.MIN_HOME + 1, 0, 8):
            self.refused_start()

    def test_no_sys_write_to_another_students_project(self):
        other = ops.STUDENTS / "other"
        other.mkdir()
        ops.atomic(other / "state.json", dict(id="other", project=ops.MIN_HOME + 1, sys_project=7))
        with self.assertRaisesRegex(ValueError, "altui elev"):
            self.student.init_system_quota()
        self.assertFalse(self.quota.writes)

    def test_lowering_either_limit_below_usage_or_changing_sys_is_refused(self):
        for used in (dict(used_inodes=self.free.home_inodes + 1), dict(used_bytes=self.free.home_bytes + 1024)):
            with patch.dict(self.quota.home, used), self.assertRaisesRegex(ValueError, "Consumul"):
                self.student.change("free", self.free)
        for changed in (self.free._replace(sys_inodes=100), self.free._replace(sys_bytes=checks.MIB)):
            with self.assertRaisesRegex(ValueError, "sys"):
                self.student.change("free", changed)
        self.assertEqual(ops.Student("demo").data["phase"], "ready")
        self.assertFalse(self.quota.writes)

    def test_retry_rechecks_usage_and_pending_inode_target(self):
        with patch.object(self.student, "set_quota", side_effect=OSError), self.assertRaises(OSError):
            self.student.change("free", self.free)
        a = ops.Student("demo")
        self.assertEqual(a.data["pending_inodes"], self.free.home_inodes)
        with self.assertRaisesRegex(ValueError, "Reia"):
            a.change("free", self.free._replace(home_inodes=self.free.home_inodes + 1))
        self.quota.home["used_inodes"] = self.free.home_inodes + 1
        with self.assertRaisesRegex(ValueError, "Consumul"):
            a.change("free", self.free)
        self.assertFalse(self.quota.writes)
        self.quota.home["used_inodes"] -= 1
        self.assertEqual(a.change("free", self.free)["home"]["limit_inodes"], self.free.home_inodes)

    def test_retry_after_xfs_write_before_final_state(self):
        atomic = ops.atomic
        def interrupt(path, data):
            if data["phase"] == "ready":
                raise OSError
            atomic(path, data)
        with patch.object(ops, "atomic", side_effect=interrupt), self.assertRaises(OSError):
            self.student.change("free", self.free)
        a = ops.Student("demo")
        self.assertEqual(a.data["phase"], "changing")
        with self.assertRaisesRegex(ValueError, "incompletă"):
            a.operate("start", None, None)
        self.assertEqual(a.change("free", self.free)["plan"], "free")
        self.assertEqual(ops.Student("demo").data["home_inodes"], self.free.home_inodes)
        self.assertEqual(len(self.quota.writes), 1)


def fake_policy():
    return dict(token="a" * 32, dns=["9.9.9.9"], networks=["b" * 64],
                sources=fw.sources((INFRA / "egress.conf").read_text()))


def fake_table(policy):
    return [{"metainfo": {"version": "test"}},
            {"chain": {"name": "owner_" + policy["token"]}},
            {"set": {"name": "students", "elem": list(map(fw.bridge_name, policy["networks"]))}},
            {"set": {"name": "resolvers", "elem": [{"elem": {"val": policy["dns"][0], "expires": 500}}]}},
            {"chain": {"name": fw.PEER_CHAIN, "hook": "prerouting", "prio": fw.PEER_PRIORITY}},
            {"rule": {"chain": fw.PEER_CHAIN, "expr": [{"counter": {"packets": 0}}, {"drop": None}]}},
            {"rule": {"chain": "student_out", "handle": 1, "expr": [{"counter": {"packets": 1}}, {"drop": None}]}}]


class EgressPolicy(unittest.TestCase):
    def test_exact_names_only(self):
        valid = "apt archive.ubuntu.com\npip pypi.org # test\n"
        self.assertEqual(fw.sources(valid), dict(apt=["archive.ubuntu.com"], pip=["pypi.org"]))
        for bad in ["", "apt only.example", valid * 2, valid + "ftp bad.example",
                    valid + "pip archive.ubuntu.com", valid + "apt " + "a" * 64 + ".example"]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                fw.sources(bad)
        for host in ["*.example", "http://host.example", "1.1.1.1", "x.example:443", "@other.site",
                     "a.b\nflush ruleset", "-x.local", "a..b", "host.", "x.example;"]:
            with self.subTest(host=host), self.assertRaises(ValueError):
                fw.sources(valid.replace("pypi.org", host))

    def test_dns_never_opens_lan_or_metadata(self):
        for dns in [[], ["8.8.8.8"] * 2, ["10.0.0.1"], ["172.30.0.1"], ["192.168.10.1"],
                    ["127.0.0.11"], ["169.254.169.254"], ["100.100.100.200"], ["::1"], ["224.1.1.1"],
                    ["9.9.9.9;accept"]]:
            with self.subTest(dns=dns), self.assertRaises(ValueError):
                fw.rules(dict(fake_policy(), dns=dns))
        with patch.object(fw, "directly_connected", return_value=[ipaddress.IPv4Network("9.9.9.0/24")]), \
                patch.object(fw, "answers") as answers, self.assertRaises(ValueError):
            fw.refresh_batch(fake_policy())
        answers.assert_not_called()

    def test_nft_scope_and_order(self):
        text = fw.rules(fake_policy())
        self.assertIn('"br-bbbbbbbbbbbb"', text)
        self.assertEqual(text.count("policy accept;"), 4)
        for hook in ("prerouting", "input", "forward"):
            self.assertIn("hook " + hook, text)
        for line in text.splitlines():
            if line.strip().startswith("iifname"):
                self.assertTrue(line.strip().startswith("iifname @students "))
        for rule in ("meta nfproto != ipv4 counter drop", "fib daddr type != unicast", "ct status dnat",
                     'meta oifkind "bridge"', "169.254.0.0/16", "224.0.0.0/4", "ip daddr @direct4"):
            self.assertIn(rule, text)
        self.assertLess(text.index("ip daddr @direct4"), text.index("ip daddr @resolvers"))
        self.assertEqual([line.strip() for line in text.splitlines() if line.endswith("counter return")], [
            "ip daddr @resolvers udp dport 53 counter return", "ip daddr @resolvers tcp dport 53 counter return",
            "ip daddr @apt4 tcp dport { 80, 443 } counter return", "ip daddr @pip4 tcp dport 443 counter return"])
        self.assertIn("counter drop\n    }\n    chain before_nat", text)
        for bad in ("flush ruleset", "DOCKER", "hook output", "established", "br-*", "ip saddr"):
            self.assertNotIn(bad, text)
        for bad in ["x", "a" * 64 + '\n" accept', "01;delete", "-option", "A" * 64]:
            with self.assertRaises(ValueError):
                fw.rules(dict(fake_policy(), networks=[bad]))
        with self.assertRaises(ValueError):
            fw.rules(dict(fake_policy(), networks=["a" * 64, "a" * 12 + "c" * 52]))

    def test_peer_drop_runs_before_docker_raw_on_student_interfaces_only(self):
        text = fw.rules(fake_policy())
        self.assertLess(-400, fw.PEER_PRIORITY)
        self.assertLess(fw.PEER_PRIORITY, -300)
        chain = text.split(f"chain {fw.PEER_CHAIN} {{", 1)[1].split("}", 1)[0]
        self.assertEqual(chain.split(), (
            f"type filter hook prerouting priority {fw.PEER_PRIORITY}; policy accept; "
            "iifname @students meta nfproto ipv4 fib daddr type unicast fib daddr oifname @students counter drop"
        ).split())
        self.assertIn("hook prerouting priority -150;", text)

    def test_old_signed_policy_and_late_peer_hook_are_refused(self):
        policy = fake_policy()
        for chain in ({}, {"name": fw.PEER_CHAIN, "hook": "forward", "prio": fw.PEER_PRIORITY},
                      {"name": fw.PEER_CHAIN, "hook": "prerouting", "prio": -150}):
            rows = fake_table(policy)
            rows[4]["chain"] = chain
            policy["signature"] = fw.signature(rows)
            with patch.object(fw, "inspect_table", return_value=rows), self.assertRaisesRegex(ValueError, "între elevi"):
                fw.verify(policy)

    def test_refresh_rotates_only_validated_answers(self):
        policy = fake_policy()
        direct = [ipaddress.IPv4Network("11.0.0.0/8")]
        with patch.object(fw, "directly_connected", return_value=direct), patch.object(fw, "run") as run:
            run.return_value = "cdn.example.\n8.8.8.8\n"
            first = fw.refresh_batch(policy)
            self.assertEqual(run.call_count, 4)
            self.assertIn("@9.9.9.9", run.call_args.args)
            self.assertIn("pip4 { 8.8.8.8 }", first)
            self.assertNotIn("cdn.example", first)
            run.return_value = "1.1.1.1"
            second = fw.refresh_batch(policy)
            self.assertNotIn("8.8.8.8", second)
            self.assertIn("apt4 { 1.1.1.1 }", second)
            self.assertNotIn("students", second)
            for raw in ("", "10.1.1.1", "11.1.1.1", "169.254.169.254", "224.0.0.1",
                        "1.1.1.1\nflush ruleset", "100.64.0.1", "::1", "alias.example."):
                run.return_value = raw
                with self.subTest(raw=raw), self.assertRaises(ValueError):
                    fw.refresh_batch(policy)

    def test_default_dry_and_privileged_preview(self):
        with patch.object(setup.ops, "dns_servers", return_value=["9.9.9.9"]), \
                patch.object(setup.os, "geteuid", return_value=1000), patch.object(fw, "run") as run:
            for args in ([], ["--dry-run"]):
                with redirect_stdout(io.StringIO()) as out:
                    setup.main(args)
                self.assertIn("9.9.9.9", out.getvalue())
                self.assertIn("Simulare", out.getvalue())
                self.assertIn("table inet educode_egress", out.getvalue())
            for args in (["--apply"], ["--remove"], ["--apply", "--dry-run"], ["--oops"]):
                with self.assertRaises(ValueError):
                    setup.main(args)
            run.assert_not_called()
        with patch.object(setup, "inventory", return_value=["b" * 64]), patch.object(setup, "vacant"), \
                patch.object(setup.ops, "dns_servers", return_value=["9.9.9.9"]), \
                patch.object(fw, "refresh_batch", return_value="# dynamic\n"), patch.object(fw, "nft") as nft, \
                patch.object(setup.os.path, "lexists", return_value=False), redirect_stdout(io.StringIO()) as out:
            setup.setup(True)
            nft.assert_called_once()
            self.assertEqual(nft.call_args.kwargs, {"check": True})
            self.assertIn(nft.call_args.args[0], out.getvalue())

    def test_signature_ignores_counters_but_rejects_rule_or_member_drift(self):
        policy = fake_policy()
        rows = fake_table(policy)
        policy["signature"] = fw.signature(rows)
        with patch.object(fw, "inspect_table", return_value=rows):
            rows[-1]["rule"]["expr"][0]["counter"]["packets"] = 30
            self.assertEqual(checks.packets(fw, policy, "drop"), 30)
            rows[-1]["rule"]["expr"][-1] = {"accept": None}
            with self.assertRaises(ValueError):
                fw.verify(policy)
            rows[:] = fake_table(policy)
            rows[2]["set"]["elem"] = ["docker0"]
            with self.assertRaises(ValueError):
                fw.verify(policy)
            rows[:] = fake_table(policy)
            rows[3]["set"]["elem"] = ["1.1.1.1"]
            with self.assertRaises(ValueError):
                fw.verify(policy)

    def test_quarantined_bridges_protected_but_never_authorized(self):
        previous = fake_policy()
        rows = fake_table(previous)
        previous["signature"] = fw.signature(rows)
        policy = dict(previous, networks=[], legacy_networks=previous["networks"])
        ref, = previous["networks"]
        self.assertEqual(fw.rules(previous), fw.rules(policy))
        with patch.object(fw, "inspect_table", return_value=rows), \
                patch.object(fw, "locked", return_value=nullcontext(policy)), \
                patch.object(fw.os.path, "lexists", return_value=True), patch.object(fw, "run") as run:
            fw.verify(policy)
            with self.assertRaises(ValueError):
                fw.active(policy["dns"], ref)
            run.assert_not_called()
            rows[2]["set"]["elem"] = []
            with self.assertRaises(ValueError):
                fw.verify(policy)
        for legacy in (ref, [ref, ref], ["invalid"], [ref[:12] + "a" * 52]):
            with self.assertRaises(ValueError):
                fw.validate(dict(previous, legacy_networks=legacy))

    def test_sync_includes_old_bridges_after_add_and_remove(self):
        policy = dict(fake_policy(), legacy_networks=["a" * 64])
        rows = fake_table(policy)
        policy["signature"] = fw.signature(rows)
        def apply(batch):
            rows[2]["set"]["elem"] = list(map(fw.bridge_name, policy["networks"] + policy["legacy_networks"]))
        with patch.object(fw, "locked", side_effect=lambda: nullcontext(policy)), \
                patch.object(fw, "table_exists", return_value=True), patch.object(fw, "inspect_table", return_value=rows), \
                patch.object(fw, "save", side_effect=policy.update), patch.object(fw, "nft", side_effect=apply) as nft:
            for add in (True, False):
                fw.membership("c" * 64, add)
                self.assertIn("br-aaaaaaaaaaaa", nft.call_args.args[0])
                self.assertIn("br-bbbbbbbbbbbb", nft.call_args.args[0])
                self.assertEqual("br-cccccccccccc" in nft.call_args.args[0], add)
                fw.verify(policy)

    def test_membership_and_interrupted_update(self):
        policy = fake_policy()
        ref = "c" * 64
        rows = fake_table(policy)
        policy["signature"] = fw.signature(rows)
        def apply(batch):
            for row in rows:
                if row.get("set", {}).get("name") == "students":
                    row["set"]["elem"] = list(map(fw.bridge_name, policy["networks"]))
        with patch.object(fw, "locked", side_effect=lambda: nullcontext(policy)), \
                patch.object(fw, "table_exists", return_value=True), patch.object(fw, "inspect_table", return_value=rows), \
                patch.object(fw, "save", side_effect=policy.update), patch.object(fw, "nft", side_effect=apply) as nft:
            fw.membership(ref, True)
            self.assertIn("br-cccccccccccc", nft.call_args.args[0])
            self.assertIn("br-bbbbbbbbbbbb", nft.call_args.args[0])
            fw.membership(ref, True)
            nft.assert_called_once()
            nft.side_effect = ValueError()
            with self.assertRaises(ValueError):
                fw.membership(ref, False)
            self.assertNotIn(ref, policy["networks"])
            with self.assertRaises(ValueError):
                fw.verify(policy)
            nft.side_effect = apply
            fw.restore(policy)
            self.assertNotIn("br-cccccccccccc", nft.call_args.args[0])
            self.assertIn("br-bbbbbbbbbbbb", nft.call_args.args[0])

    def test_docker_bridge_requires_real_gateway(self):
        net = dict(Id="a" * 64, Options={}, EnableIPv6=False,
                   IPAM=dict(Config=[dict(Gateway="172.18.0.1", Subnet="172.18.0.0/16")]))
        name = "br-aaaaaaaaaaaa"
        device = dict(ifname=name, addr_info=[dict(local="172.18.0.1")])
        with patch.object(Path, "is_dir", return_value=True), patch.object(fw, "run") as run:
            run.return_value = json.dumps([device])
            self.assertEqual(fw.check_bridge(net), name)
            for drift in (dict(EnableIPv6=True), dict(Options={fw.BRIDGE_NAME: "docker0"})):
                with self.assertRaises(ValueError):
                    fw.check_bridge(dict(net, **drift))
            run.return_value = json.dumps([dict(device, addr_info=[])])
            with self.assertRaises(ValueError):
                fw.check_bridge(net)

    def test_cli_gate_before_and_after_start(self):
        who = Mock(data={"network": "b" * 64})
        who.bridge.return_value = {"Id": who.data["network"]}
        with patch.object(ops, "dns_servers", return_value=["9.9.9.9"]), patch.object(fw, "check_bridge"), \
                patch.object(fw, "active", side_effect=ValueError()) as active:
            with self.assertRaises(ValueError):
                ops.managed(who, "start", None, None)
            who.operate.assert_not_called()
            active.side_effect = [None, ValueError()]
            with self.assertRaises(ValueError):
                ops.managed(who, "start", None, None)
            self.assertEqual([x.args[0] for x in who.operate.call_args_list], ["start", "stop"])


class EgressInstall(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        enter = stack.enter_context
        self.root = Path(enter(tempfile.TemporaryDirectory()))
        enter(patch.object(fw, "BASE", self.root / "private"))
        enter(patch.object(setup, "SERVICE", self.root / fw.UNIT))
        enter(patch.object(setup, "WANTED", self.root / "link"))
        enter(patch.object(fw, "load", side_effect=lambda: json.loads((fw.BASE / "policy.json").read_text())))
        self.rows = []
        self.calls = []
        enter(patch.object(fw, "run", side_effect=self.run_host))
        self.policy = fake_policy()

    def run_host(self, *args, data=None, **kwargs):
        self.calls.append(args)
        if args[0] == "systemctl":
            return ""
        if args == ("nft", "list", "tables"):
            return "table inet unrelated\n" + ("table inet educode_egress\n" if self.rows else "")
        if args[:4] == ("nft", "-j", "-n", "list"):
            return json.dumps({"nftables": self.rows})
        if args == ("nft", "--check", "-f", "-"):
            return ""
        self.assertEqual(args, ("nft", "-f", "-"))
        if data.startswith("create table "):
            self.rows = fake_table(self.policy)
        else:
            self.assertEqual(data, "delete table inet educode_egress\n")
            self.rows = []

    def test_apply_remove_twice(self):
        setup.install(self.policy, fw.rules(self.policy))
        self.assertTrue(setup.WANTED.is_file())
        self.assertEqual(setup.current(), self.policy)
        setup.remove()
        self.assertEqual(list(self.root.iterdir()), [])
        self.assertFalse(self.rows)
        before = len(self.calls)
        setup.remove()
        self.assertEqual(before, len(self.calls))
        self.assertIn(("systemctl", "stop", fw.UNIT), self.calls)
        self.assertFalse(any("docker" in args for args in self.calls))

    def test_partial_install_rolls_back(self):
        def fail(*args, **kw):
            if args[:2] == ("systemctl", "start"):
                raise ValueError("start")
            return self.run_host(*args, **kw)
        with patch.object(fw, "run", side_effect=fail), self.assertRaisesRegex(ValueError, "start"):
            setup.install(self.policy, fw.rules(self.policy))
        self.assertFalse(self.rows)
        self.assertEqual(list(self.root.iterdir()), [])

    def test_refuse_foreign_table_and_files(self):
        self.rows = fake_table(dict(self.policy, token="d" * 32))
        with self.assertRaises(ValueError):
            setup.vacant()
        setup.stage(self.policy)
        with self.assertRaises(ValueError):
            setup.remove()
        self.assertTrue(self.rows)
        self.rows = []
        setup.SERVICE.write_text("foreign")
        with self.assertRaises(ValueError):
            setup.remove()
        self.assertEqual(setup.SERVICE.read_text(), "foreign")
        self.assertTrue(fw.BASE.is_dir())


class EgressProbe(unittest.TestCase):
    def test_t10_registration_and_guest_syntax(self):
        for name in ("run-all", "t10-egress"):
            out = subprocess.check_output([INFRA / "verify" / f"{name}.sh", "--dry-run"], text=True, timeout=5)
            self.assertEqual(out.count("t10-egress"), 1)
        compile(checks.DENIAL, "denial", "exec")
        for script in (checks.ONLINE_APT, checks.ONLINE_PIP):
            subprocess.run(["bash", "-n", "-c", script], check=True)

    def test_denial_needs_silence_and_a_host_drop(self):
        with patch("storage.verify"), patch.object(checks.subprocess, "run") as run, patch.object(checks, "packets") as counters:
            for code, delta, ip, result in [(0, 0, "10.0.0.1", None), (0, 1, "10.0.0.1", True),
                                             (1, 1, "10.0.0.1", None), (10, 0, "10.0.0.1", None),
                                             (10, 0, "fd00::1", False), (125, 1, "fd00::1", None)]:
                counters.side_effect = [0, delta]
                run.return_value.returncode = code
                args = (fw, {}, "c", "probe", ip, 80, "tcp")
                if result is None:
                    with self.assertRaises(AssertionError):
                        checks.deny(*args)
                else:
                    self.assertIs(checks.deny(*args), result)

    def test_t10_peer_timeout_needs_the_peer_counter_in_each_direction(self):
        policy = fake_policy()
        baseline = fake_table(policy)
        for group in ("resolvers", "apt4", "pip4"):
            expr = [{"match": {"right": "@" + group}}, {"counter": {"packets": 0}}, {"return": None}]
            baseline.append({"rule": {"chain": "student_out", "expr": expr}})
        policy["signature"] = fw.signature(baseline)
        first, second = dict(container_id="a" * 64, dns="configured"), dict(container_id="b" * 64, dns="configured")
        def endpoint(row):
            return ("172.19.0.2", "172.19.0.1") if row == first else ("172.20.0.2", "172.20.0.1")

        for src, dst, phase in [(first, second, "Primul elev"), (second, first, "Al doilea elev")]:
            for counted, code in [("student_out", 0), (fw.PEER_CHAIN, 0), (fw.PEER_CHAIN, 1)]:
                updated = copy.deepcopy(baseline)
                for item in updated:
                    rule = item.get("rule", {})
                    if rule.get("chain") == counted or {"return": None} in rule.get("expr", []):
                        rule["expr"][-2]["counter"]["packets"] += 1
                notes = []
                with self.subTest(phase=phase, counted=counted, code=code), \
                        patch.object(fw, "inspect_table", side_effect=[baseline, updated] * 4), \
                        patch.object(checks, "endpoints", side_effect=endpoint), \
                        patch.object(checks, "destinations", return_value=[]), patch.object(checks, "guest") as guest, \
                        patch("storage.verify"), patch.object(checks.subprocess, "run", return_value=Mock(returncode=code)) as run:
                    args = (fw, policy, src, dst, notes, phase)
                    if counted == fw.PEER_CHAIN and code == 0:
                        checks.egress_round(*args)
                        self.assertIn(fw.PEER_CHAIN, notes[0])
                        self.assertEqual(guest.call_count, 3)
                    else:
                        with self.assertRaisesRegex(AssertionError, phase + " — vecin"):
                            checks.egress_round(*args)
                        guest.assert_not_called()
                        self.assertFalse(notes)
                    self.assertEqual(run.call_args.args[0][4], src["container_id"])
                    self.assertEqual(run.call_args.args[0][-3:], [endpoint(dst)[0], "80", "tcp"])

    def test_t10_stops_before_creating_students_on_an_old_policy(self):
        lab = checks.Lab()
        with patch.object(setup.ops, "dns_servers", return_value=["9.9.9.9"]), \
                patch.object(fw, "active", side_effect=ValueError("private")), patch.object(lab, "create") as create:
            with self.assertRaisesRegex(AssertionError, "versiunea instalată") as error:
                lab.egress()
            self.assertNotIn("private", str(error.exception))
            create.assert_not_called()

    def test_t10_both_directions_and_real_restart_required(self):
        before = fake_policy()
        after = dict(before, networks=before["networks"] + ["c" * 64, "d" * 64])
        first = dict(id="zz-test-one", container_id="a" * 64)
        second = dict(id="zz-test-two", container_id="b" * 64)
        for started in ("old", "new"):
            lab = checks.Lab()
            states = [dict(StartedAt="old"), dict(Running=False), dict(StartedAt=started)]
            with patch.object(setup.ops, "dns_servers", return_value=before["dns"]), \
                    patch.object(fw, "active", side_effect=[before, after]), \
                    patch.object(lab, "create", side_effect=[first, second]), \
                    patch.object(checks, "student", return_value=first) as student, \
                    patch.object(checks, "inspect", side_effect=[dict(State=s) for s in states]), \
                    patch.object(checks, "egress_round") as probe:
                if started == "old":
                    with self.assertRaises(AssertionError):
                        lab.egress()
                    self.assertEqual(probe.call_count, 2)
                else:
                    lab.egress()
                    self.assertEqual([x.args[2:4] for x in probe.call_args_list],
                                     [(first, second), (second, first), (first, second)])
                self.assertEqual([x.args for x in student.call_args_list],
                                 [("stop", first["id"]), ("start", first["id"])])

    def test_t10_failure_always_deletes_both(self):
        deleted = []
        def student(action, sid, *args, **kw):
            if action == "delete":
                deleted.append((sid, args))
            if action == "create" and len(lab.ids) == 2:
                raise ValueError("second")
            return dict(id=sid, status="created")
        with tempfile.TemporaryDirectory() as temp, patch.object(checks, "ROOT", Path(temp)), \
                patch.object(setup.ops, "dns_servers", return_value=[]), patch.object(fw, "active"), \
                patch.object(checks, "student", side_effect=student):
            lab = checks.Lab()
            try:
                with self.assertRaisesRegex(ValueError, "second"):
                    lab.egress()
            finally:
                self.assertTrue(lab.clean())
            self.assertEqual(len(lab.ids), 2)
            self.assertEqual(deleted, [(sid, ("--yes",)) for sid in reversed(lab.ids)])


if __name__ == "__main__":
    unittest.main()
