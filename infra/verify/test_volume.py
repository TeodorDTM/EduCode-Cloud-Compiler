"""Refusal paths never access a real device or run a system utility."""
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import termios
import unittest
from unittest.mock import patch

INFRA = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(INFRA))
import volume as v


class Volume(unittest.TestCase):
    def setUp(self):
        self.command = self.enterContext(patch.object(v, "run"))
        self.query = self.enterContext(patch.object(v.s, "query"))
        self.path = Path(self.enterContext(tempfile.TemporaryDirectory())) / "unused"

    def test_manager_intents_owned_by_private_manager_uid_and_checked_on_volume(self):
        from types import SimpleNamespace
        root=self.path.parent
        owners={"web": 4001, "manager-intents": 4002}
        accounts={"educode-web": 4001, "educode-manager": 4002}
        config=json.dumps({"data-root":str(root/"docker"), "storage-driver":"overlay2",
                           "features":{"containerd-snapshotter":False}})
        actual=Path.lstat
        def meta(path):
            info=actual(path)
            return SimpleNamespace(st_mode=info.st_mode, st_dev=info.st_dev, st_uid=owners.get(path.name,0))
        with patch.object(v.s,"ROOT",root), patch.object(v,"trusted"), patch.object(v.os,"chown") as chown, \
                patch.object(v.pwd,"getpwnam",side_effect=lambda n:SimpleNamespace(pw_uid=accounts[n],pw_gid=accounts[n])), \
                patch.object(Path,"lstat",meta), patch.object(Path,"read_text",return_value=config), \
                patch.object(v.s,"block",return_value="encrypted"):
            v.layout()
            chown.assert_any_call(root/"manager-intents",4002,4002)
            v.s.service_paths()
            owners["manager-intents"]=4001
            with self.assertRaises(ValueError):
                v.s.service_paths()
            with self.assertRaises(ValueError):
                v.layout()

    def test_simulation_no_privileges_or_state(self):
        with patch.object(v, "locked", side_effect=AssertionError), redirect_stdout(StringIO()):
            for op in ("create", "open", "close", "grow", "migrate"):
                v.main([op] + (["--size-gib", "33"] if op == "grow" else []))
        self.command.assert_not_called()
        self.query.assert_not_called()

    def test_open_reports_active_swap_and_bad_core_before_reading_any_volume(self):
        proc = self.path.parent
        (proc / "sys/kernel").mkdir(parents=True)
        header = "Filename Type Size Used Priority\n"
        for extra, core, code in (("/private-swap file 128 0 -1\n", "|/bin/false", "swap_active"),
                                  ("", "private-handler", "core_pattern")):
            (proc / "swaps").write_text(header + extra)
            (proc / "sys/kernel/core_pattern").write_text(core)
            log = StringIO()
            with self.subTest(stage=code), patch.object(v.s, "PROC", proc), patch.object(v, "locked"), \
                    patch.object(v, "trusted") as trusted, redirect_stderr(log):
                with self.assertRaises(SystemExit) as failure:
                    v.main(["open", "--apply"])
                event = json.loads(log.getvalue())
                self.assertEqual((event["result"], event["stage"]), ("deny", code))
                self.assertNotIn("private", log.getvalue() + str(failure.exception))
                trusted.assert_not_called()
        self.command.assert_not_called()
        self.query.assert_not_called()

    def test_open_reports_missing_record_or_unlock_failure_without_fallback(self):
        with patch.object(v.s, "no_spill"), patch.object(v, "trusted"), patch.object(v, "create") as create, \
                patch.object(v, "bare"), patch.object(v.s, "mounts", return_value=[]), \
                patch.object(v.s, "pin", return_value={"kind":"loop"}), patch.object(v, "attach"), \
                patch.object(v, "unlock", side_effect=subprocess.CalledProcessError(2, ["private"])):
            with patch.object(v.os.path, "lexists", return_value=False), self.assertRaisesRegex(v.s.Failure, "^volume_record$"):
                v.mount_volume("open", "loop", 32)
            with patch.object(v.os.path, "lexists", side_effect=[True, False]), self.assertRaisesRegex(v.s.Failure, "^luks_open_exit$"):
                v.mount_volume("open", "loop", 32)
            create.assert_not_called()
        self.command.assert_not_called()

    def test_existing_volume_prompt_disables_echo_and_restores_terminal_on_cancel(self):
        master, slave = os.openpty()
        self.addCleanup(os.close, master)
        self.addCleanup(os.close, slave)
        original = termios.tcgetattr(slave)
        events = StringIO()

        def cancel(*args, **kwargs):
            self.assertFalse(termios.tcgetattr(slave)[3] & (termios.ECHO | termios.ECHONL))
            raise KeyboardInterrupt

        self.command.side_effect = cancel
        with patch.object(v, "locked"), patch.object(v.s, "no_spill"), patch.object(v, "trusted"), \
                patch.object(v, "bare"), patch.object(v.s, "mounts", return_value=[]), \
                patch.object(v.s, "pin", return_value={"kind": "loop", "uuid": "fixture"}), \
                patch.object(v, "attach", return_value=Path("/dev/fixture")), patch.object(v.s, "check_header"), \
                patch.object(v.os.path, "lexists", side_effect=[True, False, False]), \
                patch.object(v.os, "tcgetpgrp", return_value=os.getpgrp()), \
                patch.object(v.sys, "stdin") as tty, redirect_stderr(events), \
                patch.object(v, "layout") as layout, self.assertRaises(SystemExit) as failure:
            tty.fileno.return_value = slave
            v.main(["open", "--apply"])
        self.assertEqual(failure.exception.code, 130)
        self.assertEqual(termios.tcgetattr(slave), original)
        self.command.assert_called_once_with("cryptsetup", "open", "--type", "luks2", Path("/dev/fixture"),
                                             v.s.NAME, prompt=True)
        layout.assert_not_called()
        self.assertIn("luks_open_cancelled", events.getvalue())
        self.assertNotIn("Traceback", events.getvalue())

    def test_open_refuses_redirected_input_before_prompt(self):
        with open(os.devnull) as stream, patch.object(v.sys, "stdin", stream), \
                patch.object(v.s, "check_header"), patch.object(v.os.path, "lexists", return_value=False), \
                self.assertRaisesRegex(v.s.Failure, "^luks_terminal$"):
            v.unlock(Path("/dev/fixture"), {"uuid": "fixture"})
        self.command.assert_not_called()

    def test_terminal_check_never_opens_storage_or_asks_for_input(self):
        master, slave = os.openpty()
        self.addCleanup(os.close, master)
        self.addCleanup(os.close, slave)
        output, errors = StringIO(), StringIO()
        before = termios.tcgetattr(slave)
        with patch.object(v, "locked", side_effect=AssertionError), patch.object(v.sys, "stdin") as tty, \
                patch.object(v.os, "tcgetpgrp", side_effect=[os.getpgrp(), os.getpgrp() + 1]), \
                redirect_stdout(output), redirect_stderr(errors):
            tty.fileno.return_value = slave
            v.main(["check-terminal"])
            self.assertIn("PASS", output.getvalue())
            self.assertNotIn("Tastează", errors.getvalue())
            with self.assertRaisesRegex(SystemExit, "prim-plan"):
                v.main(["check-terminal"])
        self.assertEqual(termios.tcgetattr(slave), before)
        self.command.assert_not_called()
        self.query.assert_not_called()

    def test_terminal_check_uses_controlling_pty_when_launcher_forwards_stdin(self):
        # A separate, unprivileged session with a disposable controlling PTY.
        # The child launcher gives the script a pipe for fd 0 and a PTY for fd 2.
        probe = """
import os, subprocess, sys, termios
master, slave = os.openpty()
out = os.dup(1)
os.login_tty(slave)
before = termios.tcgetattr(0)
for source, expected in ((None, 0), (subprocess.PIPE, 0), (subprocess.DEVNULL, 1)):
    result = subprocess.run([sys.argv[1], 'check-terminal'], stdin=source, stdout=out)
    assert result.returncode == expected and termios.tcgetattr(0) == before
"""
        result = subprocess.run([sys.executable, "-IB", "-c", probe, INFRA/"setup-storage.sh"],
                                capture_output=True, timeout=5)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stdout.count(b"PASS"), 2)

    def test_terminal_check_rejects_a_tty_without_control_and_all_extra_options(self):
        master, slave = os.openpty()
        self.addCleanup(os.close, master)
        self.addCleanup(os.close, slave)
        before = termios.tcgetattr(slave)
        # A shell can acquire the free PTY during startup. Start Python directly
        # so the new session still has no controlling terminal at the check.
        result = subprocess.run([sys.executable, "-IB", INFRA/"volume.py", "check-terminal"], stdin=slave,
                                start_new_session=True, capture_output=True, timeout=5)
        self.assertEqual(result.returncode, 1)
        self.assertIn(b"Terminalul de control", result.stderr)
        self.assertEqual(termios.tcgetattr(slave), before)
        for flag in ("--apply", "--dry-run", "--dev"):
            with redirect_stderr(StringIO()), self.assertRaises(SystemExit) as failure:
                v.main(["check-terminal", flag])
            self.assertEqual(failure.exception.code, 2)

    def test_captured_stdout_and_background_group_give_actionable_diagnostic(self):
        # Model a launcher that assigns the child a separate process group
        # when stdout is a pipe. Never foreground it or read terminal data.
        probe = """
import os, subprocess, sys, termios
master, slave = os.openpty()
out = os.dup(1)
os.login_tty(slave)
before = termios.tcgetattr(0)
result = subprocess.run([sys.argv[1], 'check-terminal'], process_group=0,
                        stdout=subprocess.PIPE, stderr=out)
assert not result.stdout and termios.tcgetattr(0) == before
sys.exit(result.returncode)
"""
        result = subprocess.run([sys.executable, "-IB", "-c", probe, INFRA/"setup-storage.sh"],
                                capture_output=True, timeout=5, text=True)
        self.assertEqual(result.returncode, 1)
        self.assertIn("prim-plan", result.stdout)
        self.assertIn("redirecționată", result.stdout)
        self.assertIn("Konsole", result.stdout)

    def test_prompt_restores_terminal_on_success_and_rejects_background_process(self):
        master, slave = os.openpty()
        self.addCleanup(os.close, master)
        self.addCleanup(os.close, slave)
        before = termios.tcgetattr(slave)
        with patch.object(v.sys, "stdin") as tty, redirect_stderr(StringIO()), \
                patch.object(v.os, "tcgetpgrp", side_effect=[os.getpgrp(), os.getpgrp() + 1]):
            tty.fileno.return_value = slave
            with v.private_prompt():
                self.assertFalse(termios.tcgetattr(slave)[3] & termios.ECHO)
            self.assertEqual(termios.tcgetattr(slave), before)
            with self.assertRaisesRegex(v.s.Failure, "^luks_terminal$"), v.private_prompt():
                self.fail("Background process admitted")
        self.assertEqual(termios.tcgetattr(slave), before)

    def test_cli_dry_run_and_reject_arbitrary_devices(self):
        for args,ok in [([],True), (["create","--dev"],True), (["create","--new-lv",str(v.s.LV)],True),
                        (["create","--new-lv","/dev/example"],False), (["--prod"],False),
                        (["grow"],False), (["create","--size-gib","0"],False),
                        (["create","--apply","--dry-run"],False)]:
            p = subprocess.run([INFRA/"setup-storage.sh",*args],capture_output=True,timeout=4)
            self.assertEqual(p.returncode == 0,ok)
            if ok:
                self.assertIn(b"Simulare",p.stdout)

    def test_blank_checks_mounts_signature_holders_and_wrong_type(self):
        node = Path("/dev/loop9")
        for value in ("loop xfs", "loop /mount", "disk", "loop\ncrypt", "unknown", ""):
            self.query.return_value = value
            with self.assertRaises(ValueError):
                v.blank(node,"loop")
        self.query.side_effect = ["loop", "ext4"]
        with self.assertRaises(ValueError):
            v.blank(node,"loop")
        self.command.assert_not_called()

    def test_existing_file_symlink_or_device_never_formatted(self):
        for lv in (False,True):
            with patch.object(v.s,"LV",self.path), patch.object(v.s,"LOOP",self.path):
                for symlink in (False,True):
                    if symlink:
                        self.path.symlink_to("missing")
                    else:
                        self.path.touch()
                    with self.assertRaises(ValueError):
                        v.create("lv" if lv else "loop",32)
                    self.path.unlink()
        self.command.assert_not_called()

    def test_missing_typed_confirmation(self):
        with patch.object(v.s,"LOOP",self.path), patch.object(v,"confirm",side_effect=ValueError):
            with self.assertRaises(ValueError):
                v.create("loop",32)
        self.command.assert_not_called()
        self.assertFalse(self.path.exists())

    def test_shrink_rejected_before_change(self):
        self.query.return_value = str(40 << 30)
        with self.assertRaises(ValueError):
            v.grow(v.s.LV,32)
        self.command.assert_not_called()

    def test_online_growth_order_and_idempotent_retry(self):
        self.query.side_effect = [str(32 << 30), str(33 << 30), str(33 << 30), str(33 << 30)]
        with patch.object(v,"confirm"), patch.object(v.s,"verify"):
            v.grow(v.s.LV,33)
            v.grow(v.s.LV,33)
        self.assertEqual([x.args[0] for x in self.command.call_args_list],
                         ["lvextend","cryptsetup","xfs_growfs","cryptsetup","xfs_growfs"])

    def test_unit_guards(self):
        for name in ("educode-web.service","educode-manager.service","educode-verify.service",
                     "docker-storage.conf","containerd-storage.conf"):
            unit=(INFRA/name).read_text()
            for item in ("Requisite=srv-educode.mount","After=srv-educode.mount",
                         "AssertPathIsMountPoint=/srv/educode","ExecStartPre=+","storage.py","LimitCORE=0"):
                self.assertIn(item,unit)
        web = (INFRA/"educode-web.service").read_text()
        self.assertNotIn("ReadWritePaths=/opt/educode/data", web)
        self.assertIn("EnvironmentFile=/srv/educode/private/web.env", web)

    def test_device_isolated_services_wait_for_full_host_check(self):
        for role in ("web", "manager"):
            lines = (INFRA / f"educode-{role}.service").read_text().splitlines()
            self.assertIn("PrivateDevices=true", lines)
            self.assertIn("CapabilityBoundingSet=", lines)
            self.assertIn("NoNewPrivileges=true", lines)
            self.assertIn(f"User=educode-{role}", lines)
            self.assertFalse(any(line.startswith(("DeviceAllow=", "SuccessExitStatus=")) for line in lines))
            pre, = (line for line in lines if line.startswith("ExecStartPre="))
            self.assertEqual(pre.split(), [
                "ExecStartPre=+/usr/bin/systemd-run", "--system", "--wait", "--collect", "--quiet",
                "--service-type=exec", "--property=RuntimeMaxSec=20s", "--property=LimitCORE=0",
                "--property=SyslogIdentifier=educode-storage-check",
                "/usr/bin/python3", "-IB", "/opt/educode/infra/storage.py"])

    def test_loop_grows_before_mapping_and_filesystem(self):
        self.path.write_bytes(b"synthetic")
        self.query.return_value = str(4 << 30)
        with patch.object(v.s,"LOOP",self.path), patch.object(v.s,"private_file",return_value=self.path.stat()), \
                patch.object(v,"confirm"), patch.object(v.s,"verify"):
            v.grow(Path("/dev/loop9"),4)
        self.assertEqual(self.path.stat().st_size,4 << 30)
        with self.path.open("rb") as file:
            self.assertEqual(file.read(9), b"synthetic")
        self.assertEqual([x.args[0] for x in self.command.call_args_list],["losetup","cryptsetup","xfs_growfs"])

    def test_denied_luks_resize_stops_before_xfs_and_retries_same_target(self):
        from unittest.mock import Mock
        self.query.return_value = str(33 << 30)
        self.command.side_effect = [None, subprocess.CalledProcessError(2, ["cryptsetup"])]
        raw = Path("/dev/loop9")
        with patch.object(v.s, "private_file", return_value=Mock(st_size=33 << 30)), \
                patch.object(v, "confirm") as confirm, patch.object(v.s, "verify") as verify:
            with self.assertRaisesRegex(v.s.Failure, "^grow_luks_exit$"):
                v.grow(raw, 33)
            self.assertEqual([c.args[0] for c in self.command.call_args_list], ["losetup", "cryptsetup"])
            self.command.assert_called_with("cryptsetup", "resize", v.s.NAME, prompt=True)
            verify.assert_not_called()
            self.command.side_effect = None
            v.grow(raw, 33)
            self.command.assert_called_with("xfs_growfs", v.s.ROOT)
            confirm.assert_not_called()
            verify.assert_called_once_with()

    def test_mount_or_holder_blocks_format_even_if_lsblk_has_no_signature(self):
        from unittest.mock import Mock
        self.query.side_effect = ["loop","","loop",""]
        with patch.object(v.s,"node_id",return_value="7:8"), patch.object(v.s,"mounts") as table:
            table.return_value = [(self.path, "7:8")]
            with self.assertRaises(ValueError):
                v.blank(self.path,"loop")
            table.return_value = []
            with patch.object(Path,"iterdir",return_value=iter([Mock()])), self.assertRaises(ValueError):
                v.blank(self.path,"loop")
        self.command.assert_not_called()

    def test_live_or_locked_source_blocks_migration(self):
        with patch.object(v,"stopped",side_effect=ValueError), self.assertRaises(ValueError):
            v.migrate()
        with patch.object(v,"stopped"), patch.object(v.s,"verify",side_effect=ValueError), self.assertRaises(ValueError):
            v.migrate()
        self.command.assert_not_called()

    def test_locked_proxy_error_matches_manager_and_no_sqlite_fallback(self):
        proxy=(INFRA/"educode-unavailable.nginx.conf").read_text()
        self.assertIn("=503 @educode_locked",proxy)
        self.assertIn('"code":"MANAGER_UNAVAILABLE"',proxy)
        self.assertIn("proxy_next_upstream off",proxy)
        db=(INFRA.parent/"backend/models/db.js").read_text()
        self.assertIn("/srv/educode/web/database.sqlite",db)
        self.assertNotIn("../../data/",db)

    def test_locked_or_foreign_mount_cannot_reach_layout_or_provision(self):
        with patch.object(v.s,"no_spill"),patch.object(v,"trusted"),patch.object(v.s,"pin",return_value={"kind":"loop"}), \
                patch.object(v.os.path,"lexists",return_value=True),patch.object(v.s,"mounts",return_value=[(v.s.ROOT,)]), \
                patch.object(v.s,"verify",side_effect=ValueError),patch.object(v,"layout") as layout, \
                patch.object(v,"create") as create:
            with self.assertRaises(ValueError):
                v.mount_volume("create","loop",32)
            layout.assert_not_called()
            create.assert_not_called()
        self.command.assert_not_called()

    def test_legacy_probes_and_install_dry_run_only(self):
        for name,options in (("storage-install.sh",[""]),("restore-test.sh",[""]),
                            ("storage-lab.sh",["plain","retire","provision","web","egress","check-unlock",
                                               "grow","backup","export","lock"])):
            for action in options:
                cmd=[INFRA/"verify"/name]+([action] if action else [])
                p=subprocess.run(cmd,capture_output=True,timeout=4)
                self.assertEqual(p.returncode,0)
                self.assertIn(b"Simulare",p.stdout)


if __name__ == "__main__":
    unittest.main()
