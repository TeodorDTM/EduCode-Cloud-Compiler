"""Regression tests for the repository's inclusion rules and index check."""
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class Hygiene(unittest.TestCase):
    def test_ignore_rules(self):
        ignored = [
            ".env", "backend/.env.production", "infra/local.env", ".ssh/config",
            "id_ed25519", "key.pem", "cert.crt", "tokens.json", ".npmrc",
            "data/database.sqlite", "tmp.sqlite-wal", "backup.sql.gz", "students/1/home/a",
            "backups/projects", "infra/state/local.json", "infra/verify/RESULTS.md",
            "secrets.json", ".docker/config.json", "private.ppk", "debug.log.1", "backup.zip",
            "volume.json", "data.luks", "header.gpg", "private.keyfile", "disk.luksheader", "local.xfs", "node_modules/foo", ".venv/bin/python", "tools/__pycache__/x.pyc",
            "coverage/report", "build/main.o", ".idea/workspace.xml", ".DS_Store", "debug.log",
            "EduCode-Stage1.bundle", "frontend/qa/scene-A.webp", "frontend/qa/presentation.mp4",
            "tests/pdfjs-package/package/src", "tests/apply-security.cjs", "tests/backups/draft",
        ]
        wanted = [
            "package-lock.json", "skills-lock.json", ".env.example", "backend/.env.test.example",
            "infra/educode.env", "infra/setup-egress.sh", "infra/verify/t11-sentry.sh",
            "tests/example.test.js", "tests/security-fixture.cjs", "tests/fixtures/data/input.json",
            "tests/fixtures/example.sql", "tests/fixtures/example.zip", "tests/fixtures/preview-sample.pdf",
            "tests/preview-sample.docx", "backend/migrations/example.sql",
            "frontend/qa/regression.test.cjs", "frontend/assets/logo1.webp", "docker/Dockerfile",
        ]
        with tempfile.TemporaryDirectory() as repo:
            subprocess.run(["git", "init", "-q"], cwd=repo, check=True)
            Path(repo, ".gitignore").write_bytes((ROOT / ".gitignore").read_bytes())
            result = subprocess.run(["git", "-c", "core.excludesFile=/dev/null", "check-ignore",
                                     "--no-index", "--stdin"], cwd=repo, text=True, capture_output=True,
                                    input="\n".join(ignored + wanted) + "\n", check=True)
        self.assertCountEqual(result.stdout.splitlines(), ignored)

    def test_logging_check_reports_path_without_echoing_data(self):
        with tempfile.TemporaryDirectory() as repo:
            subprocess.run(["git", "init", "-q"], cwd=repo, check=True)
            folder = Path(repo, "backend/services")
            folder.mkdir(parents=True)
            (folder/"mail.js").write_text("console.error('test@example.test')")
            subprocess.run(["git", "add", "."], cwd=repo, check=True)
            result = subprocess.run(["python3", "-IB", ROOT / "tools/check_repo.py"],
                                    cwd=repo, text=True, capture_output=True)
            self.assertEqual(result.returncode, 1)
            self.assertIn("backend/services/mail.js", result.stderr)
            self.assertNotIn("example.test", result.stderr)

    def test_index_including_forced_and_staged_files(self):
        with tempfile.TemporaryDirectory() as repo:
            def git(*args):
                subprocess.run(["git", *args], cwd=repo, check=True, capture_output=True)

            def audit():
                return subprocess.run(["python3", "-IB", ROOT / "tools/check_repo.py"],
                                      cwd=repo, text=True, capture_output=True)

            git("init", "-q")
            Path(repo, ".gitignore").write_bytes((ROOT / ".gitignore").read_bytes())
            Path(repo, ".env.example").write_text("JWT_SECRET=\n")
            git("add", ".")
            self.assertEqual(audit().returncode, 0)
            for name in (".env.local", "db.sqlite", "id_rsa"):
                Path(repo, name).touch()
                git("add", "-f", name)
            # Never include an actual credential, even in a failing test.
            marker = "gh" + "p_" + "Z" * 36
            Path(repo, "config.js").write_text(marker)
            git("add", "config.js")
            Path(repo, "config.js").write_text("")
            result = audit()
            self.assertNotEqual(result.returncode, 0)
            for name in (".env.local", "db.sqlite", "id_rsa", "config.js"):
                self.assertIn(name, result.stderr)
            self.assertNotIn(marker, result.stderr)


if __name__ == "__main__":
    unittest.main()
