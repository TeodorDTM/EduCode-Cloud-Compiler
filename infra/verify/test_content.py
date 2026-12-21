"""Private, finite fixtures only. No privileges, daemon or real student data."""
import os
from pathlib import Path
import stat
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import backup as b


class Content(unittest.TestCase):
    def setUp(self):
        self.base = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.home = self.base / "home"
        self.home.mkdir()
        self.out = self.base / "out"
        self.file = self.base / "fixture.tar"
        self.guard = self.base / "outside"
        self.guard.write_bytes(b"untouched")

    def archive(self, *rows):
        with tarfile.open(self.file, "w") as archive:
            for name, kind, target in rows:
                entry = tarfile.TarInfo(name)
                entry.type = kind
                entry.linkname = target
                entry.mode = 0o6777
                entry.pax_headers = {"SCHILY.xattr.user.demo": "untrusted"}
                archive.addfile(entry)

    def test_cross_student_legacy_link_and_amplification_refused(self):
        import recovery_tree as rt
        for sid in ("7", "8"):
            (self.home / "students" / sid / "home").mkdir(parents=True)
        file = self.home / "students/7/home/data"
        file.write_bytes(b"synthetic")
        alias = self.home / "students/8/home/alias"
        os.link(file, alias)
        with self.assertRaises(ValueError):
            b.tree(self.home, False, copy_to=self.out)
        self.assertFalse(self.out.exists())
        alias.unlink()
        os.link(file, file.parent/"alias")
        with patch.object(rt, "MAX_DUPLICATED", 3), self.assertRaises(ValueError):
            b.tree(self.home, False)

    def test_archive_file_and_checksum_never_read_aliases(self):
        self.file.symlink_to(self.guard)
        with self.assertRaises(ValueError):
            b.extract(self.file, self.out)
        with self.assertRaises(ValueError):
            b.checksum(self.file)
        self.file.unlink()
        os.mkfifo(self.file)
        with self.assertRaises(ValueError):
            b.checksum(self.file)
        with patch.object(b.subprocess, "run", side_effect=AssertionError), self.assertRaises(ValueError):
            b.crypt(self.base, b"fixture", self.file, self.base/"output")

    def test_external_hardlink_refused_before_hashing(self):
        os.link(self.guard, self.home / "alias")
        with self.assertRaises(ValueError):
            b.tree(self.home, False)

    def test_symlink_root_is_never_an_input(self):
        redirect = self.base / "redirect"
        redirect.symlink_to(self.home)
        with self.assertRaises(ValueError):
            b.tree(redirect, False)

    def test_gnu_tar_privileges_are_never_applied(self):
        self.archive(("folder", tarfile.DIRTYPE, ""), ("folder/file", tarfile.REGTYPE, ""))
        b.extract(self.file, self.out)
        for path, mode in ((self.out / "folder", 0o700), (self.out / "folder/file", 0o600)):
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), mode)
            self.assertNotIn("user.demo", os.listxattr(path))

    def test_special_members_denied(self):
        for kind in (tarfile.FIFOTYPE, tarfile.CHRTYPE, tarfile.BLKTYPE, b"Z"):
            with self.subTest(kind=kind):
                self.archive(("node", kind, ""))
                dest = self.base / kind.hex()
                with self.assertRaises(ValueError):
                    b.extract(self.file, dest)
                self.assertFalse(os.path.lexists(dest / "node"))

    def test_tar_traversal_duplicates_pivots_and_link_chains(self):
        regular = ("file", tarfile.REGTYPE, "")
        link = ("parent", tarfile.SYMTYPE, str(self.base))
        cases = [
            [("../outside", tarfile.REGTYPE, "")], [(str(self.guard), tarfile.REGTYPE, "")],
            [regular, ("./file", tarfile.REGTYPE, "")], [link, ("parent/outside", tarfile.REGTYPE, "")],
            [link, ("copy", tarfile.LNKTYPE, "parent")], [link, ("copy", tarfile.LNKTYPE, "parent/outside")],
            [("alias", tarfile.LNKTYPE, "../outside")], [("x"*256, tarfile.REGTYPE, "")],
            [("a/"*130 + "file", tarfile.REGTYPE, "")],
        ]
        for n, rows in enumerate(cases):
            with self.subTest(n=n):
                self.archive(*rows)
                with self.assertRaises((ValueError, OSError)):
                    b.extract(self.file, self.base / str(n))
                self.assertEqual(self.guard.read_bytes(), b"untouched")

    def test_legacy_internal_hardlink_is_an_independent_copy(self):
        self.archive(("file", tarfile.REGTYPE, ""), ("copy", tarfile.LNKTYPE, "file"))
        b.extract(self.file, self.out)
        self.assertFalse((self.out / "file").samefile(self.out / "copy"))

    def test_fifo_links_and_byte_names_round_trip_without_privileges(self):
        names = ["line\nbreak", os.fsdecode(b"raw-\xff"), "n"*255]
        for name in names:
            (self.home / name).write_bytes(b"synthetic")
        file = self.home / names[0]
        file.chmod(0o6755)
        os.setxattr(file, "user.demo", b"untrusted")
        os.link(file, self.home / "other")
        (self.home / "link").symlink_to(self.guard)
        os.mkfifo(self.home / "fifo")
        omitted = {"endpoints": 0}
        with tarfile.open(self.file, "x:", format=tarfile.GNU_FORMAT) as archive:
            digest = b.tree(self.home, False, archive=archive, omitted=omitted)
        self.assertEqual(omitted["endpoints"], 1)
        b.extract(self.file, self.out)
        copy = self.base / "copy"
        self.assertEqual(b.tree(self.home, False, copy_to=copy), digest)
        for folder in (self.out, copy):
            self.assertEqual(b.tree(folder, False), digest)
            self.assertEqual(set(os.listdir(folder)), {*names, "link", "other"})
            self.assertEqual(os.readlink(folder / "link"), str(self.guard))
            self.assertFalse((folder / "other").samefile(folder / names[0]))
            for name in names:
                self.assertEqual((folder / name).read_bytes(), b"synthetic")
                self.assertEqual(stat.S_IMODE((folder / name).stat().st_mode), 0o600)
                self.assertNotIn("user.demo", os.listxattr(folder / name))
        self.assertEqual(self.guard.read_bytes(), b"untouched")

    def test_socket_and_device_metadata_is_skipped_before_open_for_io(self):
        import recovery_tree as rt
        modes = {}
        for mode in (stat.S_IFCHR, stat.S_IFBLK, stat.S_IFSOCK):
            node = self.home / str(mode)
            node.touch()
            modes[node.stat().st_ino] = mode
        real = os.fstat

        def metadata(fd):
            meta = real(fd)
            if meta.st_ino in modes:
                return os.stat_result((modes[meta.st_ino], *tuple(meta)[1:]))
            return meta

        omitted = {"endpoints": 0}
        with patch.object(os, "fstat", metadata), patch.object(rt, "regular", side_effect=AssertionError):
            b.tree(self.home, False, copy_to=self.out, omitted=omitted)
        self.assertEqual(omitted["endpoints"], 3)
        self.assertFalse(any(self.out.iterdir()))

    def test_bounded_sparse_input_rejected_before_io(self):
        import recovery_tree as rt
        with (self.home / "sparse").open("xb") as file:
            file.truncate(8192)
        with patch.object(rt, "MAX_HOLES", 1024), patch.object(rt, "regular", side_effect=AssertionError):
            with self.assertRaises(ValueError):
                b.tree(self.home, False)

    def test_depth_width_count_size_and_time_are_bounded(self):
        import recovery_tree as rt
        folder = self.home / "sub"
        folder.mkdir()
        (folder / "file").write_bytes(b"data")
        (self.home / "second").touch()
        for field in ("MAX_FILE", "MAX_TOTAL", "MAX_DEPTH", "MAX_PENDING", "MAX_ENTRIES"):
            with self.subTest(field=field), patch.object(rt, field, 1), self.assertRaises(ValueError):
                b.tree(self.home, False)
        with patch.object(rt.time, "monotonic", side_effect=[0, 0, 8000]), self.assertRaises(ValueError):
            b.tree(self.home, False)

    def test_archive_header_and_logical_data_limits(self):
        import recovery_tree as rt
        self.archive(("file", tarfile.REGTYPE, ""))
        with patch.object(rt, "MAX_HEADER", 512), self.assertRaises(ValueError):
            b.extract(self.file, self.out)
        (self.home / "text").write_bytes(b"text")
        with tarfile.open(self.file, "w") as archive:
            archive.add(self.home / "text", "text")
        with patch.object(rt, "MAX_TOTAL", 3), self.assertRaises(ValueError):
            b.extract(self.file, self.base / "oversize")

    def test_old_gnu_archive_keeps_tree_digest(self):
        (self.home / "text").write_bytes(b"text")
        os.link(self.home / "text", self.home / "alias")
        (self.home / "link").symlink_to("/nowhere")
        with (self.home / "holes").open("wb") as file:
            file.seek(65535)
            file.write(b"x")
        subprocess.run(["tar", "--create", "--numeric-owner", "--xattrs", "--xattrs-include=*",
                        "--acls", "--sparse", "--one-file-system", "-f", self.file, "-C", self.home, "."],
                       check=True, timeout=5)
        b.extract(self.file, self.out)
        self.assertEqual(b.tree(self.home, False), b.tree(self.out, False))

    def test_platform_restore_cannot_include_a_home(self):
        self.archive(("students", tarfile.DIRTYPE, ""), ("students/7", tarfile.DIRTYPE, ""),
                     ("students/7/home", tarfile.DIRTYPE, ""))
        with self.assertRaises(ValueError):
            b.extract(self.file, self.out, True)

    def test_decrypt_refuses_redirected_special_or_aliased_input_before_gpg(self):
        path = self.home / "input"
        with patch.object(b.subprocess, "run", side_effect=AssertionError):
            for create in (lambda: os.mkfifo(path), lambda: path.symlink_to(self.guard),
                           lambda: os.link(self.guard, path)):
                create()
                with self.assertRaises(ValueError):
                    b.crypt(self.base, b"fixture", path, self.out, True)
                path.unlink()

    def test_health_and_prune_share_bounded_stamp_check(self):
        stamp = self.home / "last-success"
        with patch.object(b.s, "private_file", side_effect=lambda path: path.lstat()):
            for create in (lambda: os.mkfifo(stamp), lambda: stamp.symlink_to(self.guard),
                           lambda: stamp.write_bytes(b"x"*70)):
                create()
                with self.assertRaises(ValueError):
                    b.s.last_success(self.home)
                stamp.unlink()
            stamp.write_text("20261222T123456123456Z\n")
            self.assertEqual(b.s.last_success(self.home), "20261222T123456123456Z")

    def test_no_follow_on_directory_swap(self):
        import recovery_tree as rt
        folder = self.home / "sub"
        folder.mkdir()
        (folder / "local").write_bytes(b"text")
        original = rt.Budget.children

        def swap(budget, fd):
            names = original(budget, fd)
            if names == ["local"] and not folder.is_symlink():
                folder.rename(self.base / "previous")
                folder.symlink_to(self.base)
            return names

        with patch.object(rt.Budget, "children", swap), self.assertRaises(ValueError):
            b.tree(self.home, False)
        self.assertEqual(self.guard.read_bytes(), b"untouched")


if __name__ == "__main__":
    unittest.main()
