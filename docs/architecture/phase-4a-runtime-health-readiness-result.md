# Phase 4A-C Reports And API Gateway Runtime Health Readiness First

## Objective

Phase 4A-C adds the first runtime use of the shared 4A-B health contract for the QA-proven `reports` and `api-gateway` services only.

## Runtime Source Boundary

This phase changes runtime source for reports and API Gateway health behavior only. It does not change Kubernetes probes, deployments, QA live resources, production configuration, tenant/auth semantics, external AI contracts, service-client contracts, mTLS contracts, Redis contracts, NATS, service mesh, CQRS, sagas, or read models.

## Reports TCP Health Commands

Reports now registers TCP health handlers:

- `health.live`
- `health.ready`
- `health.deep`

The handlers return the shared `HealthResponse` shape from `@veyviz/contracts`.
`health.live` is process-only. `health.ready` checks the Mongoose connection
state and returns `fail` when Mongoose is not connected. `health.deep` includes
the Mongoose readiness check and a metadata-only reports DB opt-in configuration
check when `REPORTS_DATABASE_CONFIG_OPT_IN` is enabled. It does not query tenant
collections and does not return Mongo URI, username, password, tenant payloads,
or collection data.

## API Gateway HTTP Health Paths

API Gateway now exposes:

- `/health/live`
- `/health/ready`
- `/health/deep`

`/health/live` is process-only. `/health/ready` checks metadata-only runtime
configuration required for safe startup: `CORS_ALLOWED_ORIGINS`,
`INTERNAL_SERVICE_TOKEN`, `API_GATEWAY_ROUTE_GROUPS`, and reports downstream
host/port configuration when the reports route group is active. `/health/deep`
includes the ready checks and marks the reports deep dependency as
`reports-deep-check-not-implemented` with `warn` until a bounded internal TCP
dependency check is implemented. It does not call protected report business
routes and does not query tenant data.

## /api/health compatibility

The existing `/api/health` compatibility route remains in place and must continue to return HTTP 200 through the existing API health controller.

## Public Health Allowlist Scope

The only auth guard public-path additions are the exact paths:

- `/health/live`
- `/health/ready`
- `/health/deep`

No wildcard health prefix, route pattern, tenant route, service-client route, device route, or internal route is added.

The Phase 4A-C artifact records:

- `serviceSourceChanged: true`
- `apiGatewayBackwardCompatibleHealthPreserved: true`
- `apiGatewayPublicPathAllowlistChanged: true`
- `apiGatewayPublicPathAllowlistChangeScope: ["/health/live", "/health/ready", "/health/deep"]`
- `tenantDataExposed: false`
- `tenantAuthorizationBypassed: false`
- `crossTenantVisibilityClaimed: false`
- `externalContractsChangedByHealth: false`
- `secretsExposedByHealth: false`

## Tenant Safety Behavior

Every new health response includes `tenantSafety` with:

- `tenantDataExposed: false`
- `tenantAuthorizationBypassed: false`
- `crossTenantVisibilityClaimed: false`

Health checks do not read tenant data, do not require tenant context, do not claim cross-tenant visibility, and do not replace tenant authorization. Tenant-aware deep checks remain synthetic or metadata-only. DB isolation does not replace tenant authorization. Tenant semantics are unchanged. No tenant data is moved, seeded, migrated, deleted, or exported.

## External Contract Safety Behavior

Every new health response includes `externalContractSafety` with:

- `externalContractsChanged: false`
- `serviceClientSecretsExposed: false`
- `redisCredentialsExposed: false`
- `mtlsMaterialExposed: false`
- `internalTokensExposed: false`

External AI, service-client, mTLS, and Redis contracts remain unchanged. External AI services must not call internal Nest TCP services directly. Machine mTLS ingest and private Redis contracts remain separate from internal readiness checks.

## What Was Not Changed

- No Kubernetes probe changes.
- No deployment manifest changes.
- No Helm changes.
- No Terraform changes.
- No QA runtime mutation.
- No production mutation.
- No service source outside reports and API Gateway health readiness.
- No tenant permission, ownership, scope, or authorization rule changes.

## Deployment-Neutral Readiness

Runtime readiness stays deployment-neutral until the later probe phase. Phase 4A-C proves source behavior and guardrails only. Kubernetes probes remain unchanged until 4A-E.

## Inventory Probe Result

The architecture inventory probe reported `gatewayClientSends=105`, `messagePatterns=200`, `sharedMongoDefaults=9`, `unsafeEnvFallbacks=0`, and `requiredExternalDocsMissing=0`. The message-pattern count remains 200 because the inventory generator counts literal command decorators, while the new reports health handlers use shared `@veyviz/contracts` command constants. The Phase 4A-C checker verifies `health.live`, `health.ready`, and `health.deep` directly in the reports health source.

## Future Implementation Sequence

1. 4A-D implement topology, alerts, and recordings readiness after dependency mapping.
2. 4A-E update Kubernetes probes only after runtime endpoints are proven.
3. 4A-F add deep tenant-safe readiness evidence.

## Rollback Note

No live rollback is required because this phase does not deploy. Rollback is a git revert of the commit. If this code is later deployed and health endpoints misbehave, rollback by redeploying the previous image; do not change Kubernetes probes until 4A-E.

## Audit Criteria

Approve when reports health TCP handlers exist, API Gateway health HTTP endpoints
exist, `/api/health` compatibility is preserved, public health allowlists are
exact and bounded, reports ready/deep are not unconditional pass, API Gateway
ready/deep are not unconditional pass, `HealthResponse` is used, tenant and
external safety false fields are present, no tenant data reads appear in health
checks, no secrets are exposed, no deploy/probe/live mutation occurred, reports
and API Gateway builds pass, health-focused tests pass, architecture and contract
guardrails pass, secret grep is clean, production path grep is clean, and the
commit is pushed.
