"""Render the demonstrated published count-zone variant using real worker contracts.

Never creates Product criteria or chooses policy values. An authenticated snapshot
without the explicit expected active criterion is a missing Product prerequisite.
"""
import copy

from home_edge.lite_contracts import (
    compute_content_digest, join_manifests, parse_ai_rules_manifest,
    parse_processor_camera_manifest,
)

OWNED_CAMERA_ID = "replay-package"
OWNED_INTENT = "count_zone"


def owns_rule(row, tenant, agent):
    return ((row["tenantId"], row["agentId"], row["cameraId"], row.get("intent"))
            == (tenant, agent, OWNED_CAMERA_ID, OWNED_INTENT))


def only(rows, predicate, label):
    matches = [row for row in rows if predicate(row)]
    if len(matches) != 1:
        raise ValueError("missing or ambiguous " + label)
    return matches[0]


def render_count_zone(snapshot, before, tenant, agent, camera_id, registry_id,
                      rule_id, geometry_id, criteria_revision_id, generated_at):
    """Return a joined pair preserving every other camera/rule entry."""
    if camera_id != OWNED_CAMERA_ID:
        raise ValueError("count-zone rule is outside managed ownership")
    old = join_manifests(parse_processor_camera_manifest(before["cameras"]),
                         parse_ai_rules_manifest(before["rules"]))
    camera = only(snapshot["cameras"], lambda r: r["id"] == registry_id, "bound camera")
    if (camera["cameraId"] != camera_id or camera["agentId"] != agent
            or camera.get("permitted") is not True
            or camera.get("streamPolicy", {}).get("sdEnabled") is False):
        raise ValueError("camera binding or admission mismatch")
    calibration = only(snapshot["cameraCalibrations"],
                       lambda r: r["registryId"] == registry_id, "published calibration")
    if (calibration["tenantId"] != tenant or calibration["cameraId"] != camera_id
            or calibration["agentId"] != agent or calibration["siteId"] != camera["siteId"]
            or calibration["status"] != "published"):
        raise ValueError("calibration scope mismatch")
    polygon = only(calibration["perimeterPolygons"], lambda r: r["id"] == geometry_id,
                   "published count-zone polygon")
    metadata = polygon.get("rule", {})
    if (polygon.get("enabled") is not True or metadata.get("intent") != "count_zone"
            or metadata.get("ruleId") != rule_id):
        raise ValueError("geometry rule mismatch")
    criterion = only(snapshot["aiRuleCriteria"],
                     lambda r: r["registryId"] == registry_id and r["ruleId"] == rule_id,
                     "active Product criteria; activate exact published count-zone rule first")
    expected = {"tenantId": tenant, "siteId": camera["siteId"], "registryId": registry_id,
                "cameraId": camera_id, "calibrationVersion": calibration["calibrationVersion"],
                "geometryId": geometry_id, "ruleId": rule_id,
                "criteriaRevisionId": criteria_revision_id, "intent": "count_zone",
                "active": True, "enabled": True}
    if any(criterion.get(key) != value or type(criterion.get(key)) != type(value)
           for key, value in expected.items()):
        raise ValueError("criteria scope, revision or enablement mismatch")
    if (criterion["objectClass"] != metadata.get("objectClass")
            or criterion["countBehavior"] != metadata.get("countBehavior")):
        raise ValueError("criteria geometry semantics mismatch")
    if any(r["registryId"] == registry_id and r.get("intent") == OWNED_INTENT
           and r["ruleId"] != rule_id
           for r in snapshot["aiRuleCriteria"]):
        raise ValueError("additional owned criteria require explicit renderer scope")
    # Product contribution routing stays at its existing Product owner. The worker
    # strict count-zone contract has no contribution fields; preserve original DTO
    # and criteriaHash in the HTTPS-bound plan rather than invent worker settings.
    criteria = {key: copy.deepcopy(value) for key, value in criterion.items()
                if key not in {"contributesToOccupancy", "contributesToAnalytics"}}
    if "alertTypeKey" in criteria:
        raise ValueError("count-zone Alert Type unsupported by installed worker contract")
    frame_fields = {"streamVariant", "width", "height", "rotationDegrees", "mirrored", "crop", "letterbox"}
    geometry = {"type": "polygon", "geometryId": geometry_id, "ruleId": rule_id,
                "points": copy.deepcopy(polygon["points"]),
                "frame": {k: copy.deepcopy(v) for k, v in calibration["frame"].items() if k in frame_fields},
                "ignoreRegions": [{"id": r["id"], "points": copy.deepcopy(r["points"])}
                                  for r in calibration["ignoreRegions"] if r.get("enabled") is True]}
    if "detectionGate" in calibration:
        geometry["detectionGate"] = copy.deepcopy(calibration["detectionGate"])
    sd_path = f"tenants/{tenant}/agents/{agent}/{camera_id}/sd"
    rule = {**expected, "agentId": agent, "sdPath": sd_path,
            "topologyCursor": snapshot["nextCursor"], "criteriaHash": criterion["criteriaHash"],
            "geometry": geometry, "criteria": criteria}
    del rule["active"], rule["enabled"]
    if any(row["ruleId"] == rule_id and not owns_rule(row, tenant, agent)
           for row in before["rules"]["rules"]):
        raise ValueError("managed rule identity collides with a non-owned rule")
    camera_row = {"tenantId": tenant, "agentId": agent, "cameraId": camera_id, "sdPath": sd_path}
    result = copy.deepcopy(before)
    def owns(row):
        return (row["tenantId"], row["agentId"], row["cameraId"]) == (tenant, agent, camera_id)
    result["cameras"].update(generation=old.camera_generation + 1, generatedAt=generated_at,
                             cameras=[r for r in result["cameras"]["cameras"] if not owns(r)] + [camera_row])
    result["cameras"]["contentDigest"] = compute_content_digest(result["cameras"])
    # Replace just this demonstrated rule; keep other rules, even on the same camera.
    result["rules"].update(generation=old.rules_generation + 1, generatedAt=generated_at,
                           cameraManifestGeneration=result["cameras"]["generation"],
                           cameraManifestDigest=result["cameras"]["contentDigest"],
                           rules=[r for r in result["rules"]["rules"]
                                  if not (owns(r) and r["ruleId"] == rule_id)] + [rule])
    result["rules"]["contentDigest"] = compute_content_digest(result["rules"])
    join_manifests(parse_processor_camera_manifest(result["cameras"]),
                   parse_ai_rules_manifest(result["rules"]))
    return result


def render_disabled_count_zone(snapshot, before, baseline, tenant, agent, camera_id,
                               registry_id, rule_id, geometry_id,
                               criteria_revision_id, generated_at):
    """Withdraw one disabled owned rule and restore its pre-forward camera/rule rows."""
    if camera_id != OWNED_CAMERA_ID:
        raise ValueError("count-zone rule is outside managed ownership")
    current = join_manifests(parse_processor_camera_manifest(before["cameras"]),
                             parse_ai_rules_manifest(before["rules"]))
    original = join_manifests(parse_processor_camera_manifest(baseline["cameras"]),
                              parse_ai_rules_manifest(baseline["rules"]))
    criterion = only(snapshot["aiRuleCriteria"],
                     lambda row: row["registryId"] == registry_id and row["ruleId"] == rule_id,
                     "disabled Product criteria")
    expected = {"tenantId": tenant, "registryId": registry_id, "cameraId": camera_id,
                "geometryId": geometry_id, "ruleId": rule_id,
                "criteriaRevisionId": criteria_revision_id, "intent": "count_zone",
                "active": True, "enabled": False}
    if any(criterion.get(key) != value or type(criterion.get(key)) != type(value)
           for key, value in expected.items()):
        raise ValueError("disabled criteria scope or revision mismatch")
    if any(row["registryId"] == registry_id and row.get("intent") == OWNED_INTENT
           and row["ruleId"] != rule_id
           for row in snapshot["aiRuleCriteria"]):
        raise ValueError("additional owned criteria require explicit renderer scope")

    def owns(row):
        return (row["tenantId"], row["agentId"], row["cameraId"]) == (tenant, agent, camera_id)

    result = copy.deepcopy(before)
    cameras = ([row for row in before["cameras"]["cameras"] if not owns(row)]
               + [copy.deepcopy(row) for row in baseline["cameras"]["cameras"] if owns(row)])
    rules = ([row for row in before["rules"]["rules"] if not owns_rule(row, tenant, agent)]
             + [copy.deepcopy(row) for row in baseline["rules"]["rules"]
                if owns_rule(row, tenant, agent)])
    result["cameras"].update(generation=current.camera_generation + 1,
                             generatedAt=generated_at, cameras=cameras)
    result["cameras"]["contentDigest"] = compute_content_digest(result["cameras"])
    result["rules"].update(generation=current.rules_generation + 1, generatedAt=generated_at,
                           cameraManifestGeneration=result["cameras"]["generation"],
                           cameraManifestDigest=result["cameras"]["contentDigest"], rules=rules)
    result["rules"]["contentDigest"] = compute_content_digest(result["rules"])
    restored = join_manifests(parse_processor_camera_manifest(result["cameras"]),
                              parse_ai_rules_manifest(result["rules"]))
    if ([row for row in result["cameras"]["cameras"] if owns(row)] !=
            [row for row in baseline["cameras"]["cameras"] if owns(row)]
            or [row for row in result["rules"]["rules"] if owns_rule(row, tenant, agent)] !=
            [row for row in baseline["rules"]["rules"] if owns_rule(row, tenant, agent)]
            or restored.camera_generation <= current.camera_generation
            or restored.rules_generation <= current.rules_generation
            or original.camera_generation > restored.camera_generation
            or original.rules_generation > restored.rules_generation):
        raise ValueError("semantic inverse did not restore the scoped preimage")
    return result


def render_managed_empty(snapshot, before, tenant, agent, camera_ids, generated_at):
    """Withdraw only the managed replay-package count-zone rule."""
    owned = set(camera_ids)
    if owned != {OWNED_CAMERA_ID} or len(owned) != len(camera_ids):
        raise ValueError("exact managed camera binding required")
    for camera_id in owned:
        camera = only(snapshot["cameras"],
                      lambda row: row["cameraId"] == camera_id and row["agentId"] == agent,
                      "bound snapshot camera")
        if not camera.get("id"):
            raise ValueError("bound camera registry missing")
    criteria = snapshot["aiRuleCriteria"]
    if (not isinstance(criteria, list)
            or any(row["tenantId"] == tenant and row["cameraId"] == OWNED_CAMERA_ID
                   and row.get("intent") == OWNED_INTENT for row in criteria)):
        raise ValueError("managed-empty requires no owned snapshot criteria")
    old = join_manifests(parse_processor_camera_manifest(before["cameras"]),
                         parse_ai_rules_manifest(before["rules"]))
    remaining = [row for row in before["rules"]["rules"]
                 if not owns_rule(row, tenant, agent)]
    if remaining == before["rules"]["rules"]:
        return copy.deepcopy(before)
    result = copy.deepcopy(before)
    result["rules"].update(generation=old.rules_generation + 1, generatedAt=generated_at,
                           rules=copy.deepcopy(remaining))
    result["rules"]["contentDigest"] = compute_content_digest(result["rules"])
    join_manifests(parse_processor_camera_manifest(result["cameras"]),
                   parse_ai_rules_manifest(result["rules"]))
    return result
