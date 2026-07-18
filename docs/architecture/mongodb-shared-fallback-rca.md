# MongoDB Shared Fallback RCA

Date: 2026-07-11

## Problem

Production already used eleven authenticated, least-privilege MongoDB users and
eleven service-owned databases. However, several service modules still accepted
generic `MONGO_URI`, `MONGO_URI_FILE`, or `MONGO_DB` variables and some defaulted
to the old shared `veyviz` database.

That was a latent regression path: a future missing Secret mount could silently
move a service back to shared authority instead of failing deployment.

## Root Cause

The live authority rollout changed Terraform credentials and Helm Secret mounts,
but retained compatibility code written during the earlier opt-in migration.
The old readiness checker even expected Reports and Recordings fallback code to
remain, so source validation rewarded the transitional state.

## Rollout Failures Found During Cutover

The first authenticated owner-service rollout exposed three separate deployment
defects. None justified restoring the shared Mongo fallback.

### Migration identities were created too late

The first design reconciled migration users in a `post-upgrade` hook, but the
owner migrations and workloads needed those users during `pre-upgrade` and
rollout. In human terms, Helm attempted to use the new database accounts before
the chart created them. An atomic upgrade could therefore wait on credentials
that were scheduled to appear only after the waiting work succeeded.

The repair adds a least-privilege `pre-upgrade` bootstrap that authenticates
through the Mongo owner account, creates or reconciles only the required
migration users, and completes before either owner migration runs. Runtime
workloads still use their own service credentials; the bootstrap account is not
a shared runtime fallback.

Recurrence control: any chart that introduces an authenticated migration must
prove the order `credential authority -> migration identity -> migration ->
runtime rollout` in focused Helm render tests.

### The pre-upgrade bootstrap had no DNS egress

The bootstrap Job initially had Mongo network egress but could not resolve the
Mongo service name because its NetworkPolicy omitted DNS. It therefore failed
before authentication even began.

The repair permits DNS resolution for the bootstrap Job while retaining its
narrow Mongo destination policy. It does not grant general outbound access.

Recurrence control: focused production-wiring tests require both DNS resolution
and the intended database destination for every isolated migration/bootstrap
Job.

### IAM migration copied invalid index options

The IAM migration replayed Mongo index metadata containing null-valued options,
including `sparse: null`. Mongo accepts omitted portable options, but rejects
invalid null options when an index is recreated. Data copy could finish and the
migration could still fail during index restoration.

The repair sanitizes copied index definitions: only supported, non-null options
are passed to `createIndex`, while valid portable options are preserved.

Recurrence control: migration tests include source indexes with null and valid
options and require a portable output definition before a rollout image is
built.

## Fix

- One resolver now enforces service-prefixed Mongo variables.
- Production starts only with `<SERVICE>_MONGO_URI_FILE` or
  `<SERVICE>_MONGO_URI`.
- Generic Mongo variables are ignored and cannot rescue a broken production
  mount.
- Local/test defaults use the service's own logical database, never shared
  `veyviz`.
- Helm and canonical Kustomize workloads expose service-prefixed variables.
- The restore proof database list covers all eleven Mongo owners.
- A guard checks every owner and both runtime bundles for recurrence.

## Owners

Alerts, Analytics, Integrations, Legal, LPR, Operations Ledger, Recordings,
Reports, Runtime Config, Topology, and Watchlist.

Device Identity and Policy Audit remain intentionally owned by Cloud SQL.

## Rollback

Rollback uses a known-good digest-pinned Helm revision that retains MongoDB
authentication and service-owned credentials. Generic shared Mongo fallback is
not a supported rollback mechanism.

## Current Proof Boundary

The source and Helm ordering defects above are repaired and covered by focused
tests. This RCA does not claim the final owner migration, restore/readback, or
digest-pinned production rollout has passed; those require separate live proof
from the final Helm release.
