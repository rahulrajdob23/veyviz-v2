# Phase 11I - Analytics Dashboard Read-Model Ownership

## Objective

Move public dashboard read-model command ownership to analytics-core without changing public HTTP routes or the topology occupancy behavior.

## Gateway Dashboard Routing

`services/api-gateway/src/api/dashboard/dashboard.service.ts` now targets analytics-service for dashboard calls:

- `dashboard.snapshot`
- `dashboard.history`
- `dashboard.events`

The public API Gateway routes remain unchanged. Tenant auth, permissions, and dashboard auth context are preserved.

## Analytics-Core Ownership

Analytics-core now registers dashboard read-model commands through `services/analytics/src/domains/analytics-core/analytics-core.controller.ts`.

The command contract lives in `services/analytics/src/domains/analytics-core/dashboard-read-model.commands.ts`.

`services/analytics/src/services/dashboard-read-model.service.ts` is the read-model boundary. It keeps topology-service as the upstream occupancy source for this phase, so runtime behavior is preserved while command ownership moves to analytics-core.

## No Route, DB, Redis, Or Write Change

- liveMutationPerformed=true
- gatewayDashboardRoutesTargetAnalytics=true
- analyticsCoreDashboardCommandsRegistered=true
- dashboardReadModelServiceCreated=true
- liveDashboardReadSmokeExecuted=true
- liveDashboardReadSmokeStatus=pass
- liveRolloutProven=true
- dashboardReadIamBootstrapApplied=true
- dashboardPermissionCatalogSeeded=true
- dashboardReadIamDurableHelmBootstrapReconciled=true
- qaPrimaryViewerBootstrapUsername=tenant-a-read-only-user@veyviz.com
- qaSecondaryViewerBootstrapUsername=tenant-b-read-only-user@veyviz.com
- tenantADashboardSmokeStatus=pass
- tenantBDashboardSmokeStatus=pass
- legalAcceptanceSatisfiedThroughRealApi=true
- apiGatewayTypedResponseObserved=true
- webHtml404Observed=false
- legalPreconditionObserved=false
- oidcMismatchObserved=false
- topologyDashboardSourcePreserved=true
- publicRouteChanged=false
- dbMigrationPerformed=false
- redisStreamChanged=false
- writeEndpointsAdded=false
- tenantAuthPreserved=true
- productionReady=false

## CQRS And JetStream

The CQRS read-model ownership decision is now concrete for dashboard reads: analytics-core owns the read-model command boundary.

JetStream remains deferred. A durable projection store and replay path should be implemented only if Phase 12K proves dashboard projections need durable replay beyond the DB-backed/read-through boundary.

## Live Smoke

Tenant A and tenant B read-only credentials were loaded from the existing Kubernetes auth bootstrap secret without printing values. The browser harness completed real OIDC login, satisfied legal acceptance through `/web-api/legal/accept`, and then called the public dashboard read routes through the web BFF.

Before the rerun, the QA read-only principals lacked dashboard read permission. The permission catalog and tenant A/B read-only role bindings were repaired through the live internal IAM bootstrap path. This was not an auth bypass and did not print credentials, tokens, or cookies.

The durable Helm reconciliation is now present in `deploy/helm/veyviz-hub/values-qa-preonboarding.yaml`: the primary realm bootstrap viewer is `tenant-a-read-only-user@veyviz.com`, and the secondary realm bootstrap viewer remains `tenant-b-read-only-user@veyviz.com`. The chart's viewer role already includes `dashboard.snapshots.read`, `dashboard.history.read`, and `dashboard.events.read`, so the QA overlay now preserves the dashboard read binding on future Helm bootstrap runs.

Observed route results:

- tenant A `/web-api/dashboard/snapshot` -> `200` JSON
- tenant A `/web-api/dashboard/history` -> `200` JSON
- tenant B `/web-api/dashboard/snapshot` -> `200` JSON
- tenant B `/web-api/dashboard/history` -> `200` JSON

This proves the route is no longer blocked by DNS, TLS, public ingress, OIDC, web HTML 404, legal acceptance `428`, or dashboard-read authorization for the tenant A/B read-only principals.

## Guardrails

- Gateway dashboard routes target analytics-service, not topology-service in source and live API Gateway env metadata.
- Analytics-core owns dashboard snapshot, history, and events command handlers.
- Topology dashboard behavior is preserved as an upstream source dependency.
- No public HTTP route path was changed.
- No database migration, Redis stream change, or write endpoint was introduced.
- No auth bypass, auth disablement, tenant shortcut, secret value, token, or storage-state artifact was introduced.

## Validation

```powershell
node --test tools/architecture/check-phase-11i-analytics-dashboard-read-model-ownership.test.mjs
node tools/architecture/check-phase-11i-analytics-dashboard-read-model-ownership.mjs
pnpm --filter @veyviz/api-gateway run test -- src/api/dashboard/dashboard.service.spec.ts --runInBand
pnpm --filter @veyviz/analytics run test -- domains/analytics/analytics.service.spec.ts --runInBand
pnpm --filter @veyviz/api-gateway run build
pnpm --filter @veyviz/analytics run build
pnpm run contracts:check
pnpm run contracts:test
node tools/security/secret-hygiene-check.mjs
git diff --check
```

## Residual Risks

Dashboard read-model traffic still depends on topology-service as the upstream occupancy source. The QA read-only dashboard permission repair is now reconciled into the Helm tenant bootstrap overlay, but the durable projection/replay decision remains in 12K.
