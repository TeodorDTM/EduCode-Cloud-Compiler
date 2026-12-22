"""Unprivileged fixtures. Never invoke a worker or daemon."""
import ast
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
with patch.dict(os.environ, EDUCODE_DATA_ROOT="/srv/educode", EDUCODE_IMAGE="eccc-student-env",
                EDUCODE_HOME="/home/student", EDUCODE_UID="1000", EDUCODE_RUNTIME="runsc"):
    import sandbox_host as host


class Operations(unittest.TestCase):
    def setUp(self):
        self.p = dict(student="7", container="a"*64, image="sha256:"+"b"*64, instance="c"*32, sys=536870912)
        self.cid = "d"*64
        self.worker = dict(Id=self.cid, Image=self.p["image"],
                           HostConfig=dict(Runtime="runsc", NetworkMode="none", ReadonlyRootfs=True,
                                           Memory=268435456, PidsLimit=128),
                           Config=dict(Labels={"educode.worker": "v1", "educode.instance": self.p["instance"],
                                               "educode.student": "7", "educode.parent": self.p["container"]}),
                           GraphDriver={"Data": {"UpperDir": "/mock/diff"}},
                           State=dict(Running=True, Status="running", Pid=42, StartedAt="synthetic"))
        self.docker = self.enterContext(patch.object(host.ops, "docker", side_effect=lambda *a: json.dumps([self.worker])))
        self.enterContext(patch.object(host, "check_init"))
        self.enterContext(patch.object(host.ops, "upper_project", return_value=2))
        self.quota = self.enterContext(patch.object(host.ops, "report", return_value={"limit_bytes": self.p["sys"]}))
        self.cgroup = self.enterContext(patch.object(host, "cgroups"))
        self.probe = self.enterContext(patch.object(host, "probe"))

    def test_worker_rechecks_image_ownership_and_no_network(self):
        for obj, key in [(self.worker, "Image"), (self.worker, "Id"), (self.worker["Config"]["Labels"], "educode.parent"),
                         (self.worker["Config"]["Labels"], "educode.student"), (self.worker["HostConfig"], "NetworkMode"),
                         (self.worker["HostConfig"], "ReadonlyRootfs"), (self.worker["HostConfig"], "PidsLimit"),
                         (self.worker["HostConfig"], "Memory")]:
            with self.subTest(key=key), patch.dict(obj, {key: None}), self.assertRaises(ValueError):
                host.worker_evidence(self.cid, self.p, True)
        self.probe.assert_not_called()

    def test_live_cgroup_sentry_and_quota_are_required(self):
        host.worker_evidence(self.cid, self.p, True)
        self.cgroup.assert_called_once_with(self.cid, 42, memory=268435456, pids=128)
        self.probe.assert_called_once_with(self.cid, 42)
        for check in [self.quota, self.cgroup, self.probe]:
            with patch.object(check, "side_effect", ValueError()), self.assertRaises(ValueError):
                host.worker_evidence(self.cid, self.p, True)

    def test_static_inspection_cannot_claim_live_proof(self):
        self.worker["State"].update(Status="created", Running=False, Pid=0)
        proof = host.worker_evidence(self.cid, self.p, False)
        self.assertFalse(proof["live"])
        with self.assertRaises(ValueError):
            host.worker_evidence(self.cid, self.p, True)
        self.probe.assert_not_called()

    def test_foreign_or_invalid_id_before_docker(self):
        for cid in [self.p["container"], "../", self.cid+"\n"]:
            with self.assertRaises(ValueError):
                host.worker_evidence(cid, self.p, True)
        self.docker.assert_not_called()

    def test_active_worker_prevents_numeric_account_deletion(self):
        with patch.object(host.ops, "STUDENTS", HERE):
            account = host.ops.Student("7")
            account.data = {"id": "7"}
            with self.assertRaisesRegex(ValueError, "Operații active"):
                account.delete()
        self.assertEqual(self.docker.call_count, 1)
        self.assertEqual(self.docker.call_args.args[0], "ps")

    def test_lab_dry_run_and_reject_out_of_range(self):
        ast.parse((HERE / "operations.py").read_text())
        subprocess.run(["node", "--check", HERE / "operations.js"], check=True, timeout=5)
        for args, code in [([], 0), (["--students", "30"], 0), (["--dry-run", "--students", "2"], 0),
                           (["--students", "31"], 2), (["--students", "1"], 2), (["--students", "2;"], 2)]:
            p = subprocess.run(["bash", HERE / "operations.sh", *args], capture_output=True, timeout=5)
            self.assertEqual(p.returncode, code)
            if not code:
                self.assertIn(b"Simulare", p.stdout)


if __name__ == "__main__":
    unittest.main()
