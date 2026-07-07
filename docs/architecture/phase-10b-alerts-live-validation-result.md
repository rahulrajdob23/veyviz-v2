# Phase 10B - Alerts Live Validation Result

## Scope

Phase 10B attempted read-only non-production alerts validation against `veyviz-qa` / `veyviz-qa-gke-asia-south1` / namespace `veyviz-qa`.

No live mutation, DB mutation, alert seeding, provider secret change, Redis secret change, public ingress change, or production action was performed.

## Alerts-Service Health

The QA `alerts-service` deployment was present, available, and exposed only by a `ClusterIP` service. A temporary localhost port-forward to `svc/alerts-service` was used for TCP health only.

Observed TCP health:

- `health.live`: `pass`
- `health.ready`: `pass`
- `health.deep`: `warn`

`health.deep` returned the legacy optional notification warning. The observed QA alerts image does not include the Phase 10A Redis, websocket, private-media, or watchlist readiness hooks, so those hooks are not proven live in this target.

## Redis Fanout

Status: `blocked`.

QA exposes `topology-health-redis`, but the observed `alerts-service` deployment metadata did not include alerts Redis fanout env names such as `WATCHLIST_REDIS_URL_FILE`, `REDIS_URL_FILE`, `WATCHLIST_REDIS_URL`, or `REDIS_URL`.

No Redis credentials were read and no Redis publish or alert ingest was performed.

## Websocket Route Ownership

Status: `blocked`.

The observed `api-gateway` deployment has `API_GATEWAY_ROUTE_GROUPS=reports` and `ENABLE_GATEWAY_ALERTS_WS=false`. No `web` deployment or public ingress exists in the QA namespace.

Therefore `/ws/alerts` ownership is not proven in this non-production target.

## Notification Provider Readiness

Status: `blocked`.

The observed `alerts-service` metadata did not include approved notification provider readiness env names such as `ALERTS_TWILIO_ENABLED` or `ALERTS_EMAIL_ENABLED`.

Secret values were not read, printed, or changed.

## Private Media Signing

Status: `blocked`.

The observed `alerts-service` metadata did not include private alert media signing env names such as `GCS_ALERTS_BUCKET`, `GCS_PROJECT_ID`, `GOOGLE_CLOUD_PROJECT`, `GOOGLE_APPLICATION_CREDENTIALS`, or `GOOGLE_APPLICATION_CREDENTIALS_FILE`.

No media object was read and no signing request was executed.

## Watchlist Side Effect Readiness

Status: `blocked`.

No `watchlist-service` deployment or service exists in the observed QA namespace, and the observed `alerts-service` metadata did not include `WATCHLIST_SERVICE_HOST` or `WATCHLIST_SERVICE_PORT`.

Tenant-scoped watchlist lookup and side-effect forwarding remain unproven for this target.

## Tenant-Negative Execution

Status: `blocked`.

The QA namespace has no `web` deployment, and tenant A/B storage state enablement variables were unset. The alerts tenant-negative Playwright spec remains skipped unless operator-provided non-mutating tenant A/B auth exists.

## Hook Remediation

The local Phase 10B source tightens the Phase 10A metadata-only health hooks:

- notification readiness requires complete Twilio or email metadata before reporting `pass`
- private media readiness requires bucket, project, and credential-file metadata before reporting `pass`
- watchlist side-effect readiness requires internal-token metadata plus host and port before reporting `pass`
- secret-looking values remain excluded from health output and architecture evidence

## Validation

Required validation commands:

- `node --test tools/architecture/check-phase-10b-alerts-live-validation-result.test.mjs`
- `node tools/architecture/check-phase-10b-alerts-live-validation-result.mjs`
- `pnpm --filter @veyviz/alerts run build`
- `pnpm --filter @veyviz/alerts run test -- alerts-health.controller.spec.ts --runInBand`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`

## Residual Risks

- QA is running an older alerts image than the Phase 10A readiness hook source.
- No non-production web, watchlist, alerts Redis fanout, notification provider, private-media signing, or tenant A/B authenticated target was available.
- Redis fanout, websocket ownership, notification provider readiness, private media signing, watchlist side effects, and tenant-negative proof remain blocked.
