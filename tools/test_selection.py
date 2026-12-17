"""Exercise the runner against synthetic files, never the real lab."""
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import run_tests


class Selection(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(run_tests, "ROOT", self.root))
        self.output = self.enterContext(redirect_stderr(StringIO()))
        self.enterContext(redirect_stdout(self.output))

    def test_missing_path_and_unclassified_test_fail(self):
        file = self.root / "example.test.js"
        with patch.object(run_tests, "SUITES", {"demo": {"example.test.js": 1}}), \
                patch.object(run_tests, "PATTERNS", ["*.test.js"]), patch.object(run_tests, "LEGACY", set()):
            self.assertFalse(run_tests.run_suite("demo"))
            file.write_text("require('node:test')('ok', () => {});")
            self.assertTrue(run_tests.run_suite("demo"))
            self.assertTrue(run_tests.inventory())
            (self.root / "extra.test.js").touch()
            self.assertFalse(run_tests.inventory())
            self.assertIn("extra.test.js", self.output.getvalue())

    def test_node_failure_import_error_empty_skip_and_count_drop(self):
        file = self.root / "example.test.js"
        for code in ["throw Error('failed')", "require('./absent')", "",
                     "require('node:test').skip('skip', () => {})",
                     "require('node:test')('broken', () => { throw Error('failed') })"]:
            with self.subTest(code=code):
                file.write_text(code)
                self.assertFalse(run_tests.node_file(file, 1)[0])
        file.write_text("require('node:test')('only one', () => {});")
        self.assertFalse(run_tests.node_file(file, 2)[0])

    def test_python_import_error_and_no_cases(self):
        for name, code in [("test_bad.py", "import no_such_educode_module"),
                           ("test_empty.py", "")]:
            file = self.root / name
            file.write_text(code)
            self.assertFalse(run_tests.python_file(file, 1)[0])


if __name__ == "__main__":
    unittest.main()
