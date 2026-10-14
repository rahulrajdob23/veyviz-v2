import copy
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location(
    "orphan_recovery", Path(__file__).with_name("mqtt-orphan-noop-recovery.py"))
recovery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(recovery)


class OrphanNoopRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.contract = {
            "route": {"tenantId": "gated-community", "connectorAgentId": "n100-edge"},
            "oldQualificationSha256": "old-qualification",
            "sourceCriteriaRevision": "criteria-disabled",
            "manifests": {"cameras": "camera-sha", "rules": "rules-sha"},
            "oldCriteriaRevisions": {"lpr": "lpr-r1"},
            "criterionIdentity": {"cameraId": "replay-package", "registryId": "registry-package",
                                  "ruleId": "rule-package", "geometryId": "geometry-package"},
        }
        self.plan = {
            "schema": "veyviz.edge-alert-apply-plan.v1", "cursor": "128",
            "mode": "count-zone-disabled", "tenantId": "gated-community",
            "agentId": "n100-edge", "cameraIds": ["replay-package"],
            "qualified": True, "snapshot": True,
            "qualificationSha256": "old-qualification",
            "sourceCriteriaRevision": "criteria-disabled",
            "preimageSha256": {"cameras": "camera-sha", "rules": "rules-sha"},
            "criteriaRevisions": {"lpr": "lpr-r1"},
            "criterionIdentity": copy.deepcopy(self.contract["criterionIdentity"]),
            "before": {"same": True}, "after": {"same": True},
            "httpsDataSha256": "snapshot-sha",
        }

    def test_migration_changes_only_qualification_and_owned_revision_projection(self):
        migrated = recovery.migrate_plan(self.plan, self.contract, "new-qualification")
        expected = copy.deepcopy(self.plan)
        expected["qualificationSha256"] = "new-qualification"
        expected["criteriaRevisions"] = {}
        self.assertEqual(migrated, expected)
        self.assertEqual(migrated["before"], migrated["after"])

    def test_wrong_scope_lineage_or_non_noop_fails_closed(self):
        patches = [
            ("cursor", "129"), ("mode", "count-zone-enabled"),
            ("sourceCriteriaRevision", "other"), ("criterionIdentity", {}),
            ("criteriaRevisions", {}), ("qualificationSha256", "other"),
        ]
        for key, value in patches:
            plan = copy.deepcopy(self.plan)
            plan[key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                recovery.migrate_plan(plan, self.contract, "new-qualification")
        plan = copy.deepcopy(self.plan)
        plan["after"] = {"same": False}
        with self.assertRaisesRegex(ValueError, "not a no-op"):
            recovery.migrate_plan(plan, self.contract, "new-qualification")


if __name__ == "__main__":
    unittest.main()
