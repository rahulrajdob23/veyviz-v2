# Reports DB Opt-In Non-Production Validation

Status: non-production validation pack only.

This document is not deployment config. It is a reference for validating the reports DB opt-in resolver in controlled non-production environments only. Production config is unchanged.

## Non-Production Opt-In Variables

Use these variables only in a non-production validation shell or operator-managed non-production environment:

```env
REPORTS_DATABASE_CONFIG_OPT_IN=true
REPORTS_DATABASE_ISOLATION_MODE=logical-db-per-service
REPORTS_DATABASE_CLUSTER_REF=shared-managed-mongodb
REPORTS_MONGO_DB=veyviz_reports
REPORTS_MONGO_USER=veyviz_reports_app
REPORTS_MONGO_PASSWORD_FILE=/run/secrets/veyviz/reports-mongo-password
```

## File Secret Example

File-based secrets remain preferred for production-like validation:

```env
REPORTS_DATABASE_CONFIG_OPT_IN=true
REPORTS_DATABASE_ISOLATION_MODE=logical-db-per-service
REPORTS_DATABASE_CLUSTER_REF=shared-managed-mongodb
REPORTS_MONGO_URI_FILE=/run/secrets/veyviz/reports-mongo-uri
REPORTS_MONGO_DB=veyviz_reports
REPORTS_MONGO_USER=veyviz_reports_app
REPORTS_MONGO_PASSWORD_FILE=/run/secrets/veyviz/reports-mongo-password
```

## Inline URI Example

Inline URI support exists for controlled non-production validation only. An inline URI is not preferred for production.

```env
REPORTS_DATABASE_CONFIG_OPT_IN=true
REPORTS_DATABASE_ISOLATION_MODE=logical-db-per-service
REPORTS_DATABASE_CLUSTER_REF=shared-managed-mongodb
REPORTS_MONGO_URI=mongodb+srv://reports.example.invalid/placeholder
REPORTS_MONGO_DB=veyviz_reports
REPORTS_MONGO_USER=veyviz_reports_app
REPORTS_MONGO_PASSWORD_FILE=/run/secrets/veyviz/reports-mongo-password
```

## Rollback

Rollback: unset REPORTS_DATABASE_CONFIG_OPT_IN to return reports to the legacy default resolver path.

## Phase 3F Non-Production Overlay

Phase 3F adds a scaffold-only Kustomize overlay at:

```text
deploy/k8s/overlays/reports-db-opt-in/nonprod
```

This overlay is not production config, is not applied by this phase, and must not be referenced by production entrypoints.

The guardrail checks both the opt-in flag and the overlay path/name. Production/root/ArgoCD/Helm/Terraform entrypoints must not reference this overlay. `deploy/k8s/overlays/README.md` may document the overlay but is not treated as a production entrypoint.

## Verification Commands

```powershell
pnpm --filter @veyviz/reports run build
pnpm --filter @veyviz/reports run test -- mongo.module.spec.ts --runInBand
pnpm run architecture:guardrails
pnpm run contracts:guardrails
```

## Tenant And External Contract Warnings

DB isolation does not replace tenant authorization. Tenant-scoped request context, service-client tenant binding, connector ownership, camera ownership, agent ownership, zone ownership, site ownership, realm binding, and cell binding remain mandatory.

There is no AI/service-client/mTLS/Redis contract change in this validation pack. External integrations continue to use the documented public routes, mTLS requirements, and Redis stream contracts.
