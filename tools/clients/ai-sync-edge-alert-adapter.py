"""Guarded activation of a qualified Hub manifest pair in the existing edge worker.

Callable interface: apply(previous_configuration, HTTPS_data, snapshot) -> receipt.
The release owner supplies a protected, Cloud-qualified plan and a loopback worker
status reader. No topology-to-inference transformation is invented here. Loaded
generations, error-free status and CAS-verified files bind activation under sole
manifest-writer ownership. Optional active digests must agree when exposed.
One writer owns both manifests; do not run alongside another manifest writer.
"""
import copy
import hashlib
import json
import os
from pathlib import Path
import stat
import tempfile
import time

from home_edge.lite_contracts import (
    canonical_json_bytes, join_manifests, parse_ai_rules_manifest,
    parse_processor_camera_manifest,
)


def fingerprint(value):
    return hashlib.sha256(canonical_json_bytes(value)).hexdigest()


def read_private(path):
    path = Path(path)
    metadata = path.lstat()
    if (not stat.S_ISREG(metadata.st_mode) or stat.S_IMODE(metadata.st_mode) not in (0o600, 0o640)
            or metadata.st_uid != os.geteuid()):
        raise ValueError("private owned regular file required")
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        current = os.fstat(descriptor)
        if (metadata.st_dev, metadata.st_ino) != (current.st_dev, current.st_ino):
            raise ValueError("file changed during open")
        with os.fdopen(descriptor, "rb", closefd=False) as stream:
            raw = stream.read(4 * 1024 * 1024 + 1)
        if len(raw) > 4 * 1024 * 1024:
            raise ValueError("manifest exceeds bound")
        after = os.fstat(descriptor)
        if (current.st_size, current.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
            raise ValueError("file changed during read")
        return raw
    finally:
        os.close(descriptor)


def write_private(path, value):
    path = Path(path)
    parent = path.parent.lstat()
    if (not stat.S_ISDIR(parent.st_mode) or parent.st_mode & 0o027
            or parent.st_uid != os.geteuid()):
        raise ValueError("private owned state directory required")
    try:
        existing = path.lstat()
    except FileNotFoundError:
        existing = None
    if existing is not None and (not stat.S_ISREG(existing.st_mode)
                                 or stat.S_IMODE(existing.st_mode) not in (0o600, 0o640)
                                 or existing.st_uid != os.geteuid()):
        raise ValueError("private owned replacement file required")
    fd, temporary = tempfile.mkstemp(prefix=".ai-apply-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(canonical_json_bytes(value))
            if existing is not None:
                # The actual worker reads root-owned 0640 manifests through its group.
                os.fchown(stream.fileno(), existing.st_uid, existing.st_gid)
                os.fchmod(stream.fileno(), stat.S_IMODE(existing.st_mode))
            stream.flush()
            os.fsync(stream.fileno())
        try:
            current = path.lstat()
        except FileNotFoundError:
            current = None
        if ((existing is None) != (current is None)
                or existing is not None and (existing.st_dev, existing.st_ino, existing.st_mode,
                                            existing.st_uid, existing.st_gid, existing.st_size, existing.st_mtime_ns)
                != (current.st_dev, current.st_ino, current.st_mode,
                    current.st_uid, current.st_gid, current.st_size, current.st_mtime_ns)):
            raise ValueError("replacement file changed before commit")
        os.replace(temporary, path)
        directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def validate_pair(before, after, tenant, agent, owned_cameras, revisions, topology_cursor,
                  allow_empty=False, allow_historical_cursor=False):
    """Reuse real worker parsing/join; preserve all entries outside owned cameras."""
    snapshots = []
    for pair in (before, after):
        cameras = parse_processor_camera_manifest(pair["cameras"])
        rules = parse_ai_rules_manifest(pair["rules"])
        snapshots.append(join_manifests(cameras, rules))
    old, new = snapshots
    for name in ("cameras", "rules"):
        collection = "cameras" if name == "cameras" else "rules"
        def owned(row):
            return (row["tenantId"] == tenant and row["agentId"] == agent
                    and row["cameraId"] in owned_cameras
                    and (name == "cameras" or row.get("intent") == "count_zone"))
        old_other = [row for row in before[name][collection] if not owned(row)]
        new_other = [row for row in after[name][collection] if not owned(row)]
        if old_other != new_other:
            raise ValueError("unowned entries changed")
    actual = {}
    for joined in new.joined_rules:
        rule = joined.rule
        if (rule.camera_key[:2] == (tenant, agent) and rule.camera_id in owned_cameras
                and rule.intent == "count_zone"):
            if not allow_historical_cursor and rule.topology_cursor != topology_cursor:
                raise ValueError("rule topology cursor mismatch")
            if rule.rule_id in actual:
                raise ValueError("duplicate scoped rule identity")
            actual[rule.rule_id] = rule.criteria_revision_id
    if (not revisions and not allow_empty) or actual != revisions:
        raise ValueError("missing or unexpected criteria revisions")
    for kind in ("camera", "rules"):
        digest_name, generation_name = kind + "_digest", kind + "_generation"
        previous_digest, next_digest = getattr(old, digest_name), getattr(new, digest_name)
        previous_generation, next_generation = getattr(old, generation_name), getattr(new, generation_name)
        if (previous_digest == next_digest and previous_generation != next_generation
                or previous_digest != next_digest and next_generation <= previous_generation):
            raise ValueError("worker generation transition invalid")
    return old, new


def active_matches(status, snapshot):
    manifests = status.get("manifests", {})
    return (manifests.get("active") is True
            and manifests.get("error") is None
            and all(manifests.get(name) == getattr(snapshot, name) for name in
                    ("camera_generation", "rules_generation"))
            and all(name not in manifests or manifests[name] == getattr(snapshot, name)
                    for name in ("camera_digest", "rules_digest")))


class EdgeAlertApply:
    def __init__(self, plan, camera_path, rules_path, receipt_path, read_status,
                 tenant, agent, camera_ids,
                 clock=time.monotonic, sleep=time.sleep):
        self.plan = copy.deepcopy(plan)
        self.paths = {"cameras": Path(camera_path), "rules": Path(rules_path)}
        self.receipt_path = Path(receipt_path)
        self.scope = (tenant, agent, set(camera_ids))
        self.read_status, self.clock, self.sleep = read_status, clock, sleep

    def __call__(self, previous, data, snapshot):
        plan = self.plan
        if (plan.get("schema") != "veyviz.edge-alert-apply-plan.v1"
                or plan.get("qualified") is not True
                or not isinstance(plan.get("qualificationSha256"), str)
                or len(plan["qualificationSha256"]) != 64
                or data.get("nextCursor") != plan["cursor"]
                or fingerprint(data) != plan["httpsDataSha256"]
                or snapshot is not plan["snapshot"]):
            raise ValueError("unqualified or mismatched HTTPS apply plan")
        owned = plan["cameraIds"]
        if (not owned or len(owned) != len(set(owned))
                or (plan["tenantId"], plan["agentId"], set(owned)) != self.scope):
            raise ValueError("explicit unique camera scope required")
        mode = plan.get("mode")
        if mode not in {"managed-empty", "count-zone-enabled", "count-zone-disabled"}:
            raise ValueError("unsupported qualified apply mode")
        managed_empty = mode == "managed-empty"
        if managed_empty and (snapshot is not True or plan["criteriaRevisions"] != {}
                              or not isinstance(data.get("aiRuleCriteria"), list)
                              or any(r["tenantId"] == plan["tenantId"] and r["cameraId"] in owned
                                     and r.get("intent") == "count_zone"
                                     for r in data["aiRuleCriteria"])):
            raise ValueError("managed-empty requires an authenticated snapshot without owned criteria")
        scoped = [r for r in data.get("aiRuleCriteria", [])
                  if r.get("tenantId") == plan["tenantId"] and r.get("cameraId") in owned
                  and r.get("intent") == "count_zone"]
        if mode == "count-zone-enabled" and (
                snapshot is not True or len(scoped) != 1 or scoped[0].get("active") is not True
                or scoped[0].get("enabled") is not True or scoped[0].get("intent") != "count_zone"
                or plan["criteriaRevisions"] != {scoped[0].get("ruleId"): scoped[0].get("criteriaRevisionId")}):
            raise ValueError("count-zone-enabled requires one exact active enabled criterion")
        if mode == "count-zone-disabled" and (
                snapshot is not True or len(scoped) != 1 or scoped[0].get("active") is not True
                or scoped[0].get("enabled") is not False or scoped[0].get("intent") != "count_zone"
                or plan.get("sourceCriteriaRevision") != scoped[0].get("criteriaRevisionId")):
            raise ValueError("count-zone-disabled requires one exact active disabled criterion")
        old, new = validate_pair(plan["before"], plan["after"], plan["tenantId"],
                                 plan["agentId"], set(owned), plan["criteriaRevisions"], plan["cursor"],
                                 allow_empty=managed_empty or mode == "count-zone-disabled" and not plan["criteriaRevisions"],
                                 allow_historical_cursor=mode == "count-zone-disabled")
        if not active_matches(self.read_status(), old):
            raise ValueError("worker active preimage proof unavailable")
        preimages = {name: read_private(path) for name, path in self.paths.items()}
        for name, raw in preimages.items():
            if (hashlib.sha256(raw).hexdigest() != plan["preimageSha256"][name]
                    or json.loads(raw) != plan["before"][name]):
                raise ValueError("manifest preimage CAS mismatch")
        pending = {"schema": "veyviz.edge-alert-apply-receipt.v1", "phase": "prepared",
                   "planSha256": fingerprint(plan), "cursor": plan["cursor"],
                   "tenantId": plan["tenantId"], "agentId": plan["agentId"],
                   "cameraIds": owned, "before": plan["before"], "after": plan["after"]}
        if self.receipt_path.exists():
            raise ValueError("existing transaction requires owner reconciliation")
        write_private(self.receipt_path, pending)
        # The worker refuses an intermediate mismatched pair and resumes when joined.
        # Do not auto-restore decreasing generations after timeout or process failure.
        for name in ("rules", "cameras"):
            if read_private(self.paths[name]) != preimages[name]:
                raise ValueError("manifest changed before replacement")
            if plan["before"][name] != plan["after"][name]:
                write_private(self.paths[name], plan["after"][name])
        deadline = self.clock() + 20
        while self.clock() < deadline:
            status = self.read_status()
            if active_matches(status, new):
                for name, path in self.paths.items():
                    if read_private(path) != canonical_json_bytes(plan["after"][name]):
                        # Unchanged manifest retains its exact prior byte formatting.
                        if plan["before"][name] != plan["after"][name] or read_private(path) != preimages[name]:
                            raise ValueError("manifest changed after activation")
                receipt = dict(pending, phase="active", activeManifests=status["manifests"],
                               fileSha256={name: hashlib.sha256(read_private(path)).hexdigest()
                                           for name, path in self.paths.items()},
                               cameraDigest=new.camera_digest, rulesDigest=new.rules_digest,
                               proofBoundary="sole writer: active generations + verified pair files")
                write_private(self.receipt_path, receipt)
                return {"workerApplyReceipt": receipt}
            self.sleep(0.25)
        raise ValueError("worker activation unproven; reconcile durable prepared receipt")
