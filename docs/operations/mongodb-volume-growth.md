# Growing the MongoDB volume

There is **one** MongoDB volume and it holds **every service's database**, at `replicas: 1`
with no secondary. If it fills, WiredTiger fails its checkpoint and `mongod` aborts: nobody
signs in, the camera list empties, alerts stop being recorded. Growing it is therefore an
availability operation, not an analytics setting.

## Why this is not one change

Three things describe the same volume, and they are not all mutable:

| thing                                          | where                                  | mutable?      |
| ---------------------------------------------- | -------------------------------------- | ------------- |
| the real disk                                  | Terraform, `mongodb_data_disk_size_gb` | yes, in place |
| the PersistentVolume capacity                  | chart, `mongodb.storageSize`           | yes           |
| the StatefulSet `volumeClaimTemplates` request | chart, same value                      | **no**        |

The third one is the trap. A StatefulSet's `volumeClaimTemplates` is immutable: the API
server refuses the field outright with

```
spec: Forbidden: updates to statefulset spec for fields other than 'replicas', 'ordinals',
'template', 'updateStrategy', 'revisionHistoryLimit', 'persistentVolumeClaimRetentionPolicy'
and 'minReadySeconds' are forbidden
```

The deploy runs with `--rollback-on-failure`, so that refusal does not fail one object — it
reverts the whole release. Raising `mongodb.storageSize` and deploying normally therefore
rolls the cell back, and the cause is nowhere near the symptom.

`mongodb_data_disk_size_gb` is derived from `mongodb.storageSize` by the profile renderer
and pinned by a test, so the disk can never be smaller than the claim bound to it. Nothing
derives the StatefulSet, because nothing can.

## The order

Run these adjacent in time. Between step 3 and step 4 there is no StatefulSet controller
watching the pod, so do not stop halfway.

1. **Raise `mongodb.storageSize`** in `deploy/helm/veyviz-hub/values.yaml`, then
   `pnpm run deploy:profile:render`. The tfvars gains the matching
   `mongodb_data_disk_size_gb` automatically.
2. **Terraform Foundation apply.** This grows the real disk in place. Non-disruptive: the
   pod keeps running and never restarts.
3. **Expand the live claim.** The storage class allows expansion, so this is online:

   ```bash
   kubectl patch pvc data-mongodb-0 -n veyviz-staging --type=merge \
     -p '{"spec":{"resources":{"requests":{"storage":"150Gi"}}}}'
   ```

   Wait for `.status.capacity.storage` to reach the new size before continuing. The
   filesystem grows without a remount.

4. **Orphan the StatefulSet** so the next release may recreate it with the new template.
   The pod is left running and serving throughout:

   ```bash
   kubectl delete statefulset mongodb -n veyviz-staging --cascade=orphan
   ```

5. **Deploy.** Helm recreates the StatefulSet at the new size and adopts the running pod.
   Confirm `kubectl get pod mongodb-0 -n veyviz-staging` shows the **same** pod age as
   before step 4 — a restarted pod means the adopt did not happen and the data path should
   be checked before anything else.

## Before you start: check the number against THIS cell

**Do not take a size from a decision record. Take it from this cell's measured usage.**

RETENTION-001's 150Gi is derived for 100 cameras at 1 fps over 90 days. A cell carrying a
handful of cameras needs a fraction of that, and applying the larger figure has already cost
one aborted Foundation apply -- Terraform stops on the first failure, so an oversized volume
took the machine-ingress certificate down with it.

**A quota refusal is a signal that the number is wrong for this cell, not a reason to request
more allowance.** Requesting an increase to make an unchecked number fit is how a cell ends up
paying for capacity nothing uses. Measure first:

```bash
kubectl exec -n veyviz-staging mongodb-0 -c mongodb -- df -h /data/db
```

Size from what that says plus the growth rate you can demonstrate. If the result does not fit
the region's allowance, the first question is whether the size is right -- not whether the
allowance is.

## Checking before you start

```bash
kubectl exec -n veyviz-staging mongodb-0 -c mongodb -- df -h /data/db
```

Growing an almost-empty disk is the cheapest moment to do it; growing a nearly-full one
under load is not. A disk cannot be shrunk afterwards.

## Related

- `context/DECISIONS.md` RETENTION-001 — the 90-day window and the arithmetic behind 150Gi.
- `deploy/helm/veyviz-hub/values.yaml` — the comment above `mongodb.storageSize` points here.
