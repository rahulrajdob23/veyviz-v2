# Phase 5C Recordings DB User And Secret Plan

## Objective

Create a QA-only least-privilege recordings database user and operator-managed secret plan so the recordings DB opt-in path can be tested in QA without production mutation, deployment change, or tenant data exposure.

## Plan-Only Scope

- Phase: `5C`
- Project: `veyviz-qa`
- Cluster: `veyviz-qa-gke-asia-south1`
- Namespace: `veyviz-qa`
- Live mutation performed: `false`
- QA resources allowed to mutate: none
- Database creation, migration, deletion, and DB user creation performed: `false`
- Secret creation, population, decoding, and value printing performed: `false`
- Production config change: `false`
- Deployment change: `false`

## Planned Credential Metadata

The planned service is `recordings`. The previous allowed `reports` opt-in service remains preserved, and shared Mongo fallback removal is not part of this phase.

Planned QA database metadata:

- Planned database name: `veyviz_recordings_health`
- Planned database user role: `recordings-readwrite-qa-only`
- Planned credential owner: `operator-managed`

Planned placeholder QA secret names:

- `veyviz-qa-recordings-mongo-user`
- `veyviz-qa-recordings-mongo-password`

Allowed secret key names for operator instruction:

- `username`
- `password`

No credential value, URI value, decoded secret payload, or generated password is included in this document or the JSON artifact.

## Operator Instructions

The operator must create the QA recordings database user out of band and populate the planned QA secret names out of band. The operator must not paste, print, decode, or persist credential values in repo artifacts, terminal logs, audit reports, or checker fixtures.

The runtime env references planned for the existing recordings opt-in resolver are:

- `RECORDINGS_DATABASE_CONFIG_OPT_IN`
- `RECORDINGS_MONGO_URI_FILE`
- `RECORDINGS_MONGO_DB`
- `RECORDINGS_MONGO_USER`
- `RECORDINGS_MONGO_PASSWORD_FILE`

This phase does not create, patch, or restart any Kubernetes workload. Future runtime validation must be separately approved before any secret population, deployment patch, rollout, image build, or DB command is performed.

## Tenant Safety

- Tenant data inspection required: `false`
- Tenant payloads printed: `false`
- Tenant authorization bypassed: `false`
- Tenant semantic change: `false`
- Tenant data queried, moved, seeded, deleted, or exported: `false`

## External Contract Safety

- API contract changed: `false`
- External contract changed: `false`
- External-to-internal TCP contract created: `false`
- Public exposure changed: `false`
- Ingress, LoadBalancer, and NodePort creation: `false`

## What Was Not Changed

- No service, app, or library source changed.
- No deploy manifest changed.
- No production config changed.
- No DB migration, DB user creation, DB deletion, or DB grant was executed.
- No Secret Manager value was accessed.
- No Kubernetes secret was created, changed, decoded, or printed.
- No image was built or pushed.
- No public ingress, NATS, service mesh, CQRS, observability, cleanup, or teardown work was performed.

## Rollback Plan

No live mutation occurred. Rollback is git revert of the Phase 5C docs, JSON artifact, checker, test, and package script wiring if the plan is incorrect.

## Audit Criteria

- Artifact and report exist.
- Checker and test exist and pass.
- `liveMutationPerformed=false`, `productionConfigChanged=false`, and `tenantSemanticsChanged=false`.
- Secret values are not printed, decoded, or persisted.
- No service, source, deploy, DB, IAM, public exposure, tenant semantic, or external contract mutation occurred.
- Guardrails pass.
- Secret-looking and protected production-path scans are clean.
