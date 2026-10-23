import copy
import importlib.util
import json
import os
from pathlib import Path
import stat
import tempfile
import unittest
from unittest import mock

spec = importlib.util.spec_from_file_location("mqtt_recovery", Path(__file__).with_name("mqtt-exact-recovery.py"))
recovery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(recovery)
ADMISSION = Path("/workspace/artifacts/acceptance-process-audit-20261013/execution/MQTT/criteria-roundtrip/recovery-admission.actual.json")
AUTHORIZATION = Path("/workspace/artifacts/acceptance-process-audit-20261013/execution/MQTT/criteria-roundtrip/lpr-authorization.actual.json")


class ExactRecoveryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.admission = json.loads(ADMISSION.read_text())
        cls.authorization = json.loads(AUTHORIZATION.read_text())
        cls.plan117 = next(row["json"] for row in cls.admission["transactions"] if row["name"] == "117.plan.json")
        cls.contract = json.loads((Path(__file__).with_name("recovery-contract.json")).read_text())

    def test_authorized_baseline_is_exactly_bound(self):
        recovery.validate_authority(self.authorization["qualification"]["json"],
                                    self.authorization["target"]["json"], self.contract)
        rule = recovery.authorized_lpr_rule(self.plan117, self.contract)
        self.assertEqual((rule["cameraId"], rule["intent"], rule["criteriaRevisionId"]),
                         ("replay-lpr", "lpr_gate", "replay-replay-lpr-lpr_gate-g5"))

    def test_recovery_adds_only_lpr_with_monotonic_generation(self):
        current = self.admission["worker"]["rules"]["json"]
        rule = recovery.authorized_lpr_rule(self.plan117, self.contract)
        result = recovery.recovered_rules(current, rule, self.contract["generatedAt"])
        self.assertEqual(result["generation"], 9)
        self.assertEqual(result["rules"], [rule])
        self.assertEqual(result["contentDigest"], recovery.digest_manifest(result))
        self.assertEqual(result["cameraManifestDigest"], current["cameraManifestDigest"])

    def test_recovery_rejects_nonempty_or_wrong_generation_preimage(self):
        rule = recovery.authorized_lpr_rule(self.plan117, self.contract)
        for patch in ({"generation": 7}, {"rules": [rule]}):
            current = {**copy.deepcopy(self.admission["worker"]["rules"]["json"]), **patch}
            with self.assertRaisesRegex(ValueError, "damaged rules preimage differs"):
                recovery.recovered_rules(current, rule, self.contract["generatedAt"])

    def test_authority_or_baseline_drift_fails_closed(self):
        bad = copy.deepcopy(self.authorization["target"]["json"])
        bad["replaySources"]["replay-lpr"]["testEvent"] = False
        with self.assertRaises(ValueError):
            recovery.validate_authority(self.authorization["qualification"]["json"], bad, self.contract)
        plan = copy.deepcopy(self.plan117)
        lpr = next(row for row in plan["before"]["rules"]["rules"] if row["intent"] == "lpr_gate")
        lpr["criteriaHash"] = "sha256:" + "0" * 64
        with self.assertRaises(ValueError):
            recovery.authorized_lpr_rule(plan, self.contract)

    def test_hash_pinned_qualification_allows_authorized_metadata(self):
        qualification = copy.deepcopy(self.authorization["qualification"]["json"])
        qualification["qualificationVersion"] = 7
        qualification["approvedBy"] = "current-authority"
        recovery.validate_authority(
            qualification, self.authorization["target"]["json"], self.contract,
        )
        qualification["cameraIds"] = ["replay-lpr", "other-camera"]
        with self.assertRaisesRegex(ValueError, "qualification scope differs"):
            recovery.validate_authority(
                qualification, self.authorization["target"]["json"], self.contract,
            )

    def test_contract_binds_complete_preimage_and_qualified_source(self):
        self.assertEqual(self.contract["sourcePackageSha256"],
                         "475c66bb3918d7c719922489f0f34e99bc5bd6331ad4bd0f36d4da2efbaf7b24")
        self.assertEqual(self.contract["preimage"]["state"], self.admission["state"]["sha256"])
        self.assertEqual(self.contract["preimage"]["status"], self.admission["status"]["sha256"])
        self.assertEqual(self.contract["preimage"]["cameras"], self.admission["worker"]["cameras"]["sha256"])
        self.assertEqual(self.contract["preimage"]["rules"], self.admission["worker"]["rules"]["sha256"])
        self.assertEqual(self.contract["preimage"]["transactions"],
                         {row["name"]: row["sha256"] for row in self.admission["transactions"]})

    def test_volatile_status_uses_semantic_guard(self):
        status = copy.deepcopy(self.admission["status"]["json"])
        status["atUTC"] = "later"
        recovery.validate_diagnostic_status(status)
        for key, value in (("cursor", "124"), ("pendingACK", True), ("state", "RUNNING")):
            bad = copy.deepcopy(status); bad[key] = value
            with self.assertRaises(ValueError):
                recovery.validate_diagnostic_status(bad)

    def test_atomic_manifest_replacement_preserves_worker_group_and_mode(self):
        with tempfile.TemporaryDirectory() as directory:
            os.chmod(directory, 0o700)
            path = Path(directory) / "rules.json"
            path.write_text("{}")
            os.chown(path, 0, 983)
            os.chmod(path, 0o640)
            recovery.atomic_json(path, {"generation": 9}, 0o640)
            metadata = path.stat()
            self.assertEqual((metadata.st_uid, metadata.st_gid, stat.S_IMODE(metadata.st_mode)),
                             (0, 983, 0o640))

    def test_inventory_reports_non_file_entries_instead_of_hiding_them(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "117.plan.json").write_text("{}")
            (root / "unexpected").mkdir()
            self.assertEqual(recovery.inventory(root), [
                {"name": "117.plan.json", "type": "file"},
                {"name": "unexpected", "type": "directory"},
            ])

    def test_stage_receipt_is_sanitized_and_durable(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            os.chmod(root, 0o700)
            receipt = recovery.stage_receipt(root, "transactions", "FAILED",
                                             errorCode="TRANSACTIONS_FAILED",
                                             exceptionType="ValueError")
            saved = json.loads((root / recovery.PREFLIGHT_RECEIPT).read_text())
            self.assertEqual(saved, receipt)
            self.assertFalse(saved["runtimeMutationAttempted"])
            self.assertNotIn("message", saved)

    def test_stage_receipt_cannot_collide_with_observed_subscriber_status(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            os.chmod(root, 0o700)
            receipt = recovery.stage_receipt(
                root, "durable-preimage", "PASSED",
                subscriberStatus={"state": "NETWORK_RETRY", "cursor": "123"},
            )
            self.assertEqual(receipt["status"], "PASSED")
            self.assertEqual(receipt["subscriberStatus"]["state"], "NETWORK_RETRY")
            failure = recovery.stage_receipt(
                root, "durable-preimage", "FAILED",
                errorCode="DURABLE_PREIMAGE_FAILED", exceptionType="ValueError",
                subscriberStatus={"state": "NETWORK_RETRY"},
            )
            self.assertEqual(failure["status"], "FAILED")
            self.assertEqual(failure["errorCode"], "DURABLE_PREIMAGE_FAILED")

    def test_stage_receipt_fixed_fields_override_untrusted_detail_names(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            os.chmod(root, 0o700)
            receipt = recovery.stage_receipt(
                root, "bundle", "PASSED", status={"unexpected": True},
                runtimeMutationAttempted=True,
            )
            self.assertEqual(receipt["status"], "PASSED")
            self.assertFalse(receipt["runtimeMutationAttempted"])

    def test_full_preflight_reports_ready_and_late_failure_without_mutation(self):
        with tempfile.TemporaryDirectory() as directory:
            sandbox = Path(directory)
            bundle = sandbox / "bundle"
            state_root = sandbox / "state"
            transactions = state_root / "transactions"
            alerts = sandbox / "alerts"
            subscriber_root = sandbox / "subscriber"
            for path in (bundle, transactions, alerts, subscriber_root / "releases"):
                path.mkdir(parents=True)
                os.chmod(path, 0o700)

            def write_json(path, value):
                raw = recovery.canonical(value)
                path.write_bytes(raw)
                return recovery.sha(raw)

            state = copy.deepcopy(self.admission["state"]["json"])
            status = copy.deepcopy(self.admission["status"]["json"])
            cameras = copy.deepcopy(self.admission["worker"]["cameras"]["json"])
            rules = copy.deepcopy(self.admission["worker"]["rules"]["json"])
            qualification = copy.deepcopy(self.authorization["qualification"]["json"])
            target = copy.deepcopy(self.authorization["target"]["json"])
            paths = {
                "state": state_root / "state.json",
                "status": state_root / "status.json",
                "cameras": alerts / "processor-cameras.json",
                "rules": alerts / "ai-rules.json",
                "qualification": alerts / "lpr-qualification.json",
                "target": alerts / "product-target.json",
            }
            hashes = {
                "state": write_json(paths["state"], state),
                "status": write_json(paths["status"], status),
                "cameras": write_json(paths["cameras"], cameras),
                "rules": write_json(paths["rules"], rules),
                "qualification": write_json(paths["qualification"], qualification),
                "target": write_json(paths["target"], target),
            }
            transaction_hash = write_json(transactions / "117.plan.json", self.plan117)
            contract = copy.deepcopy(self.contract)
            contract["sourcePackageSha256"] = "source-pin"
            contract["preimage"].update(
                state=hashes["state"], status=hashes["status"], cameras=hashes["cameras"],
                rules=hashes["rules"], transactions={"117.plan.json": transaction_hash},
            )
            contract["authority"] = {
                "qualificationSha256": hashes["qualification"],
                "targetSha256": hashes["target"],
            }
            write_json(bundle / "recovery-contract.json", contract)
            write_json(bundle / "root-qualification.actual.json",
                       {"rootReviewed": True, "sourceSHA256": "source-pin"})
            write_json(bundle / "recovery-bundle-manifest.json",
                       {"schema": "fixture", "files": {}})

            patches = {
                "ROOT": state_root,
                "CAMERAS": paths["cameras"],
                "RULES": paths["rules"],
                "LPR_QUALIFICATION": paths["qualification"],
                "PRODUCT_TARGET": paths["target"],
                "SUBSCRIBER_ROOT": subscriber_root,
            }
            with mock.patch.multiple(recovery, **patches), mock.patch.object(
                    recovery, "service_preflight",
                    return_value={"LoadState": "loaded", "ActiveState": "active",
                                  "SubState": "running"}) as service_check:
                ready = recovery.preflight(bundle)["receipt"]
                self.assertEqual(ready["status"], "READY")
                self.assertEqual(ready["subscriberStatus"]["cursor"], "123")
                self.assertFalse(ready["runtimeMutationAttempted"])
                service_check.assert_called_once()

                (transactions / "unexpected").mkdir()
                with self.assertRaises(RuntimeError) as caught:
                    recovery.preflight(bundle)
                failure = json.loads(str(caught.exception))
                self.assertEqual((failure["stage"], failure["status"]),
                                 ("transactions", "FAILED"))
                self.assertEqual(failure["subscriberStatus"]["state"], "NETWORK_RETRY")
                self.assertFalse(failure["runtimeMutationAttempted"])
                self.assertEqual(json.loads(paths["state"].read_text()), state)

                (transactions / "unexpected").rmdir()
                qualification["cameraIds"].append("drifted-camera")
                drifted_hash = write_json(paths["qualification"], qualification)
                with self.assertRaises(RuntimeError) as caught:
                    recovery.preflight(bundle)
                failure = json.loads(str(caught.exception))
                self.assertEqual((failure["stage"], failure["status"]),
                                 ("authority-qualification-preimage", "FAILED"))
                self.assertEqual(failure["authorityHashes"]["qualification"], drifted_hash)
                self.assertNotEqual(drifted_hash, contract["authority"]["qualificationSha256"])
                self.assertFalse(failure["runtimeMutationAttempted"])

    def test_cloud_bundle_manifest_matches_every_pinned_leaf(self):
        root = Path(__file__).parent
        manifest = recovery.validate_bundle(root)
        self.assertIn("mqtt-exact-recovery.py", manifest["files"])
        self.assertIn("recovery-contract.json", manifest["files"])


if __name__ == "__main__":
    unittest.main()
