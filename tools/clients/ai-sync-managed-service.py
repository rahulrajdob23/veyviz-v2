#!/usr/bin/env python3
"""Pinned actual-worker MQTT/HTTPS service; no mock mode or manifest rollback."""
import argparse
import copy
import datetime
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import queue
import signal
import stat
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

ROUTE = {"tenantId": "gated-community", "serviceClientId": "n100-local-ai-gated-community",
         "connectorAgentId": "n100-edge"}
CAMERAS = {"replay-lpr", "replay-package", "replay-parking", "replay-watchlist"}
MANAGED_CAMERA_IDS = ["replay-package"]
SOURCES = {"ai-sync-managed-service.py", "ai-sync-reference-client.py",
           "ai-sync-edge-alert-adapter.py", "ai-sync-edge-alert-renderer.py", "ai-sync-mqtt-relay.mjs"}
SNAPSHOT = "/api/topology/snapshot?includeMeasurementConfig=true"


def stamp():
    return datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")


def root_file(path, private=True):
    path = Path(path)
    metadata = path.lstat()
    if (not path.is_absolute() or not stat.S_ISREG(metadata.st_mode) or metadata.st_uid != 0
            or metadata.st_mode & 0o022 or private and stat.S_IMODE(metadata.st_mode) not in (0o600, 0o640)):
        raise ValueError("root-owned protected regular file required")
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        current = os.fstat(fd)
        if (metadata.st_dev, metadata.st_ino) != (current.st_dev, current.st_ino):
            raise ValueError("protected file changed during open")
        with os.fdopen(fd, "rb", closefd=False) as stream:
            raw = stream.read(4 * 1024 * 1024 + 1)
        after = os.fstat(fd)
        if len(raw) > 4 * 1024 * 1024 or (current.st_size, current.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
            raise ValueError("protected file changed or exceeded bound")
        return raw
    finally:
        os.close(fd)


def checked_config(path):
    if os.geteuid() != 0:
        raise ValueError("actual manifest owner must run service")
    config = json.loads(root_file(path))
    required = {"expected_v4", "expectedAssociationVersion", *ROUTE, "cameraIds", "sourcePins",
                "qualificationReceiptPath", "qualificationSha256", "statePath", "transactionDir", "statusPath",
                "serviceCert", "serviceKey", "deviceCert", "deviceKey", "mqttCa", "nodePath", "mqttEntry",
                "baseUrl", "brokerUrl"}
    if set(config) - (required | {"serviceCa", "pollSeconds"}) or not required <= set(config):
        raise ValueError("managed service config fields differ from contract")
    if (config["expected_v4"] is not True or type(config["expectedAssociationVersion"]) is not int
            or config["expectedAssociationVersion"] != 4 or any(config[k] != v for k, v in ROUTE.items())
            or not isinstance(config["cameraIds"], list) or len(config["cameraIds"]) != 4
            or set(config["cameraIds"]) != CAMERAS):
        raise ValueError("only the admitted MQTT epoch and exact route are supported")
    for key in ("qualificationReceiptPath", "statePath", "transactionDir", "statusPath", "serviceCert",
                "serviceKey", "deviceCert", "deviceKey", "mqttCa", "nodePath", "mqttEntry"):
        if not isinstance(config[key], str) or not Path(config[key]).is_absolute():
            raise ValueError("absolute managed service paths required")
    if config.get("serviceCa") is not None and not Path(config["serviceCa"]).is_absolute():
        raise ValueError("absolute HTTPS CA path required")
    for directory in {Path(config["statePath"]).parent, Path(config["statusPath"]).parent, Path(config["transactionDir"])}:
        metadata = directory.lstat()
        if not stat.S_ISDIR(metadata.st_mode) or metadata.st_uid != 0 or metadata.st_mode & 0o027:
            raise ValueError("root-owned private durable directory required")
    receipt_raw = root_file(config["qualificationReceiptPath"])
    receipt = json.loads(receipt_raw)
    if (hashlib.sha256(receipt_raw).hexdigest() != config["qualificationSha256"]
            or receipt.get("rootReviewed") is not True or receipt.get("qualification", {}).get("status") != "SUCCESS"
            or receipt.get("sourcePins") != config["sourcePins"] or set(config["sourcePins"]) != SOURCES):
        raise ValueError("root-owned successful qualification and exact source pins required")
    for name, expected in config["sourcePins"].items():
        if hashlib.sha256(root_file(Path(__file__).resolve().parent / name, private=False)).hexdigest() != expected:
            raise ValueError("installed source differs from qualified bytes")
    source_directory = Path(__file__).resolve().parent.stat()
    if source_directory.st_uid != 0 or source_directory.st_mode & 0o022:
        raise ValueError("source directory must be root-owned and protected")
    poll = config.get("pollSeconds", 10)
    if type(poll) not in (int, float) or not 1 <= poll <= 300:
        raise ValueError("bounded polling interval required")
    return config


def load_modules():
    sys.path.insert(0, "/opt/veyviz-ai/current")
    result = {}
    for key, filename in (("ref", "ai-sync-reference-client.py"), ("adapter", "ai-sync-edge-alert-adapter.py"),
                          ("renderer", "ai-sync-edge-alert-renderer.py")):
        spec = importlib.util.spec_from_file_location("managed_" + key, Path(__file__).with_name(filename))
        result[key] = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(result[key])
    from home_edge.lite_contracts import join_manifests, parse_processor_camera_manifest, parse_ai_rules_manifest
    result["joined"] = lambda pair: join_manifests(parse_processor_camera_manifest(pair["cameras"]),
                                                  parse_ai_rules_manifest(pair["rules"]))
    return result


def worker_status():
    with urllib.request.urlopen("http://127.0.0.1:8090/metrics", timeout=5) as response:
        raw = response.read(1024 * 1024 + 1)
    if len(raw) > 1024 * 1024:
        raise ValueError("worker status exceeds bound")
    return json.loads(raw)


class ManagedService:
    def __init__(self, config, modules, transport, read_status=worker_status):
        self.config, self.modules, self.transport, self.read_status = config, modules, transport, read_status
        self.ref, self.adapter, self.renderer = (modules[key] for key in ("ref", "adapter", "renderer"))
        self.paths = {"cameras": Path("/etc/veyviz/product-alerts/processor-cameras.json"),
                      "rules": Path("/etc/veyviz/product-alerts/ai-rules.json")}
        self.active = {}
        self.accepted_reports = self.valid_hints = self.dropped_hints = 0
        status_path = Path(config["statusPath"])
        if status_path.exists():
            saved = self.ref.strict_json(self.adapter.read_private(status_path).decode())
            for key, attribute in (("acceptedReports", "accepted_reports"), ("validHints", "valid_hints"),
                                   ("droppedHints", "dropped_hints")):
                value = saved.get(key, 0)
                if type(value) is not int or value < 0:
                    raise ValueError("invalid durable service counter")
                setattr(self, attribute, value)
        self.snapshot_cache = None
        self.client = self.ref.Client(self, config["statePath"], config["tenantId"], config["serviceClientId"],
                                      config["connectorAgentId"], apply=self.apply, actual_application=True)
        self.started = False

    def check_association(self, value):
        current = self.ref.association(value, self.config["tenantId"], self.config["serviceClientId"],
                                       self.config["connectorAgentId"])
        if (current["associationVersion"] != 4 or current.get("connectorAgentId") != self.config["connectorAgentId"]):
            raise ValueError("MQTT epoch or connector changed; operator reconciliation required")
        return current

    def request(self, path, body=None):
        if path == SNAPSHOT and self.snapshot_cache is not None:
            response, self.snapshot_cache = self.snapshot_cache, None
        else:
            if body is not None:
                self.verify_worker(self.client.state["configuration"]["workerApplyReceipt"])
            response = self.transport.request(path, body)
        if path.endswith("/association"):
            self.check_association(response)
        if body is not None and isinstance(response, dict) and response.get("accepted") is True:
            self.accepted_reports += 1
            self.write_status("ACK_ACCEPTED")
        return response

    def pair(self):
        return {name: self.ref.strict_json(self.adapter.read_private(path).decode()) for name, path in self.paths.items()}

    def verify_worker(self, receipt):
        pair = self.pair()
        self.active = self.read_status().get("manifests", {})
        if (receipt.get("phase") != "active" or pair != receipt.get("after")
                or not self.adapter.active_matches({"manifests": self.active}, self.modules["joined"](pair))
                or any(hashlib.sha256(self.adapter.read_private(path)).hexdigest() != receipt["fileSha256"][name]
                       for name, path in self.paths.items())):
            raise ValueError("durable receipt differs from actual worker; stop without ACK")

    def transaction_paths(self, cursor):
        root = Path(self.config["transactionDir"])
        return root / (cursor + ".plan.json"), root / (cursor + ".receipt.json")

    def startup(self):
        current = self.client.refresh()
        plans = sorted(Path(self.config["transactionDir"]).glob("*.plan.json"),
                       key=lambda path: int(self.ref.cursor(path.name.split(".")[0])))
        if plans and (not self.client.state or int(plans[-1].name.split(".")[0]) > int(self.client.state["cursor"])):
            plan = self.ref.strict_json(self.adapter.read_private(plans[-1]).decode())
            cursor = self.ref.cursor(plan["cursor"])
            mode = plan.get("mode")
            if (plans[-1].name != cursor + ".plan.json" or plan["tenantId"] != self.config["tenantId"] or plan["agentId"] != self.config["connectorAgentId"]
                    or plan["cameraIds"] != MANAGED_CAMERA_IDS
                    or mode not in {"managed-empty", "count-zone-enabled", "count-zone-disabled"}
                    or plan.get("qualificationSha256") != self.config["qualificationSha256"]
                    or plan.get("qualified") is not True or plan.get("snapshot") is not True):
                raise ValueError("interrupted transaction scope or qualification differs")
            receipt_path = self.transaction_paths(cursor)[1]
            if not receipt_path.exists():
                identity = plan.get("criterionIdentity")
                if (mode != "count-zone-disabled" or plan.get("before") != plan.get("after")
                        or not isinstance(plan.get("sourceCriteriaRevision"), str)
                        or not isinstance(identity, dict)
                        or set(identity) != {"cameraId", "registryId", "ruleId", "geometryId"}
                        or any(not isinstance(value, str) or not value for value in identity.values())
                        or plan.get("criteriaRevisions") != {}):
                    raise ValueError("orphan transaction is not an exact disabled no-op")
                pair, status = self.pair(), self.read_status()
                _, joined = self.adapter.validate_pair(
                    plan["before"], plan["after"], plan["tenantId"], plan["agentId"],
                    set(plan["cameraIds"]), plan["criteriaRevisions"], cursor,
                    allow_empty=True, allow_historical_cursor=True)
                file_hashes = {name: hashlib.sha256(self.adapter.read_private(path)).hexdigest()
                               for name, path in self.paths.items()}
                if (pair != plan["before"] or file_hashes != plan.get("preimageSha256")
                        or not self.adapter.active_matches(status, joined)):
                    raise ValueError("orphan disabled no-op lacks exact active preimage")
                prepared = {"schema": "veyviz.edge-alert-apply-receipt.v1", "phase": "prepared",
                            "planSha256": self.adapter.fingerprint(plan), "cursor": cursor,
                            "tenantId": plan["tenantId"], "agentId": plan["agentId"],
                            "cameraIds": plan["cameraIds"], "before": plan["before"], "after": plan["after"]}
                self.adapter.write_private(receipt_path, prepared)
            receipt = self.ref.strict_json(self.adapter.read_private(receipt_path).decode())
            if (receipt.get("schema") != "veyviz.edge-alert-apply-receipt.v1"
                    or receipt.get("phase") not in ("prepared", "active") or receipt.get("planSha256") != self.adapter.fingerprint(plan)
                    or receipt.get("after") != plan["after"] or receipt.get("before") != plan["before"]
                    or receipt.get("tenantId") != plan["tenantId"] or receipt.get("agentId") != plan["agentId"]
                    or receipt.get("cameraIds") != plan["cameraIds"] or receipt.get("cursor") != cursor):
                raise ValueError("interrupted transaction is not the durable prepared plan")
            pair, status = self.pair(), self.read_status()
            if mode == "count-zone-enabled":
                _, joined = self.adapter.validate_pair(plan["before"], plan["after"], plan["tenantId"], plan["agentId"],
                                                        set(plan["cameraIds"]), plan["criteriaRevisions"], cursor)
            else:
                if (mode == "count-zone-disabled" and not isinstance(plan.get("sourceCriteriaRevision"), str)):
                    raise ValueError("interrupted disabled criterion plan identity differs")
                _, joined = self.adapter.validate_pair(plan["before"], plan["after"], plan["tenantId"], plan["agentId"],
                                                        set(plan["cameraIds"]), plan["criteriaRevisions"], cursor,
                                                        allow_empty=not plan["criteriaRevisions"],
                                                        allow_historical_cursor=mode == "count-zone-disabled")
            file_hashes = {name: hashlib.sha256(self.adapter.read_private(path)).hexdigest()
                           for name, path in self.paths.items()}
            expected_hashes = {name: plan["preimageSha256"][name] if plan["before"][name] == plan["after"][name]
                               else self.adapter.fingerprint(plan["after"][name]) for name in self.paths}
            if pair != plan["after"] or file_hashes != expected_hashes or not self.adapter.active_matches(status, joined):
                raise ValueError("interrupted application lacks actual active postimage; owner reconciliation required")
            receipt = dict(receipt, phase="active", activeManifests=status["manifests"],
                           fileSha256=file_hashes,
                           cameraDigest=joined.camera_digest, rulesDigest=joined.rules_digest)
            self.adapter.write_private(receipt_path, receipt)
            projection = {"workerApplyReceipt": receipt}
            revision = self.ref.application_revision(projection, current, self.config["connectorAgentId"], cursor, True)
            pending = {**{key: current[key] for key in ("tenantId", "serviceClientId", "associationVersion")},
                       "connectorAgentId": self.config["connectorAgentId"], "family": "topology",
                       "revision": revision, "cursor": cursor, "status": "applied"}
            state = {"applicationMode": "worker", "association": current, "connectorAgentId": self.config["connectorAgentId"],
                     "cursor": cursor, "configuration": projection, "pending": pending}
            self.ref.durable_write(self.client.path, state)
            self.client.state = state
        if self.client.state:
            if self.client.state["association"] != current:
                raise ValueError("durable worker association changed")
            self.verify_worker(self.client.state["configuration"]["workerApplyReceipt"])
        self.started = True

    def apply(self, previous, data, snapshot):
        if snapshot is not True:
            raise ValueError("managed actual application requires a full authenticated snapshot")
        self.client.refresh()
        before = self.pair()
        tenant, agent, owned = (self.config["tenantId"], self.config["connectorAgentId"],
                                MANAGED_CAMERA_IDS)
        scoped = [row for row in data.get("aiRuleCriteria", [])
                  if row.get("tenantId") == tenant and row.get("cameraId") in owned
                  and row.get("intent") == "count_zone"]
        plan_extra = {}
        def criterion_identity(row):
            keys = ("cameraId", "registryId", "ruleId", "geometryId")
            if any(not isinstance(row.get(key), str) or not row[key] for key in keys):
                raise ValueError("count-zone criterion identity incomplete")
            return {key: row[key] for key in keys}
        if not scoped:
            mode, revisions = "managed-empty", {}
            after = self.renderer.render_managed_empty(data, before, tenant, agent, owned, stamp())
        elif len(scoped) == 1 and scoped[0].get("intent") == "count_zone" and scoped[0].get("active") is True:
            criterion = scoped[0]
            required = ["cameraId", "registryId", "ruleId", "geometryId", "criteriaRevisionId"]
            if any(not isinstance(criterion.get(key), str) or not criterion[key] for key in required):
                raise ValueError("count-zone criterion identity incomplete")
            if criterion.get("enabled") is True:
                mode = "count-zone-enabled"
                revisions = {criterion["ruleId"]: criterion["criteriaRevisionId"]}
                plan_extra = {"criterionIdentity": criterion_identity(criterion)}
                after = self.renderer.render_count_zone(
                    data, before, tenant, agent, criterion["cameraId"], criterion["registryId"],
                    criterion["ruleId"], criterion["geometryId"], criterion["criteriaRevisionId"], stamp())
            elif criterion.get("enabled") is False:
                prior_receipt = previous.get("workerApplyReceipt") if isinstance(previous, dict) else None
                if not isinstance(prior_receipt, dict) or prior_receipt.get("phase") != "active":
                    raise ValueError("disabled criterion requires prior active worker receipt")
                prior_plan_path = self.transaction_paths(self.ref.cursor(prior_receipt.get("cursor")))[0]
                prior_plan = self.ref.strict_json(self.adapter.read_private(prior_plan_path).decode())
                if (prior_receipt.get("planSha256") != self.adapter.fingerprint(prior_plan)
                        or prior_plan.get("after") != before):
                    raise ValueError("disabled criterion prior forward plan differs from active worker")
                current_identity = criterion_identity(criterion)
                prior_identity = prior_plan.get("criterionIdentity")
                if prior_identity is None:
                    candidates = [row for row in prior_plan.get("before", {}).get("rules", {}).get("rules", [])
                                  if row.get("tenantId") == tenant and row.get("agentId") == agent
                                  and row.get("cameraId") in owned and row.get("intent") == "count_zone"]
                    if len(candidates) == 1:
                        prior_identity = criterion_identity(candidates[0])
                if prior_identity != current_identity:
                    raise ValueError("disabled criterion identity differs from prior qualified plan")
                plan_extra = {"sourceCriteriaRevision": criterion["criteriaRevisionId"],
                              "criterionIdentity": current_identity}
                if prior_plan.get("mode") == "count-zone-enabled":
                    after = self.renderer.render_disabled_count_zone(
                        data, before, prior_plan["before"], tenant, agent, criterion["cameraId"],
                        criterion["registryId"], criterion["ruleId"], criterion["geometryId"],
                        criterion["criteriaRevisionId"], stamp())
                elif (prior_plan.get("mode") == "count-zone-disabled"
                      and prior_plan.get("sourceCriteriaRevision") == criterion["criteriaRevisionId"]):
                    after = copy.deepcopy(before)
                else:
                    raise ValueError("disabled criterion prior qualified mode or revision differs")
                mode = "count-zone-disabled"
                revisions = {row["ruleId"]: row["criteriaRevisionId"] for row in after["rules"]["rules"]
                             if row["tenantId"] == tenant and row["agentId"] == agent
                              and row["cameraId"] in owned and row.get("intent") == "count_zone"}
            else:
                raise ValueError("count-zone criterion enablement missing")
        else:
            raise ValueError("owned criteria require one supported count-zone revision")
        cursor = self.ref.cursor(data["nextCursor"])
        plan_path, receipt_path = self.transaction_paths(cursor)
        if plan_path.exists() or receipt_path.exists():
            raise ValueError("existing cursor transaction requires startup reconciliation")
        plan = {"schema": "veyviz.edge-alert-apply-plan.v1", "mode": mode, "qualified": True,
                "qualificationSha256": self.config["qualificationSha256"], "tenantId": self.config["tenantId"],
                "agentId": self.config["connectorAgentId"], "cameraIds": owned, "cursor": cursor,
                "snapshot": True, "httpsDataSha256": self.adapter.fingerprint(data), "before": before, "after": after,
                "preimageSha256": {name: hashlib.sha256(self.adapter.read_private(path)).hexdigest()
                                   for name, path in self.paths.items()}, "criteriaRevisions": revisions, **plan_extra}
        self.adapter.write_private(plan_path, plan)
        operation = self.adapter.EdgeAlertApply(plan, self.paths["cameras"], self.paths["rules"], receipt_path,
                                                self.read_status, self.config["tenantId"], self.config["connectorAgentId"],
                                                owned)
        result = operation(previous, data, True)
        self.verify_worker(result["workerApplyReceipt"])
        return result

    def cycle(self, notices=()):
        self.snapshot_cache = None
        if not self.started:
            self.startup()
        current = self.client.refresh()
        if self.client.state:
            self.verify_worker(self.client.state["configuration"]["workerApplyReceipt"])
            try:
                if not self.client.ack():
                    raise ValueError("current association rejected durable ACK")
            except urllib.error.HTTPError as error:
                if error.code != 410:
                    raise
                error.close()
                self.client.force_snapshot = True
        hint = self.ref.has_valid_hint(notices, current, self.config["connectorAgentId"], time.time(), self.client.seen_hints)
        if hint:
            self.valid_hints += 1
        fetch_full = not self.client.state or hint or self.client.force_snapshot
        if not fetch_full:
            try:
                changes = self.request("/api/topology/changes?" + urllib.parse.urlencode(
                    {"after": self.client.state["cursor"], "limit": 100, "includeMeasurementConfig": "true"}))
                next_cursor = self.ref.cursor(changes["data"]["nextCursor"])
                if int(next_cursor) < int(self.client.state["cursor"]):
                    raise ValueError("authenticated changes cursor regressed")
                fetch_full = int(next_cursor) > int(self.client.state["cursor"])
                if not fetch_full and changes["data"].get("changes"):
                    raise ValueError("changes did not advance the canonical cursor")
            except urllib.error.HTTPError as error:
                if error.code != 410:
                    raise
                error.close()
                fetch_full = True
        if fetch_full:
            response = self.request(SNAPSHOT)
            cursor = self.ref.cursor(response["data"]["nextCursor"])
            if self.client.state and int(cursor) < int(self.client.state["cursor"]):
                raise ValueError("authenticated snapshot cursor regressed")
            if not self.client.state or cursor != self.client.state["cursor"] or self.client.force_snapshot:
                self.snapshot_cache = response
                self.client.force_snapshot = True
                self.client.step()
        self.write_status("RUNNING")

    def write_status(self, state, error=None):
        value = {"schema": "veyviz.ai-sync-managed-status.v1", "state": state, "atUTC": stamp(),
                 "associationVersion": 4, "cursor": self.client.state["cursor"] if self.client.state else None,
                 "cameraGeneration": self.active.get("camera_generation"), "rulesGeneration": self.active.get("rules_generation"),
                 "acceptedReports": self.accepted_reports, "validHints": self.valid_hints, "droppedHints": self.dropped_hints,
                 "pendingACK": bool(self.client.state and self.client.state.get("pending"))}
        if error:
            value["errorClass"] = type(error).__name__
        self.adapter.write_private(Path(self.config["statusPath"]), value)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", required=True)
    config = checked_config(parser.parse_args().config)
    lock_path = str(Path(config["statePath"]).with_suffix(".lock"))
    lock = os.open(lock_path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    if os.fstat(lock).st_uid != 0 or os.fstat(lock).st_mode & 0o077:
        raise ValueError("private root-owned process lock required")
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    modules = load_modules()
    stop, wake, inbox = threading.Event(), threading.Event(), queue.Queue(maxsize=64)
    def interruptible_sleep(seconds):
        if stop.wait(seconds):
            raise InterruptedError("managed service stopping")
    transport = modules["ref"].HTTPS(config["baseUrl"], config["serviceCert"], config["serviceKey"],
                                      config.get("serviceCa"), sleep=interruptible_sleep)
    service = ManagedService(config, modules, transport)
    command = [config["nodePath"], str(Path(__file__).with_name("ai-sync-mqtt-relay.mjs")),
               "--broker-url", config["brokerUrl"], "--mqtt-entry", config["mqttEntry"],
               "--device-cert", config["deviceCert"], "--device-key", config["deviceKey"], "--ca", config["mqttCa"],
               "--association-version", "4"]
    relay = None
    def halt(*_):
        stop.set()
        wake.set()
        if relay and relay.poll() is None:
            relay.terminate()
    signal.signal(signal.SIGTERM, halt)
    signal.signal(signal.SIGINT, halt)
    def receive(process):
        while not stop.is_set():
            line = process.stdout.readline(4097)
            if not line:
                wake.set()
                return
            try:
                row = modules["ref"].strict_json(line.decode("utf-8"))
                if len(line) > 4096 or not isinstance(row, dict) or set(row) != {"topic", "payload"}:
                    raise ValueError("invalid relay line")
                if not isinstance(row["topic"], str) or not isinstance(row["payload"], str):
                    raise ValueError("invalid relay fields")
                try:
                    inbox.put_nowait((row["topic"], row["payload"]))
                except queue.Full:
                    try:
                        inbox.get_nowait()
                    except queue.Empty:
                        pass
                    service.dropped_hints += 1
                    inbox.put_nowait((row["topic"], row["payload"]))
                wake.set()
            except (ValueError, TypeError, UnicodeError):
                service.dropped_hints += 1
    try:
        while not stop.is_set():
            if relay is None or relay.poll() is not None:
                if relay is not None:
                    relay.stdout.close()
                    if stop.wait(2):
                        break
                relay = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
                threading.Thread(target=receive, args=(relay,), daemon=True).start()
            notices = []
            while True:
                try:
                    notices.append(inbox.get_nowait())
                except queue.Empty:
                    break
            try:
                service.cycle(notices)
            except (modules["ref"].RetryLater, urllib.error.URLError, TimeoutError, ConnectionError) as error:
                if isinstance(error, urllib.error.HTTPError) and error.code not in (408, 429) and not 500 <= error.code <= 599:
                    raise
                service.write_status("NETWORK_RETRY", error)
                service.started = False
            wake.wait(config.get("pollSeconds", 10))
            wake.clear()
    except InterruptedError:
        if not stop.is_set():
            raise
    except Exception as error:
        service.write_status("STOPPED_RECONCILIATION_REQUIRED", error)
        raise
    finally:
        halt()
        if relay:
            try:
                relay.wait(timeout=5)
            except subprocess.TimeoutExpired:
                relay.kill()
                relay.wait()
            relay.stdout.close()
        if stop.is_set() and sys.exc_info()[0] is None:
            service.write_status("STOPPED")
        os.close(lock)


if __name__ == "__main__":
    main()
