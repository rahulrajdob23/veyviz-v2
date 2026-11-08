"""Print eligible non-conflicting assignments from coordinator-reviewed state. No writes or network."""
import argparse
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DONE = {"CONTROL_PASS", "CONTRACT_PASS", "FEATURE_PASS", "VERIFIED_EXISTING", "FINAL_PASS"}
ACTIVE = {"LEASED", "CODED", "CLOUD_CHECKED", "DEPLOYED", "ASSESSING"}
KNOWN = DONE | ACTIVE | {"READY", "FAILED", "BLOCKED", "HELD", "INVALIDATED", "DEFERRED"}
GATE = {"control": {"CONTROL_PASS"}, "contract": {"CONTRACT_PASS"}, "feature": {"FEATURE_PASS", "VERIFIED_EXISTING"}, "qualification": {"FEATURE_PASS", "VERIFIED_EXISTING"}, "final": {"FINAL_PASS"}}

def ready(plan, records, maximum):
    items = plan["source_packs"]
    ids = {item["id"] for item in items}
    if len(ids) != len(items) or set(records) - ids:
        raise ValueError("Duplicate or unrecognized pack IDs")
    passed, locks = set(), set()
    active = 0
    for item in items:
        k = item["id"]
        if set(item["depends_on"]) - ids:
            raise ValueError(f"Unknown predecessor for {k}")
        rec = records.get(k, {})
        status = rec.get("status", "READY")
        if status not in KNOWN:
            raise ValueError(f"Unknown status for {k}: {status}")
        if status in DONE:
            if status not in GATE[item["gate"]] or not rec.get("receipt"):
                raise ValueError(f"Wrong gate or missing receipt for {k}")
            passed.add(k)
        if status in ACTIVE:
            claimed = set(item["lease_classes"]) | set(rec.get("extra_locks", []))
            if claimed & locks:
                raise ValueError(f"Conflicting active lease for {k}: {claimed & locks}")
            locks.update(claimed)
            active += 1
    for item in items:
        if item["id"] in passed and not set(item["depends_on"]) <= passed:
            raise ValueError(f"Reconcile stale predecessor for {item['id']}")
    selected = []
    slots = min(maximum, plan["max_concurrent_children"]) - active
    for item in items:
        k = item["id"]
        if len(selected) >= slots:
            break
        if records.get(k, {}).get("status", "READY") != "READY":
            continue
        needed = set(item["lease_classes"]) | set(records.get(k, {}).get("extra_locks", []))
        if set(item["depends_on"]) <= passed and not locks & needed:
            selected.append(item)
            locks.update(needed)
    return selected

LIVE_JOB = {"PENDING", "QUEUED", "WORKING"}
TERMINAL_JOB = {"SUCCESS", "FAILURE", "INTERNAL_ERROR", "TIMEOUT", "CANCELLED", "EXPIRED"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def checked_dispatch(plan, view, mode, maximum=2, now=None):
    """Recommend independent programme work or inspect the U1-specific release. Never submit a job."""
    require(mode in {"recovery", "continue"}, "Invalid dispatch mode")
    require(isinstance(view, dict) and view.get("schema") == "veyviz-dispatch-v1",
            "Provide a sanitized, coordinator-reviewed veyviz-dispatch-v1 view")
    require(view.get("target") == "veyviz-staging" and view.get("inventory_complete") is True,
            "Verify staging target, all live workers/leases and provider jobs before dispatch")
    now = now or datetime.now(timezone.utc)
    stamp = datetime.fromisoformat(str(view.get("checked_at", "")).replace("Z", "+00:00"))
    require(stamp.tzinfo is not None and timedelta(0) <= now - stamp <= timedelta(minutes=15),
            "Refresh the observation of leases, provider status and installed effect (within 15 minutes)")
    items = {i["id"]: i for i in plan["source_packs"]}
    records = view.get("packs")
    require(isinstance(records, dict) and set(records) == set(items),
            "Include one reviewed progress record for each manifest pack; missing rows are unknown")
    passed = set()
    for k, record in records.items():
        require(isinstance(record, dict), f"Invalid progress record for {k}")
        status = record.get("status")
        require(status in KNOWN, f"Map or investigate unknown progress for {k}: {status}")
        if status in DONE:
            require(status in GATE[items[k]["gate"]] and bool(record.get("receipt")), f"Missing or invalid gate evidence for {k}")
            passed.add(k)
    for k in passed:
        require(set(items[k]["depends_on"]) <= passed, f"Reconcile stale predecessor for {k}")
    require({"C0", "C1"} <= passed, "Recover C0/C1 receipts from the existing run; do not restart setup")
    occupied = {}
    live_workers = set()
    live_jobs = []
    seen_jobs = set()
    workers = view.get("workers")
    jobs = view.get("cloud_jobs")
    require(isinstance(workers, list) and isinstance(jobs, list),
            "Include verified workers and cloud_jobs arrays (empty only if confirmed)")
    def reserve(pack, locks):
        for lock in locks:
            prior = occupied.get(lock)
            require(prior is None or prior == pack, f"Conflicting actual owners for resource {lock}")
            occupied[lock] = pack

    for worker in workers:
        require(isinstance(worker, dict) and worker.get("pack") in items and bool(worker.get("owner"))
                and isinstance(worker.get("locks"), list), "Unidentified worker or incomplete lease inventory")
        k = worker["pack"]
        require(k not in live_workers, f"Multiple writing owners for {k}; reconcile before dispatch")
        live_workers.add(k)
        require(all(isinstance(lock, str) and lock for lock in worker["locks"]), "Invalid live resource lock")
        reserve(k, items[k]["lease_classes"] + worker["locks"])
    for job in jobs:
        require(isinstance(job, dict) and job.get("pack") in items and bool(job.get("id"))
                and bool(job.get("region")) and job.get("effect") in {"release", "build", "check"},
                "Unverified Cloud job identity, location, target or effect")
        k = job["pack"]
        key = (job["region"], job["id"])
        require(key not in seen_jobs, "Duplicate job ID/location in status snapshot")
        seen_jobs.add(key)
        require(job.get("status") in LIVE_JOB | TERMINAL_JOB, f"Resolve provider state for job {key}")
        if job["status"] in LIVE_JOB:
            live_jobs.append(job)
            if job["effect"] == "release":
                require(not any(j is not job and j["effect"] == "release" for j in live_jobs),
                        "Multiple live release effects; reconcile before any mutation")
            reserve(k, items[k]["lease_classes"] + (["release-stage"] if job["effect"] == "release" else []))
    if mode == "recovery":
        u1 = view.get("u1")
        require(isinstance(u1, dict) and u1.get("install_effect") in {"before_install", "installed_expected", "verified_successor", "unknown"}
                and bool(u1.get("candidate")) and bool(u1.get("evidence")),
                "Provide the exact U1 proposal/digest reference, observed install effect and receipt")
        if u1["install_effect"] == "verified_successor":
            require("U1" in passed and bool(u1.get("successor_receipt")),
                    "A successor requires the original U1 pass and an authorized successor equivalence/requalification receipt")
        for job in sorted(live_jobs, key=lambda j: j["effect"] != "release"):
            if job["effect"] == "release" or job["pack"] == "U1":
                return [f"WATCH {job['pack']} {job['region']}/{job['id']} {job['status']}; inspect existing job, no resubmission."]
        if u1["install_effect"] == "unknown":
            return ["RECONCILE U1 installed Helm revision, actual image digests and in-flight effects before action."]
        if u1["install_effect"] == "before_install" and (records["U1"]["status"] == "DEPLOYED" or "U1" in passed):
            return ["RECONCILE U1: recorded progress disagrees with installed effect; do not redeploy or award a new pass."]
        if "U1" in passed:
            return ["U1 FEATURE PROOF RECORDED; verify receipt and dependencies, then use --mode continue."]
        if "U1" in live_workers:
            return ["CONTINUE U1 with the existing owner and worktree; do not spawn another writer."]
        if set(items["U1"]["lease_classes"]) & occupied.keys() or "release-stage" in occupied:
            return ["WAIT U1 lease/effect owner; keep this release with its owner. Use --mode continue for independent work."]
        if records["U1"]["status"] in {"BLOCKED", "HELD", "FAILED", "INVALIDATED", "DEFERRED"}:
            return ["RESOLVE U1 first missing prerequisite or failed assertion; no automatic retry or new scope."]
        if u1["install_effect"] == "installed_expected":
            return ["VERIFY U1 on the observed deployment: current notices, zero onset and retained cold history; no redeploy."]
        return ["RESUME U1 from its existing candidate: preflight approval, digest, inputs, actors and time reserve; root alone releases if all match."]
    if set(items) == passed:
        return ["All required packs have recorded passes, including Z1. Report the production decision for the verified composition."]
    busy = live_workers | {job["pack"] for job in live_jobs}
    release_owners = {pack for lock, pack in occupied.items() if lock == "release-stage"}
    # Two product lanes plus one active release. A stalled release is not a gate for other owners.
    product_count = len(busy - release_owners)
    slots = max(0, min(maximum, 2 - product_count, plan["max_concurrent_children"] - len(busy)))
    # Finish an installed feature's outstanding user tests before spending a slot
    # on another candidate. Keep manifest order within a milestone.
    milestone_priority = {
        "ASSESSING": 0, "DEPLOYED": 0, "CLOUD_CHECKED": 1,
        "CODED": 2, "LEASED": 3, "READY": 4,
    }
    candidates = []
    for k, item in items.items():
        record = records[k]
        if k in busy or record["status"] not in ACTIVE | {"READY"} or not set(item["depends_on"]) <= passed:
            continue
        extra = record.get("extra_locks", [])
        require(isinstance(extra, list) and all(isinstance(v, str) and v for v in extra), "Invalid projected resource locks")
        candidates.append((milestone_priority[record["status"]], k, set(item["lease_classes"]) | set(extra)))
    picks = []
    for _, k, locks in sorted(candidates, key=lambda c: c[0]):
        if len(picks) >= slots:
            break
        if locks & occupied.keys():
            continue
        action = "START" if records[k]["status"] == "READY" else "RESUME"
        picks.append(f"{action} {k} {items[k]['lead_model']} {items[k]['reasoning']} {items[k]['file']}")
        reserve(k, locks)
    return picks or ["No new slot. Progress an existing owner/job or resolve a verified blocker; do not relaunch."]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ledger", type=Path, help="Fresh-mode JSON with a packs object")
    parser.add_argument("--mode", choices=["fresh", "recovery", "continue"], default="continue")
    parser.add_argument("--view", type=Path, help="Sanitized current snapshot; see recovery instructions")
    parser.add_argument("--limit", type=int, choices=[1, 2, 3], default=3)
    args = parser.parse_args()
    plan = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    try:
        if args.mode != "fresh":
            if not args.view or args.ledger:
                parser.error("Use --view for recovery/continue; preserve the original ledger")
            view = json.loads(args.view.read_text(encoding="utf-8-sig"))
            for line in checked_dispatch(plan, view, args.mode, args.limit):
                print(line)
            return
        if args.view:
            parser.error("Select --mode recovery or --mode continue for a live dispatch view")
        state = json.loads(args.ledger.read_text(encoding="utf-8-sig"))["packs"] if args.ledger else {}
        if any(record.get("status") in ACTIVE for record in state.values()):
            parser.error("In-progress evidence requires observed liveness. Use --mode recovery or --mode continue with --view.")
        picks = ready(plan, state, args.limit)
    except (ValueError, KeyError, OSError, TypeError, AttributeError) as exc:
        parser.error(str(exc))
    if not picks:
        print("No new eligible slot. Resume active work or resolve the recorded blocker; do not relaunch.")
    for item in picks:
        print(item["id"], item["lead_model"], item["reasoning"], item["file"])

if __name__ == "__main__":
    main()
