# Phase 5D Recordings DB User And Secret Execution

## Objective

Execute the QA recordings least-privilege DB user and secret rollout, then validate that `recordings-service` uses the opt-in DB metadata path in the `veyviz-qa` namespace.

## Live Mutation Scope

- Project: `veyviz-qa`
- Cluster: `veyviz-qa-gke-asia-south1`
- Namespace: `veyviz-qa`
- Deployment patched: `recordings-service`
- Secrets touched: `veyviz-qa-recordings-mongo-user`, `veyviz-qa-recordings-mongo-password`
- DB user created or updated: `veyviz_recordings_app`
- DB role metadata: `readWrite` on `veyviz_recordings_health`
- No other service, deployment, or namespace was mutated.

## Source Change

`services/recordings/src/config/mongo.module.ts` now assembles the opt-in Mongo credential target from:

- the validated recordings Mongo connection target env
- `RECORDINGS_MONGO_USER`
- `RECORDINGS_MONGO_PASSWORD_FILE`

The legacy shared Mongo fallback path remains unchanged when `RECORDINGS_DATABASE_CONFIG_OPT_IN` is absent or falsey.

## Secret Handling

Secret metadata only was inspected and recorded.

- `veyviz-qa-recordings-mongo-user` contains key `username`
- `veyviz-qa-recordings-mongo-password` contains key `password`

No secret value was decoded, printed, or persisted in the repo. The deployment mounts only the password secret file and uses a Kubernetes secretKeyRef for the username.

## Deployment Evidence

- Image tag: `phase5d-db-optin-2aafb06-20260606022621`
- Image digest: `sha256:e6160a95f0a45b564c3442986f06e2264b938841128b63405c434a12e7fbdaf3`
- Previous recordings digest: `sha256:820b910aa07421111ded1577af283ddf8fb399f2a6a1caedce019a6e85e8a6ac`
- Rollout status: ready
- Ready replicas: `1`
- Updated replicas: `1`
- Service type remained `ClusterIP`
- Legacy root Mongo secret mounts were removed from `recordings-service`
- No Ingress, LoadBalancer, NodePort, DNS, or TLS change occurred

## TCP Health Evidence

- `health.live`: `pass`
- `health.ready`: `pass`
- `health.deep`: `warn`

The deep response has required recordings process and Mongo checks passing. The warning is the existing optional storage deep check, not a DB credential failure. Tenant-safety false fields and external-contract-safety false fields were present.

## What Was Not Changed

- No other services, apps, or libs changed.
- No deploy manifest changed.
- No production config changed.
- No public exposure changed.
- No DB migration, tenant data seed, tenant data delete, or tenant data export occurred.
- No IAM change outside the approved QA secret path occurred.
- No NATS, service mesh, CQRS, or observability implementation occurred.

## Rollback Plan

Delete the QA recordings DB user and recordings secrets if the live mutation must be undone. Roll `recordings-service` back to digest `sha256:820b910aa07421111ded1577af283ddf8fb399f2a6a1caedce019a6e85e8a6ac`. Git revert the Phase 5D commit if source, artifact, or checker changes are incorrect.

## Audit Criteria

- `recordings-service` deployment uses the QA recordings DB user and password secret references.
- DB opt-in metadata matches the `@veyviz/data-authority` recordings schema.
- Rollout is ready.
- TCP health evidence was captured.
- Secret values were not decoded, printed, or persisted.
- All other services are untouched.
- No production config or deployment manifest changed.
- Architecture and contract guardrails pass.
- Secret-looking scan and protected production-path scan are clean.
