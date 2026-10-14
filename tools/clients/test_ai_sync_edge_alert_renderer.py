"""Cloud-only renderer checks with delivered actual inputs and labelled test criteria."""
import copy
import importlib.util
import json
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("edge_renderer", Path(__file__).with_name("ai-sync-edge-alert-renderer.py"))
renderer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(renderer)
INPUT = Path("/workspace/artifacts/acceptance-process-audit-20261013/execution/MQTT/actual-adapter/private-inputs.actual.json")


class CountZoneRendererTests(unittest.TestCase):
    def setUp(self):
        self.input = json.loads(INPUT.read_text())
        self.snapshot, self.before = self.input["snapshot"], self.input["before"]
        self.calibration = self.input["ownedCalibrations"][0]
        self.polygon = self.calibration["perimeterPolygons"][0]
        self.rule_id = self.polygon["rule"]["ruleId"]

    def render(self):
        return renderer.render_count_zone(self.snapshot, self.before, "gated-community", "n100-edge",
                                          "replay-package", "n100-edge-replay-package", self.rule_id,
                                          self.polygon["id"], "test-criteria-revision", "2026-10-14T00:00:00Z")

    def fixture_criterion(self):
        # Synthetic unit-test policy, never used as actual apply/acceptance input.
        row = {"tenantId": "gated-community", "siteId": self.calibration["siteId"],
               "registryId": "n100-edge-replay-package", "cameraId": "replay-package",
               "calibrationVersion": self.calibration["calibrationVersion"],
               "geometryId": self.polygon["id"], "ruleId": self.rule_id,
               "criteriaRevisionId": "test-criteria-revision", "criteriaHash": "sha256:" + "a" * 64,
               "intent": "count_zone", "active": True, "enabled": True, "severity": "low",
               "schedule": {"mode": "always_active", "timezone": "Asia/Kolkata"},
               "objectClass": self.polygon["rule"]["objectClass"],
               "countBehavior": self.polygon["rule"]["countBehavior"],
               "contributesToOccupancy": False, "contributesToAnalytics": True}
        self.snapshot["aiRuleCriteria"].append(row)
        return row

    def test_delivered_actual_snapshot_requires_product_criteria(self):
        self.assertEqual(self.input["ownedCriteria"], [])
        with self.assertRaisesRegex(ValueError, "active Product criteria"):
            self.render()

    def test_demonstrated_polygon_and_other_cameras_preserved(self):
        self.fixture_criterion()
        result = self.render()
        actual_rule = next(r for r in result["rules"]["rules"] if r["ruleId"] == self.rule_id)
        self.assertEqual(actual_rule["geometry"]["points"], self.polygon["points"])
        self.assertEqual(actual_rule["topologyCursor"], "113")
        self.assertEqual(result["cameras"]["generation"], 6)
        self.assertEqual(result["rules"]["generation"], 6)
        for name in ("cameras", "rules"):
            untouched = [r for r in self.before[name][name] if r["cameraId"] != "replay-package"]
            after = [r for r in result[name][name] if r["cameraId"] != "replay-package"]
            self.assertEqual(untouched, after)
        non_owned_before = [r for r in self.before["rules"]["rules"]
                            if r["cameraId"] == "replay-package" and r["intent"] != "count_zone"]
        non_owned_after = [r for r in result["rules"]["rules"]
                           if r["cameraId"] == "replay-package" and r["intent"] != "count_zone"]
        self.assertEqual(non_owned_after, non_owned_before)

    def test_wrong_revision_or_scope_or_disabled_criterion_rejected(self):
        row = self.fixture_criterion()
        for key, value in (("criteriaRevisionId", "other"), ("tenantId", "other"),
                           ("enabled", False), ("calibrationVersion", 2)):
            prior = row[key]
            row[key] = value
            with self.assertRaises(ValueError):
                self.render()
            row[key] = prior

    def test_non_owned_same_camera_criterion_does_not_block_forward(self):
        self.fixture_criterion()
        self.snapshot["aiRuleCriteria"].append({"tenantId": "gated-community",
                                                  "registryId": "n100-edge-replay-package",
                                                  "cameraId": "replay-package",
                                                  "ruleId": "independent-rule",
                                                  "intent": "restricted_zone"})
        result = self.render()
        self.assertTrue(any(rule["ruleId"] == self.rule_id for rule in result["rules"]["rules"]))

    def test_hd_or_changed_published_geometry_rejected(self):
        self.fixture_criterion()
        calibration = next(r for r in self.snapshot["cameraCalibrations"]
                           if r["registryId"] == "n100-edge-replay-package")
        calibration["frame"]["streamVariant"] = "hd"
        with self.assertRaises(ValueError):
            self.render()

    def test_missing_geometry_is_not_invented(self):
        self.fixture_criterion()
        calibration = next(r for r in self.snapshot["cameraCalibrations"]
                           if r["registryId"] == "n100-edge-replay-package")
        calibration["perimeterPolygons"] = []
        with self.assertRaisesRegex(ValueError, "published count-zone polygon"):
            self.render()

    def test_disabled_revision_restores_exact_scoped_preimage_with_new_generations(self):
        row = self.fixture_criterion()
        forward = self.render()
        row.update(criteriaRevisionId="test-criteria-disabled", enabled=False)
        self.snapshot["nextCursor"] = "114"
        inverse = renderer.render_disabled_count_zone(
            self.snapshot, forward, self.before, "gated-community", "n100-edge",
            "replay-package", "n100-edge-replay-package", self.rule_id,
            self.polygon["id"], "test-criteria-disabled", "2026-10-14T00:01:00Z")
        for name in ("cameras", "rules"):
            self.assertEqual(inverse[name]["generation"], forward[name]["generation"] + 1)
        owned = lambda value: [item for item in value["rules"]["rules"]
                               if item["cameraId"] == "replay-package"
                               and item["intent"] == "count_zone"]
        non_owned = lambda value: [item for item in value["rules"]["rules"]
                                   if item["cameraId"] != "replay-package"
                                   or item["intent"] != "count_zone"]
        self.assertEqual(owned(inverse), owned(self.before))
        self.assertEqual(non_owned(inverse), non_owned(forward))
        adapter_spec = importlib.util.spec_from_file_location(
            "inverse_pair_guard", Path(__file__).with_name("ai-sync-edge-alert-adapter.py"))
        adapter = importlib.util.module_from_spec(adapter_spec)
        adapter_spec.loader.exec_module(adapter)
        revisions = {row["ruleId"]: row["criteriaRevisionId"]
                     for row in inverse["rules"]["rules"]
                     if row["cameraId"] == "replay-package" and row["intent"] == "count_zone"}
        adapter.validate_pair(forward, inverse, "gated-community", "n100-edge",
                              {"replay-package"}, revisions, "114",
                              allow_historical_cursor=True)

    def test_inverse_preserves_non_owned_rule_changed_after_forward(self):
        row = self.fixture_criterion()
        forward = self.render()
        non_owned = next(rule for rule in forward["rules"]["rules"]
                         if rule["cameraId"] == "replay-package" and rule["intent"] == "restricted_zone")
        non_owned["criteriaRevisionId"] = "independent-revision"
        non_owned["criteria"]["criteriaRevisionId"] = "independent-revision"
        forward["rules"]["contentDigest"] = renderer.compute_content_digest(forward["rules"])
        row.update(criteriaRevisionId="test-criteria-disabled", enabled=False)
        self.snapshot["nextCursor"] = "114"
        inverse = renderer.render_disabled_count_zone(
            self.snapshot, forward, self.before, "gated-community", "n100-edge",
            "replay-package", "n100-edge-replay-package", self.rule_id,
            self.polygon["id"], "test-criteria-disabled", "2026-10-14T00:01:00Z")
        preserved = next(rule for rule in inverse["rules"]["rules"]
                         if rule["intent"] == "restricted_zone" and rule["cameraId"] == "replay-package")
        self.assertEqual(preserved["criteriaRevisionId"], "independent-revision")

    def test_rule_identity_collision_with_non_owned_rule_is_rejected(self):
        self.fixture_criterion()
        non_owned = next(rule for rule in self.before["rules"]["rules"] if rule["intent"] == "lpr_gate")
        non_owned["ruleId"] = self.rule_id
        non_owned["criteria"]["ruleId"] = self.rule_id
        self.before["rules"]["contentDigest"] = renderer.compute_content_digest(self.before["rules"])
        with self.assertRaisesRegex(ValueError, "collides with a non-owned rule"):
            self.render()

    def test_managed_empty_remains_idempotent_without_owned_criteria(self):
        owned = ["replay-package"]
        non_owned = [row for row in self.before["rules"]["rules"]
                     if row["cameraId"] != "replay-package" or row["intent"] != "count_zone"]
        once = renderer.render_managed_empty(self.snapshot, self.before, "gated-community",
                                             "n100-edge", owned, "2026-10-14T00:00:00Z")
        twice = renderer.render_managed_empty(self.snapshot, once, "gated-community",
                                              "n100-edge", owned, "2026-10-14T00:01:00Z")
        self.assertEqual(once, twice)
        self.assertEqual(once["rules"]["rules"], non_owned)
        self.assertTrue(any(row["intent"] == "lpr_gate" for row in once["rules"]["rules"]))


if __name__ == "__main__":
    unittest.main()
