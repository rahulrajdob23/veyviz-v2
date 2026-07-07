# Phase 10A - Alerts E2E Remediation Foundation

## Scope

Phase 10A adds a source-only remediation foundation for alerts readiness. It does not approve production readiness. No live mutation, DB mutation, notification provider secret change, Redis secret change, or public ingress change was performed.

Owned outputs:

- `artifacts/architecture/phase-10a-alerts-e2e-remediation-foundation.json`
- `docs/architecture/phase-10a-alerts-e2e-remediation-foundation.md`
- `tools/architecture/check-phase-10a-alerts-e2e-remediation-foundation.mjs`
- `tools/architecture/check-phase-10a-alerts-e2e-remediation-foundation.test.mjs`
- `services/alerts/src/health/alerts-health.controller.ts`
- `services/alerts/src/health/alerts-health.controller.spec.ts`
- `apps/web/tests/e2e/product-readiness/alerts-tenant-negative.spec.ts`

## Runtime Status

`runtimeReadinessStatus=blocked` and `productionReady=false`.

This foundation records the readiness gaps and adds hooks for later non-production proof. It does not claim that alerts are ready for production E2E promotion.

## Redis Fanout

Alerts-service publishes realtime alert envelopes through Redis when configuration is present. The Phase 10A health hook now reports `alerts.redis-fanout.deep` as a metadata-only dependency check.

Required future proof:

- alerts-service can publish alert fanout.
- the gateway instance that owns browser websocket delivery subscribes to the same channel.
- no Redis credential values are exposed in evidence.

## Websocket Route Ownership

Alert browser delivery depends on `/ws/alerts` being mounted and routed on the same gateway shape that receives alert fanout and validates scoped websocket tickets.

The Phase 10A health hook reports `alerts.websocket-route.deep` as `warn` until gateway route ownership is proven. This repo pass does not edit gateway source or public ingress.

## Notification Provider Proof

Alerts notification dispatch is best-effort. The Phase 10A health hook reports `alerts.notification.deep` from metadata only and does not expose provider configuration values.

Required future proof:

- at least one approved QA notification provider path is configured.
- provider dispatch evidence is captured without printing provider secrets or recipient private data.
- alert creation behavior remains safe when notification dispatch fails.

## Private Alert Media Signing

Alerts can reference snapshots and alert recordings. The Phase 10A health hook reports `alerts.media-signing.deep` from metadata only.

Required future proof:

- private snapshot object signing works for alert list and realtime payloads.
- alert-recording object signing works for alert list and realtime payloads.
- media remains private unless explicitly approved by deployment policy.

## Watchlist Side-Effect Proof

Watchlist alert behavior depends on tenant-scoped policy lookup and alert-match forwarding. The Phase 10A health hook reports `alerts.watchlist-side-effect.deep` from metadata only.

Required future proof:

- watchlist policy lookup is tenant-scoped.
- alert-match forwarding is tenant-scoped.
- tenant-negative evidence shows tenant B cannot observe tenant A alert or watchlist side effects.

## Tenant-Negative Stubs

`apps/web/tests/e2e/product-readiness/alerts-tenant-negative.spec.ts` adds skipped-by-default non-mutating stubs. They require explicit operator-controlled enablement:

- `E2E_ALERTS_TENANT_NEGATIVE_RUN=1`
- `E2E_PRODUCT_READINESS_RUN=1`
- `E2E_NON_MUTATING_MODE=1`
- tenant A and tenant B storage state readiness flags and paths

Covered surfaces:

- alerts route shell
- alerts list read API
- alerts stats read API
- alerts taxonomy read API
- alerts rules restricted route

## Validation

Required focused validation:

- `node tools/architecture/check-phase-10a-alerts-e2e-remediation-foundation.mjs`
- `node --test tools/architecture/check-phase-10a-alerts-e2e-remediation-foundation.test.mjs`
- `pnpm --filter @veyviz/alerts run test -- alerts-health.controller.spec.ts --runInBand`
- `pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness/alerts-tenant-negative.spec.ts --project=chromium --list`
- `git diff --check`

## Residual Risks

- No alert ingest, DB write, Redis publish, notification send, media upload, or watchlist mutation was executed in this foundation pass.
- Websocket ownership still needs deployed non-production proof.
- Notification provider and private media readiness remain blocked until approved QA runtime evidence exists.
