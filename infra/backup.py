"""Offline recovery sets. Only verified ciphertext may leave ROOT/backups."""
import argparse
from contextlib import contextmanager
import signal
import time
import datetime
import getpass
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import warnings

sys.path.insert(0, str(Path(__file__).resolve().parent))
import storage as s
from storage import require
from volume import confirm, locked, run, stopped, trusted

from recovery_tree import (PLATFORM, HomeLimit, HomeLimits, directory as open_directory,
                           discard_placeholders, extract, input_file, safe_member, tree)

SET = re.compile(r"[0-9]{8}T[0-9]{12}Z")
STUDENT = re.compile("[a-z0-9][a-z0-9_-]{0,31}")


HOME_LIMITS = HomeLimits()
MAX_ITEMS = 10_000
MAX_INDEX = 4 << 20
MAX_ARCHIVE = 80 << 30


def inventory(folder):
    with open_directory(folder) as fd, os.scandir(fd) as rows:
        for i, row in enumerate(rows):
            require(i < MAX_ITEMS + 2)
            yield folder / row.name


def now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")


def secret(*, confirm_new=False):
    # Refuse non-tty fallback, including plain echo when terminal control fails.
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        key = getpass.getpass("Parola de backup GPG, separată de LUKS și sudo (32–256 octeți): ").encode()
        with s.stage("backup_passphrase_length"):
            if not (32 <= len(key) <= 256) or any(c in key for c in (0, 10, 13)):
                print("Parola de backup trebuie să aibă 32–256 de octeți pe o singură linie, fără NUL. "
                      "Verifică dacă ai introdus integral parola GPG salvată.", file=sys.stderr)
                raise ValueError()
        if confirm_new:
            with s.stage("backup_passphrase_confirmation"):
                require(hmac.compare_digest(key, getpass.getpass("Repetă parola copiilor: ").encode()))
    return key


def crypt(work, key, source, target, decrypt=False, *, limit=MAX_ARCHIVE):
    """Output stays in a private directory. No reader until authentication succeeds."""
    require(not os.path.lexists(target))
    home = work/"gnupg"
    home.mkdir(mode=0o700, exist_ok=True)
    args = ["gpg","--no-options","--homedir",home,"--no-autostart","--no-tty","--batch",
            "--pinentry-mode","loopback","--no-symkey-cache","--passphrase-fd","0",
            "--status-fd","1","--output",target]
    if decrypt:
        args += ["--max-output", str(limit), "--decrypt"]
        expected = (b"DECRYPTION_INFO 0 9 2", b"DECRYPTION_OKAY", b"END_DECRYPTION")
    else:
        args += ["--no-compress","--s2k-count","65011712","--s2k-digest-algo","SHA256",
                 "--cipher-algo","AES256","--force-ocb","--set-filename","","--symmetric"]
        expected = (b"BEGIN_ENCRYPTION 0 9 2", b"END_ENCRYPTION")
    try:
        with tempfile.TemporaryFile(dir=work) as status:
            def invoke(path, fds=()):
                return subprocess.run([*args, path], input=key+b"\n", stderr=subprocess.DEVNULL,
                                      stdout=status, pass_fds=fds, timeout=7200,
                                      env={"LC_ALL":"C","PATH":"/usr/bin:/bin"})

            if decrypt:
                with input_file(source) as src:
                    fd = src.fileno()
                    require(os.fstat(fd).st_size <= limit + (1 << 20))
                    result = invoke(f"/proc/self/fd/{fd}", (fd,))
            else:
                # Encryption accepts only newly generated, private plaintext.
                if os.path.lexists(source):
                    meta = source.lstat()
                    require(stat.S_ISREG(meta.st_mode) and meta.st_nlink == 1 and meta.st_size <= limit)
                result = invoke(source)
            require(status.tell() <= 65536)
            status.seek(0)
            lines = status.read(65536).splitlines()
        require(result.returncode == 0 and all(lines.count(b"[GNUPG:] "+code) == 1 for code in expected))
        if decrypt:
            require(sum(line.startswith(b"[GNUPG:] DECRYPTION_INFO ") for line in lines) == 1)
        with target.open("rb") as f:
            os.fsync(f.fileno())
    except BaseException:
        target.unlink(missing_ok=True)
        raise


def checksum(path):
    with input_file(path) as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def sources(root):
    for name in PLATFORM:
        require(stat.S_ISDIR((root/name).lstat().st_mode))
    result = {"platform":root}
    for path in sorted(inventory(root/"students")):
        if path.name == ".next" or re.fullmatch(r"[.]retired-[1-9][0-9]{0,31}", path.name):
            require(stat.S_ISREG(path.lstat().st_mode))
            continue
        # Owner directories are trusted platform state. Check home itself
        # only within the individual fault boundary.
        require(STUDENT.fullmatch(path.name) and stat.S_ISDIR(path.lstat().st_mode))
        require(not os.path.lexists(root / "students" / (".retired-" + path.name)))
        result["home-"+path.name] = path/"home"
    require(len(result) <= MAX_ITEMS)
    return result


def read_index(directory, work, key):
    index = work/"index"
    crypt(work,key,directory/"index.gpg",index,True,limit=MAX_INDEX)
    require(index.stat().st_size <= MAX_INDEX)
    data = json.loads(index.read_bytes())
    validate_index(data, directory.name)
    return data


def validate_index(data, name):
    require(type(data) is dict and data["set"] == name)
    if "version" in data:
        require(set(data) == {"version", "set", "entries", "failed_homes"}
                and type(data["version"]) is int and data["version"] == 2)
    else:
        require(set(data) == {"set", "entries"})
    failed = data.get("failed_homes", {})
    s.validate_failures(failed)
    require("platform" in data["entries"])
    entries = data["entries"]
    require(isinstance(entries, dict) and len(entries) + len(failed) <= MAX_ITEMS
            and all("home-" + sid not in entries for sid in failed))
    for scope, item in entries.items():
        require(scope == "platform" or (scope.startswith("home-") and STUDENT.fullmatch(scope[5:])))
        require(re.fullmatch(r"[0-9a-f]{32}\.gpg", item["file"])
                and all(re.fullmatch("[0-9a-f]{64}", item[field]) for field in ("tree", "sha256")))
    require(len({item["file"] for item in entries.values()}) == len(entries))


def unpack(directory, work, key, item, platform, *, original=False, legacy=False):
    require(re.fullmatch(r"[0-9a-f]{32}\.gpg",item["file"]))
    archive = work/"payload.tar"
    crypt(work,key,directory/item["file"],archive,True)
    require(checksum(archive) == item["sha256"])
    dest = work/"tree"
    require(not legacy or original)
    nodes = {} if legacy else None
    try:
        extract(archive, dest, platform, legacy_nodes=nodes, strict_links=original)
        require(tree(dest, platform, legacy_nodes=nodes) == item["tree"])
        if nodes:
            discard_placeholders(dest, nodes)
            print("Intrări vechi omise în carantină:", len(nodes), file=sys.stderr)
    except (ValueError, OSError, tarfile.TarError, OverflowError):
        if original:
            raise s.Failure("legacy_tree_unverified" if legacy else "legacy_unsupported") from None
        raise
    return dest


def sync_directory(path):
    fd = os.open(path, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


@contextmanager
def home_timer(seconds):
    """One elapsed-time budget including encryption, comparison and verification."""
    def expired(*_):
        raise HomeLimit("time")

    start = time.monotonic()
    prior, interval = signal.getitimer(signal.ITIMER_REAL)
    # Respect the tighter outer lab watchdog, if present.
    own_timer = not prior or seconds < prior
    if own_timer:
        old = signal.signal(signal.SIGALRM, expired)
        signal.setitimer(signal.ITIMER_REAL, seconds)
    try:
        yield
        if time.monotonic() - start >= seconds:
            expired()
    finally:
        if own_timer:
            signal.setitimer(signal.ITIMER_REAL, 0)
            signal.signal(signal.SIGALRM, old)
            if prior:
                signal.setitimer(signal.ITIMER_REAL, max(.001, prior - (time.monotonic()-start)), interval)


def prepare_scope(base, platform, work, key):
    original = work / "source.tar"
    omitted = {"endpoints": 0}
    with tarfile.open(original, "x:", format=tarfile.GNU_FORMAT) as archive:
        before = tree(base, platform, archive=archive, omitted=omitted,
                      limits=None if platform else HOME_LIMITS)
    if omitted["endpoints"]:
        print("Noduri speciale omise:", omitted["endpoints"], file=sys.stderr)
    item = dict(file=secrets.token_hex(16)+".gpg", sha256=checksum(original), tree=before)
    crypt(work, key, original, work/item["file"])
    original.unlink()
    unpack(work, work, key, item, platform)
    return item


def snapshot(root, key):
    paths = sources(root)
    name = now()
    vault = root/"backups"
    with tempfile.TemporaryDirectory(dir=vault) as temp:
        staging = Path(temp)/name
        staging.mkdir(mode=0o700)
        entries, failed = {}, {}
        for scope, base in paths.items():
            with tempfile.TemporaryDirectory(dir=temp) as scratch:
                work = Path(scratch)
                if scope == "platform":
                    item = prepare_scope(base, True, work, key)
                else:
                    try:
                        with home_timer(HOME_LIMITS.seconds):
                            item = prepare_scope(base, False, work, key)
                    except (HomeLimit, TimeoutError, subprocess.TimeoutExpired) as error:
                        failed[scope[5:]] = str(error) if isinstance(error, HomeLimit) else "time"
                        continue
                    except (ValueError, OSError, tarfile.TarError):
                        failed[scope[5:]] = "unverified"
                        continue
                # Only move a verified ciphertext after the timer is disarmed.
                target = staging / item["file"]
                require(not os.path.lexists(target))
                (work/item["file"]).rename(target)
                entries[scope] = item
        data = dict(version=2, set=name, entries=entries, failed_homes=failed)
        index = Path(temp)/"manifest"
        index.write_text(json.dumps(data))
        crypt(Path(temp), key, index, staging/"index.gpg")
        require(read_index(staging, Path(temp), key) == data)
        sync_directory(staging)
        require(not os.path.lexists(vault/name))
        staging.rename(vault/name)
        sync_directory(vault)
        # Root-only health mirror on encrypted XFS. The encrypted manifest
        # remains the sole authority for restoration and export.
        for filename, body in (("last-coverage", json.dumps(dict(set=name, failed_homes=failed))),
                               ("last-success", name+"\n")):
            stamp = Path(temp)/filename
            with stamp.open("x") as f:
                os.fchmod(f.fileno(), 0o600)
                f.write(body)
                f.flush()
                os.fsync(f.fileno())
            stamp.replace(vault/filename)
            sync_directory(vault)
    return name


def restore(root,name,key,student=None,*,test=False,platform=False,export=False,legacy=False):
    require(SET.fullmatch(name))
    if student is not None:
        require(STUDENT.fullmatch(student))
        if os.path.lexists(root / "students" / (".retired-" + student)):
            raise s.Failure("account_retired")
        print("Verifică registrul curent al retragerilor înainte de a folosi copia din carantină.", file=sys.stderr)
    directory = root/"backups"/name
    require(stat.S_ISDIR(directory.lstat().st_mode))
    recovery = root/"recovery"
    with tempfile.TemporaryDirectory(dir=recovery) as temp:
        data = read_index(directory,Path(temp),key)
        original = "version" not in data
        if legacy and not original:
            raise s.Failure("legacy_format_required")
        entries = data["entries"]
        failed = data.get("failed_homes", {})
        if student in failed:
            raise s.Failure("home_unavailable")
        if test:
            for scope,item in entries.items():
                with tempfile.TemporaryDirectory(dir=temp) as scratch:
                    unpack(directory, Path(scratch), key, item, scope=="platform",
                           original=original, legacy=legacy)
            if failed:
                if not export:
                    raise s.Failure("backup_incomplete")
                print("Export incomplet · home omise", len(failed), file=sys.stderr)
            return entries
        require((platform and student is None) or (not platform and student and STUDENT.fullmatch(student)))
        scope = "platform" if platform else "home-"+student
        dest = recovery/(name+("-legacy-" if legacy else "-")+scope)
        require(scope in entries and not os.path.lexists(dest))
        unpack(directory, Path(temp), key, entries[scope], scope=="platform",
               original=original, legacy=legacy).rename(dest)
        return dest


def export_set(root, outside, key):
    """Re-test the published set on XFS. Only authenticated ciphertext crosses the mount."""
    vault = root / "backups"
    with s.stage("export_inventory"):
        name = s.last_success(vault)
        directory = vault / name
        dest = outside / ("export-" + name)
        require(not os.path.lexists(dest) and stat.S_ISDIR(directory.lstat().st_mode))
        headers = sorted(p for p in inventory(vault) if re.fullmatch(r"header-[0-9]{8}T[0-9]{12}Z\.gpg", p.name))
        require(headers)
        header_file = headers[-1]
        files = list(inventory(directory))
        for path in [header_file, *files]:
            s.private_file(path)
        require(all(re.fullmatch(r"(index|[0-9a-f]{32})\.gpg", f.name) for f in files))
    with s.stage("export_restore"):
        entries = restore(root, name, key, test=True, export=True)
        require({f.name for f in files} == {"index.gpg", *(e["file"] for e in entries.values())})
    with s.stage("export_header"), tempfile.TemporaryDirectory(dir=root / "recovery") as scratch:
        work = Path(scratch)
        crypt(work, key, header_file, work / "test", True)
    with s.stage("export_copy"), tempfile.TemporaryDirectory(dir=outside) as temp:
        staging = Path(temp) / "sealed"
        staging.mkdir(mode=0o700)
        (staging / name).mkdir(mode=0o700)
        for source in [header_file, *files]:
            target = staging / source.relative_to(vault)
            with input_file(source) as src, target.open("xb") as out:
                os.fchmod(out.fileno(), 0o600)
                shutil.copyfileobj(src, out, length=1 << 20)
                out.flush()
                os.fsync(out.fileno())
            require(checksum(source) == checksum(target))
        sync_directory(staging / name)
        sync_directory(staging)
        require(not os.path.lexists(dest))
        staging.rename(dest)
        sync_directory(outside)
    return dest


def tamper_test(root,key):
    with tempfile.TemporaryDirectory(dir=root/"recovery") as temp:
        work = Path(temp)
        src, sealed, out = (work/p for p in ("sample","sealed","result"))
        src.write_bytes(os.urandom(5000))
        crypt(work,key,src,sealed)
        crypt(work,key,sealed,out,True)
        require(checksum(src) == checksum(out))
        out.unlink()
        data = sealed.read_bytes()
        for attempt,content in ((secrets.token_urlsafe(32).encode(),data), (key,data[:-1]),
                                (key,data[:-40]+bytes([data[-40]^1])+data[-39:])):
            sealed.write_bytes(content)
            try:
                crypt(work,attempt,sealed,out,True)
            except ValueError:
                require(not out.exists())
            else:
                raise ValueError("Autentificare absentă.")


def header(root,raw,key):
    with tempfile.TemporaryDirectory(dir=root/"backups") as temp:
        work = Path(temp)
        src, sealed, out = (work/p for p in ("header","sealed","test"))
        run("cryptsetup","luksHeaderBackup",raw,"--header-backup-file",src)
        crypt(work,key,src,sealed)
        crypt(work,key,sealed,out,True)
        require(checksum(src) == checksum(out))
        dest = root/"backups"/("header-"+now()+".gpg")
        require(not os.path.lexists(dest))
        sealed.rename(dest)
        sync_directory(dest.parent)


def prune(root,keep):
    vault = root/"backups"
    sets = sorted(p for p in inventory(vault) if SET.fullmatch(p.name))
    require(keep >= 1)
    if len(sets) <= keep:
        return
    require(s.last_success(vault) == sets[-1].name)
    require(s.coverage(vault, sets[-1].name)["backup_status"] == "complete")
    # A run of partial sets followed by one complete set must not displace
    # older complete recovery points. Never infer earlier coverage from dates.
    key = secret()
    complete = 0
    for cutoff in range(len(sets)-1, -1, -1):
        directory = sets[cutoff]
        trusted(directory)
        with tempfile.TemporaryDirectory(dir=vault) as scratch:
            data = read_index(directory, Path(scratch), key)
        if data.get("failed_homes"):
            require(directory != sets[-1])
            continue
        for item in data["entries"].values():
            s.private_file(directory / item["file"])
        complete += 1
        if complete == keep:
            break
    if not cutoff:
        return
    confirm(f"PRUNE {cutoff} KEEP {len(sets)-cutoff}")
    for directory in sets[:cutoff]:
        trusted(directory)
        files = list(inventory(directory))
        for path in files:
            require(re.fullmatch(r"(index|[0-9a-f]{32})\.gpg",path.name))
            s.private_file(path)
        for path in files:
            path.unlink()
        directory.rmdir()


def main(argv):
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument("verb",choices=("backup","restore-test","restore","tamper","header","prune"))
    parser.add_argument("--set")
    parser.add_argument("--legacy", action="store_true")
    scope = parser.add_mutually_exclusive_group()
    scope.add_argument("--student")
    scope.add_argument("--platform",action="store_true")
    parser.add_argument("--keep",type=int,default=3)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--apply",action="store_true")
    mode.add_argument("--dry-run",action="store_true")
    args = parser.parse_args(argv)
    action = args.verb
    if args.legacy and (action not in ("restore", "restore-test") or not SET.fullmatch(args.set or "")):
        parser.error("--legacy cere restore sau restore-test și un --set explicit.")
    if not args.apply:
        print("Simulare",action,"· seturi păstrate",args.keep)
        return
    root = s.ROOT
    try:
        with locked():
            raw = s.verify()
            for path in (root/"backups",root/"recovery"):
                trusted(path)
                require(stat.S_IMODE(path.stat().st_mode) == 0o700)
            if action == "prune":
                prune(root,args.keep)
            elif action == "tamper":
                tamper_test(root,secrets.token_urlsafe(32).encode())
            elif action == "header":
                header(root,raw,secret(confirm_new=True))
            elif action == "backup":
                stopped()
                require(not any(root in p.parents for p,*_ in s.mounts("1")))
                name = snapshot(root,secret(confirm_new=True))
                if s.coverage(root/"backups", name)["backup_status"] != "complete":
                    s.audit(action, "partial")
                    sys.exit("Set publicat incomplet. Verifică health și păstrează copiile anterioare.")
            else:
                name = args.set or s.last_success(root/"backups")
                require(action == "restore" or not (args.student or args.platform))
                restore(root,name,secret(),args.student,test=action=="restore-test",platform=args.platform,legacy=args.legacy)
    except s.Failure as error:
        s.audit(action,"deny",error)
        sys.exit("Operație refuzată · " + str(error))
    except Exception as error:
        s.audit(action,"deny",error)
        sys.exit("Copie sau restaurare neconfirmată.")
    s.audit(action,"ok")
    print("PASS ·", action)


if __name__ == "__main__":
    main(sys.argv[1:])
