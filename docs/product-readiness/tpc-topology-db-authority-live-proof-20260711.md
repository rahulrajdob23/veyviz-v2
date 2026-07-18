# TPC Topology And Database Authority Live Proof

Captured on 2026-07-11 against project `vevyiz-tenants`, namespace
`vevyiz-tenants`, Helm release revision 323.

## Result

`PASS`

### Topology ownership

- The topology owner boundary checker passes.
- `topology-service` now owns inventory and calibration.
- Device and service-client lifecycle is owned by `device-identity-service`.
- Runtime configuration is owned by `runtime-config-controller`.
- Legal configuration is owned by `legal-service`.
- Policy audit persistence and hash chaining is owned by
  `policy-audit-service`.
- All five owner deployments are ready (`1/1`) and run immutable Artifact
  Registry digest references.
- Focused tests passed for policy-audit transaction locking and the topology
  owner adapters: 11 tests across four suites.

### Database authority

- The no-shared-fallback source check passes for 13 production authorities.
- The database configuration schema check passes for 13 services and 78
  required environment keys.
- The live `mongodb-authority-proof` Helm job passed for all 13 authorities:
  each authority could read/write its own database and was denied access to a
  different service database.
- The Helm-managed `mongodb-backup-restore-proof` job restored all 11 Mongo
  owner databases into disposable databases, verified every collection count,
  uploaded a checksum-addressed proof to the approved backup bucket, and
  removed every disposable database.
- The restore archive contained 9,759,759 bytes and had SHA-256
  `0db0aca4579e246f84edf4fe470fe8ea9e22286199fbf8bd42f6993493903aaf`.

## Historical Data Boundary

Older pre-production policy-audit rows with broken hash links are not used as
proof of current write correctness. The owner approved excluding/resetting
pre-production rows. Current writes are serialized per tenant with a
transaction-scoped advisory lock; the focused concurrency test passes.

## Superseded Blockers

The earlier `tpc-topology-split-final.BLOCKED.json` and
`tpc-db-authority-final.BLOCKED.json` describe pre-cutover state. They remain
historical evidence but no longer describe revision 323.

## Guardrails

- No direct database mutation was used.
- No `kubectl apply`, `edit`, `patch`, or `delete` was used.
- No secret payload was read, printed, or committed.
- The restore proof used disposable databases and removed them after readback.
