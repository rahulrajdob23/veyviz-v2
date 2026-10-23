#!/usr/bin/env python3
"""One-shot recovery for the pinned N100 MQTT subscriber contract defect."""
import argparse
import copy
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import tempfile
import time
import urllib.request

ROOT = Path("/var/lib/veyviz-ai-topology-sync")
CAMERAS = Path("/etc/veyviz/product-alerts/processor-cameras.json")
RULES = Path("/etc/veyviz/product-alerts/ai-rules.json")
LPR_QUALIFICATION = Path("/etc/veyviz/product-alerts/lpr-qualification.json")
PRODUCT_TARGET = Path("/etc/veyviz/product-alerts/product-target.json")
SUBSCRIBER_ROOT = Path("/opt/veyviz-ai-topology-sync")
SUBSCRIBER_CONFIG = Path("/etc/veyviz-ai-topology-sync/config.json")
SUBSCRIBER_UNIT = "veyviz-ai-topology-sync.service"
WORKER_UNIT = "veyviz-product-alert-ai.service"
PREFLIGHT_RECEIPT = "preflight-receipt.actual.json"


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode()


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def digest_manifest(value):
    unsigned = copy.deepcopy(value)
    unsigned.pop("contentDigest", None)
    return "sha256:" + sha(canonical(unsigned))


def exact_json(path, expected_sha):
    raw = path.read_bytes()
    if sha(raw) != expected_sha:
        raise ValueError(f"preimage hash mismatch: {path}")
    return json.loads(raw)


def inventory(path):
    return [{"name": entry.name,
             "type": "file" if entry.is_file() else "directory" if entry.is_dir() else "other"}
            for entry in sorted(path.iterdir(), key=lambda item: item.name)]


def atomic_json(path, value, mode=0o600):
    parent = path.parent.stat()
    if not stat.S_ISDIR(parent.st_mode) or parent.st_uid != 0 or parent.st_mode & 0o027:
        raise ValueError(f"unsafe destination directory: {path.parent}")
    existing = path.stat() if path.exists() else None
    fd, temporary = tempfile.mkstemp(prefix=".mqtt-recovery-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(canonical(value))
            if existing is not None:
                os.fchown(stream.fileno(), existing.st_uid, existing.st_gid)
            os.fchmod(stream.fileno(), mode)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
        directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def authorized_lpr_rule(plan, contract):
    rules = plan["before"]["rules"]["rules"]
    matches = [row for row in rules if row.get("tenantId") == "gated-community"
               and row.get("agentId") == "n100-edge" and row.get("cameraId") == "replay-lpr"
               and row.get("intent") == "lpr_gate"]
    if len(matches) != 1:
        raise ValueError("exact authorized LPR baseline missing or ambiguous")
    rule = matches[0]
    expected = contract["authorizedBaseline"]
    for key in ("ruleId", "criteriaRevisionId", "criteriaHash", "geometryId", "registryId", "siteId"):
        if rule.get(key) != expected[key]:
            raise ValueError("authorized LPR baseline identity differs")
    if (rule.get("geometry", {}).get("type") != "line"
            or rule.get("criteria", {}).get("enabled") is not True
            or rule.get("criteria", {}).get("intent") != "lpr_gate"):
        raise ValueError("authorized LPR semantics differ")
    return copy.deepcopy(rule)


def recovered_rules(current, baseline, generated_at):
    if current.get("generation") != 8 or current.get("rules") != []:
        raise ValueError("damaged rules preimage differs")
    result = copy.deepcopy(current)
    result.update(generation=9, generatedAt=generated_at, rules=[copy.deepcopy(baseline)])
    result["contentDigest"] = digest_manifest(result)
    return result


def validate_authority(qualification, target, contract):
    if (qualification.get("scope") != "staging_replay_only"
            or qualification.get("cameraIds") != ["replay-lpr"]):
        raise ValueError("LPR qualification scope differs")
    replay = target.get("replaySources", {}).get("replay-lpr", {})
    if (target.get("tenantId") != "gated-community" or replay.get("mode") != "recorded_replay"
            or replay.get("testEvent") is not True):
        raise ValueError("LPR replay target authorization differs")
    expected = contract["authenticatedProduct"]
    if expected != {"cursor": "125", "registryId": "n100-edge-replay-lpr",
                    "cameraId": "replay-lpr", "siteId": "aluva-ekm", "intent": "lpr_gate"}:
        raise ValueError("authenticated Product authorization pin differs")


def validate_diagnostic_status(status):
    if (status.get("schema") != "veyviz.ai-sync-managed-status.v1"
            or status.get("cursor") != "123" or status.get("pendingACK") is not False
            or status.get("state") != "NETWORK_RETRY" or status.get("errorClass") != "URLError"):
        raise ValueError("subscriber diagnostic state differs")


def run(*args, check=True):
    return subprocess.run(args, check=check, text=True, capture_output=True, timeout=30)


def stage_receipt(bundle, stage, receipt_status, runtime_mutation_attempted=False, **details):
    receipt = {**details, "schema": "mqtt-exact-recovery-preflight-v1",
               "status": receipt_status, "stage": stage,
               "runtimeMutationAttempted": runtime_mutation_attempted}
    receipt_root = bundle.parent.parent if bundle.name == "clients" and bundle.parent.name == "tools" else bundle
    atomic_json(receipt_root / PREFLIGHT_RECEIPT, receipt)
    return receipt


def validate_bundle(bundle):
    manifest = json.loads((bundle / "recovery-bundle-manifest.json").read_text())
    for relative, expected in manifest["files"].items():
        path = bundle / relative
        if not path.is_file() or sha(path.read_bytes()) != expected:
            raise ValueError("qualified bundle leaf differs")
    return manifest


def service_preflight():
    completed = run("systemctl", "show", SUBSCRIBER_UNIT,
                    "--property=LoadState,ActiveState,SubState")
    values = {line.split("=", 1)[0]: line.split("=", 1)[1]
              for line in completed.stdout.splitlines() if "=" in line}
    if values.get("LoadState") != "loaded" or values.get("ActiveState") != "active":
        raise ValueError("subscriber service is not loaded and active")
    return values


def preflight(bundle):
    stage = "bundle"
    observations = {}
    try:
        validate_bundle(bundle)
        contract = json.loads((bundle / "recovery-contract.json").read_text())
        source_receipt = json.loads((bundle / "root-qualification.actual.json").read_text())
        if (contract["sourcePackageSha256"] != source_receipt["sourceSHA256"]
                or source_receipt.get("rootReviewed") is not True):
            raise ValueError("root-reviewed source qualification differs")
        observations["scriptSha256"] = sha(Path(__file__).read_bytes())
        observations["contractSha256"] = sha((bundle / "recovery-contract.json").read_bytes())
        stage_receipt(bundle, stage, "PASSED", **observations)

        stage = "durable-preimage"
        state = exact_json(ROOT / "state.json", contract["preimage"]["state"])
        status = json.loads((ROOT / "status.json").read_text())
        validate_diagnostic_status(status)
        cameras = exact_json(CAMERAS, contract["preimage"]["cameras"])
        rules = exact_json(RULES, contract["preimage"]["rules"])
        observations["subscriberStatus"] = {key: status.get(key) for key in
                                            ("schema", "state", "cursor", "pendingACK", "errorClass")}
        stage_receipt(bundle, stage, "PASSED", **observations)

        stage = "authority-qualification-preimage"
        qualification_raw = LPR_QUALIFICATION.read_bytes()
        qualification_sha = sha(qualification_raw)
        observations["authorityHashes"] = {"qualification": qualification_sha}
        if qualification_sha != contract["authority"]["qualificationSha256"]:
            raise ValueError("LPR qualification hash differs")
        qualification = json.loads(qualification_raw)
        stage_receipt(bundle, stage, "PASSED", **observations)
        stage = "authority-target-preimage"
        target_raw = PRODUCT_TARGET.read_bytes()
        target_sha = sha(target_raw)
        observations["authorityHashes"]["target"] = target_sha
        if target_sha != contract["authority"]["targetSha256"]:
            raise ValueError("Product target hash differs")
        target = json.loads(target_raw)
        stage_receipt(bundle, stage, "PASSED", **observations)
        stage = "authority-semantics"
        validate_authority(qualification, target, contract)
        stage_receipt(bundle, stage, "PASSED", **observations)
        stage = "damaged-state-semantics"
        if (state.get("cursor") != "123" or state.get("pending") is not None
                or status.get("cursor") != "123" or rules.get("rules") != []):
            raise ValueError("captured damaged state differs")
        stage_receipt(bundle, stage, "PASSED", **observations)

        stage = "transactions"
        transactions = ROOT / "transactions"
        observed_inventory = inventory(transactions)
        observations["transactionInventory"] = observed_inventory
        for name, expected in contract["preimage"]["transactions"].items():
            exact_json(transactions / name, expected)
        expected_inventory = [{"name": name, "type": "file"}
                              for name in sorted(contract["preimage"]["transactions"])]
        if observed_inventory != expected_inventory:
            raise ValueError("transaction inventory differs")
        plan117 = json.loads((transactions / "117.plan.json").read_text())
        baseline = authorized_lpr_rule(plan117, contract)
        recovered = recovered_rules(rules, baseline, contract["generatedAt"])
        stage_receipt(bundle, stage, "PASSED", **observations)

        stage = "runtime-boundary"
        archive = ROOT / ("recovery-archive-" + contract["recoveryId"])
        release = SUBSCRIBER_ROOT / "releases" / contract["sourcePackageSha256"]
        if archive.exists() or release.exists():
            raise ValueError("recovery archive or qualified release already exists")
        observations["subscriberService"] = service_preflight()
        ready = stage_receipt(bundle, stage, "READY", **observations)
        return {"contract": contract, "sourceReceipt": source_receipt, "state": state,
                "status": status, "cameras": cameras, "rules": rules,
                "qualification": qualification, "target": target,
                "transactions": transactions, "baseline": baseline, "recovered": recovered,
                "archive": archive, "release": release, "receipt": ready}
    except Exception as error:
        failure = stage_receipt(bundle, stage, "FAILED", errorCode=stage.upper().replace("-", "_") + "_FAILED",
                                exceptionType=type(error).__name__, **observations)
        raise RuntimeError(json.dumps(failure, sort_keys=True)) from None


def wait_worker(expected_generation, expected_digest, timeout=45):
    deadline = time.monotonic() + timeout
    last = None
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen("http://127.0.0.1:8090/metrics", timeout=3) as response:
                last = json.loads(response.read(1024 * 1024 + 1))
            manifests = last.get("manifests", {})
            if (manifests.get("active") is True and manifests.get("error") is None
                    and manifests.get("rules_generation") == expected_generation
                    and ("rules_digest" not in manifests or manifests["rules_digest"] == expected_digest)):
                return last
        except Exception:
            pass
        time.sleep(0.5)
    raise ValueError(f"worker recovery activation unproven: {last}")


def wait_subscriber(baseline, timeout=60):
    deadline = time.monotonic() + timeout
    last = None
    while time.monotonic() < deadline:
        try:
            last = json.loads((ROOT / "status.json").read_text())
            if (last.get("state") == "RUNNING" and last.get("cursor") == "125"
                    and last.get("pendingACK") is False and last.get("acceptedReports", 0) >= 1):
                state = json.loads((ROOT / "state.json").read_text())
                pair = {"cameras": json.loads(CAMERAS.read_text()), "rules": json.loads(RULES.read_text())}
                receipt = state["configuration"]["workerApplyReceipt"]
                lpr = [row for row in pair["rules"]["rules"] if row.get("intent") == "lpr_gate"
                       and row.get("cameraId") == "replay-lpr"]
                owned = [row for row in pair["rules"]["rules"] if row.get("intent") == "count_zone"
                         and row.get("cameraId") == "replay-package"]
                file_hashes = {"cameras": sha(CAMERAS.read_bytes()), "rules": sha(RULES.read_bytes())}
                if (state.get("cursor") == "125" and state.get("pending") is None
                        and receipt.get("phase") == "active" and receipt.get("cursor") == "125"
                        and receipt.get("cameraIds") == ["replay-package"]
                        and receipt.get("after") == pair and receipt.get("fileSha256") == file_hashes
                        and lpr == [baseline] and len(owned) == 1
                        and owned[0].get("criteriaRevisionId") ==
                            "criteria_mqtt_forward_ef24fb6b-bdb9-4b1b-af6f-fe4ec3678c42"):
                    return last, state, pair
        except (FileNotFoundError, KeyError, json.JSONDecodeError):
            pass
        time.sleep(0.5)
    raise ValueError(f"subscriber cursor-125 convergence unproven: {last}")


def execute(bundle):
    if os.geteuid() != 0:
        raise ValueError("root execution required")
    admission = preflight(bundle)
    contract, source_receipt = admission["contract"], admission["sourceReceipt"]
    transactions, baseline, recovered = (admission["transactions"], admission["baseline"],
                                         admission["recovered"])
    archive, release = admission["archive"], admission["release"]
    stage_receipt(bundle, "subscriber-stop-started", "IN_PROGRESS",
                  runtime_mutation_attempted=True)
    run("systemctl", "stop", SUBSCRIBER_UNIT)
    stage_receipt(bundle, "subscriber-stop-complete", "PASSED",
                  runtime_mutation_attempted=True)
    # Freeze and recheck every durable authority after stopping its sole writer.
    state = exact_json(ROOT / "state.json", contract["preimage"]["state"])
    cameras = exact_json(CAMERAS, contract["preimage"]["cameras"])
    rules = exact_json(RULES, contract["preimage"]["rules"])
    qualification = exact_json(LPR_QUALIFICATION, contract["authority"]["qualificationSha256"])
    target = exact_json(PRODUCT_TARGET, contract["authority"]["targetSha256"])
    validate_authority(qualification, target, contract)
    for name, expected in contract["preimage"]["transactions"].items():
        exact_json(transactions / name, expected)
    if inventory(transactions) != [{"name": name, "type": "file"}
                                   for name in sorted(contract["preimage"]["transactions"])]:
        raise ValueError("transaction inventory changed after subscriber stop")

    archive.mkdir(mode=0o700)
    evidence = {"contractSha256": sha((bundle / "recovery-contract.json").read_bytes()),
                "preimage": contract["preimage"], "recoveredRules": recovered,
                "callbacksTouched": False, "webhooksTouched": False, "transportSelectionTouched": False}
    for path in (ROOT / "state.json", ROOT / "status.json", CAMERAS, RULES,
                 LPR_QUALIFICATION, PRODUCT_TARGET, SUBSCRIBER_CONFIG):
        shutil.copy2(path, archive / path.name)
    shutil.copytree(transactions, archive / "transactions")
    atomic_json(archive / "admission.json", evidence)

    pins = source_receipt["sourcePins"]
    release.mkdir(mode=0o755)
    for name, expected in pins.items():
        raw = (bundle / name).read_bytes()
        if sha(raw) != expected:
            raise ValueError("qualified source pin differs")
        (release / name).write_bytes(raw)
        os.chmod(release / name, 0o600)
    shutil.copy2(bundle / "root-qualification.actual.json", release / "root-qualification.actual.json")
    os.chmod(release / "root-qualification.actual.json", 0o600)

    run("systemctl", "stop", WORKER_UNIT, check=False)
    atomic_json(RULES, recovered, stat.S_IMODE(RULES.stat().st_mode))
    run("systemctl", "reset-failed", WORKER_UNIT, check=False)
    run("systemctl", "start", WORKER_UNIT)
    initial_worker = wait_worker(9, recovered["contentDigest"])

    old_config = json.loads(SUBSCRIBER_CONFIG.read_text())
    new_config = copy.deepcopy(old_config)
    new_config["sourcePins"] = pins
    new_config["qualificationReceiptPath"] = str(release / "root-qualification.actual.json")
    new_config["qualificationSha256"] = sha((release / "root-qualification.actual.json").read_bytes())
    old_route = {key: old_config[key] for key in ("tenantId", "serviceClientId", "connectorAgentId",
                                                   "expectedAssociationVersion", "baseUrl", "brokerUrl")}
    if old_route != {key: new_config[key] for key in old_route}:
        raise ValueError("route or transport changed")
    temporary_link = SUBSCRIBER_ROOT / (".current-" + contract["recoveryId"])
    temporary_link.symlink_to(release)
    os.replace(temporary_link, SUBSCRIBER_ROOT / "current")
    atomic_json(SUBSCRIBER_CONFIG, new_config)

    os.replace(ROOT / "state.json", archive / "state.removed.json")
    os.replace(ROOT / "status.json", archive / "status.removed.json")
    os.replace(transactions, archive / "transactions.removed")
    transactions.mkdir(mode=0o700)
    run("systemctl", "start", SUBSCRIBER_UNIT)
    final_status, final_state, final_pair = wait_subscriber(baseline)
    final_worker = wait_worker(final_pair["rules"]["generation"], final_pair["rules"]["contentDigest"])
    result = {"schema": "mqtt-exact-recovery-result-v1", "status": "RECOVERED_AND_ACKED",
              "recoveryId": contract["recoveryId"], "sourcePackageSha256": contract["sourcePackageSha256"],
              "archive": str(archive), "initialWorker": initial_worker.get("manifests"),
              "finalWorker": final_worker.get("manifests"), "subscriber": final_status,
              "stateSha256": sha((ROOT / "state.json").read_bytes()),
              "cameraSha256": sha(CAMERAS.read_bytes()), "rulesSha256": sha(RULES.read_bytes()),
              "callbacksTouched": False, "webhooksTouched": False, "transportSelectionTouched": False}
    atomic_json(archive / "completed.json", result)
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--execute", action="store_true")
    parser.add_argument("--preflight", action="store_true")
    args = parser.parse_args()
    if args.execute == args.preflight:
        raise SystemExit("choose exactly one of --preflight or --execute")
    bundle = Path(__file__).resolve().parent
    try:
        if args.preflight:
            if os.geteuid() != 0:
                raise ValueError("root execution required")
            result = preflight(bundle)["receipt"]
        else:
            result = execute(bundle)
        print(json.dumps(result, sort_keys=True))
    except Exception as error:
        try:
            result = json.loads(str(error))
        except (TypeError, json.JSONDecodeError):
            result = {"schema": "mqtt-exact-recovery-failure-v1", "status": "FAILED",
                      "stage": "unclassified", "errorCode": "UNCLASSIFIED_FAILURE",
                      "exceptionType": type(error).__name__}
        print(json.dumps(result, sort_keys=True))
        raise SystemExit(1)


if __name__ == "__main__":
    main()
