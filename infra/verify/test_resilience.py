"""Authenticated local sets with one faulty home and a healthy neighbour."""
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import secrets
import signal
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import backup as b
import volume


class Sets(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        for name in (*b.PLATFORM, "backups", "recovery"):
            (self.root/name).mkdir()
        self.vault = self.root / "backups"
        self.bad = self.root / "students/7/home"
        self.good = self.root / "students/8/home"
        self.bad.mkdir(parents=True)
        self.good.mkdir(parents=True)
        (self.good/"paper").write_bytes(b"ok")
        self.key = secrets.token_urlsafe(32).encode()
        # Simulate root ownership only on local, synthetic administrative files.
        self.enterContext(patch.object(b.s, "private_file", side_effect=lambda path: path.lstat()))

    def publish(self, reason, **limits):
        with patch.object(b, "HOME_LIMITS", b.HOME_LIMITS._replace(**limits)):
            name = b.snapshot(self.root, self.key)
        with tempfile.TemporaryDirectory(dir=self.root) as scratch:
            data = b.read_index(self.vault/name, Path(scratch), self.key)
        self.assertEqual(data["failed_homes"], {"7": reason})
        self.assertEqual(set(data["entries"]), {"home-8", "platform"})
        self.assertEqual(set(os.listdir(self.vault/name)),
                         {"index.gpg", *(e["file"] for e in data["entries"].values())})
        self.assertEqual(b.s.coverage(self.vault, name), dict(backup_status="partial", failed_homes={"7": reason}))
        result = b.restore(self.root, name, self.key, "8")
        self.assertEqual((result/"paper").read_bytes(), b"ok")
        with self.assertRaisesRegex(b.s.Failure, "^home_unavailable$"):
            b.restore(self.root, name, self.key, "7")
        return name

    def test_logical_size_and_incomplete_restore_test(self):
        (self.bad/"a").write_bytes(b"abc")
        (self.bad/"b").write_bytes(b"abc")
        name = self.publish("size", size=5)
        with self.assertRaisesRegex(b.s.Failure, "^backup_incomplete$"):
            b.restore(self.root, name, self.key, test=True)

    def test_entry_budget(self):
        for i in range(3):
            (self.bad/str(i)).touch()
        self.publish("entries", entries=2)

    def test_depth_budget(self):
        (self.bad/"d/d/d").mkdir(parents=True)
        self.publish("depth", depth=2)

    def test_deadline_includes_verification_and_restores_alarm(self):
        prepare = b.prepare_scope
        old = signal.getsignal(signal.SIGALRM)

        def delayed(base, *args):
            result = prepare(base, *args)
            if base == self.bad:
                signal.raise_signal(signal.SIGALRM)
            return result

        with patch.object(b, "prepare_scope", delayed):
            self.publish("time")
        self.assertEqual(signal.getsignal(signal.SIGALRM), old)
        self.assertEqual(signal.getitimer(signal.ITIMER_REAL), (0, 0))

    def test_redirected_home_does_not_block_neighbour(self):
        self.bad.rmdir()
        self.bad.symlink_to(self.good)
        self.publish("unverified")

    def test_failed_ciphertext_verification_is_never_published(self):
        unpack = b.unpack
        def damaged(directory, work, key, item, platform, **options):
            if not platform and not getattr(damaged, "once", False):
                damaged.once = True
                (directory / item["file"]).write_bytes(b"broken")
            return unpack(directory, work, key, item, platform, **options)
        with patch.object(b, "unpack", damaged):
            self.publish("unverified")

    def test_platform_failure_keeps_prior_pointer(self):
        stamp = self.vault / "last-success"
        stamp.write_text(b.now())
        original = stamp.read_bytes()
        with patch.object(b, "prepare_scope", side_effect=ValueError), self.assertRaises(ValueError):
            b.snapshot(self.root, self.key)
        self.assertEqual(stamp.read_bytes(), original)
        self.assertEqual(list(self.vault.iterdir()), [stamp])

    def test_partial_status_in_health_and_prune_protection(self):
        (self.bad/"a").write_bytes(b"abc")
        name = self.publish("size", size=2)
        out = StringIO()
        with patch.object(b.s,"ROOT", self.root), patch.object(b.s,"MAPPER", self.root/"absent"), \
                patch.object(b.s,"verify"), patch.object(b.s,"pin",return_value=dict(kind="lv")), \
                patch.object(volume,"trusted"), redirect_stdout(out):
            volume.health()
        data = json.loads(out.getvalue())
        self.assertEqual(data["failed_homes"], {"7":"size"})
        self.assertEqual(data["last_backup"], name)
        older = self.vault/"20000101T000000000000Z"
        older.mkdir()
        with patch.object(b, "confirm", side_effect=AssertionError), self.assertRaises(ValueError):
            b.prune(self.root, 1)
        self.assertTrue(older.exists())

    def test_unknown_stale_or_invalid_health(self):
        name = b.now()
        self.assertEqual(b.s.coverage(self.vault, name)["backup_status"], "unknown")
        for record in [dict(set="old", failed_homes={}), dict(set=name, failed_homes={"1":"secret"}),
                       dict(set=name, failed_homes={"../":"time"})]:
            (self.vault/"last-coverage").write_text(json.dumps(record))
            with self.assertRaises(ValueError):
                b.s.coverage(self.vault, name)

    def test_partial_sets_never_count_towards_complete_retention(self):
        first = b.snapshot(self.root, self.key)
        previous = b.snapshot(self.root, self.key)
        (self.bad/"large").write_bytes(b"abc")
        partial = self.publish("size", size=2)
        current = b.snapshot(self.root, self.key)
        self.assertEqual(b.s.coverage(self.vault, current), dict(backup_status="complete", failed_homes={}))
        with patch.object(b, "secret", return_value=self.key), patch.object(b,"trusted"), \
                patch.object(b,"confirm") as confirm:
            b.prune(self.root, 3)
            confirm.assert_not_called()
            b.prune(self.root, 2)
            confirm.assert_called_once_with("PRUNE 1 KEEP 3")
        self.assertFalse((self.vault/first).exists())
        self.assertTrue(all((self.vault/name).is_dir() for name in (previous, partial, current)))

    def test_export_preserves_authenticated_partial_coverage(self):
        (self.bad/"large").write_bytes(b"abc")
        name = self.publish("size", size=2)
        header = self.vault / ("header-"+b.now()+".gpg")
        b.crypt(self.root, self.key, self.good/"paper", header)
        outside = self.root/"outside"
        outside.mkdir()
        with redirect_stderr(StringIO()) as log:
            dest = b.export_set(self.root, outside, self.key)
        self.assertIn("Export incomplet", log.getvalue())
        self.assertNotIn("last-coverage", os.listdir(dest))
        with tempfile.TemporaryDirectory(dir=self.root) as scratch:
            data = b.read_index(dest/name, Path(scratch), self.key)
        self.assertEqual(data["failed_homes"], {"7":"size"})

    def test_manifest_rejects_contradictory_outcomes(self):
        name = b.now()
        for failed in ({"7":"time"}, {"8":"raw text"}, {"bad/path":"time"}):
            with self.assertRaises(ValueError):
                b.validate_index(dict(set=name, version=2, entries={"platform":{}, "home-7":{}},
                                      failed_homes=failed), name)


if __name__ == "__main__":
    unittest.main()
