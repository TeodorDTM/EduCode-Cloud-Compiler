"""Offline recovery tests. No real mount, device, service or key."""
from contextlib import ExitStack, nullcontext, redirect_stdout
from io import StringIO
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
import storage as s
import volume as v
from test_storage import Fixture
import reboot_copy as r


class Recovery(unittest.TestCase):
    def setUp(self):
        self.base = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.source = self.base / "data.luks"
        self.source.write_bytes(b"synthetic-original")
        self.pin = self.base / "volume.json"
        self.record = {"kind": "loop", "uuid": "b380979a-877d-42ea-99a5-75a0a9ef33e8"}
        self.pin.write_text(json.dumps(self.record))
        self.raw = Path("/dev/loop17")
        for obj, key, value in [(s, "LOOP", self.source), (s, "PIN", self.pin),
                                (s, "ROOT", self.base / "mount"), (r, "BASE", self.base / "reboot")]:
            self.enterContext(patch.object(obj, key, value))
        self.run = self.enterContext(patch.object(v, "run"))
        self.query = self.enterContext(patch.object(s, "query", side_effect=AssertionError))
        self.enterContext(patch.object(v, "locked", return_value=nullcontext()))
        self.enterContext(patch.object(v, "trusted"))
        self.enterContext(patch.object(s, "pin", side_effect=lambda: json.loads(self.pin.read_text())))
        self.enterContext(patch.object(s, "private_file", side_effect=lambda p: p.lstat()))
        self.confirm = self.enterContext(patch.object(v, "confirm"))
        self.stopped = self.enterContext(patch.object(v, "stopped"))
        self.verify = self.enterContext(patch.object(s, "verify", return_value=self.raw))
        self.enterContext(redirect_stdout(StringIO()))

    def test_dry_runs_are_offline(self):
        for verb in ("prepare", "activate"):
            r.main([verb, "--dry-run"])
            r.main([verb])
        self.assertFalse(r.BASE.exists())
        for fn in (self.run, self.verify, self.query, self.confirm, self.stopped):
            fn.assert_not_called()

    def test_live_services_or_missing_proof_prevent_writes(self):
        self.stopped.side_effect = ValueError()
        with self.assertRaises(ValueError):
            r.prepare()
        self.stopped.side_effect = None
        self.verify.side_effect = ValueError()
        with self.assertRaises(ValueError):
            r.prepare()
        self.run.assert_not_called()
        self.assertFalse(r.BASE.exists())

    def test_refuse_all_existing_paths_on_initial_provision(self):
        r.BASE.mkdir()
        (r.BASE / "data.luks").symlink_to(self.source)
        with self.assertRaises((ValueError, FileExistsError)):
            r.provision(self.record)
        self.run.assert_not_called()
        self.assertEqual(self.source.read_bytes(), b"synthetic-original")

    def test_refuse_occupied_mapping_or_signature(self):
        with patch.object(r, "vacant", side_effect=ValueError), self.assertRaises(ValueError):
            r.provision(self.record)
        self.run.assert_not_called()
        with patch.object(r, "vacant"), patch.object(v, "attach", return_value=self.raw), \
                patch.object(v, "blank", side_effect=ValueError), self.assertRaises(ValueError):
            r.provision(self.record)
        self.run.assert_not_called()

    def test_confirmation_required_before_creation(self):
        self.confirm.side_effect = ValueError()
        with patch.object(r, "vacant"), self.assertRaises(ValueError):
            r.provision(self.record)
        self.assertFalse(r.BASE.exists())
        self.run.assert_not_called()

    def test_never_copy_to_existing_signature_or_unverified_target(self):
        with patch.object(r, "target_proof", side_effect=ValueError), self.assertRaises(ValueError):
            r.clone(self.raw, self.record)
        self.run.assert_not_called()
        with patch.object(r, "target_proof"), patch.object(v, "blank", side_effect=ValueError), \
                self.assertRaises(ValueError):
            r.clone(self.raw, self.record)
        self.run.assert_not_called()

    def test_copy_failure_remounts_only_source_and_does_not_close_it(self):
        def command(*args, **kwargs):
            if args[0] == "xfs_copy":
                self.assertEqual(args[-2:], (s.MAPPER, r.MAPPER))
                raise subprocess.CalledProcessError(1, ["xfs_copy"])
        self.run.side_effect = command
        with patch.object(r, "target_proof"), patch.object(v, "blank"), patch.object(r, "readonly"), \
                patch.object(r, "logdir", return_value=nullcontext(self.base)), \
                self.assertRaises((ValueError, subprocess.CalledProcessError)):
            r.clone(self.raw, self.record)
        self.assertEqual([x.args[0] for x in self.run.call_args_list], ["mount", "xfs_copy", "mount"])
        self.assertIn("remount,rw", self.run.call_args.args)
        self.assertEqual(self.run.call_args.args[-1], s.ROOT)

    def test_ro_proof_mandatory(self):
        with patch.object(r, "target_proof"), patch.object(v, "blank"), \
                patch.object(r, "readonly", side_effect=ValueError), \
                patch.object(r, "logdir", return_value=nullcontext(self.base)), self.assertRaises(ValueError):
            r.clone(self.raw, self.record)
        self.assertFalse(any(c.args[0] == "xfs_copy" for c in self.run.call_args_list))

    def test_difference_refuses_publication(self):
        with patch.object(subprocess, "run", return_value=Mock(stdout=b"difference", stderr=b"")) as compare, \
                self.assertRaises(ValueError):
            r.compare(self.base)
        self.assertIn("--dry-run", compare.call_args.args[0])
        self.assertNotIn("--delete", compare.call_args.args[0])

    def test_activation_refuses_missing_proof(self):
        with patch.object(s, "no_spill"), patch.object(r, "vacant"), self.assertRaises((OSError, ValueError)):
            r.activate()
        self.assertEqual(s.pin(), self.record)
        self.assertEqual(self.source.read_bytes(), b"synthetic-original")
        self.run.assert_not_called()

    def test_new_mapping_identity_is_distinct_from_production(self):
        with ExitStack() as stack:
            f = Fixture(stack)
            self.verify.side_effect = None
            self.assertTrue(s.mapping(f.dm, f.pin))
            with self.assertRaises(ValueError):
                s.mapping(f.dm, f.pin, name=r.NAME, loop_file=r.BASE / "data.luks")
            f.ids[r.MAPPER] = "253:7"
            target = r.BASE / "data.luks"
            (f.dm / "dm/name").write_text(r.NAME)
            (f.dm / "dm/uuid").write_text("CRYPT-LUKS2-" + f.pin["uuid"].replace("-", "") + "-" + r.NAME)
            (f.slave / "loop/backing_file").write_text(str(target))
            f.status = f.status.replace(str(s.MAPPER), str(r.MAPPER)).replace(str(s.LOOP), str(target))
            self.assertEqual(s.mapping(f.dm, f.pin, name=r.NAME, loop_file=target), Path(f.device))
            with self.assertRaises(ValueError):
                s.mapping(f.dm, f.pin)

    def candidate(self):
        r.BASE.mkdir()
        target = r.BASE / "data.luks"
        target.write_bytes(b"synthetic-copy")
        record = dict(kind="loop", uuid="0da33fa5-e97a-4183-83ea-0a0a98e0669c",
                      original=self.record, original_inode=self.source.stat().st_ino, inode=target.stat().st_ino)
        for name in ("copy.json", "copied.json"):
            r.write_new(r.BASE / name, record)
        self.enterContext(patch.object(v, "attach", return_value=self.raw))
        self.enterContext(patch.object(s, "check_loop"))
        self.enterContext(patch.object(r, "open_target"))
        self.enterContext(patch.object(r, "close_target"))
        self.enterContext(patch.object(r, "preflight", return_value=self.record))
        self.enterContext(patch.object(r, "vacant", side_effect=lambda p: s.require(
            p in (r.MAPPER, s.MAPPER) or not p.exists())))
        self.enterContext(patch.object(v, "bare"))
        self.enterContext(patch.object(s, "no_spill"))
        self.enterContext(patch.object(s, "service_paths"))
        self.enterContext(patch.object(s, "check_header"))
        self.enterContext(patch.object(v, "mount_volume"))
        self.query.side_effect = None
        self.query.return_value = ""
        return record

    def test_prepare_reopens_and_compares_before_marking_ready(self):
        record = self.candidate()
        stamp = r.BASE / "verified.json"
        with patch.object(r, "check_copy", side_effect=ValueError), self.assertRaises(ValueError):
            r.prepare()
        self.assertFalse(stamp.exists())
        with patch.object(r, "check_copy") as check:
            r.prepare()
            check.assert_called_once_with(self.raw, record, compare_live=True)
        self.assertEqual(r.read_record(stamp), record)
        self.assertEqual(s.pin(), self.record)
        self.assertEqual(self.source.read_bytes(), b"synthetic-original")

    def test_activation_rechecks_and_retains_source_after_restart(self):
        record = self.candidate()
        r.write_new(r.BASE / "verified.json", record)
        with patch.object(r, "check_copy") as check:
            r.activate()
            check.assert_called_once_with(self.raw, record, compare_live=False)
        self.assertEqual(self.source.read_bytes(), b"synthetic-copy")
        self.assertEqual((r.BASE / "previous.luks").read_bytes(), b"synthetic-original")
        self.assertEqual(s.pin(), {"kind": "loop", "uuid": record["uuid"]})
        self.assertEqual(record["original"], self.record)

    def test_no_switch_on_failed_unlock_or_rejected_confirmation(self):
        record = self.candidate()
        r.write_new(r.BASE / "verified.json", record)
        with patch.object(r, "open_target", side_effect=ValueError), self.assertRaises(ValueError):
            r.activate()
        self.confirm.side_effect = ValueError()
        with patch.object(r, "check_copy"), self.assertRaises(ValueError):
            r.activate()
        self.assertEqual(s.pin(), self.record)
        self.assertEqual(self.source.read_bytes(), b"synthetic-original")

    def test_resume_only_own_files_between_renames(self):
        record = self.candidate()
        r.write_new(r.BASE / "verified.json", record)
        self.source.rename(r.BASE / "previous.luks")
        self.source.write_bytes(b"unexpected")
        with patch.object(r, "check_copy"), self.assertRaises(ValueError):
            r.activate()
        self.assertEqual(self.source.read_bytes(), b"unexpected")
        self.assertEqual(s.pin(), self.record)


if __name__ == "__main__":
    unittest.main()
