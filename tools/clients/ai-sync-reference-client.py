#!/usr/bin/env python3
"""Small stdlib HTTPS topology-sync example; the AI application is a durable mock.

Requires existing service-client mTLS + topology.sync.read, not AI jobs/camera
admission. --base-url includes /ingest-api. Protect cert/key and the state folder
with host ACLs; credentials and topology are never logged. Run one process per
state file. Replace mock_projection with your application's transactional apply;
commit its configuration AND cursor before acknowledging. No readiness writes.

The HTTPS association may include a bound connector ID; it must match explicit
--connector-agent-id routing. Optional --wake-stdin accepts
connector-delivered JSON lines {"topic": "...", "payload": "<notice JSON>"}.
The connector authenticates the relay; this client does not subscribe to MQTT or
use a service-client certificate as broker identity. Missing/broken relay leaves
HTTPS polling active. A valid notice is only a hint to read latest HTTPS state.

revision is a client-generated mock-state fingerprint, NOT a server snapshot hash.
Hub verifies association/cursor and report idempotency, not this fingerprint.
"""

import argparse
import copy
import datetime
import hashlib
import json
import math
import os
from pathlib import Path
import queue
import re
import ssl
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

MAX_SAFE = 9007199254740991
ROUTE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,179}\Z")
COLLECTIONS = {"site": "sites", "zone": "zones", "camera": "cameras",
               "cameraCalibration": "cameraCalibrations", "aiRuleCriteria": "aiRuleCriteria"}
ASSOCIATION_FIELDS = {"tenantId", "serviceClientId", "associationVersion", "enabled"}


def route_id(value):
    if not isinstance(value, str) or not ROUTE.fullmatch(value):
        raise ValueError("invalid route identifier")
    return value


def cursor(value):
    if not isinstance(value, str) or not re.fullmatch(r"0|[1-9][0-9]*", value) or int(value) > MAX_SAFE:
        raise ValueError("invalid canonical topology cursor")
    return value


def association(value, tenant, client, connector=None):
    if not isinstance(value, dict) or set(value) not in (ASSOCIATION_FIELDS, ASSOCIATION_FIELDS | {"connectorAgentId"}):
        raise ValueError("invalid HTTPS association")
    if "connectorAgentId" in value and (connector is None or route_id(value["connectorAgentId"]) != connector):
        raise ValueError("mismatched HTTPS connector association")
    version = value["associationVersion"]
    if (type(version) is not int or not 0 < version <= MAX_SAFE or value["enabled"] is not True
            or value["tenantId"] != tenant or value["serviceClientId"] != client):
        raise ValueError("unavailable or mismatched HTTPS association")
    return value


def strict_json(raw):
    def pairs(items):
        result = {}
        for key, value in items:
            if key in result:
                raise ValueError("duplicate JSON field")
            result[key] = value
        return result
    return json.loads(raw, object_pairs_hook=pairs,
                      parse_constant=lambda _: (_ for _ in ()).throw(ValueError("invalid JSON number")))


def validate_notice(topic, payload, current, connector, now):
    """Mirrors AiWakeNoticeSchema/validateAiWakeNotice; only topology wakes apply."""
    raw = payload.encode("utf-8") if isinstance(payload, str) else payload
    if not isinstance(raw, bytes) or len(raw) > 2048 or not math.isfinite(now):
        raise ValueError("invalid notice size or clock")
    notice = strict_json(raw.decode("utf-8", errors="strict"))
    fields = {"schemaVersion", "noticeId", "tenantId", "connectorAgentId", "serviceClientId",
              "associationVersion", "createdAt", "expiresAt", "kind", "family"}
    if not isinstance(notice, dict) or set(notice) != fields:
        raise ValueError("invalid topology wake fields")
    for key in ("noticeId", "tenantId", "connectorAgentId", "serviceClientId"):
        route_id(notice[key])
    expected = f"tenants/{current['tenantId']}/agents/{connector}/ai-notices/{current['serviceClientId']}"
    if (topic != expected or current["enabled"] is not True
            or notice["schemaVersion"] != "veyviz.ai-wake.v1"
            or notice["kind"] != "ai.sync.changed" or notice["family"] != "topology"
            or type(notice["associationVersion"]) is not int
            or notice["associationVersion"] != current["associationVersion"]
            or notice["tenantId"] != current["tenantId"]
            or notice["serviceClientId"] != current["serviceClientId"]
            or notice["connectorAgentId"] != connector):
        raise ValueError("notice routing mismatch")
    instants = []
    for key in ("createdAt", "expiresAt"):
        value = notice[key]
        if not isinstance(value, str) or not re.fullmatch(
                r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?(?:Z|[+-][0-9]{2}:[0-9]{2})", value):
            raise ValueError("invalid notice timestamp")
        instants.append(datetime.datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp())
    created, expires = instants
    if not created <= now < expires or expires <= created:
        raise ValueError("notice outside valid time window")
    return notice


class RetryLater(Exception):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("HTTPS redirect refused")


class HTTPS:
    def __init__(self, base, cert, key, ca=None, sleep=time.sleep):
        parsed = urllib.parse.urlsplit(base)
        if (parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password
                or parsed.query or parsed.fragment or parsed.path.rstrip("/") != "/ingest-api"):
            raise ValueError("base URL must be https://HOST/ingest-api")
        context = ssl.create_default_context(cafile=ca)
        context.load_cert_chain(certfile=cert, keyfile=key)
        self.opener = urllib.request.build_opener(NoRedirect(), urllib.request.HTTPSHandler(context=context))
        self.base, self.sleep = base.rstrip("/"), sleep

    def request(self, path, body=None):
        data = None if body is None else json.dumps(body, allow_nan=False).encode("utf-8")
        req = urllib.request.Request(self.base + path, data=data,
                                     headers={"Accept": "application/json", "Content-Type": "application/json"})
        for attempt in range(4):
            try:
                with self.opener.open(req, timeout=20) as response:
                    # shortcut: bounded 32 MiB topology response; raise this for larger tenant snapshots.
                    raw = response.read(32 * 1024 * 1024 + 1)
                    if len(raw) > 32 * 1024 * 1024:
                        raise ValueError("HTTPS response exceeds sample limit")
                    return strict_json(raw.decode("utf-8"))
            except urllib.error.HTTPError as error:
                error.close()
                if error.code not in (408, 429) and not 500 <= error.code <= 599:
                    raise
            except urllib.error.URLError as error:
                if isinstance(error.reason, ssl.SSLError):
                    raise ValueError("TLS verification or identity failed") from None
            except (TimeoutError, ConnectionError):
                pass
            if attempt < 3:
                self.sleep(2 ** attempt)
        raise RetryLater("HTTPS retries exhausted")


def durable_write(path, state):
    """Atomic mock-AI config + cursor + pending ACK commit, then fsync directory."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd, temporary = tempfile.mkstemp(prefix=".ai-sync-", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as output:
            json.dump(state, output, sort_keys=True, separators=(",", ":"), allow_nan=False)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, path)
        # Windows has no directory fsync; host disk/ACL policy remains the operator's responsibility.
        if os.name != "nt":
            directory = os.open(path.parent, os.O_RDONLY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def entity_key(kind, row):
    if not isinstance(row, dict):
        raise ValueError("invalid topology entity")
    key = row.get("criteriaRevisionId" if kind == "aiRuleCriteria" else "id")
    if not isinstance(key, str) or not key:
        raise ValueError("missing topology entity key")
    return key


def mock_projection(previous, data, snapshot):
    """Mock AI stores complete entities, including measurement config, never executes them."""
    if snapshot:
        result = {}
        for kind, collection in COLLECTIONS.items():
            rows = data.get(collection, [] if kind == "aiRuleCriteria" else None)
            if not isinstance(rows, list):
                raise ValueError("missing snapshot collection")
            result[collection] = {entity_key(kind, row): row for row in rows}
            if len(result[collection]) != len(rows):
                raise ValueError("duplicate snapshot entity")
        return result
    result = copy.deepcopy(previous)
    last = int(cursor(data["after"]))
    if not isinstance(data["changes"], list):
        raise ValueError("invalid change page")
    for change in data["changes"]:
        if not isinstance(change, dict):
            raise ValueError("invalid topology change")
        seq = int(cursor(change["cursor"]))
        kind = change["entityType"]
        if seq <= last or kind not in COLLECTIONS:
            raise ValueError("unordered or unsupported topology change")
        last = seq
        collection, key = COLLECTIONS[kind], change["entityId"]
        if not isinstance(key, str) or not key:
            raise ValueError("missing change entity key")
        if change["type"] == f"topology.{kind}.delete":
            result[collection].pop(key, None)
        elif change["type"] == f"topology.{kind}.upsert":
            row = change["payload"]
            if entity_key(kind, row) != key:
                raise ValueError("change payload key mismatch")
            result[collection][key] = row
        else:
            raise ValueError("unsupported topology change type")
    if int(cursor(data["nextCursor"])) < last:
        raise ValueError("changes cursor regressed")
    return result


def application_revision(projection, current, connector, next_cursor, actual_application):
    if not actual_application:
        fingerprint = hashlib.sha256(json.dumps(projection, sort_keys=True, separators=(",", ":"),
                                               allow_nan=False).encode("utf-8")).hexdigest()
        return "mock-" + fingerprint
    if not isinstance(projection, dict) or set(projection) != {"workerApplyReceipt"}:
        raise ValueError("actual worker active receipt required")
    receipt = projection["workerApplyReceipt"]
    if (not isinstance(receipt, dict) or receipt.get("schema") != "veyviz.edge-alert-apply-receipt.v1"
            or receipt.get("phase") != "active" or receipt.get("tenantId") != current["tenantId"]
            or receipt.get("agentId") != connector or receipt.get("cursor") != next_cursor):
        raise ValueError("actual worker receipt route/phase/cursor mismatch")
    manifests = receipt.get("activeManifests", {})
    if not isinstance(manifests, dict) or manifests.get("active") is not True or manifests.get("error") is not None:
        raise ValueError("actual worker activation unproved")
    generations = [manifests.get(key) for key in ("camera_generation", "rules_generation")]
    if any(type(value) is not int or not 0 < value <= MAX_SAFE for value in generations):
        raise ValueError("invalid actual worker generation")
    digests = [receipt.get(key) for key in ("cameraDigest", "rulesDigest")]
    files = receipt.get("fileSha256", {})
    if (not isinstance(files, dict) or set(files) != {"cameras", "rules"}
            or any(not isinstance(value, str) or not re.fullmatch(r"[a-f0-9]{64}", value)
                   for value in files.values())
            or any(not isinstance(value, str) or not re.fullmatch(r"(?:sha256:)?[a-f0-9]{64}", value)
                   for value in digests)):
        raise ValueError("invalid actual worker application digest")
    if any(manifests.get(key, digest) != digest for key, digest in zip(
            ("camera_digest", "rules_digest"), digests)):
        raise ValueError("active worker digest differs from application receipt")
    fingerprint = hashlib.sha256(json.dumps(digests, separators=(",", ":")).encode()).hexdigest()
    return f"worker-{generations[0]}-{generations[1]}-{fingerprint}"


class Client:
    def __init__(self, http, state_path, tenant, client, connector, apply=mock_projection,
                 write=durable_write, clock=time.time, actual_application=False):
        self.http, self.path, self.apply, self.write, self.clock = http, Path(state_path), apply, write, clock
        self.tenant, self.client, self.connector = map(route_id, (tenant, client, connector))
        self.actual_application = actual_application
        self.state = strict_json(self.path.read_text(encoding="utf-8")) if self.path.exists() else None
        if self.state and self.state.get("applicationMode") == "worker" and not actual_application:
            raise ValueError("worker state requires actual application mode")
        if self.state and (self.state["association"]["tenantId"] != tenant
                           or self.state["association"]["serviceClientId"] != client
                           or self.state["connectorAgentId"] != connector):
            raise ValueError("state belongs to another route")
        if self.state and actual_application:
            if self.state.get("applicationMode") != "worker":
                raise ValueError("actual worker requires a fresh state, never a mock cursor")
            revision = application_revision(self.state["configuration"], self.state["association"],
                                            self.connector, self.state["cursor"], True)
            if self.state.get("pending") and self.state["pending"].get("revision") != revision:
                raise ValueError("pending ACK differs from actual application receipt")
        self.current = None
        self.force_snapshot = False
        self.seen_hints = {}

    def refresh(self):
        self.current = association(self.http.request("/api/topology/ai-sync/association"), self.tenant, self.client, self.connector)
        return self.current

    def ack(self):
        pending = self.state.get("pending")
        if not pending:
            return True
        if self.refresh() != self.state["association"]:
            return False
        try:
            response = self.http.request("/api/topology/ai-sync/applied", pending)
        except urllib.error.HTTPError as error:
            error.close()
            if error.code == 403 and self.refresh() != self.state["association"]:
                return False
            raise
        if not isinstance(response, dict) or response.get("accepted") is not True:
            raise ValueError("applied report not accepted")
        committed = dict(self.state, pending=None)
        self.write(self.path, committed)
        self.state = committed
        return True

    def step(self, notices=()):
        current = self.refresh()
        # Duplicate/out-of-order notices coalesce into this one HTTPS read; polling always reads.
        has_valid_hint(notices, current, self.connector, self.clock(), self.seen_hints)
        snapshot = self.force_snapshot or not self.state or self.state["association"] != current
        try:
            if not snapshot and not self.ack():
                return False
            if snapshot:
                data = self.http.request("/api/topology/snapshot?includeMeasurementConfig=true")["data"]
            else:
                after = cursor(self.state["cursor"])
                data = self.http.request("/api/topology/changes?" + urllib.parse.urlencode({
                    "after": after, "limit": 100, "includeMeasurementConfig": "true"}))["data"]
                data = dict(data, after=after)
        except urllib.error.HTTPError as error:
            error.close()
            if error.code != 410:
                raise
            snapshot = True
            data = self.http.request("/api/topology/snapshot?includeMeasurementConfig=true")["data"]
        next_cursor = cursor(data["nextCursor"])
        if not snapshot and not data["changes"] and next_cursor == self.state["cursor"]:
            return True
        projection = self.apply(self.state["configuration"] if self.state else {}, data, snapshot)
        revision = application_revision(projection, current, self.connector, next_cursor, self.actual_application)
        report = {**{k: current[k] for k in ("tenantId", "serviceClientId", "associationVersion")},
                  "connectorAgentId": self.connector, "family": "topology", "revision": revision,
                  "cursor": next_cursor, "status": "applied"}
        state = {"association": current, "connectorAgentId": self.connector,
                 "cursor": next_cursor, "configuration": projection, "pending": report}
        if self.actual_application:
            state["applicationMode"] = "worker"
        self.write(self.path, state)
        self.state = state
        self.force_snapshot = False
        try:
            return self.ack()
        except urllib.error.HTTPError as error:
            error.close()
            if error.code == 410:
                # Keep the durable old state; next step starts a fresh snapshot.
                self.force_snapshot = True
                return False
            raise


def relay_lines(stream, inbox, wake):
    """Untrusted optional stdin relay; bounded queue, no URLs/files/commands from notices."""
    try:
        for line in iter(lambda: stream.readline(16385), ""):
            if len(line) > 16384:
                return
            try:
                envelope = strict_json(line)
                if not isinstance(envelope, dict) or set(envelope) != {"topic", "payload"} or not all(isinstance(v, str) for v in envelope.values()):
                    continue
                inbox.put_nowait((envelope["topic"], envelope["payload"]))
                wake.set()
            except (ValueError, TypeError, queue.Full):
                continue
    except (OSError, UnicodeError):
        return  # Polling does not depend on relay availability.


def has_valid_hint(notices, current, connector, now, seen=None):
    if current is None:
        return False
    found = False
    for topic, payload in notices:
        try:
            notice = validate_notice(topic, payload, current, connector, now)
            if seen is not None:
                key = (notice["associationVersion"], notice["noticeId"])
                if key in seen:
                    continue
                seen[key] = None
                if len(seen) > 64:
                    del seen[next(iter(seen))]
            found = True
        except (ValueError, TypeError, KeyError, UnicodeError):
            pass
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    for name in ("base-url", "cert", "key", "tenant-id", "service-client-id", "connector-agent-id"):
        parser.add_argument("--" + name, default=os.environ.get("AI_SYNC_" + name.upper().replace("-", "_")))
    parser.add_argument("--ca", default=os.environ.get("AI_SYNC_CA"))
    parser.add_argument("--state", default="ai-sync-state.json")
    parser.add_argument("--poll-seconds", type=float, default=30)
    parser.add_argument("--wake-stdin", action="store_true")
    args = parser.parse_args()
    if any(not getattr(args, key) for key in ("base_url", "cert", "key", "tenant_id", "service_client_id", "connector_agent_id")):
        parser.error("supply required connection/identity arguments or AI_SYNC_* environment variables")
    if not math.isfinite(args.poll_seconds) or args.poll_seconds < 1:
        parser.error("poll-seconds must be finite and at least 1")
    try:
        http = HTTPS(args.base_url, args.cert, args.key, args.ca)
        client = Client(http, args.state, args.tenant_id, args.service_client_id, args.connector_agent_id)
        inbox, wake = queue.Queue(maxsize=64), threading.Event()
        if args.wake_stdin:
            threading.Thread(target=relay_lines, args=(sys.stdin, inbox, wake), daemon=True).start()
        next_poll = 0
        while True:
            wake.clear()
            notices = []
            for _ in range(64):
                try:
                    notices.append(inbox.get_nowait())
                except queue.Empty:
                    break
            hint = has_valid_hint(notices, client.current, client.connector, client.clock(), client.seen_hints)
            if time.monotonic() >= next_poll or hint:
                try:
                    client.step(notices)
                except RetryLater:
                    print("HTTPS unavailable; retrying on next poll", file=sys.stderr)
                next_poll = time.monotonic() + args.poll_seconds
            wake.wait(max(0, next_poll - time.monotonic()))
    except KeyboardInterrupt:
        return 0
    except urllib.error.HTTPError as error:
        error.close()
        print(f"HTTPS refused ({error.code}); stopped", file=sys.stderr)
        return 1
    except (OSError, ValueError, KeyError, TypeError):
        print("Configuration, durable apply, or contract failed; stopped without a new ACK", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
