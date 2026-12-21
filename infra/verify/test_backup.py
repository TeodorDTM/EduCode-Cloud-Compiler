"""Real, unprivileged tar + GnuPG. Private synthetic trees and ephemeral random inputs only."""
from contextlib import redirect_stderr
from io import StringIO
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import backup as b


class Backups(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        for name in (*b.PLATFORM, "students", "backups", "recovery"):
            (self.root/name).mkdir(exist_ok=True)
        for sid in ("7","8"):
            folder = self.root/"students"/sid
            home = folder/"home"
            home.mkdir(parents=True)
            (home/"paper").write_text("only-" + sid)
            (home/"empty").mkdir()
            (home/"link").symlink_to("/nowhere")
            (folder/"state.json").write_text("{}")
        (self.root/"docker/file").write_text("layer")
        (self.root/"web/database.sqlite").write_text("synthetic")
        self.key = secrets.token_urlsafe(32).encode()

    def test_roundtrip_restore_is_scoped_and_plaintext_is_private(self):
        root = self.root
        name = b.snapshot(root,self.key)
        self.assertEqual((root/"backups/last-success").read_text().strip(),name)
        directory = root/"backups"/name
        for file in directory.iterdir():
            self.assertEqual(file.suffix, ".gpg")
            self.assertNotIn(b"only-7", file.read_bytes())
        out = b.restore(root,name,self.key,"7")
        self.assertEqual((out/"paper").read_text(),"only-7")
        self.assertEqual(set(x.name for x in out.iterdir()), {"paper","empty","link"})
        self.assertEqual(os.readlink(out/"link"),"/nowhere")
        with self.assertRaises(ValueError):
            b.restore(root,name,self.key,"9")
        with self.assertRaises(ValueError):
            b.restore(root,name,self.key,"../web")
        with self.assertRaises(ValueError):
            b.restore(root,name,self.key,"7")
        platform = b.restore(root,name,self.key,platform=True)
        self.assertEqual((platform/"docker/file").read_text(),"layer")
        self.assertFalse((platform/"students/7/home").exists())

    def test_wrong_key_truncation_and_bit_flip_never_publish_plaintext(self):
        b.tamper_test(self.root,self.key)
        self.assertFalse(any((self.root/"recovery").iterdir()))

    def test_failed_comparison_is_not_a_backup(self):
        with patch.object(b,"tree",side_effect=["first","second"]):
            with self.assertRaises(ValueError):
                b.snapshot(self.root,self.key)
        self.assertEqual(list((self.root/"backups").iterdir()), [])

    def test_no_follow_redirected_home_or_archive(self):
        bad = self.root/"students/9"
        bad.symlink_to(self.root/"students/7")
        with self.assertRaises(ValueError):
            b.snapshot(self.root,self.key)
        with self.assertRaises(ValueError):
            b.restore(self.root,"../web",self.key,"7")

    def test_no_credentials_or_diagnostics_in_argv_env_and_audit(self):
        buf = StringIO()
        with patch.object(b.subprocess, "run",side_effect=OSError(self.key.decode())) as run, redirect_stderr(buf):
            with self.assertRaises(OSError):
                b.crypt(self.root,self.key,self.root/"src",self.root/"dest")
            b.s.audit("backup","deny")
        args,kw = run.call_args
        self.assertNotIn(self.key.decode(),str(args)+str(kw.get("env"))+buf.getvalue())
        self.assertEqual(kw["input"],self.key+b"\n")
        for flag in ("--force-ocb","--no-autostart","--no-symkey-cache","--passphrase-fd"):
            self.assertIn(flag,args[0])

    def test_no_commands_or_key_prompt_on_dry_run(self):
        with patch.object(b,"locked",side_effect=AssertionError), patch.object(b,"secret",side_effect=AssertionError):
            for op in ("backup","header","prune","restore-test","tamper"):
                b.main([op])

    def test_backup_creation_rejects_mistyped_confirmation_without_echo(self):
        first = self.key.decode()
        second = secrets.token_urlsafe(32)
        buf = StringIO()
        with patch.object(b.getpass, "getpass", side_effect=[first, second]), redirect_stderr(buf), \
                self.assertRaises(ValueError) as failure:
            b.secret(confirm_new=True)
        for value in (first, second):
            self.assertTrue(value not in str(failure.exception) + buf.getvalue())

    def test_confirm_only_for_creation(self):
        with patch.object(b.getpass, "getpass", return_value=self.key.decode()) as prompt:
            self.assertTrue(b.secret(confirm_new=True) == self.key)
            self.assertEqual(prompt.call_count, 2)
            self.assertTrue(b.secret() == self.key)
            self.assertEqual(prompt.call_count, 3)

    def test_bad_input_explains_backup_requirement_without_echo(self):
        value = self.key.decode()
        for entered in ("", value[:31], value * 6, value + "\r", value + "\n", value + "\0"):
            buf = StringIO()
            with patch.object(b.getpass, "getpass", return_value=entered) as prompt, redirect_stderr(buf), \
                    self.assertRaisesRegex(b.s.Failure, "^backup_passphrase_length$"):
                b.secret(confirm_new=True)
            self.assertEqual(prompt.call_count, 1)
            self.assertIn("32–256", buf.getvalue())
            self.assertIn("backup", buf.getvalue())
            if entered:
                self.assertTrue(entered not in buf.getvalue())

    def test_accepts_exact_backup_input_limits_in_bytes(self):
        for length in (32, 256):
            value = secrets.token_hex(length // 2)
            with patch.object(b.getpass, "getpass", return_value=value):
                self.assertTrue(b.secret(confirm_new=True) == value.encode())

    def test_corrupt_manifest_or_untrusted_archive_path_rejected(self):
        for name in ("../escape", "/etc/passwd", "a/../b"):
            with self.assertRaises(ValueError):
                b.safe_member(name)

    def test_lab_export_only_verified_ciphertext_without_overwriting(self):
        name = b.snapshot(self.root, self.key)
        vault = self.root / "backups"
        outside = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (vault / "do-not-export").write_bytes(b"synthetic")
        header = vault / ("header-" + b.now() + ".gpg")
        b.crypt(self.root, self.key, vault / "do-not-export", header)
        with patch.object(b.s, "private_file", side_effect=lambda path: path.lstat()):
            result = b.export_set(self.root, outside, self.key)
            self.assertEqual(result, outside / ("export-" + name))
            self.assertEqual({p.name for p in result.iterdir()}, {name, header.name})
            self.assertEqual(b.checksum(result / header.name), b.checksum(header))
            self.assertEqual({p.name for p in (result/name).iterdir()}, {p.name for p in (vault/name).iterdir()})
            for file in (result/name).iterdir():
                self.assertEqual(file.suffix, ".gpg")
                self.assertEqual(b.checksum(file), b.checksum(vault / name / file.name))
            with self.assertRaises(ValueError):
                b.export_set(self.root, outside, self.key)
        self.assertEqual(list(outside.iterdir()), [result])

    def test_lab_export_rejects_bad_key_and_unauthenticated_files(self):
        name = b.snapshot(self.root, self.key)
        vault = self.root / "backups"
        outside = Path(self.enterContext(tempfile.TemporaryDirectory()))
        header = vault / ("header-" + b.now() + ".gpg")
        header.write_bytes(b"synthetic")
        with patch.object(b.s, "private_file", side_effect=lambda path: path.lstat()):
            for key in (self.key, secrets.token_urlsafe(32).encode()):
                with self.assertRaises(ValueError):
                    b.export_set(self.root, outside, key)
            (vault / name / "extra.gpg").write_bytes(b"synthetic")
            with self.assertRaises(ValueError):
                b.export_set(self.root, outside, self.key)
        self.assertEqual(list(outside.iterdir()), [])

    def test_no_key_files_in_index(self):
        result=subprocess.check_output(["git","ls-files","-z"],cwd=Path(__file__).resolve().parents[2])
        for path in result.split(b"\0"):
            self.assertNotRegex(path,rb"(?i)(\.keyfile|\.luks|\.gpg|\.age|\.luksheader|/volume\.json)$")


if __name__ == "__main__":
    unittest.main()
