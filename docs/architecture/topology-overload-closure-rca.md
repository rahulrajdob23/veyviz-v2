# Topology Overload Closure RCA

Date: 2026-07-11

## Failure

Topology remained a compatibility router for Legal, Policy Audit, Device Identity, and service-client lifecycle after those domains had authoritative services. This preserved duplicate command surfaces and made rollback code look like active ownership.

## Root Cause

Owner services were introduced before all callers were switched. Compatibility handlers were retained without an expiry gate, so source extraction and runtime ownership diverged.

During the production cutover, the Redis Publisher Lifecycle migration also
reused the strict runtime Mongo authority resolver. That resolver correctly
requires a running service's URI database to equal its owned database. A
one-time migration is different: it must read the old Topology database and
write the new Redis Publisher Lifecycle database, and may authenticate both
connections through an `admin` authentication database. Reusing the runtime
rule therefore rejected a valid migration configuration with a database
mismatch before any copy occurred.

## Repair

- Legal public traffic targets `legal-service` directly. Topology Legal handlers and adapter are removed.
- Device and service-client public traffic targets `device-identity-service` directly. Topology compatibility handlers are removed.
- IAM audit reads and writes target `policy-audit-service` directly. Topology keeps only an outbound audit client for its own inventory/calibration mutations.
- Device Identity may call five narrow Topology dependency commands for topology reference validation, IAM projection, runtime refresh, and dependent cleanup.
- Integration subscription state moves to the service-client lifecycle owner instead of remaining Topology state.
- The Redis Publisher Lifecycle migration resolves its source URI/database and
  target URI/database independently. It rejects an identical source and target,
  but it permits an explicit `admin` authentication database while copying from
  the Topology-owned source database into the lifecycle-owned target database.
- Strict runtime authority remains unchanged: the running Redis Publisher
  Lifecycle service must still resolve only its dedicated service-owned
  database. Migration flexibility is not a runtime fallback.

## Recurrence Prevention

`tools/architecture/check-topology-owner-boundary.mjs` fails when Topology reintroduces Legal, Policy Audit, Device, or service-client compatibility command surfaces, or when API Gateway stops targeting the authoritative owners.

Migration-focused tests additionally require distinct source and target
databases, accept an explicit administration authentication context, and reject
same-database copy configurations. Runtime authority tests continue to fail
closed when the service-owned database does not match.

## Current Proof Boundary

The extracted owner set is live and digest-pinned: Topology owns inventory and
calibration, Device Identity owns device/service-client identity, Runtime Config
owns runtime policy, Legal owns legal documents/acceptance, and Policy Audit owns
audit history. The live authority proof verified all owner deployments, strict
database authority, cross-database denial, and backup/restore readback across
eleven Mongo owner databases. Evidence:
`artifacts/ops-proof/tpc-topology-db-authority-live-proof-20260711.json`.
