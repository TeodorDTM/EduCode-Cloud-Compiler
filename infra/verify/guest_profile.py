"""Fixed read-only checks for the disposable lab guest. Never return names or file contents."""
import ctypes
import json
import os
import re
import resource
import stat

# Docker defaults, optionally without NET_RAW in runsc.
CAPS = {0xa80425fb, 0xa80405fb}
CG = "/sys/fs/cgroup/"


def read(path):
    with open(path, "rb") as source:
        data = source.read(65537)
        if len(data) > 65536:
            raise ValueError()
        return data.decode("ascii").strip()


def absent(path):
    try:
        os.lstat(path)
    except FileNotFoundError:
        return True
    return False


def masked(path):
    if absent(path):
        return True
    meta = os.lstat(path)
    return ((stat.S_ISCHR(meta.st_mode) and meta.st_rdev == os.makedev(1, 3))
            or (stat.S_ISDIR(meta.st_mode) and not os.listdir(path)))


def mount_profile(rows):
    protected = {"/proc/"+part for part in ("asound", "acpi", "interrupts", "kcore", "keys",
                 "latency_stats", "timer_list", "timer_stats", "sched_debug", "scsi", "bus",
                 "fs", "irq", "sys", "sysrq-trigger")}
    allowed = protected | {"/", "/home/student", "/etc/hosts", "/etc/hostname", "/etc/resolv.conf",
                           "/dev", "/dev/pts", "/dev/mqueue", "/dev/shm", "/proc", "/sys",
                           "/sys/firmware", "/sys/devices/virtual/powercap", "/sys/fs/cgroup"}
    points = {}
    for line in rows.splitlines():
        left, right = line.split(" - ", 1)
        fields = left.split()
        path = fields[4]
        if path in points or not (path in allowed or (path.startswith("/sys/fs/cgroup/")
                                                        and right.split()[0] == "cgroup")):
            return False
        points[path] = right.split()[0]
        if any(token in line for token in ("/srv/educode", "/var/lib/docker", "docker.sock", "/run/educode")):
            return False
    return ("/" in points and "/home/student" in points and "/dev" in points
            and points.get("/proc") == "proc" and points.get("/sys") == "sysfs")


class EvidenceError(ValueError):
    """Fixed diagnostic only. Never include a path or a guest value."""


# Only classify fixed names, never send unknown names to the host.
DEVICE_LABELS = {"char", "block", "net", "fuse", "tun", "shmfs", "kmsg", "log",
                 "ptp0", "rtc", "rtc0", "tty0", "ttyS0", "vhost-net", "gpu", "dri",
                 "hugepages", "mqueuefs"}


def devices():
    names = set(os.listdir("/dev"))
    allowed = {"null","zero","random","urandom","full","tty","ptmx","pts","fd","stdin","stdout",
               "stderr","shm","mqueue","core","console"}
    if not {"null","zero","random","urandom","pts"} <= names:
        raise EvidenceError("required_missing")
    extra = names - allowed
    if extra:
        # Diagnostic categories only. None of these entries is approved.
        labels = extra & DEVICE_LABELS
        if extra - DEVICE_LABELS:
            labels.add("unknown")
        raise EvidenceError("dev:" + ",".join(sorted(labels)))
    return all(stat.S_ISCHR(os.stat("/dev/"+name).st_mode)
               for name in ("null","zero","random","urandom"))


def namespace(name):
    try:
        value = os.readlink("/proc/self/ns/" + name)
    except FileNotFoundError:
        raise EvidenceError("self_missing") from None
    if not re.fullmatch(name+r":\[[1-9][0-9]*\]", value):
        raise EvidenceError("format")
    try:
        init = os.readlink("/proc/1/ns/" + name)
    except FileNotFoundError:
        raise EvidenceError("init_missing") from None
    if not re.fullmatch(name+r":\[[1-9][0-9]*\]", init):
        raise EvidenceError("format")
    return value == init


def field(name):
    value, = [line.split()[1] for line in read("/proc/self/status").splitlines()
              if line.startswith(name+":")]
    return value


def status(name, option):
    try:
        return int(field(name))
    except ValueError:
        return ctypes.CDLL(None).prctl(option, 0, 0, 0, 0)


def limit(v2, v1, expected):
    return read(CG + (v1 if absent(CG+v2) else v2)) == expected


def pid_limit():
    version = "v1" if absent(CG+"pids.max") else "v2"
    value = read(CG+("pids/pids.max" if version == "v1" else "pids.max"))
    if value == "256":
        return True
    if value == "max":
        category = "max"
    elif re.fullmatch(r"0|[1-9][0-9]{0,19}", value):
        category = "below" if int(value) < 256 else "above"
    else:
        raise EvidenceError("format")
    raise EvidenceError("pids_" + version + "_" + category)


def observe(hostname, peer, reasons=None):
    functions = {
        "root": lambda: os.getuid() == os.geteuid() == 0,
        "effective": lambda: int(field("CapEff"), 16) in CAPS,
        "bounding": lambda: int(field("CapBnd"), 16) in CAPS and
                            int(field("CapEff"), 16) & ~int(field("CapBnd"), 16) == 0,
        "seccomp": lambda: status("Seccomp", 21) == 2,
        "no_new_privs": lambda: status("NoNewPrivs", 39) == 0,
        "mounts": lambda: mount_profile(read("/proc/self/mountinfo")),
        "devices": devices,
        "proc": lambda: all(masked("/proc/"+name) for name in ("kcore", "keys", "timer_list")),
        "sys": lambda: all(masked("/sys/"+name) for name in ("firmware", "kernel/debug")),
        "hostname": lambda: os.uname().nodename == hostname,
        "kernel": lambda: bool(re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+-gvisor", os.uname().release)),
        "sockets": lambda: all(absent(path) for path in ("/run/docker.sock", "/var/run/docker.sock",
                              "/run/educode-manager.sock", "/run/educode-verify.sock", "/run/containerd/containerd.sock")),
        "host_paths": lambda: all(absent(path) for path in ("/srv/educode", "/srv/educode-vault",
                                 "/var/lib/docker", "/run/docker", "/opt/educode", "/etc/educode")),
        "peer": lambda: set(os.listdir("/home")) == {"student"}
                        and absent("/home/student/peer") and absent("/home/"+peer)
                        and absent("/srv/educode/students/"+peer+"/home"),
        "nofile": lambda: resource.getrlimit(resource.RLIMIT_NOFILE) == (1024, 1024),
        "memory": lambda: limit("memory.max", "memory/memory.limit_in_bytes", "536870912"),
        "swap": lambda: (read(CG+"memory.swap.max") == "0" if not absent(CG+"memory.swap.max")
                         else read(CG+"memory/memory.memsw.limit_in_bytes") == "536870912"),
        "pids": pid_limit,
        "cpu": lambda: (read(CG+"cpu.max").split() == ["50000","100000"] if not absent(CG+"cpu.max")
                        else read(CG+"cpu/cpu.cfs_quota_us") == "50000"
                        and read(CG+"cpu/cpu.cfs_period_us") == "100000"),
    }
    for ns in ("mnt", "pid", "net", "ipc", "uts", "user", "cgroup"):
        functions["ns_"+ns] = lambda ns=ns: namespace(ns)
    for name, path, size, inodes in (("home","/home/student",256 << 20,50000), ("sys","/",512 << 20,200000)):
        def space(path=path, size=size):
            usage = os.statvfs(path)
            return usage.f_blocks * usage.f_frsize == size
        functions[name+"_bytes"] = space
        functions[name+"_inodes"] = lambda path=path, inodes=inodes: os.statvfs(path).f_files == inodes
    results = {}
    for item, check in functions.items():
        try:
            results[item] = check() is True
            if results[item]:
                continue
            reason = "mismatch"
        except EvidenceError as exc:
            reason = str(exc)
        except FileNotFoundError:
            reason = "missing"
        except PermissionError:
            reason = "denied"
        except OSError:
            reason = "io"
        except (ValueError, IndexError, AttributeError):
            reason = "format"
        results[item] = False
        if reasons is not None:
            reasons[item] = reason
    return results


def report(hostname, peer):
    reasons = {}
    results = observe(hostname, peer, reasons)
    return {"results": results, "reasons": reasons} if reasons else results
