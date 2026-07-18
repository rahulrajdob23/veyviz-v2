# Clean-Install And Recurrence Gates

Use this checklist to prevent a populated environment from masking deployment defects.

## Infrastructure

- Terraform state bucket starts absent and is created by the bootstrap-state module.
- Foundation plan uses the dedicated backend, committed tfvars, fixed project/region, and no ambient project defaults.
- Cluster starts with one total `e2-standard-4` node, not one node per zone.
- Autoscaling uses total min 1/max 6 and grows incrementally; it does not jump directly to six.
- `node tools/deploy/check-greenfield-node-capacity.mjs --summary` reports `fits=true` after every request/replica change.
- Cloud Build source staging comes from Terraform output `cloud_build_release_source_staging_dir`; reject the default Cloud Build bucket.

## Mongo Staged Bootstrap

- Bootstrap phase uses unauthenticated Mongo plus NetworkPolicy `closed`.
- Only Mongo initialization/reconciliation identities and the exact IAM bootstrap dependency can connect.
- Application pods cannot use broad namespace ingress.
- Jobs create users/databases/indexes idempotently.
- Services tolerate Mongo `NamespaceNotFound` for an expected absent collection, return an empty index set, then create indexes.
- Authentication, authorization, DNS, TLS, and unrelated Mongo errors remain fatal.
- Terraform publishes service-owned authenticated URIs before Helm enforces auth.
- Enforced phase uses NetworkPolicy `clients` with explicit service identities.
- Cross-service database access and shared fallback are denied.
- An enforced release never returns to bootstrap mode.

## Runtime Config And MQTT

- Helm seeds only missing Runtime Config skeletons and does not own mutable controller `.data` on upgrade.
- Controller RBAC may create required ConfigMaps and may get/update/patch only the named runtime ConfigMaps.
- Generation zero requests ACL, processor-camera, and transcoder-camera targets.
- A legacy generation-one ACL-only request expands idempotently to all targets.
- Missing empty topology is a valid bootstrap input, not a process exit.
- Status records desired/applied generation, targets, timestamps, and sanitized failure.
- Failed refresh retries with bounded backoff and retains last-known-good state.
- MQTT bridge gets exact tenant-scoped read subscriptions; no wildcard or unintended write grant exists.
- ConfigMap key presence is checked without printing sensitive content.

## Kubernetes Ownership

- Helm install succeeds with no pre-existing release, ConfigMap, Secret, database, or retained workload state.
- Helm upgrade succeeds without server-side-apply ownership conflict.
- A safe previous revision can be rolled back without taking controller-owned Runtime Config data.
- No direct `kubectl` mutation is required to converge.
- GKE system 0/0 DaemonSets for absent GPU/TPU/Windows node classes are classified separately from product workloads.

## Product Empty State

- Keycloak creates realms/clients/users for every declared tenant.
- Shared-user workspace discovery returns every authorized tenant and no unauthorized tenant.
- Buckets are new, private, and owned by the current project.
- Alerts, recordings, watchlist, reports, and Forensics use current-project buckets and Secret Manager references.
- Fresh tenant-scoped mock/current-path events prove Drawing -> Alerts -> Analytics -> Ledger -> Reports where live proof is not required.
- Provider, restore, and external callback gates remain blocked until real acceptance evidence exists.

## Recurrence Record

For each failure, capture:

1. Symptom and exact failed phase.
2. Why old populated state hid it.
3. Owning layer: application, Helm, Terraform, Cloud Build, operator input, or external provider.
4. Minimal permanent fix in the owning layer.
5. Focused failing-then-passing regression.
6. Clean install, upgrade, and rollback proof as applicable.
7. Deployed image digest/Helm revision and owner API/UI evidence.

Do not call a recurrence closed before item 7.
