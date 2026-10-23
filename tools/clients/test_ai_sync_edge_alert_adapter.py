"""Run in Cloud Build using the captured actual worker contract module."""
import copy
import importlib.util
import json
import os
import stat
import subprocess
import sys
from pathlib import Path
import tempfile
import types
import unittest
from unittest.mock import patch
from home_edge.lite_contracts import compute_content_digest

spec = importlib.util.spec_from_file_location("edge_adapter", Path(__file__).with_name("ai-sync-edge-alert-adapter.py"))
adapter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)


class ActivationGuardTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.root = Path(self.directory.name)
        os.chmod(self.root, 0o700)
        self.before = {"cameras": {"cameras": []}, "rules": {"rules": []}}
        self.after = {"cameras": {"cameras": []}, "rules": {"rules": [{"changed": True}]}}
        self.data = {"nextCursor": "41", "aiRuleCriteria": [{"tenantId": "gated-community",
                     "cameraId": "replay-package", "active": True, "enabled": True,
                     "intent": "count_zone", "ruleId": "rule1", "criteriaRevisionId": "r1"}]}
        self.plan = {"schema": "veyviz.edge-alert-apply-plan.v1", "mode": "count-zone-enabled", "qualified": True,
                     "qualificationSha256": "a" * 64, "tenantId": "gated-community",
                     "agentId": "n100-edge", "cameraIds": ["replay-package"],
                     "snapshot": True, "cursor": "41", "httpsDataSha256": adapter.fingerprint(self.data),
                     "before": self.before, "after": self.after, "criteriaRevisions": {"rule1": "r1"}}
        self.paths = {name: self.root / name for name in ("cameras", "rules")}
        for name, path in self.paths.items():
            adapter.write_private(path, self.before[name])
        self.plan["preimageSha256"] = {name: adapter.hashlib.sha256(path.read_bytes()).hexdigest()
                                       for name, path in self.paths.items()}
        self.old = types.SimpleNamespace(camera_generation=1, rules_generation=1,
                                        camera_digest="old-c", rules_digest="old-r")
        self.new = types.SimpleNamespace(camera_generation=1, rules_generation=2,
                                        camera_digest="old-c", rules_digest="new-r")

    def tearDown(self):
        self.directory.cleanup()

    def test_actual_worker_group_can_read_atomic_manifest_replacement(self):
        self.assertEqual(os.geteuid(), 0, "Cloud filesystem proof requires root runner")
        os.chown(self.root, 0, 983)
        os.chmod(self.root, 0o750)
        path = self.paths["rules"]
        os.chown(path, 0, 983)
        os.chmod(path, 0o640)
        prior_inode = path.stat().st_ino
        adapter.write_private(path, self.after["rules"])
        metadata = path.stat()
        self.assertNotEqual(metadata.st_ino, prior_inode)
        self.assertEqual((metadata.st_uid, metadata.st_gid, stat.S_IMODE(metadata.st_mode)), (0, 983, 0o640))
        def worker_identity():
            os.setgroups([])
            os.setgid(983)
            os.setuid(983)
        result = subprocess.run([sys.executable, "-c", "import pathlib,sys;sys.stdout.buffer.write(pathlib.Path(sys.argv[1]).read_bytes())", str(path)],
                                preexec_fn=worker_identity, check=True, capture_output=True)
        self.assertEqual(result.stdout, adapter.canonical_json_bytes(self.after["rules"]))
        receipt = self.root / "private-receipt"
        adapter.write_private(receipt, {"phase": "prepared"})
        self.assertEqual(stat.S_IMODE(receipt.stat().st_mode), 0o600)
        result = subprocess.run([sys.executable, "-c", "import pathlib,sys;pathlib.Path(sys.argv[1]).read_bytes()", str(receipt)],
                                preexec_fn=worker_identity, capture_output=True)
        self.assertNotEqual(result.returncode, 0)

    def test_unsafe_existing_file_modes_and_symlink_are_rejected(self):
        path = self.paths["rules"]
        original = path.read_bytes()
        for mode in (0o660, 0o644, 0o400):
            os.chmod(path, mode)
            with self.assertRaisesRegex(ValueError, "replacement file"):
                adapter.write_private(path, self.after["rules"])
            self.assertEqual(path.read_bytes(), original)
        os.chmod(path, 0o600)
        link = self.root / "symlink"
        link.symlink_to(path)
        with self.assertRaisesRegex(ValueError, "replacement file"):
            adapter.write_private(link, self.after["rules"])

    def status(self, snapshot):
        return {"manifests": {"active": True, "error": None, "activations": 2,
                              "camera_generation": snapshot.camera_generation,
                              "rules_generation": snapshot.rules_generation}}

    def client(self, status, **kwargs):
        return adapter.EdgeAlertApply(self.plan, self.paths["cameras"], self.paths["rules"],
                                      self.root / "receipt", status, "gated-community", "n100-edge",
                                      ["replay-package"], **kwargs)

    def test_wrong_scope_and_wrong_response_do_not_write(self):
        for key, value in (("tenantId", "other"), ("agentId", "other"),
                           ("cameraIds", ["another"]), ("httpsDataSha256", "f" * 64)):
            plan = copy.deepcopy(self.plan)
            self.plan[key] = value
            with self.assertRaises(ValueError):
                self.client(lambda: self.status(self.old))({}, self.data, True)
            self.assertFalse((self.root / "receipt").exists())
            self.plan = plan

    def test_cas_mismatch_prevents_transaction(self):
        self.paths["cameras"].write_bytes(b"{}")
        with patch.object(adapter, "validate_pair", return_value=(self.old, self.new)):
            with self.assertRaisesRegex(ValueError, "CAS"):
                self.client(lambda: self.status(self.old))({}, self.data, True)
        self.assertFalse((self.root / "receipt").exists())

    def test_disabled_mode_requires_exact_disabled_source_revision(self):
        self.data["aiRuleCriteria"][0].update(enabled=False, criteriaRevisionId="r2")
        self.plan.update(mode="count-zone-disabled", criteriaRevisions={}, sourceCriteriaRevision="r2",
                         httpsDataSha256=adapter.fingerprint(self.data))
        values = iter([self.status(self.old), self.status(self.new)])
        with patch.object(adapter, "validate_pair", return_value=(self.old, self.new)):
            result = self.client(lambda: next(values))({}, self.data, True)
        self.assertEqual(result["workerApplyReceipt"]["phase"], "active")

    def test_active_receipt_only_after_loaded_generation(self):
        values = iter([self.status(self.old), self.status(self.new)])
        with patch.object(adapter, "validate_pair", return_value=(self.old, self.new)):
            result = self.client(lambda: next(values))({}, self.data, True)
        self.assertEqual(result["workerApplyReceipt"]["phase"], "active")
        self.assertEqual(json.loads((self.root / "receipt").read_bytes())["phase"], "active")
        self.assertEqual(self.paths["rules"].read_bytes(), adapter.canonical_json_bytes(self.after["rules"]))

    def test_non_owned_same_camera_criterion_does_not_expand_apply_scope(self):
        self.data["aiRuleCriteria"].append({"tenantId": "gated-community",
                                             "cameraId": "replay-package",
                                             "active": True, "enabled": True,
                                             "intent": "restricted_zone",
                                             "ruleId": "independent-rule",
                                             "criteriaRevisionId": "independent-r1"})
        self.plan["httpsDataSha256"] = adapter.fingerprint(self.data)
        values = iter([self.status(self.old), self.status(self.new)])
        with patch.object(adapter, "validate_pair", return_value=(self.old, self.new)):
            result = self.client(lambda: next(values))({}, self.data, True)
        self.assertEqual(result["workerApplyReceipt"]["cameraIds"], ["replay-package"])

    def test_timeout_retains_preimage_and_requires_inverse_reconciliation(self):
        times = iter([0, 21])
        with patch.object(adapter, "validate_pair", return_value=(self.old, self.new)):
            with self.assertRaisesRegex(ValueError, "activation unproven"):
                self.client(lambda: self.status(self.old), clock=lambda: next(times))({}, self.data, True)
        receipt = json.loads((self.root / "receipt").read_bytes())
        self.assertEqual(receipt["phase"], "prepared")
        self.assertEqual(receipt["before"], self.before)
        self.assertEqual(json.loads(self.paths["rules"].read_bytes()), self.after["rules"])

    def test_stale_generation_error_or_conflicting_digest_is_not_active(self):
        for bad in ({"error": "manifest_digest_mismatch"}, {"rules_generation": 0},
                    {"camera_digest": "conflict"}, {"active": False}):
            status = self.status(self.old)
            status["manifests"].update(bad)
            self.assertFalse(adapter.active_matches(status, self.old))

    def test_real_worker_contract_rejects_unowned_camera_removal(self):
        camera = {"tenantId": "other", "agentId": "other", "cameraId": "keep",
                  "sdPath": "tenants/other/agents/other/keep/sd"}
        def pair(rows, generation):
            cameras = {"schemaVersion": "veyviz.processor-cameras.v1", "generation": generation,
                       "generatedAt": "2026-10-14T00:00:00Z", "cameras": rows}
            cameras["contentDigest"] = compute_content_digest(cameras)
            rules = {"schemaVersion": "veyviz.ai-rules.v1", "generation": generation,
                     "generatedAt": "2026-10-14T00:00:00Z", "rules": [],
                     "cameraManifestFormat": "veyviz.processor-cameras.v1",
                     "cameraManifestGeneration": generation,
                     "cameraManifestDigest": cameras["contentDigest"]}
            rules["contentDigest"] = compute_content_digest(rules)
            return {"cameras": cameras, "rules": rules}
        with self.assertRaisesRegex(ValueError, "unowned entries"):
            adapter.validate_pair(pair([camera], 1), pair([], 2), "gated-community",
                                  "n100-edge", {"replay-package"}, {"r": "rev"}, "41")


if __name__ == "__main__":
    unittest.main()
