"""One bounded, retryable step under the verifier's exclusive student lock."""
import os
import re

ACTIONS = ("holdAccount", "releaseAccount", "stopAccount", "purgeContainer",
           "purgeNetwork", "purgeHome", "purgeQuota", "retireAccount")


def require(ok):
    if not ok:
        raise ValueError("account_step_refused")


def sync(path):
    fd = os.open(path, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def retired(ops, sid, action):
    """The durable receipt precedes removing state, including on a lost reply."""
    marker = ops.STUDENTS / (".retired-" + sid)
    if not os.path.lexists(marker):
        return False
    require(action == "retireAccount" and ops.read_metadata(marker) == {"retired": sid})
    base = ops.STUDENTS / sid
    if os.path.lexists(base):
        ops.safe_dir(base, private=True)
        if os.path.lexists(base / "state.json"):
            state = ops.read_metadata(base / "state.json")
            require(state["id"] == sid and state["phase"] == "released")
            (base / "state.json").unlink()
            sync(base)
        base.rmdir()
    sync(ops.STUDENTS)
    return True


def step(ops, student, action, verify):
    sid, data = student.sid, student.data
    require(action in ACTIONS and re.fullmatch(r"[1-9][0-9]{0,31}", sid))
    require(data and data["id"] == sid and re.fullmatch("[a-f0-9]{32}", data["instance"]))
    require(all(re.fullmatch("[a-f0-9]{64}", data[key]) for key in ("container", "network")))
    require(not ops.docker("ps", "-aq", "--filter", "label=educode.worker=v1",
                           "--filter", "label=educode.student=" + sid))
    c, net = student.owned("container"), student.owned("network")
    # A missing name is insufficient after a lost response. Check the original
    # immutable ID too. Never follow a renamed or replaced object.
    if not c:
        require(not ops.docker("container", "ls", "-a", "--no-trunc", "-q", "--filter", "id=" + data["container"]))
    if not net:
        require(not ops.docker("network", "ls", "--no-trunc", "-q", "--filter", "id=" + data["network"]))
    if net:
        require(set(net.get("Containers") or {}) <= {data["container"]} and
                (c or not net.get("Containers")))
    phase = data["phase"]
    if action in ACTIONS[:3]:
        require(phase in (("ready", "held") if action != "stopAccount" else ("held", "sealed")))
        require(c and net and c["HostConfig"]["Runtime"] == "runsc")
        student.container_project()
        verify()
        if action == "releaseAccount":
            student.save(phase="ready")
            return
        if c["State"]["Running"]:
            ops.docker("stop", "-t", "2", data["container"])
        require(student.owned("container")["State"]["Running"] is False)
        student.save(phase="held" if action == "holdAccount" else "sealed")
        return

    if action == "purgeContainer":
        require(phase in ("sealed", "layerGone") and net)
        if c:
            require(phase == "sealed" and not c["State"]["Running"])
            _, pid = student.container_project()
            require(pid == data["sys_project"])
            ops.quota(f"limit -p isoft=0 ihard=0 {pid}")
            row = ops.report(pid, inodes=True)
            require(row and row["soft_inodes"] == row["limit_inodes"] == 0)
            ops.docker("rm", data["container"])
        require(not student.owned("container"))
        if phase == "sealed":
            # Docker owns the layer's block limit. Never edit a free project
            # after removal. Require zero usage before retiring its binding.
            blocks, files = ops.report(data["sys_project"]), ops.report(data["sys_project"], inodes=True)
            require(not blocks or blocks["used_bytes"] == 0)
            require(not files or files["used_inodes"] == files["limit_inodes"] == files["soft_inodes"] == 0)
        student.save(phase="layerGone")
        return
    require(not c)
    if action == "purgeNetwork":
        import egress
        require(phase in ("layerGone", "networkGone"))
        if net:
            ops.docker("network", "rm", data["network"])
        require(not student.owned("network"))
        egress.membership(data["network"], False)
        student.save(phase="networkGone")
        return
    require(not net)
    pid = data["project"]
    require(type(pid) is int and ops.MIN_HOME <= pid < 2**31)
    if action == "purgeHome":
        require(phase in ("networkGone", "homeGone"))
        if os.path.lexists(student.home):
            require(ops.project(student.home) == pid)
            ops.remove_home(student.home)
        require(not os.path.lexists(student.home))
        student.save(phase="homeGone")
        return
    require(not os.path.lexists(student.home))
    if action == "purgeQuota":
        require(phase in ("homeGone", "released"))
        ops.quota(f"limit -p bsoft=0 bhard=0 isoft=0 ihard=0 {pid}")
        blocks, files = ops.report(pid), ops.report(pid, inodes=True)
        require(not blocks or blocks["used_bytes"] == blocks["limit_bytes"] == 0)
        require(not files or files["used_inodes"] == files["soft_inodes"] == files["limit_inodes"] == 0)
        student.save(phase="released")
        return
    require(action == "retireAccount" and phase == "released")
    require(set(student.base.iterdir()) == {student.path})
    ops.atomic(ops.STUDENTS / (".retired-" + sid), {"retired": sid})
    require(retired(ops, sid, action))
