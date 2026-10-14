"""Cloud-only wrapper tests use the real qualified reference Client, never mock mode."""
import copy
import datetime
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import types
import unittest
import urllib.error


def module(name, filename):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(filename))
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


service_module = module("managed_service", "ai-sync-managed-service.py")
ref = module("managed_test_reference", "ai-sync-reference-client.py")


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def joined(pair):
    return types.SimpleNamespace(camera_generation=pair["cameras"]["generation"],
                                 rules_generation=pair["rules"]["generation"],
                                 camera_digest=pair["cameras"]["contentDigest"], rules_digest=pair["rules"]["contentDigest"])


def active_matches(status, pair):
    return status["manifests"] == {"active": True, "error": None,
                                   "camera_generation": pair.camera_generation, "rules_generation": pair.rules_generation,
                                   "camera_digest": pair.camera_digest, "rules_digest": pair.rules_digest}


class HTTPS:
    def __init__(self):
        self.current = {**service_module.ROUTE, "associationVersion": 4, "enabled": True}
        self.cursor = "115"
        self.calls, self.reports = [], []
        self.criteria = []
        self.reject_report_once = False

    def request(self, path, body=None):
        self.calls.append(path)
        if path.endswith("/association"):
            return dict(self.current)
        if body is not None:
            if self.reject_report_once:
                self.reject_report_once = False
                raise ref.RetryLater("network unavailable")
            self.reports.append(copy.deepcopy(body))
            return {"accepted": True}
        if path == service_module.SNAPSHOT:
            return {"data": {"nextCursor": self.cursor,
                             "cameras": [{"id": "registry-" + camera, "cameraId": camera,
                                          "agentId": service_module.ROUTE["connectorAgentId"]}
                                         for camera in service_module.CAMERAS], "aiRuleCriteria": self.criteria}}
        if path.startswith("/api/topology/changes?"):
            return {"data": {"nextCursor": self.cursor, "changes": []}}
        raise AssertionError("unexpected endpoint")


class ManagedActualServiceTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.root = Path(self.directory.name)
        self.config = {**service_module.ROUTE, "cameraIds": sorted(service_module.CAMERAS),
                       "statePath": str(self.root / "state.json"), "statusPath": str(self.root / "status.json"),
                       "transactionDir": str(self.root), "qualificationSha256": "a" * 64}
        self.non_owned_rule = {"tenantId": service_module.ROUTE["tenantId"], "agentId": "n100-edge",
                               "cameraId": "replay-lpr", "intent": "lpr_gate",
                               "ruleId": "qualified-lpr-baseline", "criteriaRevisionId": "lpr-r1"}
        self.pair = {"cameras": {"generation": 5, "contentDigest": "sha256:" + "b" * 64, "cameras": []},
                     "rules": {"generation": 7, "contentDigest": "sha256:" + "c" * 64,
                               "rules": [copy.deepcopy(self.non_owned_rule)]}}
        self.paths = {name: self.root / (name + ".json") for name in self.pair}
        for name, path in self.paths.items():
            ref.durable_write(path, self.pair[name])
        self.status = {"manifests": {"active": True, "error": None, "camera_generation": 5,
                                     "rules_generation": 7, "camera_digest": self.pair["cameras"]["contentDigest"],
                                     "rules_digest": self.pair["rules"]["contentDigest"]}}
        self.applies = []
        owner = self
        class ActualApplyBoundary:
            def __init__(self, plan, camera_path, rules_path, receipt_path, read_status, tenant, agent, cameras):
                self.plan, self.receipt_path = plan, receipt_path
                owner.assertEqual(plan["tenantId"], tenant)
                owner.assertEqual(plan["agentId"], agent)
                owner.assertEqual(plan["cameraIds"], service_module.MANAGED_CAMERA_IDS)
                owner.assertEqual(cameras, service_module.MANAGED_CAMERA_IDS)
                owner.assertEqual(plan["before"], plan["after"])
                owner.assertTrue(plan["qualified"])

            def __call__(self, previous, data, snapshot):
                owner.assertTrue(snapshot)
                owner.assertEqual(self.plan["httpsDataSha256"], fingerprint(data))
                owner.applies.append(self.plan)
                receipt = {"schema": "veyviz.edge-alert-apply-receipt.v1", "phase": "active",
                           "tenantId": self.plan["tenantId"], "agentId": self.plan["agentId"],
                           "cursor": self.plan["cursor"], "cameraIds": self.plan["cameraIds"],
                           "planSha256": fingerprint(self.plan), "before": self.plan["before"], "after": self.plan["after"],
                           "activeManifests": copy.deepcopy(owner.status["manifests"]),
                           "cameraDigest": owner.pair["cameras"]["contentDigest"], "rulesDigest": owner.pair["rules"]["contentDigest"],
                           "fileSha256": {name: hashlib.sha256(path.read_bytes()).hexdigest() for name, path in owner.paths.items()}}
                ref.durable_write(self.receipt_path, receipt)
                return {"workerApplyReceipt": receipt}
        def render(data, before, tenant, agent, cameras, generated_at):
            if any(row["tenantId"] == tenant and row["cameraId"] in cameras for row in data["aiRuleCriteria"]):
                raise ValueError("positive owned criteria require a separate qualified renderer")
            return copy.deepcopy(before)
        def render_count(data, before, tenant, agent, camera_id, registry_id,
                         rule_id, geometry_id, revision, generated_at):
            owner.assertEqual((camera_id, registry_id, rule_id, geometry_id, revision),
                              ("replay-package", "registry-replay-package", "rule-package",
                               "geometry-package", "criteria-enabled"))
            return copy.deepcopy(before)
        def render_disabled(data, before, baseline, tenant, agent, camera_id, registry_id,
                            rule_id, geometry_id, revision, generated_at):
            owner.assertEqual(baseline, before)
            owner.assertEqual(revision, "criteria-disabled")
            return copy.deepcopy(before)
        self.adapter = types.SimpleNamespace(read_private=lambda path: Path(path).read_bytes(), write_private=ref.durable_write,
                                             fingerprint=fingerprint, active_matches=active_matches, EdgeAlertApply=ActualApplyBoundary,
                                             validate_pair=lambda before, after, *args, **kwargs: (joined(before), joined(after)))
        self.modules = {"ref": ref, "adapter": self.adapter,
                        "renderer": types.SimpleNamespace(render_managed_empty=render,
                                                          render_count_zone=render_count,
                                                          render_disabled_count_zone=render_disabled),
                        "joined": joined}
        self.http = HTTPS()
        self.service = self.new_service()

    def tearDown(self):
        self.directory.cleanup()

    def new_service(self):
        service = service_module.ManagedService(self.config, self.modules, self.http, lambda: copy.deepcopy(self.status))
        service.paths = self.paths
        return service

    def notice(self, notice_id="real-hint", version=4):
        now = datetime.datetime.now(datetime.timezone.utc)
        payload = {"schemaVersion": "veyviz.ai-wake.v1", "noticeId": notice_id, **service_module.ROUTE,
                   "associationVersion": version, "createdAt": (now - datetime.timedelta(seconds=1)).isoformat(),
                   "expiresAt": (now + datetime.timedelta(seconds=60)).isoformat(),
                   "kind": "ai.sync.changed", "family": "topology"}
        return ("tenants/gated-community/agents/n100-edge/ai-notices/n100-local-ai-gated-community", json.dumps(payload))

    def test_initial_and_noop_pair_use_actual_mode_and_preserve_generations(self):
        self.service.cycle()
        self.assertTrue(self.service.client.actual_application)
        self.assertEqual(self.service.client.state["applicationMode"], "worker")
        self.assertTrue(self.http.reports[0]["revision"].startswith("worker-5-7-"))
        self.assertEqual(len(self.applies), 1)
        self.assertEqual(self.service.client.state["pending"], None)
        self.assertEqual(self.service.pair(), self.pair)
        self.assertEqual(self.service.accepted_reports, 1)
        self.assertEqual(self.applies[0]["cameraIds"], ["replay-package"])

    def test_non_owned_criteria_do_not_expand_manifest_ownership(self):
        self.http.criteria = [{"tenantId": service_module.ROUTE["tenantId"],
                               "cameraId": "replay-lpr", "intent": "lpr_gate",
                               "active": True, "enabled": True}]
        self.service.cycle()
        self.assertEqual(self.applies[-1]["mode"], "managed-empty")
        self.assertEqual(self.applies[-1]["cameraIds"], ["replay-package"])

    def test_unchanged_poll_and_durable_restart_do_not_apply_or_report_again(self):
        self.service.cycle()
        initial_snapshots = self.http.calls.count(service_module.SNAPSHOT)
        self.service.cycle()
        restarted = self.new_service()
        restarted.cycle()
        self.assertEqual(self.http.calls.count(service_module.SNAPSHOT), initial_snapshots)
        self.assertEqual(len(self.http.reports), 1)
        self.assertEqual(len(self.applies), 1)
        self.assertEqual(restarted.pair()["rules"]["rules"], [self.non_owned_rule])

    def test_valid_notice_drives_full_snapshot_and_duplicate_is_coalesced(self):
        self.service.cycle()
        self.http.cursor = "116"
        hint = self.notice()
        self.service.cycle([hint])
        self.service.cycle([hint])
        self.assertEqual(self.http.calls.count(service_module.SNAPSHOT), 2)
        self.assertEqual(self.service.client.state["cursor"], "116")
        self.assertEqual(len(self.applies), 2)
        self.assertEqual(len(self.http.reports), 2)
        self.assertEqual(self.service.valid_hints, 1)

    def test_poll_cursor_advancement_fetches_full_snapshot(self):
        self.service.cycle()
        self.http.cursor = "116"
        self.service.cycle()
        self.assertEqual(self.http.calls.count(service_module.SNAPSHOT), 2)
        self.assertEqual(len(self.applies), 2)

    def test_disabled_or_changed_epoch_cannot_apply_or_ack(self):
        self.service.cycle()
        for patch in ({"enabled": False}, {"associationVersion": 5}, {"connectorAgentId": "other"}):
            self.http.current = {**service_module.ROUTE, "associationVersion": 4, "enabled": True, **patch}
            with self.assertRaises(ValueError):
                self.service.cycle([self.notice()])
        self.assertEqual(len(self.applies), 1)
        self.assertEqual(len(self.http.reports), 1)

    def test_worker_file_or_active_generation_mismatch_prevents_pending_ack_on_restart(self):
        self.http.reject_report_once = True
        with self.assertRaises(ref.RetryLater):
            self.service.cycle()
        self.assertIsNotNone(self.service.client.state["pending"])
        self.status["manifests"]["rules_generation"] = 8
        restarted = self.new_service()
        with self.assertRaisesRegex(ValueError, "differs from actual worker"):
            restarted.cycle()
        self.assertFalse(self.http.reports)
        self.status["manifests"]["rules_generation"] = 7
        self.paths["rules"].write_text(json.dumps({**self.pair["rules"], "generation": 8}))
        with self.assertRaises(ValueError):
            self.new_service().cycle()
        self.assertFalse(self.http.reports)

    def test_interrupted_prepared_receipt_recovers_only_verified_active_postimage(self):
        self.service.cycle()
        plan_path, receipt_path = self.service.transaction_paths("115")
        self.assertTrue(plan_path.exists())
        receipt = json.loads(receipt_path.read_text())
        receipt["phase"] = "prepared"
        for key in ("activeManifests", "cameraDigest", "rulesDigest", "fileSha256"):
            receipt.pop(key)
        ref.durable_write(receipt_path, receipt)
        Path(self.config["statePath"]).unlink()
        restarted = self.new_service()
        restarted.cycle()
        self.assertEqual(len(self.applies), 1)
        self.assertEqual(restarted.client.state["cursor"], "115")
        self.assertEqual(json.loads(receipt_path.read_text())["phase"], "active")
        self.assertEqual(len(self.http.reports), 2)

    def test_interrupted_prepared_receipt_with_mismatched_worker_fails_closed(self):
        self.service.cycle()
        Path(self.config["statePath"]).unlink()
        self.status["manifests"]["rules_generation"] = 8
        with self.assertRaisesRegex(ValueError, "lacks actual active postimage"):
            self.new_service().cycle()
        self.assertEqual(len(self.http.reports), 1)

    def test_positive_then_disabled_criterion_selects_exact_modes_and_revisions(self):
        common = {"tenantId": service_module.ROUTE["tenantId"], "cameraId": "replay-package",
                  "registryId": "registry-replay-package", "ruleId": "rule-package",
                  "geometryId": "geometry-package", "intent": "count_zone", "active": True}
        self.http.criteria = [{**common, "criteriaRevisionId": "criteria-enabled", "enabled": True}]
        self.service.cycle()
        self.assertEqual(self.applies[-1]["mode"], "count-zone-enabled")
        self.assertEqual(self.applies[-1]["criteriaRevisions"], {"rule-package": "criteria-enabled"})
        self.http.cursor = "116"
        self.http.criteria = [{**common, "criteriaRevisionId": "criteria-disabled", "enabled": False}]
        self.service.cycle([self.notice("disabled")])
        self.assertEqual(self.applies[-1]["mode"], "count-zone-disabled")
        self.assertEqual(self.applies[-1]["criteriaRevisions"], {})
        self.assertEqual(self.applies[-1]["sourceCriteriaRevision"], "criteria-disabled")

        disabled_state = Path(self.config["statePath"]).read_bytes()
        disabled_status = Path(self.config["statusPath"]).read_bytes()
        manifests_before = copy.deepcopy(self.service.pair())
        self.http.cursor = "117"
        self.service.cycle()
        noop = self.applies[-1]
        self.assertEqual(noop["mode"], "count-zone-disabled")
        self.assertEqual(noop["cursor"], "117")
        self.assertEqual(noop["before"], noop["after"])
        self.assertEqual(noop["after"], manifests_before)
        self.assertEqual(noop["sourceCriteriaRevision"], "criteria-disabled")
        self.assertEqual(noop["criterionIdentity"], {
            "cameraId": "replay-package",
            "registryId": "registry-replay-package",
            "ruleId": "rule-package",
            "geometryId": "geometry-package",
        })
        self.assertEqual(self.service.client.state["cursor"], "117")
        self.assertEqual(len(self.http.reports), 3)
        self.assertEqual(self.service.pair()["rules"]["rules"], [self.non_owned_rule])

        plan_path, receipt_path = self.service.transaction_paths("117")
        self.assertTrue(plan_path.exists())
        receipt_path.unlink()
        Path(self.config["statePath"]).write_bytes(disabled_state)
        Path(self.config["statusPath"]).write_bytes(disabled_status)
        self.http.reports.pop()
        applies_before = len(self.applies)
        restarted = self.new_service()
        restarted.cycle()
        recovered_receipt = json.loads(receipt_path.read_text())
        self.assertEqual((recovered_receipt["phase"], recovered_receipt["cursor"]),
                         ("active", "117"))
        self.assertEqual(recovered_receipt["before"], recovered_receipt["after"])
        self.assertEqual(restarted.client.state["cursor"], "117")
        self.assertIsNone(restarted.client.state["pending"])
        self.assertEqual(len(self.applies), applies_before)
        self.assertEqual(len(self.http.reports), 3)
        self.assertEqual(restarted.pair(), manifests_before)

    def test_orphan_non_noop_plan_is_not_synthesized(self):
        self.service.cycle()
        plan_path, receipt_path = self.service.transaction_paths("115")
        receipt_path.unlink()
        Path(self.config["statePath"]).unlink()
        with self.assertRaisesRegex(ValueError, "not an exact disabled no-op"):
            self.new_service().cycle()
        self.assertFalse(receipt_path.exists())

    def test_mock_state_is_refused(self):
        ref.durable_write(self.config["statePath"], {"association": self.http.current,
                                                   "connectorAgentId": service_module.ROUTE["connectorAgentId"]})
        with self.assertRaisesRegex(ValueError, "never a mock cursor"):
            self.new_service()


if __name__ == "__main__":
    unittest.main()
