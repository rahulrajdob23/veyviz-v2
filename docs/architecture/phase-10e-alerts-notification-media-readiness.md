# Phase 10E - Alerts Notification And Media Readiness

## Scope

Phase 10E closed the alerts notification provider readiness gap as far as safely possible in `veyviz-qa`, and advanced private alert media readiness without faking signing readiness.

Live mutation was limited to `veyviz-qa`: an alerts-service image build/push, private QA alerts bucket creation, alerts-service metadata patch, rollout status, and read-only TCP health probes through a temporary localhost port-forward.

No alert seeding, DB alert mutation, notification sending, public ingress, production mutation, tenant/auth shortcut, secret value printing, media object read, public media exposure, or signed URL generation was performed.

`productionReady=false`.

## Required Result Fields

- `alertsRedisFanoutConfigured=true`
- `alertsWebsocketRouteOwnershipConfigured=true`
- `watchlistTargetConfiguredOrExplicitlyBlocked=true`
- `notificationProviderConfiguredOrExplicitlyBlocked=true`
- `privateMediaSigningConfiguredOrExplicitlyBlocked=true`
- `notificationProviderConfigured=true`
- `notificationProviderMode=qa-no-send-metadata-only`
- `privateMediaBucketCreated=true`
- `privateMediaSigningConfigured=false`
- `alertsDeepHealthImproved=true`
- `alertsHealthLive=pass`
- `alertsHealthReady=pass`
- `alertsHealthDeep=warn`
- `publicIngressCreated=false`
- `productionReady=false`

## Live Mutations

- Built and pushed `alerts-service` as `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/alerts@sha256:fd8416cfc9afb5ddc05f28b7cda16ee05f52ce3cd7b5f0e4ea5c1a6a4c218b2c`.
- Created private QA bucket `veyviz-qa-alerts-private-20260609` in `ASIA-SOUTH1` with uniform bucket-level access and public access prevention requested.
- Patched `deployment/alerts-service` in namespace `veyviz-qa` with:
  - `ALERTS_NOTIFICATION_NO_SEND_ENABLED`
  - `ALERTS_NOTIFICATION_PROVIDER_MODE`
  - `GCS_ALERTS_BUCKET`
  - `GOOGLE_CLOUD_PROJECT`
- Rolled `deployment/alerts-service` to revision `7`, ending at `1/1` ready and available.

Rollback if needed:

```powershell
kubectl rollout undo deployment/alerts-service -n veyviz-qa
kubectl -n veyviz-qa set env deployment/alerts-service ALERTS_NOTIFICATION_NO_SEND_ENABLED- ALERTS_NOTIFICATION_PROVIDER_MODE- GCS_ALERTS_BUCKET- GOOGLE_CLOUD_PROJECT-
gcloud storage buckets delete gs://veyviz-qa-alerts-private-20260609 --project veyviz-qa
```

## Health Evidence

Temporary localhost port-forwards to the private `ClusterIP` alerts service were used for read-only TCP health.

- `alertsHealthLive`: `pass`
- `alertsHealthReady`: `pass`
- `alertsHealthDeep`: `warn`

Deep health improved from Phase 10D:

- `alerts.notification.deep`: `pass`

Previously closed checks remained ready:

- `alerts.redis-fanout.deep`: `pass`
- `alerts.watchlist-side-effect.deep`: `pass`

Deep health remains `warn`:

- `alerts.deep-compatibility`: `warn`
- `alerts.websocket-route.deep`: `warn`
- `alerts.media-signing.deep`: `warn`

The alerts websocket route ownership proof remains the Phase 10D gateway proof. Phase 10E did not change `api-gateway`.

## Dependency Status

`redis-fanout`: `pass`.

Carried forward from Phase 10D. Live alerts deep health still reports `alerts-redis-fanout-config-present`.

`websocket-route-ownership`: `pass`.

Carried forward from Phase 10D. The alerts-service self-check remains a metadata-only gateway ownership warning, while gateway route ownership was already proven separately without an auth shortcut.

`watchlist-side-effect-readiness`: `pass`.

Carried forward from Phase 10D. Live alerts deep health still reports `alerts-watchlist-side-effect-config-present`.

`notification-provider-readiness`: `pass`.

The alerts service now has explicit QA no-send notification provider metadata and live alerts deep health reports `alerts-notification-provider-config-present`. This did not configure Twilio or SMTP credentials, did not use recipients, and did not send any external notification.

`private-media-signing`: `blocked`.

The private QA bucket and project metadata now exist, but `alerts-service` still has no Workload Identity annotation and no approved signing credential metadata. No media object was read and no URL was signed. Live alerts deep health still reports `alerts-private-media-signing-proof-missing`.

## Validation

Required validation commands:

- `node --test tools/architecture/check-phase-10e-alerts-notification-media-readiness.test.mjs`
- `node tools/architecture/check-phase-10e-alerts-notification-media-readiness.mjs`
- `pnpm --filter @veyviz/alerts exec jest src/health/alerts-health.controller.spec.ts --runInBand`
- `pnpm --filter @veyviz/alerts run build`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`

## Residual Risks

- `alertsHealthDeep` remains `warn`; this is intentionally not production-ready.
- Private media signing remains blocked until an approved QA Workload Identity or signing credential path exists for `alerts-service`.
- The final revision alerts pod reported one exit `137` restart during rollout, then stabilized at `1/1` Running and passed live, ready, and deep TCP health.
- The bucket was created and metadata was configured, but no object access or signed URL proof was attempted.
