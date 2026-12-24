"""Run native test files with a per-file collection floor and no lab fallback."""
import argparse
from io import StringIO
from pathlib import Path
import re
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
PATTERNS = ("tests/**/*.test.*", "frontend/qa/**/*.test.*", "infra/verify/**/test_*.py", "tools/**/test_*.py")
LEGACY = {f"tests/{name}.test.js" for name in (
    "account-deletion-docker", "build-diagnostics-docker", "docker-files", "file-security-docker",
    "project-destinations-docker", "project-snippet-docker", "project-terminal-docker", "sudo-runtime-docker",
)}

# Counts include Node subtests. A passing file without registered cases is not a test.
SUITES = {
    "infra": {"infra/verify/test_offline.py": 56},
    "storage": {"infra/verify/test_retirement.py": 6, "infra/verify/test_storage.py": 12, "infra/verify/test_volume.py": 26,
                "infra/verify/test_backup.py": 14, "infra/verify/test_content.py": 18, "infra/verify/test_recovery.py": 24,
                "infra/verify/test_reboot.py": 15, "infra/verify/test_resilience.py": 12,
                "infra/verify/test_legacy_import.py": 7},
    "sandbox-host": {"infra/verify/test_sandbox_host.py": 33, "infra/verify/test_admin.py": 7,
                     "infra/verify/test_isolation_lab.py": 7, "infra/verify/test_containment.py": 11},
    "sandbox-node": {"tests/sandbox-verification.test.js": 106, "tests/sandbox-policy.test.js": 20},
    "manager": {"infra/verify/test_operations.py": 6, "infra/verify/test_atomic_files.py": 16,
                "infra/verify/test_publication_lab.py": 6, "infra/verify/test_transfer_lab.py": 2, "infra/verify/test_reconnect_lab.py": 4,
                "tests/downloads.test.js": 7, "tests/uploads.test.js": 11, "tests/publication.test.js": 15, "tests/supervision.test.js": 25, "tests/workers.test.js": 22,
                "tests/operation-limits.test.js": 14, "tests/manager.test.js": 16, "tests/interactive.test.js": 17,
                "tests/manager-boundary.test.js": 4, "infra/verify/test_manager.py": 12},
    "build-tabs": {"tests/build-diagnostics.test.js": 3, "tests/workspace-tab-order.test.js": 1},
    "app": {
        "tests/privacy-logs.test.js": 1, "tests/deletion.test.js": 16, "tests/revocation.test.js": 1, "tests/auth-controller.test.js": 7, "tests/auth-integration.test.js": 10,
        "tests/contact-policy.test.js": 3, "tests/mobile-viewport.test.js": 1,
        "tests/password-policy.test.js": 1, "tests/profile-actions.test.js": 4,
        "tests/settings.test.js": 4, "tests/terminal-sessions.test.js": 3,
        "tests/workspace-state.test.js": 12, "tests/workspace-terminals.test.js": 3,
    },
    "frontend": {"frontend/qa/privacy.test.cjs": 10, "frontend/qa/regression.test.cjs": 3, "frontend/qa/conflict.test.cjs": 9,
                 "frontend/qa/transfers.test.cjs": 10, "frontend/qa/live.test.cjs": 6, "frontend/qa/upload.test.cjs": 4},
    "tooling": {"tools/test_hygiene.py": 3, "tools/test_lab.py": 4, "tools/test_selection.py": 3},
    "loopback": {
        "tests/deletion-process.loopback.test.js": 1,
        "tests/reconnect.loopback.test.js": 2, "tests/transfers.loopback.test.js": 8, "tests/publication.loopback.test.js": 7,
        "tests/browser-fixtures.loopback.test.js": 2,
        "tests/account-settings.loopback.test.js": 9, "tests/security.loopback.test.js": 13,
        "tests/oauth.loopback.test.js": 7, "tests/project-destinations.loopback.test.js": 6,
        "tests/project-preview.loopback.test.js": 5,
    },
}


def inventory():
    found = {str(p.relative_to(ROOT)) for pattern in PATTERNS for p in ROOT.glob(pattern)}
    loopback = {str(p.relative_to(ROOT)) for p in (ROOT / "tests").glob("*.loopback.test.js")}
    known = [path for files in SUITES.values() for path in files]
    unexpected = found ^ (set(known) | LEGACY)
    unexpected |= loopback ^ set(SUITES.get("loopback", {}))
    if unexpected or len(known) != len(set(known)) or LEGACY.intersection(known):
        print("Check missing, duplicate or unclassified test files:", *sorted(unexpected), file=sys.stderr)
        return False
    return True


def node_file(path, minimum):
    # node:test emits TAP when imported by the file. The --test CLI also counts
    # a file registering zero tests as one success, masking a lost single case.
    result = subprocess.run(["node", "--test-reporter=tap", str(path)], cwd=ROOT, timeout=90,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    stats = dict(re.findall(r"^# (tests|pass) (\d+)$", result.stdout, re.M))
    total = int(stats.get("tests", 0))
    passed = int(stats.get("pass", 0))
    ok = result.returncode == 0 and passed == total and total >= minimum
    if not ok:
        print(result.stdout, file=sys.stderr)
    return ok, passed, total


def python_file(path, minimum):
    tests = unittest.TestLoader().discover(str(path.parent), pattern=path.name)
    log = StringIO()
    result = unittest.TextTestRunner(stream=log).run(tests)
    passed = result.testsRun - sum(map(len, (result.errors, result.failures, result.skipped,
                                            result.expectedFailures, result.unexpectedSuccesses)))
    ok = result.wasSuccessful() and passed == result.testsRun and passed >= minimum
    if not ok:
        print(log.getvalue(), file=sys.stderr)
    return ok, passed, result.testsRun


def run_suite(name):
    passed = total = 0
    success = True
    for filename, minimum in SUITES[name].items():
        path = ROOT / filename
        if not path.is_file() or path.is_symlink():
            print(f"Required file missing or unsafe: {filename}", file=sys.stderr)
            success = False
            continue
        runner = python_file if path.suffix == ".py" else node_file
        try:
            ok, count, collected = runner(path, minimum)
        except (OSError, ImportError, subprocess.TimeoutExpired) as error:
            print(f"{filename}: {error}", file=sys.stderr)
            success = False
            continue
        if not ok:
            print(f"FAIL {filename}: {count}/{collected} passed, minimum {minimum}", file=sys.stderr)
        success &= ok
        passed += count
        total += collected
    print(f"{'PASS' if success else 'FAIL'} {name}: {passed}/{total} passed", flush=True)
    return success


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("group", choices=["offline", "frontend", "loopback", "sandbox"])
    group = parser.parse_args().group
    if group == "offline":
        if not inventory():
            return 1
        check = subprocess.run([sys.executable, "-IB", "tools/check_repo.py"], cwd=ROOT)
        if check.returncode:
            return 1
        names = [name for name in SUITES if name != "loopback"]
    elif group == "sandbox":
        names = ["sandbox-node", "sandbox-host", "manager"]
    else:
        names = [group]
    results = [run_suite(name) for name in names]
    return int(not all(results))


if __name__ == "__main__":
    sys.exit(main())
