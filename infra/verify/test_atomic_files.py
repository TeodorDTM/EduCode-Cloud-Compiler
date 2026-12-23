"""Run the actual isolated helper against synthetic files, never a daemon."""
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import sys

SOURCE = (Path(__file__).resolve().parents[2] / "manager/files.py").read_text()
LIMITS = dict(ms=15000, entries=2048, bytes=16 << 20, file=8 << 20, name=255, depth=32, listing=512)
TOKEN = 'a' * 32
SHARED = """
class ctypes:
    def CDLL(*args, **kw): return ctypes
    def renameat2(*args): return -1
    def get_errno(): return errno.EINVAL
"""


class AtomicFiles(unittest.TestCase):
    def setUp(self):
        work = self.enterContext(tempfile.TemporaryDirectory())
        self.home = Path(work) / "student"
        self.home.mkdir()
        self.file = self.home / "main.py"
        self.file.write_bytes(b"old")

    def run_file(self, op="upload", data=b"new", target=None, inject="", **args):
        path = str(target or self.file)
        request = dict(operation=op, home=str(self.home), path=path, token=TOKEN, limits=LIMITS, size=len(data))
        if op in ("inspect", "read", "write", "version"):
            request["filePath"] = path
        request.update(args)
        body = json.dumps(request).encode() + b'\n' + data
        out = io.StringIO()
        source = SOURCE.replace("try:\n    result = perform()", inject + "\ntry:\n    result = perform()")
        with patch.object(sys, "argv", ["guest"]), patch.object(sys, "stdin", io.TextIOWrapper(io.BytesIO(body))), \
                patch.object(sys, "stdout", out):
            try:
                exec(compile(source, "guest", "exec"), {})
            except SystemExit:
                pass
        return json.loads(out.getvalue())

    def version(self):
        return self.run_file("inspect")["version"]

    def intact(self, content=b"old"):
        self.assertEqual(self.file.read_bytes(), content)
        self.assertEqual(list(self.home.iterdir()), [self.file])

    def test_explicit_upload_choices_and_conditional_replace(self):
        v = self.version()
        self.assertEqual(self.run_file()["code"], "EXISTS")
        self.intact()
        self.assertEqual(self.run_file(choice="replace", baseVersion=v)["version"], self.version())
        self.assertEqual(self.run_file(choice="replace", baseVersion=v)["code"], "CONFLICT")
        self.intact(b"new")
        other = self.run_file(data=b"other", choice="keep")["fileName"]
        self.assertEqual((self.home / other).read_bytes(), b"other")
        self.assertEqual(other, "main (1).py")

    def test_failed_or_retried_save_and_same_mtime_external_edit(self):
        v = self.version()
        self.assertFalse(self.run_file("write")["success"])
        w = self.run_file("write", baseVersion=v)["version"]
        inode = self.file.stat().st_ino
        self.assertEqual(self.run_file("write", baseVersion=v)["version"], w)
        self.assertEqual(self.file.stat().st_ino, inode)
        t = self.file.stat().st_mtime_ns
        self.file.write_bytes(b"ext")
        os.utime(self.file, ns=(t, t))
        conflict = self.run_file("write", baseVersion=w)
        self.assertEqual(conflict["code"], "CONFLICT")
        self.assertEqual(conflict["version"], self.version())
        self.assertNotIn("content", conflict)
        self.intact(b"ext")

    def test_short_request_abort_disconnect_size_and_zero_bytes(self):
        for size in (4, 65537, LIMITS["file"] + 1):
            self.assertFalse(self.run_file(size=size, choice="replace", baseVersion=self.version())["success"])
            self.intact()
        self.assertTrue(self.run_file(data=b"", choice="replace", baseVersion=self.version())["success"])
        self.intact(b"")

    def test_data_flush_rename_space_inode_and_post_rename_directory_failure(self):
        for method, code, after in (("open", 122, False), ("fsync", 28, False), ("replace", 5, False),
                                    ("fsync", 5, True)):
            with self.subTest(method=method, after=after):
                inject = f"""
original = os.{method}
def fail(*a, **k):
    if ('{method}' == 'open' and not a[1] & os.O_CREAT or
            '{method}' == 'fsync' and stat.S_ISDIR(os.fstat(a[0]).st_mode) != {after}):
        return original(*a, **k)
    raise OSError({code}, 'private details')
os.{method} = fail
"""
                with patch.object(os, method, getattr(os, method)):
                    result = self.run_file(choice="replace", baseVersion=self.version(), inject=inject)
                self.assertFalse(result["success"])
                self.assertNotIn("private", str(result))
                if code in (28, 122):
                    self.assertEqual(result["code"], "NO_SPACE")
                self.intact(b"new" if after else b"old")

    def test_power_manager_and_sandbox_loss_model_before_and_after_publish(self):
        for method, after in (("fsync", False), ("replace", False), ("fsync", True)):
            self.file.write_bytes(b"old")
            # Simulate the persisted directory after loss of all finally handlers.
            def snapshot(*a, **kw):
                if method == "fsync" and stat_is_dir(a[0]) != after:
                    return original(*a, **kw)
                snapshots.append({p.name: p.read_bytes() for p in self.home.iterdir()})
                raise OSError()
            def stat_is_dir(fd):
                import stat
                return stat.S_ISDIR(os.fstat(fd).st_mode)
            snapshots = []
            original = getattr(os, method)
            with patch.object(os, method, snapshot):
                self.run_file(choice="replace", baseVersion=self.version())
            state, = snapshots
            for name, content in state.items():
                (self.home / name).write_bytes(content)
                (self.home / name).chmod(0o600)
            self.assertEqual([x["name"] for x in self.run_file("list", target=self.home)["result"]], ["main.py"])
            self.assertTrue(self.run_file("reap", target=self.home)["success"])
            self.intact(b"new" if after else b"old")

    def test_links_fifo_traversal_and_invalid_names(self):
        for name in ("../outside", "bad:name", "bad\nname", "a" * 256, ".synq-part-" + TOKEN):
            self.assertFalse(self.run_file(target=self.home/name)["success"])
        alias = self.home / 'alias'
        alias.symlink_to(self.home)
        self.assertFalse(self.run_file(target=alias/"new")["success"])
        alias.unlink()
        for create in (lambda: alias.symlink_to(self.file), lambda: os.link(self.file, alias), lambda: os.mkfifo(alias)):
            create()
            for op in ("write", "upload", "copy", "rename", "create"):
                self.assertFalse(self.run_file(op, target=alias, destination=str(self.home/"dst"))["success"])
            alias.unlink()
            self.intact()

    def test_create_template_copy_and_move_preserve_complete_files_only(self):
        for op in ("create", "copy", "rename"):
            self.assertFalse(self.run_file(op, destination=str(self.file))["success"])
        template = self.run_file("projectCreate", target=self.home, name="Test", fileName="main.py")
        self.assertTrue(template["success"])
        target = self.home / "Test" / "main.py"
        self.assertEqual(target.read_bytes(), b"new")
        self.assertEqual(target.stat().st_mode & 0o7777, 0o600)
        self.assertTrue(self.run_file("copy", destination=str(self.home/"copy"))["success"])
        self.assertEqual((self.home/"copy").read_bytes(), b"old")

    def test_publication_diagnostic_identifies_stage_and_errno_without_paths(self):
        for stage, inject in [
                ("renameat2", "class ctypes:\n    def CDLL(*args, **kw): raise OSError(13, 'private path')"),
                ("verify_temp", "def signature(meta): return object()")]:
            with self.subTest(stage=stage):
                result = self.run_file("create", target=self.home / "other", inject=inject)
                self.assertFalse(result["success"])
                self.assertEqual(result["stage"], stage)
                self.assertEqual(result.get("errno"), "EACCES" if stage == "renameat2" else None)
                self.assertNotRegex(str(result), "private|other")
                self.intact()

    def test_shared_create_keep_copy_template_and_replacement(self):
        created = self.home / "other"
        result = self.run_file("create", target=created, inject=SHARED)
        self.assertTrue(result["success"])
        self.assertEqual(result["publication"], "linkat")
        self.assertEqual(created.read_bytes(), b"new")
        self.assertEqual(created.stat().st_nlink, 1)
        self.assertEqual(result["version"], self.run_file("version", target=created)["version"])
        self.assertTrue(self.run_file(choice="keep", inject=SHARED)["success"])
        self.assertTrue(self.run_file("copy", destination=str(self.home/"copy"), inject=SHARED)["success"])
        self.assertTrue(self.run_file("projectCreate", target=self.home, name="Test", fileName="main.py",
                                      inject=SHARED)["success"])
        with patch.object(os, "link", side_effect=AssertionError()):
            self.assertTrue(self.run_file("write", baseVersion=self.version(), inject=SHARED)["success"])
            self.assertFalse(self.run_file("rename", destination=str(self.home/"moved"), inject=SHARED)["success"])
        self.assertEqual(self.file.read_bytes(), b"new")
        self.assertEqual((self.home/"copy").read_bytes(), b"old")
        self.assertFalse(list(self.home.rglob(".synq-part-*")))

    def test_shared_no_clobber_even_for_late_collision_and_failed_link(self):
        target = self.home/"other"
        link = os.link
        def claim(*args, **kwargs):
            target.symlink_to(self.file)
            return link(*args, **kwargs)
        with patch.object(os, "link", claim):
            self.assertEqual(self.run_file("create", target=target, inject=SHARED)["code"], "EXISTS")
        self.assertTrue(target.is_symlink())
        target.unlink()
        with patch.object(os, "link", side_effect=OSError(122, "private")):
            self.assertEqual(self.run_file("create", target=target, inject=SHARED)["code"], "NO_SPACE")
        with patch.object(os, "link", side_effect=AssertionError()):
            for name in ("EPERM", "EIO", "EXDEV", "EEXIST"):
                self.assertFalse(self.run_file("create", target=target, inject=SHARED.replace("EINVAL", name))["success"])
        self.intact()

    def test_shared_recovery_only_removes_exact_temp_with_confirmed_public_sibling(self):
        tmp = self.home / (".synq-part-" + TOKEN)
        target = self.home / "other"
        with patch.object(os, "unlink", side_effect=OSError(5, "private")):
            result = self.run_file("create", target=target, inject=SHARED)
        self.assertEqual(result["code"], "REAP_REQUIRED")
        self.assertEqual(target.read_bytes(), b"new")
        self.assertTrue(target.samefile(tmp))
        self.assertEqual(self.run_file("read", target=target)["code"], "UNSAFE")
        for arg in ({}, {"newName":self.file.name}, {"newName":"../other"}):
            self.assertFalse(self.run_file("reap", target=self.home, **arg)["success"])
            self.assertTrue(tmp.exists())
        os.link(target, self.home/"third")
        self.assertFalse(self.run_file("reap", target=self.home, newName=target.name)["success"])
        (self.home/"third").unlink()
        self.assertTrue(self.run_file("reap", target=self.home, newName=target.name)["success"])
        self.assertFalse(tmp.exists())
        self.assertEqual(target.stat().st_nlink, 1)
        self.assertEqual(target.read_bytes(), b"new")
        self.assertEqual(self.file.read_bytes(), b"old")

    def test_shared_keep_and_subtree_recovery(self):
        for op, args, intent, path in (
                ("upload", dict(choice="keep"), dict(newName="main.py", keep=True), "main (1).py"),
                ("copy", dict(target=self.home/"source", destination=str(self.home/"dst")),
                 dict(recursive="dst", newName="dst"), "dst/sub/a")):
            if op == "copy":
                (self.home/"source/sub").mkdir(parents=True)
                (self.home/"source/sub/a").write_bytes(b"new")
            with patch.object(os, "unlink", side_effect=OSError(5, "private")):
                self.assertEqual(self.run_file(op, inject=SHARED, **args)["code"], "REAP_REQUIRED")
            # One directory and two names for its file. A second walk would
            # needlessly exhaust the same entry budget.
            with patch.object(os, "scandir", wraps=os.scandir) as scans:
                self.assertTrue(self.run_file("reap", target=self.home, limits=dict(LIMITS, entries=3),
                                              **intent)["success"])
                self.assertEqual(scans.call_count, 2 if op == "copy" else 0)
            self.assertFalse(list(self.home.rglob(".synq-part-*")))
            self.assertEqual((self.home/path).read_bytes(), b"new")

    def test_reap_only_own_exact_regular_single_link(self):
        own = self.home / (".synq-part-" + TOKEN)
        other = self.home / (".synq-part-" + 'b'*32)
        other.write_bytes(b"other")
        own.symlink_to(self.file)
        self.assertFalse(self.run_file("reap", target=self.home)["success"])
        self.assertTrue(own.is_symlink())
        own.unlink()
        own.write_bytes(b"debris")
        own.chmod(0o600)
        self.assertTrue(self.run_file("reap", target=self.home)["success"])
        self.assertFalse(own.exists())
        self.assertTrue(other.exists())

    def test_partial_block_failure_unlinks_before_reply_and_failed_unlink_requests_reap(self):
        for cleanup_error in (False, True):
            with self.subTest(cleanup_error=cleanup_error):
                original = os.unlink

                def unlink(*args, **kwargs):
                    if cleanup_error:
                        raise OSError(5, "I/O")
                    return original(*args, **kwargs)

                inject = """
original = publish
def partial_write(fd, name, fill, before=None, data=None):
    def interrupted(target):
        target.write(data[:65536])
        target.flush()
        raise OSError(28, 'Space')
    return original(fd, name, interrupted, before, data)
publish = partial_write
"""
                with patch.object(os, "unlink", unlink):
                    failure = self.run_file(data=b"x"*131072, choice="replace", baseVersion=self.version(), inject=inject)
                self.assertEqual(failure["code"], "REAP_REQUIRED" if cleanup_error else "NO_SPACE")
                if cleanup_error:
                    self.assertTrue(self.run_file("reap", target=self.home)["success"])
                self.intact()

    def test_external_growth_conflicts_without_unbounded_read(self):
        base = self.version()
        with self.file.open("r+b") as output:
            output.truncate(100 << 20)
        result = self.run_file("write", baseVersion=base)
        self.assertEqual(result["code"], "CONFLICT")
        self.assertEqual(result["version"], self.run_file("inspect")["version"])
        self.assertEqual(self.file.stat().st_size, 100 << 20)

    def test_silent_short_write_never_publishes(self):
        inject = """
original = publish
def short(fd, name, fill, before=None, data=None):
    return original(fd, name, lambda f: f.write(b'x'), before, data)
publish = short
"""
        self.assertFalse(self.run_file(choice="replace", baseVersion=self.version(), inject=inject)["success"])
        self.intact()
