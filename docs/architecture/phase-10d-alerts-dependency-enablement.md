# Phase 10D - Alerts Dependency Enablement

## Scope

Phase 10D converted the Phase 10C alerts blockers into live `veyviz-qa` dependency evidence as far as safely possible.

Live mutation was limited to `veyviz-qa`: a no-source-change watchlist image build/push, private `watchlist-service` deployment, metadata/env patches on `alerts-service` and `api-gateway`, rollout status, and read-only health/WebSocket ownership probes.

No alert seeding, DB alert mutation, notification sending, public ingress, production mutation, tenant/auth shortcut, secret value printing, media object read, public media exposure, or signed URL generation was performed.

`productionReady=false`.

## Required Result Fields

- `alertsRedisFanoutConfigured=true`
- `alertsWebsocketRouteOwnershipConfigured=true`
- `watchlistTargetConfiguredOrExplicitlyBlocked=true`
- `notificationProviderConfiguredOrExplicitlyBlocked=true`
- `privateMediaSigningConfiguredOrExplicitlyBlocked=true`
- `alertsDeepHealthImproved=true`
- `alertsHealthLive=pass`
- `alertsHealthReady=pass`
- `alertsHealthDeep=warn`
- `publicIngressCreated=false`
- `productionReady=false`

## Live Mutations

- Created private `service/watchlist-service` in namespace `veyviz-qa`, type `ClusterIP`, TCP `7001`, no public ingress.
- Created `deployment/watchlist-service` in namespace `veyviz-qa` from `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/watchlist@sha256:283b5b303dff3f3b641fb5b21e99bf69a4a6bc5b4c2434f96c05ff6ae9b903c6`.
- Patched `deployment/alerts-service` with Redis fanout metadata for private `topology-health-redis` and `WATCHLIST_SERVICE_HOST/PORT=watchlist-service:7001`.
- Patched `deployment/api-gateway` with `API_GATEWAY_ROUTE_GROUPS=core,alerts,reports`, `ENABLE_GATEWAY_ALERTS_WS=true`, private Redis metadata, alerts/watchlist target metadata, and recordings target metadata.

The first gateway rollout attempt timed out after enabling the `alerts` route group because `MediaService` requires `RECORDINGS_SERVICE_HOST`. Adding `RECORDINGS_SERVICE_HOST=recordings-service` and `RECORDINGS_SERVICE_PORT=7001` resolved the rollout.

Rollback if needed:

```powershell
kubectl rollout undo deployment/alerts-service -n veyviz-qa
kubectl rollout undo deployment/api-gateway -n veyviz-qa
kubectl delete deployment/watchlist-service service/watchlist-service -n veyviz-qa
```

## Health Evidence

Temporary localhost port-forwards to ClusterIP services were used for read-only probes.

- `alertsHealthLive`: `pass`
- `alertsHealthReady`: `pass`
- `alertsHealthDeep`: `warn`
- `api-gateway /health/live`: `pass`
- `api-gateway /health/ready`: `pass`
- `api-gateway /health/deep`: `warn`

Deep health improved from Phase 10C:

- `alerts.redis-fanout.deep`: `pass`
- `alerts.watchlist-side-effect.deep`: `pass`

Deep health remains `warn`:

- `alerts.deep-compatibility`: `warn`
- `alerts.websocket-route.deep`: `warn`
- `alerts.notification.deep`: `warn`
- `alerts.media-signing.deep`: `warn`

The alerts websocket route is proven separately at the gateway: a WebSocket upgrade to `/ws/alerts` with a disallowed origin and no auth ticket returned `HTTP 403 Forbidden` from gateway `verifyClient`. That proves route ownership without issuing a ticket or bypassing tenant/auth.

## Dependency Status

`redis-fanout`: `pass`.

`alerts-service` has metadata for the existing private `topology-health-redis` endpoint, and live deep health reports `alerts-redis-fanout-config-present`. This is QA fanout readiness only; Redis remains transient and non-durable.

`websocket-route-ownership`: `pass`.

`api-gateway` owns `/ws/alerts` with `core,alerts,reports` route groups and `ENABLE_GATEWAY_ALERTS_WS=true`. The proof is bad-origin rejection by the gateway WebSocket handler, not a tenant/auth shortcut.

`watchlist-side-effect-readiness`: `pass`.

`watchlist-service` was built from existing source, pushed by digest, deployed privately, and reached `1/1` ready. `alerts-service` points to `watchlist-service:7001`, and live alerts deep health reports the watchlist side-effect check as `pass`.

`notification-provider-readiness`: `blocked`.

No approved QA notification provider metadata or non-sending provider proof path was available. Real notification sending is forbidden, and fake provider credentials were not added. Live alerts deep health still reports `alerts-notification-provider-proof-missing`.

`private-media-signing`: `blocked`.

No approved QA private alert media signing metadata was available. No media object was read and no signed URL was generated. Live alerts deep health still reports `alerts-private-media-signing-proof-missing`.

## Validation

Required validation commands:

- `node --test tools/architecture/check-phase-10d-alerts-dependency-enablement.test.mjs`
- `node tools/architecture/check-phase-10d-alerts-dependency-enablement.mjs`
- `pnpm --filter @veyviz/alerts run build`
- `pnpm --filter @veyviz/api-gateway run build`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`

Setup note: `pnpm install --frozen-lockfile --ignore-scripts` was used in the isolated worktree because Phase 10C already observed a local Node 25 native lifecycle issue.

## Residual Risks

- `alertsHealthDeep` remains `warn`; this is intentionally not production-ready.
- Notification provider and private media signing remain blocked until approved QA metadata/proof paths exist.
- The alerts service still carries a metadata-only websocket self-check warning even though gateway ownership was proven separately.
- `topology-health-redis` was reused only for QA readiness evidence and remains a transient cache/fanout dependency, not durable state.
