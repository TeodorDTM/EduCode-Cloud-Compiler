"""Old GNU tar semantics in authenticated, synthetic sets. No real device nodes."""
import hashlib
from io import BytesIO, StringIO
from contextlib import redirect_stderr
import json
import os
from pathlib import Path
import secrets
import stat
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import backup as b


class Legacy(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.name = b.now()
        self.vault = self.root / "backups" / self.name
        self.vault.mkdir(parents=True)
        self.recovery = self.root / "recovery"
        self.recovery.mkdir()
        self.key = secrets.token_urlsafe(32).encode()
        self.log = self.enterContext(redirect_stderr(StringIO()))

    def old_set(self, *, mismatch=False, pivot=False, special=True):
        payload = self.root / "payload.tar"
        text = b"synthetic"
        rows = [(".", tarfile.DIRTYPE, stat.S_IFDIR, None),
                ("data", tarfile.REGTYPE, stat.S_IFREG, hashlib.sha256(text).hexdigest()),
                ("link", tarfile.SYMTYPE, stat.S_IFLNK, "/outside-private")]
        if special:
            rows += [("node", tarfile.CHRTYPE, stat.S_IFCHR, os.makedev(1, 3)),
                     ("pipe", tarfile.FIFOTYPE, stat.S_IFIFO, None)]
        digest = hashlib.sha256()
        with tarfile.open(payload, "w") as archive:
            for name, kind, mode, value in rows:
                item = tarfile.TarInfo(name)
                item.type, item.mode = kind, 0o6755
                item.pax_headers = {"SCHILY.xattr.user.demo":"unsafe"}
                if kind == tarfile.SYMTYPE:
                    item.linkname = value
                if kind == tarfile.CHRTYPE:
                    item.devmajor, item.devminor = 1, 3
                if kind == tarfile.REGTYPE:
                    item.size = len(text)
                archive.addfile(item, BytesIO(text) if item.size else None)
                digest.update(json.dumps([name,mode,value]).encode()+b"\n")
            if pivot:
                archive.addfile(tarfile.TarInfo("link/child"))
        self.file = self.vault/("a"*32 + ".gpg")
        b.crypt(self.root, self.key, payload, self.file)
        item = dict(file=self.file.name, sha256=b.checksum(payload),
                    tree="0"*64 if mismatch else digest.hexdigest())
        platform_digest = hashlib.sha256()
        with tarfile.open(payload, "w") as archive:
            for name in b.PLATFORM:
                folder = tarfile.TarInfo(name)
                folder.type = tarfile.DIRTYPE
                archive.addfile(folder)
                platform_digest.update(json.dumps([name,stat.S_IFDIR,None]).encode()+b"\n")
        platform = dict(file="b"*32+".gpg", sha256=b.checksum(payload), tree=platform_digest.hexdigest())
        b.crypt(self.root, self.key, payload, self.vault/platform["file"])
        index = self.root / "manifest"
        index.write_text(json.dumps(dict(set=self.name, entries={"platform":platform,"home-7":item})))
        b.crypt(self.root, self.key, index, self.vault/"index.gpg")

    def test_strict_refusal_then_sanitized_quarantine(self):
        self.old_set()
        with self.assertRaisesRegex(b.s.Failure, "^legacy_unsupported$"):
            b.restore(self.root, self.name, self.key, "7")
        entries = b.restore(self.root, self.name, self.key, test=True, legacy=True)
        self.assertEqual(set(entries), {"platform", "home-7"})
        self.assertFalse(any(self.recovery.iterdir()))
        dest = b.restore(self.root, self.name, self.key, "7", legacy=True)
        self.assertEqual(dest.name, self.name+"-legacy-home-7")
        self.assertEqual(os.listdir(dest), ["data"])
        self.assertEqual((dest/"data").read_bytes(), b"synthetic")
        self.assertEqual(stat.S_IMODE((dest/"data").stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(dest.stat().st_mode), 0o700)
        self.assertNotIn("user.demo", os.listxattr(dest/"data"))
        self.assertNotIn("outside-private", self.log.getvalue())
        with self.assertRaises(ValueError):
            b.restore(self.root, self.name, self.key, "7", legacy=True)

    def test_legacy_rejects_mismatched_tree(self):
        self.old_set(mismatch=True)
        with self.assertRaisesRegex(b.s.Failure, "^legacy_tree_unverified$"):
            b.restore(self.root, self.name, self.key, "7", legacy=True)
        self.assertFalse(any(self.recovery.iterdir()))

    def test_no_pivot_even_in_quarantine(self):
        self.old_set(pivot=True)
        with self.assertRaisesRegex(b.s.Failure, "^legacy_tree_unverified$"):
            b.restore(self.root, self.name, self.key, "7", legacy=True)
        self.assertFalse(any(self.recovery.iterdir()))

    def test_legacy_requires_valid_authentication_before_extraction(self):
        self.old_set()
        self.file.write_bytes(self.file.read_bytes()[:-5])
        with patch.object(b,"extract",side_effect=AssertionError), self.assertRaises(ValueError):
            b.restore(self.root, self.name, self.key, "7", legacy=True)
        self.assertFalse(any(self.recovery.iterdir()))

    def test_legacy_mode_requires_explicit_id_and_original_format(self):
        with patch.object(b, "locked", side_effect=AssertionError):
            for args in (["restore-test"], ["backup", "--set", self.name], ["restore", "--set", "../"]):
                with self.assertRaises(SystemExit):
                    b.main([*args, "--legacy", "--apply"])
        with patch.object(b, "read_index", return_value={"version":2}), self.assertRaisesRegex(
                b.s.Failure, "^legacy_format_required$"):
            b.restore(self.root, self.name, self.key, "7", legacy=True)

    def test_external_link_alone_requires_legacy(self):
        self.old_set(special=False)
        with self.assertRaisesRegex(b.s.Failure, "^legacy_unsupported$"):
            b.restore(self.root, self.name, self.key, "7")
        self.assertFalse(any(self.recovery.iterdir()))


if __name__ == "__main__":
    unittest.main()
