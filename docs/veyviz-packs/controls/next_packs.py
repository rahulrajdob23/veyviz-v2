"""Print eligible non-conflicting assignments from coordinator-reviewed state. No writes or network."""
import argparse
import json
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

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ledger", type=Path, help="JSON with a packs object, keyed by pack ID")
    parser.add_argument("--limit", type=int, choices=[1, 2, 3], default=3)
    args = parser.parse_args()
    plan = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    state = json.loads(args.ledger.read_text(encoding="utf-8"))["packs"] if args.ledger else {}
    picks = ready(plan, state, args.limit)
    if not picks:
        print("No new eligible slot. Resume active work or resolve the recorded blocker; do not relaunch.")
    for item in picks:
        print(item["id"], item["lead_model"], item["reasoning"], item["file"])

if __name__ == "__main__":
    main()
