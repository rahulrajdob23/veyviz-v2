# Optional checks for the current recovery

**R3.2 scheduling amendment.** All 28 packs remain in scope. Select the closest-to-delivery eligible work using current evidence and actual dependencies. One owner controls staged releases, with up to two disjoint productive implementation or feature-proof lanes, including development during a release wait. Limit work in progress to three total lanes and one active rollout. U1’s approved two-image pair authorizes only that rollout. Keep all actual dependency, field, authority and feature-proof gates.


These run offline against sanitized input. They consume no Cloud budget, run no product tests, make no release and confer no approval. The normal operational ledger remains authoritative. If preparing input would create work unrelated to an actual failing boundary, use the decision table in recovery/NEXT.md and existing evidence directly.

## Distinguish started work from a running worker

Default mode (--mode continue) selects independent product work across all 28 packs. A saved milestone does not occupy an agent. Count real workers and provider jobs. Use --mode recovery only to examine the U1 release itself. Among eligible, nonconflicting work, the default ranks deployed or under-test packs before candidates that are built or still being coded. The coordinator checks that a particular test can actually run on a stable version with the available accounts and data.

From PACK_ROOT:
```text
python controls/next_packs.py --mode recovery --view PATH_TO_PRIVATE_REVIEWED_VIEW.json
python controls/next_packs.py --mode continue --view PATH_TO_PRIVATE_REVIEWED_VIEW.json --limit 2
```

For an optional scheduling recommendation, provide a temporary read-only view of existing pack records, workers and current provider jobs. Independent work does not require a U1 installation record. Do not rebuild historical records or change the live ledger to use this tool. The root coordinator can dispatch directly from the existing ledger under recovery/NEXT.md.

* schema = veyviz-dispatch-v1; target = veyviz-staging; checked_at = actual timezone-qualified observation time within 15 minutes for a new dispatch decision; inventory_complete = true only after checking active leases/jobs. This freshness applies to a new dispatch recommendation and is not a polling loop or release lease.
* packs = object keyed by manifest IDs, each with status and receipt reference for a passed pack. workers = actual active owners [{pack, owner, locks}]. cloud_jobs = verified items [{pack, id, region, effect, status}] with effect release/build/check and actual provider status. Keep locks on worktrees with parked changes outside helper too.
* For --mode recovery only, u1 = {candidate, install_effect, evidence}; references name real redacted immutable records. install_effect = before_install, installed_expected or unknown. After later authorized releases, verified_successor with successor_receipt is valid only with the original U1 pass and verified equivalent or requalified U1 behavior on that later composition. Never restore an old digest simply to use a helper.
* If the live ledger uses a different shape, manually use the decision table or construct a temporary read-only projection without changing official IDs/statuses. Root selects eligible work by actual readiness, regardless of whether U1 is waiting or blocked, while preserving U1 state and evidence.

WATCH means inspect the existing provider job. RECONCILE means determine effect before a mutation. RESUME means use the authorized candidate from the first missing boundary. VERIFY means the candidate is installed; do user proof. The tool never launches or grants permission. The old simulation remains available with explicit --mode fresh only for a genuinely new programme. It is not the entry point for this paused run.

## Is a required file shared between the exact submitted steps?

When the reported file/mount is the first failure, export the real effective build configuration privately as JSON. Use actual step IDs and paths from ordered logs, after substitutions. Example structure below illustrates field names only:

```json
{"routes":[{"producer":{"step":"ACTUAL_WRITER_ID","path":"/private/evidence.json"},"consumers":[{"step":"ACTUAL_READER_ID","path":"/private/evidence.json"}]}]}
```

```text
python code/check_u1_handoff.py --config EFFECTIVE_BUILD.json --routes PRIVATE_ROUTES.json
```

List every applicable consumer. The same named volume can use different mount paths if the relative file is identical. The tool checks ordering (including explicit/implicit waitFor), named volumes, /workspace and relative file identity within one job. A green static result cannot prove file creation, permissions, content, hashes, timeout, qualification or installation. For an object passed between builds use the existing authorized private transfer path and independently verify generation/hash; this checker deliberately cannot validate cross-build custody. Inputs without the supported explicit layout are inconclusive and should be inspected via the actual runner. Do not feed secrets or file contents to the checker, and never put the temporary private job JSON in the shared repository or user-facing packet.
