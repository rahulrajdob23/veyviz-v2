# Phase 5F Recordings DB User Secret Validation

## Objective

Validate the QA recordings least-privilege DB user and secret wiring in `veyviz-qa` without production, public exposure, tenant semantic, or external contract impact.

## Live Runtime Scope

- Project: `veyviz-qa`
- Cluster: `veyviz-qa-gke-asia-south1`
- Namespace: `veyviz-qa`
- Deployment patched: `recordings-service`
- Patch type: pod-template validation annotation
- Services touched: `recordings-service` only
- No other service, deployment, or namespace was mutated

The deployment already contained the Phase 5D least-privilege secret references. Phase 5F forced a fresh QA validation rollout on the same digest and verified the live runtime metadata.

## Secret Metadata

Secret values were not decoded, printed, or persisted. Only metadata/key names were inspected.

- `veyviz-qa-recordings-mongo-user`: key `username`
- `veyviz-qa-recordings-mongo-password`: key `password`
- `qa-reports-mongo-auth`: existing QA source secret metadata only

Live recordings runtime uses:

- `RECORDINGS_MONGO_USER` through secretKeyRef `veyviz-qa-recordings-mongo-user:username`
- `RECORDINGS_MONGO_PASSWORD_FILE` through the mounted `veyviz-qa-recordings-mongo-password` secret key `password`

## Opt-In Metadata

- `RECORDINGS_DATABASE_CONFIG_OPT_IN`: live and true
- `RECORDINGS_DATABASE_ISOLATION_MODE`: present
- `RECORDINGS_DATABASE_CLUSTER_REF`: present
- `RECORDINGS_MONGO_URI`: present
- `RECORDINGS_MONGO_DB`: present
- `RECORDINGS_MONGO_USER`: present through secretKeyRef
- `RECORDINGS_MONGO_PASSWORD_FILE`: present through mounted secret file

## Rollout Evidence

- Image digest in cluster: `sha256:e6160a95f0a45b564c3442986f06e2264b938841128b63405c434a12e7fbdaf3`
- Local QA validation image build completed: `veyviz-recordings-phase5f-db-opt-in`
- Image pushed: `false`
- Image changed in cluster: `false`
- Rollout status: succeeded
- Ready replicas: `1`
- Updated replicas: `1`
- Available replicas: `1`
- Service type: `ClusterIP`
- External IP present: `false`

## TCP Health Evidence

- `health.live`: `pass`
- `health.ready`: `pass`
- `health.deep`: `warn`

Required checks passed for live, ready, and deep. The deep warning is the existing optional storage warning, not a DB credential failure. Tenant-safety false fields and external-contract-safety false fields were present.

## What Was Not Changed

- No service source changed.
- No deploy manifest changed.
- No production config changed.
- No Kubernetes secret was created or changed.
- No DB migration, seed, delete, or user creation occurred.
- No IAM change occurred.
- No public ingress, LoadBalancer, NodePort, DNS, or TLS change occurred.
- No tenant semantic or tenant authorization change occurred.
- No external contract change occurred.
- No NATS, service mesh, CQRS, or observability implementation occurred.

## Rollback Plan

Rollback `recordings-service` to the previous ReplicaSet or remove the Phase 5F validation annotation if validation must be undone. Git revert the Phase 5F commit if the artifact or checker is incorrect. Delete temporary QA secrets only if they were improperly patched.

## Audit Criteria

- `recordings-service` rollout succeeds with `1/1` ready.
- TCP health is live `pass`, ready `pass`, deep `warn`.
- `RECORDINGS_DATABASE_CONFIG_OPT_IN` and service-specific `RECORDINGS_*` metadata are live.
- Secret values are not decoded, printed, or persisted.
- ClusterIP service remains.
- No production config, source, deploy manifest, public exposure, tenant semantic, or external contract change occurred.
- Guardrails pass.
- Secret-looking and protected production-path scans are clean.
