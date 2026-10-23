"""Offline stdlib contract examples; no Hub, MQTT broker, credentials or model.

Run isolated copies with: python -B -m unittest discover -s tools/clients -p test_ai_sync_reference_client.py -v
"""
import copy
import importlib.util
import io
import json
from pathlib import Path
import queue
import tempfile
import threading
import unittest
import urllib.error
from unittest.mock import Mock, call

spec = importlib.util.spec_from_file_location("ai_sync_reference", Path(__file__).with_name("ai-sync-reference-client.py"))
sample = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sample)

ASSOC = {"tenantId": "demo", "serviceClientId": "worker-1", "associationVersion": 1, "enabled": True}
TOPIC = "tenants/demo/agents/connector-1/ai-notices/worker-1"
NOW = 1791792000.0  # 2026-10-12T08:00:00Z


def snapshot(seq="1"):
    return {"data": {"sites": [{"id": "site-1", "name": "Example"}], "zones": [], "cameras": [],
                     "cameraCalibrations": [], "aiRuleCriteria": [], "nextCursor": seq}}


def notice(notice_id="wake-1", **extra):
    body = {"schemaVersion": "veyviz.ai-wake.v1", "kind": "ai.sync.changed", "family": "topology",
            "noticeId": notice_id, "tenantId": "demo", "serviceClientId": "worker-1",
            "connectorAgentId": "connector-1", "associationVersion": 1,
            "createdAt": "2026-10-12T07:59:00Z", "expiresAt": "2026-10-12T08:01:00Z"}
    body.update(extra)
    return TOPIC, json.dumps(body)


def http_error(code):
    return urllib.error.HTTPError("https://example.invalid/ingest-api", code, "refused", {}, None)


def active_worker_receipt():
    return {"workerApplyReceipt": {"schema": "veyviz.edge-alert-apply-receipt.v1", "phase": "active",
            "tenantId": "demo", "agentId": "connector-1", "cursor": "1",
            "activeManifests": {"active": True, "error": None, "camera_generation": 12, "rules_generation": 13},
            "cameraDigest": "sha256:" + "a" * 64, "rulesDigest": "sha256:" + "b" * 64,
            "fileSha256": {"cameras": "c" * 64, "rules": "d" * 64}}}


class FakeHTTPS:
    def __init__(self):
        self.assoc = copy.deepcopy(ASSOC)
        self.snapshot = snapshot()
        self.changes = {"data": {"changes": [], "nextCursor": "1"}}
        self.calls = []
        self.ack_error = None
        self.read_error = None

    def request(self, path, body=None):
        self.calls.append((path, copy.deepcopy(body)))
        if path.endswith("/association"):
            return copy.deepcopy(self.assoc)
        if path.endswith("/applied"):
            if self.ack_error:
                raise self.ack_error
            return {"accepted": True, "idempotent": False}
        if "snapshot?" in path:
            return copy.deepcopy(self.snapshot)
        if self.read_error:
            error, self.read_error = self.read_error, None
            raise error
        return copy.deepcopy(self.changes)


class ClientTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.path = Path(self.temporary.name) / "state.json"
        self.http = FakeHTTPS()
        self.client = sample.Client(self.http, self.path, "demo", "worker-1", "connector-1", clock=lambda: NOW)

    def reports(self):
        return [body for path, body in self.http.calls if path.endswith("/applied")]

    def test_snapshot_commits_configuration_cursor_before_ack(self):
        original = self.http.request
        def request(path, body=None):
            if body:
                disk = json.loads(self.path.read_text())
                self.assertEqual(disk["cursor"], body["cursor"])
                self.assertEqual(disk["pending"], body)
                self.assertEqual(disk["configuration"]["sites"]["site-1"]["name"], "Example")
            return original(path, body)
        self.http.request = request
        self.assertTrue(self.client.step())
        report = self.reports()[0]
        self.assertEqual(set(report), {"tenantId", "serviceClientId", "connectorAgentId", "associationVersion",
                                       "family", "revision", "cursor", "status"})
        self.assertTrue(report["revision"].startswith("mock-"))
        self.assertIsNone(json.loads(self.path.read_text())["pending"])

    def test_actual_worker_receipt_commits_before_ack_and_survives_retry(self):
        receipt = active_worker_receipt()
        apply = Mock(return_value=receipt)
        client = sample.Client(self.http, self.path, "demo", "worker-1", "connector-1",
                               apply=apply, actual_application=True)
        original = self.http.request
        def request(path, body=None):
            if body:
                disk = json.loads(self.path.read_text())
                self.assertEqual(disk["configuration"], receipt)
                self.assertEqual(disk["applicationMode"], "worker")
                self.assertEqual(disk["pending"], body)
            return original(path, body)
        self.http.request = request
        self.http.ack_error = sample.RetryLater()
        with self.assertRaises(sample.RetryLater):
            client.step()
        report = self.reports()[0]
        self.assertTrue(report["revision"].startswith("worker-12-13-"))
        self.http.ack_error = None
        restarted = sample.Client(self.http, self.path, "demo", "worker-1", "connector-1",
                                  apply=apply, actual_application=True)
        self.assertTrue(restarted.step())
        self.assertEqual(self.reports()[1], report)
        self.assertEqual(apply.call_count, 1)
        with self.assertRaisesRegex(ValueError, "requires actual application mode"):
            sample.Client(self.http, self.path, "demo", "worker-1", "connector-1")

    def test_actual_worker_rejects_invalid_receipt_before_cursor_or_ack(self):
        for key, value in (("phase", "prepared"), ("cursor", "2"), ("tenantId", "foreign"),
                           ("agentId", "foreign"), ("cameraDigest", "invalid")):
            with self.subTest(key=key):
                receipt = active_worker_receipt()
                receipt["workerApplyReceipt"][key] = value
                client = sample.Client(self.http, self.path, "demo", "worker-1", "connector-1",
                                       apply=lambda *_: receipt, actual_application=True)
                with self.assertRaises(ValueError):
                    client.step()
                self.assertFalse(self.path.exists())
                self.assertEqual(self.reports(), [])

    def test_actual_worker_cannot_reuse_mock_pending_ack(self):
        self.http.ack_error = sample.RetryLater()
        with self.assertRaises(sample.RetryLater):
            self.client.step()
        before = len(self.http.calls)
        with self.assertRaisesRegex(ValueError, "never a mock cursor"):
            sample.Client(self.http, self.path, "demo", "worker-1", "connector-1",
                          apply=lambda *_: active_worker_receipt(), actual_application=True)
        self.assertEqual(len(self.http.calls), before)

    def test_duplicate_out_of_order_hints_coalesce_to_latest_https_read(self):
        self.client.step()
        before = len(self.http.calls)
        self.client.step([notice("wake-new"), notice("wake-old"), notice("wake-new")])
        reads = [p for p, _ in self.http.calls[before:] if "/changes?" in p]
        self.assertEqual(len(reads), 1)
        self.assertEqual(len(self.reports()), 1)

    def test_expired_and_missing_hints_do_not_stop_polling(self):
        self.client.step()
        self.client.step([notice(expiresAt="2026-10-12T07:59:30Z")])
        self.client.step()
        self.assertEqual(sum("/changes?" in p for p, _ in self.http.calls), 2)

    def test_relay_down_preserves_https_fallback(self):
        stream = Mock()
        stream.readline.side_effect = OSError("offline")
        inbox, wake = queue.Queue(64), threading.Event()
        sample.relay_lines(stream, inbox, wake)
        self.assertTrue(inbox.empty())
        self.assertTrue(self.client.step())

    def test_410_changes_fetches_fresh_snapshot(self):
        self.client.step()
        self.http.read_error = http_error(410)
        self.http.snapshot = snapshot("2")
        self.assertTrue(self.client.step())
        self.assertEqual(self.client.state["cursor"], "2")
        self.assertEqual(sum("/snapshot?" in p for p, _ in self.http.calls), 2)

    def test_association_rotation_reapplies_snapshot_with_new_version(self):
        self.client.step()
        self.http.assoc["associationVersion"] = 2
        self.assertTrue(self.client.step([notice()]))
        self.assertEqual(self.reports()[-1]["associationVersion"], 2)

    def test_bound_connector_snapshot_and_ack(self):
        self.http.assoc["connectorAgentId"] = "connector-1"
        self.assertTrue(self.client.step())
        self.assertEqual(self.client.state["association"]["connectorAgentId"], "connector-1")
        self.assertEqual(self.reports()[0]["connectorAgentId"], "connector-1")

    def test_bound_connector_rejects_mismatch_and_invalid_fields_before_apply(self):
        for extra in ({"connectorAgentId": "other"}, {"connectorAgentId": None},
                      {"connectorAgentId": "invalid/route"}, {"connectorAgentId": "connector-1", "unknown": True},
                      {"connectorAgentId": "connector-1", "enabled": False},
                      {"connectorAgentId": "connector-1", "associationVersion": True}):
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                self.http.assoc = {**ASSOC, **extra}
                self.client.step()
            self.assertFalse(self.path.exists())
            self.assertEqual(self.reports(), [])

    def test_bound_connector_requires_explicit_route(self):
        with self.assertRaises(ValueError):
            sample.association({**ASSOC, "connectorAgentId": "connector-1"}, "demo", "worker-1")

    def test_rotation_between_apply_and_ack_does_not_send_stale_ack(self):
        def write(path, state):
            sample.durable_write(path, state)
            self.http.assoc["associationVersion"] = 2
        self.client.write = write
        self.assertFalse(self.client.step())
        self.assertEqual(self.reports(), [])
        self.client.write = sample.durable_write
        self.assertTrue(self.client.step())
        self.assertEqual(self.reports()[0]["associationVersion"], 2)

    def test_durable_failure_never_acknowledges_or_advances_memory(self):
        self.client.write = Mock(side_effect=OSError("disk unavailable"))
        with self.assertRaises(OSError):
            self.client.step()
        self.assertIsNone(self.client.state)
        self.assertEqual(self.reports(), [])

    def test_apply_failure_never_acknowledges_or_changes_disk(self):
        self.client.step()
        original = self.path.read_bytes()
        self.http.changes = {"data": {"changes": [self.change()], "nextCursor": "2"}}
        self.client.apply = Mock(side_effect=ValueError("AI application refused"))
        with self.assertRaises(ValueError):
            self.client.step()
        self.assertEqual(self.path.read_bytes(), original)
        self.assertEqual(len(self.reports()), 1)

    def test_pending_ack_survives_restart_and_retries_identical_report(self):
        self.http.ack_error = sample.RetryLater()
        with self.assertRaises(sample.RetryLater):
            self.client.step()
        first = self.reports()[0]
        self.http.ack_error = None
        restarted = sample.Client(self.http, self.path, "demo", "worker-1", "connector-1")
        self.assertTrue(restarted.step())
        self.assertEqual(self.reports()[1], first)
        self.assertEqual(sum("/snapshot?" in p for p, _ in self.http.calls), 1)

    def test_permanent_denial_and_conflict_fail_closed(self):
        for code in (401, 403, 409):
            with self.subTest(code=code):
                self.http.ack_error = http_error(code)
                self.addCleanup(self.http.ack_error.close)
                with self.assertRaises(urllib.error.HTTPError):
                    self.client.step()
                self.assertIsNotNone(json.loads(self.path.read_text())["pending"])

    def test_410_ack_recovers_fresh_snapshot_next_poll(self):
        self.http.ack_error = http_error(410)
        self.assertFalse(self.client.step())
        self.http.ack_error = None
        self.http.snapshot = snapshot("2")
        self.assertTrue(self.client.step())
        self.assertEqual(self.client.state["cursor"], "2")

    @staticmethod
    def change():
        return {"cursor": "2", "eventId": "event-2", "type": "topology.site.upsert", "entityType": "site",
                "entityId": "site-1", "occurredAt": "2026-10-12T08:00:00Z",
                "payload": {"id": "site-1", "name": "Updated"}}

    def test_change_page_and_delete_apply_atomically(self):
        self.client.step()
        deleted = {"cursor": "3", "eventId": "event-3", "type": "topology.site.delete", "entityType": "site",
                   "entityId": "site-1", "occurredAt": "2026-10-12T08:00:01Z", "tombstone": {"id": "site-1"}}
        self.http.changes = {"data": {"changes": [self.change(), deleted], "nextCursor": "3"}}
        self.assertTrue(self.client.step())
        self.assertEqual(self.client.state["configuration"]["sites"], {})
        self.assertEqual(self.client.state["cursor"], "3")

    def test_malformed_order_or_cursor_cannot_ack(self):
        self.client.step()
        self.http.changes = {"data": {"changes": [self.change(), self.change()], "nextCursor": "2"}}
        with self.assertRaises(ValueError):
            self.client.step()
        self.assertEqual(len(self.reports()), 1)
        for value in ("01", "-1", "1.0", str(sample.MAX_SAFE + 1), 1):
            with self.assertRaises(ValueError):
                sample.cursor(value)


class BoundaryTests(unittest.TestCase):
    def test_notice_strict_schema_route_version_window_and_size(self):
        topic, payload = notice()
        self.assertEqual(sample.validate_notice(topic, payload, ASSOC, "connector-1", NOW)["noticeId"], "wake-1")
        for extra in ({"associationVersion": 2}, {"associationVersion": True}, {"tenantId": "other"},
                      {"connectorAgentId": "other"}, {"serviceClientId": "other"}, {"family": "watchlist"},
                      {"createdAt": "2026-10-12T08:00:01Z"}, {"expiresAt": "2026-10-12T08:00:00Z"},
                      {"createdAt": "2026-10-12T07:59:00"}, {"url": "https://untrusted.invalid"}):
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                sample.validate_notice(*notice(**extra), ASSOC, "connector-1", NOW)
        for invalid in (payload + " " * 2048, b"\xff", payload.replace('"noticeId":', '"noticeId":"dup","noticeId":')):
            with self.assertRaises((ValueError, UnicodeError)):
                sample.validate_notice(topic, invalid, ASSOC, "connector-1", NOW)
        with self.assertRaises(ValueError):
            sample.validate_notice(topic + "/extra", payload, ASSOC, "connector-1", NOW)

    def test_bounded_stdin_adapter_ignores_extra_fields_and_code(self):
        inbox, wake = queue.Queue(64), threading.Event()
        topic, payload = notice()
        lines = json.dumps({"topic": topic, "payload": payload, "command": "never execute"}) + "\n"
        lines += json.dumps({"topic": topic, "payload": payload}) + "\n"
        sample.relay_lines(io.StringIO(lines), inbox, wake)
        self.assertEqual(inbox.get_nowait(), (topic, payload))
        self.assertTrue(inbox.empty())
        self.assertTrue(wake.is_set())

    def test_invalid_hints_cannot_trigger_early_read(self):
        self.assertFalse(sample.has_valid_hint([notice(associationVersion=2)], ASSOC, "connector-1", NOW))
        self.assertFalse(sample.has_valid_hint([notice(expiresAt="2026-10-12T07:59:30Z")], ASSOC, "connector-1", NOW))
        self.assertFalse(sample.has_valid_hint([notice()], None, "connector-1", NOW))
        self.assertTrue(sample.has_valid_hint([notice()], ASSOC, "connector-1", NOW))
        seen = {}
        self.assertTrue(sample.has_valid_hint([notice()], ASSOC, "connector-1", NOW, seen))
        self.assertFalse(sample.has_valid_hint([notice()], ASSOC, "connector-1", NOW, seen))

    def test_bounded_transport_retry_and_permanent_denial(self):
        http = sample.HTTPS.__new__(sample.HTTPS)
        http.base, http.sleep, http.opener = "https://example.invalid/ingest-api", Mock(), Mock()
        http.opener.open.side_effect = [urllib.error.URLError("offline"), http_error(408), http_error(429), http_error(503)]
        with self.assertRaises(sample.RetryLater):
            http.request("/api/topology/ai-sync/association")
        self.assertEqual(http.sleep.call_args_list, [call(1), call(2), call(4)])
        http.opener.open.reset_mock()
        http.opener.open.side_effect = http_error(403)
        self.addCleanup(http.opener.open.side_effect.close)
        with self.assertRaises(urllib.error.HTTPError):
            http.request("/api/topology/ai-sync/association")
        self.assertEqual(http.opener.open.call_count, 1)


if __name__ == "__main__":
    unittest.main()
