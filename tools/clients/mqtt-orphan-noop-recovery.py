#!/usr/bin/env python3
"""Recover one checksum-pinned cursor-128 disabled no-op transaction."""
import argparse
import copy
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import tempfile
import time

STATE_ROOT = Path("/var/lib/veyviz-ai-topology-sync")
INSTALL_ROOT = Path("/opt/veyviz-ai-topology-sync")
CONFIG = Path("/etc/veyviz-ai-topology-sync/config.json")
CAMERAS = Path("/etc/veyviz/product-alerts/processor-cameras.json")
RULES = Path("/etc/veyviz/product-alerts/ai-rules.json")
UNIT = "veyviz-ai-topology-sync.service"


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode()


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def exact_raw(path, expected):
    raw = path.read_bytes()
    if sha(raw) != expected:
        raise ValueError(f"pinned preimage differs: {path}")
    return raw


def atomic_bytes(path, raw):
    parent = path.parent.stat()
    if not stat.S_ISDIR(parent.st_mode) or parent.st_uid != 0 or parent.st_mode & 0o022:
        raise ValueError("unsafe atomic destination")
    old = path.stat() if path.exists() else None
    fd, temporary = tempfile.mkstemp(prefix=".orphan-128-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(raw)
            if old:
                os.fchown(stream.fileno(), old.st_uid, old.st_gid)
                os.fchmod(stream.fileno(), stat.S_IMODE(old.st_mode))
            else:
                os.fchmod(stream.fileno(), 0o600)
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


def migrate_plan(plan, contract, new_qualification_sha):
    checks = {
        "schema": "veyviz.edge-alert-apply-plan.v1",
        "cursor": "128",
        "mode": "count-zone-disabled",
        "tenantId": contract["route"]["tenantId"],
        "agentId": contract["route"]["connectorAgentId"],
        "cameraIds": ["replay-package"],
        "qualified": True,
        "snapshot": True,
        "qualificationSha256": contract["oldQualificationSha256"],
        "sourceCriteriaRevision": contract["sourceCriteriaRevision"],
        "preimageSha256": contract["manifests"],
        "criteriaRevisions": contract["oldCriteriaRevisions"],
        "criterionIdentity": contract["criterionIdentity"],
    }
    if any(plan.get(key) != value for key, value in checks.items()):
        raise ValueError("orphan plan scope or lineage differs")
    if plan.get("before") != plan.get("after"):
        raise ValueError("orphan plan is not a no-op")
    migrated = copy.deepcopy(plan)
    migrated["qualificationSha256"] = new_qualification_sha
    migrated["criteriaRevisions"] = {}
    changed = {key for key in set(plan) | set(migrated) if plan.get(key) != migrated.get(key)}
    if changed != {"qualificationSha256", "criteriaRevisions"}:
        raise ValueError("transaction migration changed unexpected fields")
    return migrated


def run(*args):
    return subprocess.run(args, check=True, text=True, capture_output=True, timeout=30)


def execute(bundle):
    if os.geteuid() != 0:
        raise ValueError("root execution required")
    contract = json.loads((bundle / "orphan-noop-contract.json").read_text())
    qualification_raw = exact_raw(bundle / "root-qualification.actual.json",
                                  contract["newQualificationReceiptSha256"])
    qualification = json.loads(qualification_raw)
    if (qualification.get("rootReviewed") is not True
            or qualification.get("sourceSHA256") != contract["newSourcePackageSha256"]
            or qualification.get("sourcePins") != contract["newSourcePins"]):
        raise ValueError("new source qualification differs")
    for name, expected in contract["newSourcePins"].items():
        exact_raw(bundle / name, expected)

    state_path = STATE_ROOT / "state.json"
    plan_path = STATE_ROOT / "transactions/128.plan.json"
    receipt_path = STATE_ROOT / "transactions/128.receipt.json"
    current_qualification = Path(contract["oldQualificationReceiptPath"])
    for path, expected in ((state_path, contract["stateSha256"]),
                           (plan_path, contract["planSha256"]),
                           (CONFIG, contract["configSha256"]),
                           (current_qualification, contract["oldQualificationSha256"]),
                           (CAMERAS, contract["manifests"]["cameras"]),
                           (RULES, contract["manifests"]["rules"])):
        exact_raw(path, expected)
    if receipt_path.exists() or os.readlink(INSTALL_ROOT / "current") != contract["oldRelease"]:
        raise ValueError("orphan receipt or installed release differs")
    state = json.loads(state_path.read_text())
    plan = json.loads(plan_path.read_text())
    if (state.get("cursor") != "127" or state.get("pending") is not None
            or state.get("association") != contract["association"]):
        raise ValueError("durable cursor-127 association differs")
    migrated = migrate_plan(plan, contract, contract["newQualificationReceiptSha256"])
    old_config_raw = CONFIG.read_bytes()
    old_config = json.loads(old_config_raw)
    if any(old_config.get(key) != value for key, value in contract["route"].items()):
        raise ValueError("route or transport differs")
    new_config = copy.deepcopy(old_config)
    release = INSTALL_ROOT / "releases" / contract["newSourcePackageSha256"]
    archive = STATE_ROOT / "orphan-128-recovery"
    if release.exists() or archive.exists():
        raise ValueError("recovery release or archive already exists")

    run("systemctl", "stop", UNIT)
    lock_fd = os.open(STATE_ROOT / "state.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        for path, expected in ((state_path, contract["stateSha256"]),
                               (plan_path, contract["planSha256"]),
                               (CONFIG, contract["configSha256"]),
                               (current_qualification, contract["oldQualificationSha256"]),
                               (CAMERAS, contract["manifests"]["cameras"]),
                               (RULES, contract["manifests"]["rules"])):
            exact_raw(path, expected)
        if receipt_path.exists():
            raise ValueError("orphan receipt appeared after subscriber stop")
        archive.mkdir(mode=0o700)
        for source, name in ((state_path, "state127.json"), (plan_path, "128.plan.original.json"),
                             (CONFIG, "config.original.json"),
                             (current_qualification, "qualification.original.json")):
            shutil.copy2(source, archive / name)
        release.mkdir(mode=0o755)
        for name, expected in contract["newSourcePins"].items():
            raw = exact_raw(bundle / name, expected)
            target = release / name
            target.write_bytes(raw)
            os.chmod(target, 0o600)
        target_qualification = release / "root-qualification.actual.json"
        target_qualification.write_bytes(qualification_raw)
        os.chmod(target_qualification, 0o600)
        new_config["sourcePins"] = contract["newSourcePins"]
        new_config["qualificationReceiptPath"] = str(target_qualification)
        new_config["qualificationSha256"] = contract["newQualificationReceiptSha256"]
        atomic_bytes(plan_path, canonical(migrated))
        atomic_bytes(CONFIG, canonical(new_config))
        temporary_link = INSTALL_ROOT / ".current-orphan-128"
        temporary_link.symlink_to(release)
        os.replace(temporary_link, INSTALL_ROOT / "current")
    finally:
        fcntl.flock(lock_fd, fcntl.LOCK_UN)
        os.close(lock_fd)
    run("systemctl", "start", UNIT)

    deadline = time.monotonic() + 90
    status = durable = receipt = None
    while time.monotonic() < deadline:
        try:
            status = json.loads((STATE_ROOT / "status.json").read_text())
            durable = json.loads(state_path.read_text())
            receipt = json.loads(receipt_path.read_text())
            if (status.get("state") == "RUNNING" and status.get("cursor") == "128"
                    and status.get("pendingACK") is False and status.get("acceptedReports") == 3
                    and durable.get("cursor") == "128" and durable.get("pending") is None
                    and receipt.get("phase") == "active"):
                break
        except (FileNotFoundError, json.JSONDecodeError):
            pass
        time.sleep(0.5)
    if not status or status.get("cursor") != "128" or durable.get("cursor") != "128":
        raise ValueError("cursor-128 recovery did not converge")
    exact_raw(CAMERAS, contract["manifests"]["cameras"])
    exact_raw(RULES, contract["manifests"]["rules"])
    final_plan = json.loads(plan_path.read_text())
    if (final_plan != migrated or receipt.get("before") != receipt.get("after")
            or receipt.get("after") != migrated["after"]
            or durable["configuration"]["workerApplyReceipt"] != receipt):
        raise ValueError("cursor-128 receipt or durable state differs")
    rules = json.loads(RULES.read_text())
    lpr = [row for row in rules["rules"] if row.get("ruleId") == contract["lprRuleId"]]
    if len(lpr) != 1 or lpr[0].get("intent") != "lpr_gate":
        raise ValueError("authorized LPR rule not preserved")
    return {"schema": "mqtt-orphan-noop-recovery-result-v1", "status": "CURSOR128_ACKED",
            "cursor": "128", "acceptedReports": 3, "cameraSha256": contract["manifests"]["cameras"],
            "rulesSha256": contract["manifests"]["rules"], "lprPreserved": True,
            "callbacksTouched": False, "webhooksTouched": False, "transportSelectionTouched": False}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--execute", action="store_true")
    args = parser.parse_args()
    if not args.execute:
        raise SystemExit("explicit --execute required")
    print(json.dumps(execute(Path(__file__).resolve().parent), sort_keys=True))


if __name__ == "__main__":
    main()
