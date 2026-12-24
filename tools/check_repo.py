"""Check Git's index, including forced additions. Report paths, never matching lines."""
import os
import subprocess
import sys

# High-confidence formats only. This is a tripwire, not a general secret scanner.
PATTERNS = [
    r"AGE-SECRET-KEY-1[0-9A-Z]{50,}|-----BEGIN [P]GP PRIVATE KEY BLOCK-----",
    r"(BACKUP_KEY|LUKS_PASSPHRASE|VOLUME_KEY)[[:space:]]*=[[:space:]]*[A-Za-z0-9_+/-]{12,}",
    r"-----BEGIN ([A-Z0-9]+ )*PRIVATE KEY-----",
    r"(AKIA|ASIA)[A-Z0-9]{16}|gh[pousr]_[a-zA-Z0-9]{36}|github_pat_[a-zA-Z0-9_]{40,}",
    r"AIza[0-9A-Za-z_-]{35}|GOCSPX-[0-9A-Za-z_-]{20,}|sk-(proj-)?[a-zA-Z0-9_-]{32,}",
    r"glpat-[a-zA-Z0-9_-]{20,}|npm_[a-zA-Z0-9]{36,}|xox[baprs]-[a-zA-Z0-9-]{15,}",
    r"sk_live_[a-zA-Z0-9]{16,}",
    r"eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{16,}",
    r"https?://[^/@:[:space:]]+:[^/@[:space:]]+@",
    r"""(JWT_SECRET|EMAIL_PASS|[A-Z_]+_CLIENT_SECRET|API_KEY|_authToken)["']?[[:space:]]*[:=][[:space:]]*["']?[A-Za-z0-9_+/-]{8,}""",
]


def check():
    ignored = subprocess.check_output(
        ["git", "ls-files", "-ci", "-z", "--exclude-per-directory=.gitignore"])
    # git grep returns 1 for no matches and >1 for a command error.
    matches = subprocess.run(["git", "grep", "--cached", "-IlzE", "-e", "|".join(PATTERNS)],
                             stdout=subprocess.PIPE, env={**os.environ, "LC_ALL": "C"})
    if matches.returncode not in (0, 1):
        matches.check_returncode()
    bad = False
    for reason, paths in [("Forbidden path", ignored), ("Possible secret", matches.stdout)]:
        for path in paths.split(b"\0"):
            if path:
                print(f"{reason}: {os.fsdecode(path)!r}", file=sys.stderr)
                bad = True
    logs = subprocess.run(["git", "grep", "--cached", "-IlzE",
                           r"console[.[]|process[.](stdout|stderr)[.]write|writeSync[(][12],",
                           "--", "backend/*.js", "manager/*.js", "shared/*.js",
                           ":(exclude)backend/scripts/accounts.js", ":(exclude)manager/health.js", ":(exclude)shared/audit.js",
                           ":(exclude)manager/main.js"], stdout=subprocess.PIPE)
    if logs.returncode not in (0, 1):
        logs.check_returncode()
    for path in logs.stdout.split(b"\0"):
        if path:
            print("Use shared/audit.js:", os.fsdecode(path), file=sys.stderr)
            bad = True
    return not bad


if __name__ == "__main__":
    sys.exit(0 if check() else 1)
