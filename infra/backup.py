"""Offline recovery sets. Only verified ciphertext may leave ROOT/backups."""
import argparse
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

PLATFORM = ("web", "docker", "containerd", "educode-egress", "students")
SET = re.compile(r"[0-9]{8}T[0-9]{12}Z")
STUDENT = re.compile("[a-z0-9][a-z0-9_-]{0,31}")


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


def crypt(work, key, source, target, decrypt=False):
    """Output stays in a private directory. No reader until authentication succeeds."""
    require(not os.path.lexists(target) and not source.is_symlink())
    home = work/"gnupg"
    home.mkdir(mode=0o700, exist_ok=True)
    args = ["gpg","--no-options","--homedir",home,"--no-autostart","--no-tty","--batch",
            "--pinentry-mode","loopback","--no-symkey-cache","--passphrase-fd","0",
            "--status-fd","1","--output",target]
    if decrypt:
        args += ["--decrypt"]
        expected = (b"DECRYPTION_INFO 0 9 2", b"DECRYPTION_OKAY", b"END_DECRYPTION")
    else:
        args += ["--no-compress","--s2k-count","65011712","--s2k-digest-algo","SHA256",
                 "--cipher-algo","AES256","--force-ocb","--set-filename","","--symmetric"]
        expected = (b"BEGIN_ENCRYPTION 0 9 2", b"END_ENCRYPTION")
    try:
        result = subprocess.run([*args, source], input=key+b"\n", stderr=subprocess.DEVNULL,
                                stdout=subprocess.PIPE, timeout=7200, env={"LC_ALL":"C","PATH":"/usr/bin:/bin"})
        lines = result.stdout.splitlines()
        require(result.returncode == 0 and all(lines.count(b"[GNUPG:] "+code) == 1 for code in expected))
        if decrypt:
            require(sum(line.startswith(b"[GNUPG:] DECRYPTION_INFO ") for line in lines) == 1)
        with target.open("rb") as f:
            os.fsync(f.fileno())
    except BaseException:
        target.unlink(missing_ok=True)
        raise


def checksum(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def tree(base, platform):
    """Hash names, types, link targets, device numbers and file contents without following links."""
    digest = hashlib.sha256()
    def visit(path):
        st = path.lstat()
        rel = path.relative_to(base)
        if stat.S_ISSOCK(st.st_mode):
            return  # Volatile endpoints are recreated by their services.
        if platform and len(rel.parts) == 3 and rel.parts[0] == "students" and rel.name == "home":
            return
        value = None
        if stat.S_ISREG(st.st_mode):
            value = checksum(path)
        elif stat.S_ISLNK(st.st_mode):
            value = os.readlink(path)
        elif stat.S_ISCHR(st.st_mode) or stat.S_ISBLK(st.st_mode):
            value = st.st_rdev
        digest.update(json.dumps([str(rel),stat.S_IFMT(st.st_mode),value]).encode()+b"\n")
        if stat.S_ISDIR(st.st_mode):
            for child in sorted(path.iterdir()):
                visit(child)
    for name in PLATFORM if platform else (".",):
        visit(base/name)
    return digest.hexdigest()


def sources(root):
    for name in PLATFORM:
        require(stat.S_ISDIR((root/name).lstat().st_mode))
    result = {"platform":root}
    for path in sorted((root/"students").iterdir()):
        if path.name == ".next":
            require(stat.S_ISREG(path.lstat().st_mode))
            continue
        require(STUDENT.fullmatch(path.name) and stat.S_ISDIR(path.lstat().st_mode)
                and stat.S_ISDIR((path/"home").lstat().st_mode))
        result["home-"+path.name] = path/"home"
    return result


def tar(*args):
    subprocess.run(["tar", *args], env={"LC_ALL":"C","PATH":"/usr/bin:/bin"},
                   stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL, timeout=7200, check=True)


def safe_member(name):
    path = Path(name)
    require(name and not path.is_absolute() and ".." not in path.parts)
    return path


def extract(archive, dest):
    # Reject link pivots even in authenticated archives. Never extract over a live directory.
    links = set()
    with tarfile.open(archive, "r:") as entries:
        for entry in entries:
            path = safe_member(entry.name)
            require(path not in links and not any(p in links for p in path.parents))
            if entry.islnk():
                target = safe_member(entry.linkname)
                require(not any(p in links for p in target.parents))
            if entry.issym() or entry.islnk():
                links.add(path)
    dest.mkdir(mode=0o700)
    tar("-xf",archive,"-C",dest,"--no-same-owner","--no-same-permissions","--keep-old-files")


def read_index(directory, work, key):
    index = work/"index"
    crypt(work,key,directory/"index.gpg",index,True)
    data = json.loads(index.read_bytes())
    require(data["set"] == directory.name and "platform" in data["entries"])
    return data["entries"]


def unpack(directory, work, key, item, platform):
    require(re.fullmatch(r"[0-9a-f]{32}\.gpg",item["file"]))
    archive = work/"payload.tar"
    crypt(work,key,directory/item["file"],archive,True)
    require(checksum(archive) == item["sha256"])
    dest = work/"tree"
    extract(archive,dest)
    require(tree(dest,platform) == item["tree"])
    return dest


def sync_directory(path):
    fd = os.open(path, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def snapshot(root,key):
    paths = sources(root)
    name = now()
    vault = root/"backups"
    with tempfile.TemporaryDirectory(dir=vault) as temp:
        staging = Path(temp)/name
        staging.mkdir(mode=0o700)
        entries = {}
        for scope, base in paths.items():
            with tempfile.TemporaryDirectory(dir=temp) as work:
                work = Path(work)
                original = work/"source.tar"
                platform = scope == "platform"
                selected = ["--exclude=students/*/home", *PLATFORM] if platform else ["."]
                before = tree(base,platform)
                tar("--create","--numeric-owner","--xattrs","--xattrs-include=*","--acls","--sparse",
                    "--one-file-system","-f",original,"-C",base,*selected)
                filename = secrets.token_hex(16)+".gpg"
                entries[scope] = dict(file=filename,sha256=checksum(original),tree=before)
                crypt(work,key,original,staging/filename)
                original.unlink()
                unpack(staging,work,key,entries[scope],platform)
        index = Path(temp)/"manifest"
        index.write_text(json.dumps(dict(set=name,entries=entries)))
        crypt(Path(temp),key,index,staging/"index.gpg")
        require(read_index(staging,Path(temp),key) == entries)
        sync_directory(staging)
        require(not os.path.lexists(vault/name))
        staging.rename(vault/name)
        sync_directory(vault)
        stamp = Path(temp)/"success"
        with stamp.open("x") as f:
            f.write(name+"\n")
            f.flush()
            os.fsync(f.fileno())
        stamp.replace(vault/"last-success")
        sync_directory(vault)
    return name


def restore(root,name,key,student=None,*,test=False,platform=False):
    require(SET.fullmatch(name))
    directory = root/"backups"/name
    require(stat.S_ISDIR(directory.lstat().st_mode))
    recovery = root/"recovery"
    with tempfile.TemporaryDirectory(dir=recovery) as temp:
        entries = read_index(directory,Path(temp),key)
        if test:
            for scope,item in entries.items():
                with tempfile.TemporaryDirectory(dir=temp) as scratch:
                    unpack(directory,Path(scratch),key,item,scope=="platform")
            return entries
        require((platform and student is None) or (not platform and student and STUDENT.fullmatch(student)))
        scope = "platform" if platform else "home-"+student
        dest = recovery/(name+"-"+scope)
        require(scope in entries and not os.path.lexists(dest))
        unpack(directory,Path(temp),key,entries[scope],scope=="platform").rename(dest)
        return dest


def export_set(root, outside, key):
    """Re-test the published set on XFS. Only authenticated ciphertext crosses the mount."""
    vault = root / "backups"
    with s.stage("export_inventory"):
        stamp = vault / "last-success"
        require(s.private_file(stamp).st_size < 60)
        name = stamp.read_text().strip()
        require(SET.fullmatch(name))
        directory = vault / name
        dest = outside / ("export-" + name)
        require(not os.path.lexists(dest) and stat.S_ISDIR(directory.lstat().st_mode))
        headers = sorted(p for p in vault.iterdir() if re.fullmatch(r"header-[0-9]{8}T[0-9]{12}Z\.gpg", p.name))
        require(headers)
        header_file = headers[-1]
        files = list(directory.iterdir())
        for path in [header_file, *files]:
            s.private_file(path)
        require(all(re.fullmatch(r"(index|[0-9a-f]{32})\.gpg", f.name) for f in files))
    with s.stage("export_restore"):
        entries = restore(root, name, key, test=True)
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
            with source.open("rb") as src, target.open("xb") as out:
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
    sets = sorted(p for p in vault.iterdir() if SET.fullmatch(p.name))
    require(keep >= 1)
    if len(sets) <= keep:
        return
    require((vault/"last-success").read_text().strip() == sets[-1].name)
    confirm(f"PRUNE {len(sets)-keep} KEEP {keep}")
    for directory in sets[:-keep]:
        trusted(directory)
        files = list(directory.iterdir())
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
    scope = parser.add_mutually_exclusive_group()
    scope.add_argument("--student")
    scope.add_argument("--platform",action="store_true")
    parser.add_argument("--keep",type=int,default=3)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--apply",action="store_true")
    mode.add_argument("--dry-run",action="store_true")
    args = parser.parse_args(argv)
    action = args.verb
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
                snapshot(root,secret(confirm_new=True))
            else:
                name = args.set or (root/"backups/last-success").read_text().strip()
                require(action == "restore" or not (args.student or args.platform))
                restore(root,name,secret(),args.student,test=action=="restore-test",platform=args.platform)
    except Exception as error:
        s.audit(action,"deny",error)
        sys.exit("Copie sau restaurare neconfirmată.")
    s.audit(action,"ok")
    print("PASS ·", action)


if __name__ == "__main__":
    main(sys.argv[1:])
