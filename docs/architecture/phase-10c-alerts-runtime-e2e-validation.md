# Phase 10C - Alerts Runtime E2E Validation

## Scope

Phase 10C deployed the Phase 10A/10B alerts readiness hooks to `veyviz-qa` and validated live alerts dependencies as far as the current QA runtime allows.

Allowed live mutation was limited to the alerts image build/push, an env-preserving digest patch of `deployment/alerts-service`, rollout status, and read-only TCP health checks. No alert seeding, DB writes, notification sending, public ingress, watchlist mutation, API Gateway mutation, media object read, public URL signing, or secret value printing was performed.

`productionReady=false`.

## Live Actions

- Built and pushed `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/alerts:phase-10c-a010a9b-20260609085826`.
- Captured digest `sha256:49814d394ad67671f7840bb16972de9d46e10b330ca1ade1bdc07bb9c14ba789`.
- Patched only `deployment/alerts-service` container `alerts-service` to `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/alerts@sha256:49814d394ad67671f7840bb16972de9d46e10b330ca1ade1bdc07bb9c14ba789`.
- Waited for rollout revision `3`; `readyReplicas=1`, `availableReplicas=1`.

Rollback if needed:

```powershell
kubectl rollout undo deployment/alerts-service -n veyviz-qa; kubectl rollout status deployment/alerts-service -n veyviz-qa --timeout=300s
```

## Alerts-Service Health

A temporary localhost port-forward to `svc/alerts-service` was used for read-only TCP health.

- `alertsHealthLive`: `pass`
- `alertsHealthReady`: `pass`
- `alertsHealthDeep`: `warn`
- `readinessHooksLive`: `true`

The deployed `health.deep` response now includes the Phase 10A/10B checks:

- `alerts.redis-fanout.deep`
- `alerts.websocket-route.deep`
- `alerts.notification.deep`
- `alerts.media-signing.deep`
- `alerts.watchlist-side-effect.deep`

## Dependency Status

`redisFanoutStatus`: `blocked`.

The live hook reports `alerts-redis-fanout-config-missing`. The observed alerts-service env-name inventory does not include alerts Redis fanout metadata. No Redis credentials were read and no Redis mutation was performed.

`websocketRouteOwnershipStatus`: `blocked`.

The observed `api-gateway` deployment remains `API_GATEWAY_ROUTE_GROUPS=reports` and `ENABLE_GATEWAY_ALERTS_WS=false`. No API Gateway mutation was performed.

`notificationProviderStatus`: `blocked`.

The live hook reports `alerts-notification-provider-proof-missing`. The observed alerts-service env-name inventory does not include notification provider enablement metadata. No provider secrets were read and no notification was sent.

`privateMediaSigningStatus`: `blocked`.

The live hook reports `alerts-private-media-signing-proof-missing`. The observed alerts-service env-name inventory does not include private alert media signing metadata. No media object was read and no URL was signed.

`watchlistSideEffectStatus`: `blocked`.

The live hook reports `alerts-watchlist-side-effect-proof-missing`. `watchlist-service` is absent in `veyviz-qa`, and alerts-service does not expose watchlist target env names.

## Validation

Required validation commands:

- `node --test tools/architecture/check-phase-10c-alerts-runtime-e2e-validation.test.mjs`
- `node tools/architecture/check-phase-10c-alerts-runtime-e2e-validation.mjs`
- `pnpm --filter @veyviz/alerts run build`
- `pnpm --filter @veyviz/alerts run test -- alerts-health.controller.spec.ts --runInBand`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`

Local setup note: initial `pnpm install --frozen-lockfile` failed under local Node 25 during a native optional lifecycle script. `pnpm install --frozen-lockfile --ignore-scripts` completed, after which `@veyviz/contracts`, `@veyviz/shared`, the alerts build, and the focused alerts health test passed.

## Residual Risks

- Phase 10C proves the readiness hooks live on QA, but deep health remains `warn` because dependency metadata is not deployed.
- Redis fanout, alerts websocket route ownership, notification provider readiness, private media signing, and watchlist side-effect readiness remain blocked.
- This is non-production evidence only; `productionReady=false`.
