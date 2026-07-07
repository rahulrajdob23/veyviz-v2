# Phase 5A Recordings DB Opt-In Result

## Phase

Phase 5A adds the recordings DB opt-in resolver and expands the DB opt-in runtime gate to reports plus recordings only.

## Objective

Objective ID: recordings-db-opt-in-resolver-and-expansion-gate

This phase makes `@veyviz/recordings` capable of service-specific database resolution only when `RECORDINGS_DATABASE_CONFIG_OPT_IN` is explicitly truthy.

## Why Recordings Is Next

Reports DB opt-in already exists and remains approved. Recordings is the next low-risk service because it is already part of QA health validation and has an isolated Mongo module that can preserve the shared legacy path while adding source-level opt-in validation.

## Default Legacy Behavior Preserved

Default behavior is unchanged. When `RECORDINGS_DATABASE_CONFIG_OPT_IN` is absent or falsey, recordings still uses the legacy `MONGO_URI_FILE`, `MONGO_URI`, `MONGO_DB`, default URI, and `veyviz` DB fallback path.

Shared Mongo fallback is not removed.

## Opt-In Behavior

When `RECORDINGS_DATABASE_CONFIG_OPT_IN` is truthy, recordings loads the `recordings` schema from `@veyviz/data-authority`, validates the service-specific database environment, rejects production `shared-dev-database`, and requires `ALLOW_SHARED_DEV_DATABASE=true` for dev/test shared-dev mode.

## Required Env Keys

- `RECORDINGS_DATABASE_ISOLATION_MODE`
- `RECORDINGS_DATABASE_CLUSTER_REF`
- `RECORDINGS_MONGO_URI_FILE`
- `RECORDINGS_MONGO_DB`
- `RECORDINGS_MONGO_USER`
- `RECORDINGS_MONGO_PASSWORD_FILE`

## URI-Or-URI_FILE Alternatives

Recordings opt-in accepts either:

- `RECORDINGS_MONGO_URI_FILE`
- `RECORDINGS_MONGO_URI`

`RECORDINGS_MONGO_DB` is used when set; otherwise the schema logical database name is used.

## Expansion Gate Update

The DB opt-in expansion gate now allows exactly:

- reports
- recordings

`recordings` is the newly approved runtime service. Runtime imports of `@veyviz/data-authority` remain blocked outside the approved Mongo modules.

## Blocked Services

- alerts
- topology
- analytics
- watchlist
- forensics
- lpr
- operations-ledger
- device-identity
- runtime-config
- legal
- policy-audit

## Tenant Safety

No tenant data was moved, seeded, deleted, exported, or queried by this phase. Tenant authorization, tenant-scoped filters, realm checks, cell checks, service-client binding, connector ownership, camera ownership, agent ownership, zone ownership, and site ownership remain application-level requirements. DB isolation does not replace tenant authorization.

## External Contract Safety

No external AI, connector, service-client, mTLS, Redis, API Gateway, public route, or machine-ingress contract changed. External AI services still must not call internal Nest TCP services directly.

## What Was Not Changed

- No live mutation
- No production config change
- No deployment manifest change
- No DB migration
- No DB user creation
- No secret creation or mutation
- No shared Mongo fallback removal
- No tenant semantic or authorization change
- No public ingress
- No NATS, service mesh, CQRS, saga, or read-model implementation

## Rollback Note

Rollback is a git revert of the Phase 5A source/docs/checker commit. Runtime rollback is to leave `RECORDINGS_DATABASE_CONFIG_OPT_IN` unset or false, which preserves the legacy shared Mongo path.

## Phase 5B Follow-Up

Phase 5B validated the Phase 5A recordings opt-in resolver in QA only with a digest-pinned recordings image and service-specific `RECORDINGS_*` metadata. It did not remove shared Mongo fallback or validate a least-privilege recordings DB user.

## Audit Criteria

Approve when recordings default DB behavior is unchanged unless opt-in is truthy; recordings opt-in validates `@veyviz/data-authority` schema; `RECORDINGS_MONGO_URI_FILE` and `RECORDINGS_MONGO_URI` alternatives work; production `shared-dev-database` is rejected; dev/test shared-dev requires `ALLOW_SHARED_DEV_DATABASE=true`; the expansion gate allows exactly reports plus recordings; all other services remain blocked; no live mutation, production config change, shared Mongo fallback removal, tenant semantic/auth change, external contract change, DB migration/user/secret creation, public exposure, NATS, service mesh, or CQRS occurred; builds, tests, guardrails, hygiene, and diff checks pass; and the commit is pushed.
