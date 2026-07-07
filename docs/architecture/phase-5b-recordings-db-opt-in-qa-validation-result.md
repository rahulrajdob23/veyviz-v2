# Phase 5B Recordings DB Opt-In QA Validation Result

## Phase

Phase 5B validates the Phase 5A recordings DB opt-in resolver in QA only.

## Objective

Objective ID: qa-recordings-db-opt-in-runtime-validation-and-evidence

## Live Mutation Scope

The only live mutation was the QA `recordings-service` deployment image, environment, and secret-volume mapping in project `veyviz-qa`, cluster `veyviz-qa-gke-asia-south1`, namespace `veyviz-qa`.

No other QA deployment, Service, Ingress, Secret, IAM binding, database, or production resource was mutated.

## Image Tag And Digest

- Image tag: `qa-db-optin-090130096b0c`
- Image digest: `sha256:820b910aa07421111ded1577af283ddf8fb399f2a6a1caedce019a6e85e8a6ac`
- Runtime image was pinned by digest.
- `latest` was not used.

## Recordings Deployment Patch

`deployment/recordings-service` was patched in `veyviz-qa` only. The rollout completed successfully and rollback was not performed.

## Recordings Opt-In Env

The live QA pod has the Phase 5B opt-in metadata present:

- `RECORDINGS_DATABASE_CONFIG_OPT_IN`
- `RECORDINGS_DATABASE_ISOLATION_MODE`
- `RECORDINGS_DATABASE_CLUSTER_REF`
- `RECORDINGS_MONGO_URI_FILE`
- `RECORDINGS_MONGO_DB`
- `RECORDINGS_MONGO_USER`
- `RECORDINGS_MONGO_PASSWORD_FILE`

## Secret Key Source Rules

The only secret source was Kubernetes Secret `qa-reports-mongo-auth` in namespace `veyviz-qa`.

Only key names were inspected:

- `MONGO_URI`
- `MONGO_INITDB_ROOT_PASSWORD`

No secret value was decoded or printed. No Secret was created or updated. Secret Manager was not accessed.

## QA Temporary Mongo Caveat

This validation uses the current QA temporary Mongo health-smoke infrastructure. Mapping `MONGO_INITDB_ROOT_PASSWORD` is QA-only, not production, and not final least-privilege DB validation.

## Least-Privilege DB User Not Validated

A least-privilege recordings DB user was not created or validated in Phase 5B. Future production-like DB work must use a service-specific least-privilege recordings DB user and must be separately approved.

## Recordings Health Validation

Recordings TCP health after rollout:

- `health.live`: pass
- `health.ready`: pass
- `health.deep`: warn

Tenant-safety false fields and external-contract-safety false fields were present.

## Tenant Safety

No tenant data was moved, seeded, deleted, exported, or queried by this phase. Tenant authorization and tenant semantics were unchanged.

## External Contract Safety

No external AI, connector, service-client, mTLS, Redis, API Gateway route, public ingress, or machine-ingress contract changed. Internal TCP health remained an internal QA validation mechanism only.

## What Was Not Changed

- No production config change
- No repo deployment manifest change
- No service source change by this phase
- No DB migration
- No DB user creation
- No Secret or Secret Manager mutation
- No IAM change
- No public Ingress, LoadBalancer, NodePort, DNS, TLS, or cert-manager work
- No NATS, service mesh, CQRS, saga, read-model, or observability implementation

## Rollback Note

Rollback was not performed because rollout and validation passed. If needed, rollback is `kubectl rollout undo deployment/recordings-service -n veyviz-qa` followed by rollout status and health checks.

## Audit Criteria

Approve when the recordings image is built and pushed by digest; only `recordings-service` is patched in QA; `RECORDINGS_DATABASE_CONFIG_OPT_IN` and service-specific recordings DB metadata are live; recordings health live and ready pass and deep is pass or warn; no secret values are decoded or printed; no Secret, Secret Manager, IAM, DB migration, DB user, tenant data movement, production config, repo deployment manifest, source, public exposure, tenant semantic, auth, external contract, NATS, or service mesh change occurred; least-privilege DB caveat is recorded; guardrails pass; secret grep is clean; protected production path grep is clean; and the commit is pushed.
