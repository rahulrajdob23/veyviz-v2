# DB Opt-In Expansion Gate

## Status

Active expansion guardrail.

Phase 5A allows source-only DB opt-in runtime wiring for exactly two services:

- `reports`
- `recordings`

`recordings` is the newly approved runtime service. Shared Mongo fallback removal is not approved.

## Allowed Runtime Imports

Allowed runtime imports of `@veyviz/data-authority`:

```text
services/reports/src/config/mongo.module.ts
services/recordings/src/config/mongo.module.ts
```

Allowed database opt-in flags:

```text
REPORTS_DATABASE_CONFIG_OPT_IN
RECORDINGS_DATABASE_CONFIG_OPT_IN
```

## Blocked Services

DB opt-in runtime wiring remains blocked for:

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

## Expansion Boundary

Phase 5A does not approve DB migration, DB user creation, secret creation, shared Mongo fallback removal, production promotion, QA runtime env mutation, or production configuration change.

The reports manual validation example file remains an example only:

```text
artifacts/architecture/reports-db-opt-in-manual-validation-result.example.json
```

The prior reports validation result path remains tracked for history:

```text
artifacts/architecture/reports-db-opt-in-manual-validation-result.json
```

Codex must not create database users, apply overlays, patch runtime env, or mark live validation approved in Phase 5A.

## Tenant Warning

DB isolation does not replace tenant authorization.

Tenant authorization, tenant-scoped filters, realm checks, cell checks, service-client binding, connector ownership, camera ownership, agent ownership, zone ownership, and site ownership must remain enforced by existing application paths.

## External Contract Warning

Phase 5A changes no AI/service-client/mTLS/Redis contract.

External AI must continue using the documented Hub-issued service-client identity and endpoint bundle. External AI must not call internal Nest TCP services.

## Rollback Expectation

Rollback is to revert the Phase 5A source/docs/checker commit. For recordings runtime config, do not set `RECORDINGS_DATABASE_CONFIG_OPT_IN`; the legacy shared Mongo path remains the default fallback.
