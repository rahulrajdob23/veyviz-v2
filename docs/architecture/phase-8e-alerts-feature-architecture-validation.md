# Phase 8E - Alerts Feature Architecture Validation

## Scope

Phase 8E mapped the alerts feature architecture from source only. No live mutation, DB mutation, synthetic alert ingest, production access, public ingress change, source mutation, or package change was performed.

Owned outputs:

- `artifacts/architecture/phase-8e-alerts-feature-architecture-validation.json`
- `docs/architecture/phase-8e-alerts-feature-architecture-validation.md`
- `tools/architecture/check-phase-8e-alerts-feature-architecture-validation.mjs`
- `tools/architecture/check-phase-8e-alerts-feature-architecture-validation.test.mjs`

## API Gateway Routes

Alert REST and media ingest routes are exposed by API Gateway controllers:

- `GET /api/alerts` via `AlertsController.list`, guarded by `alerts.alerts.read`.
- `GET /api/alerts/taxonomy` via `AlertsController.taxonomy`, guarded by `alerts.alerts.read`.
- `GET /api/alerts/stats` via `AlertsController.stats`, guarded by `alerts.stats.read`.
- `POST /api/alerts` via `AlertsController.create`, guarded by `alerts.alerts.write`.
- `GET /api/alert-types`, `POST /api/alert-types`, `POST /api/alert-types/load-defaults`, `PATCH /api/alert-types/:id`, and `DELETE /api/alert-types/:id` via `AlertTypesController`, guarded by `alerts.types.configure`.
- `POST /api/media/alerts` via `MediaController.ingestAlert`, guarded by `InternalOrServiceClientMediaIngestGuard`.
- `POST /api/ws/ticket` with `scope=alerts` via `WsTicketController`.
- `WS /ws/alerts` is mounted from API Gateway `main.ts` when websocket runtime flags and route groups permit it.

The web BFF routes `/web-api/alerts...` to the configured alerts upstream rather than the core upstream.

## Owning Service

The owning service is `alerts`.

API Gateway is the HTTP, auth, tenant, permission, and internal-RPC edge. It forwards alert commands to alerts-service over internal TCP with `INTERNAL_SERVICE_TOKEN`.

Alerts-service owns alert creation, taxonomy lookup, severity/category derivation, persistence, daily rollups, signed media URL resolution, notification dispatch, Redis realtime publication, and watchlist alert-match forwarding.

## Alert Creation

Creation paths:

- `POST /api/alerts` sends `{ cmd: 'alerts.create' }`.
- `POST /api/media/alerts` sends `{ cmd: 'alerts.ingest' }` after media-ingest authorization.
- Internal `alerts.notify` is accepted by alerts-service as an alert event handler path.

`AppService.create` normalizes camera, agent, site, zone, floor, type, watchlist person id, and payload fields. It verifies the camera is registered in the tenant, checks the camera/agent/site/zone/floor relationships, resolves alert taxonomy, derives severity from taxonomy thresholds or provided severity, persists the alert, updates `alerts_daily`, resolves signed snapshot and recording URLs, and then calls `handleAlert` for notification, realtime, and watchlist side effects.

## Taxonomy, Category, And Severity

Alert taxonomy is stored in `alert_types` through `AlertTypeEntity`. `AlertTypesService.resolve` selects enabled rows for the same tenant and alert key, then scores scope matches by camera, zone, floor, agent, and site specificity.

Category is taken from the resolved alert type. Severity is resolved from valid provided severity, watchlist policy override, taxonomy default severity, and numeric payload signals such as score, similarity, confidence, or occupancy percentage.

Taxonomy defaults can be loaded per tenant through `alert-types.load-defaults`, but production readiness should tighten governance because `AlertTypeEntity.tenantId` is optional at schema level even though service flows query by tenant.

## Snapshot And Media

Alerts can carry direct `snapshotUrl`, GCS snapshot bucket/object fields, alert recording URL, and alert recording bucket/object fields. Inline data-url snapshots can be uploaded to the configured GCS alerts bucket when storage is enabled.

List responses resolve signed snapshot and alert recording URLs through storage signing when bucket/object data is available. Media ingest sanitizes object keys before forwarding to `AppService.create`.

## Watchlist Relationship

Watchlist integration has two paths:

- During alert creation, alerts-service can resolve a watchlist person policy through `WatchlistEventsService.getPerson`, using tenantId and internal token.
- After alert handling, alerts-service forwards watchlist alert matches to watchlist-service through `{ cmd: 'watchlist.ingest_alert_match' }`.

Watchlist policies can suppress alerts, override alert type, override severity, provide alert tags, set notifications, and enforce policy scope and schedule.

## Recording Relationship

Recording relationship is metadata-based. `POST /api/media/alerts` accepts optional `alertRecording` media object data and forwards it to alerts-service, where the alert document stores `alertRecordingUrl`, `alertRecordingBucket`, and `alertRecordingObjectKey`. List and realtime payloads expose resolved alert recording URLs when available.

The media controller also owns `POST /api/media/recordings`, but alert recording storage ownership remains alerts-service for alert-attached clips.

## Dashboard Widgets

Dashboard and analytics surfaces consume alert stats and realtime alert events:

- `/api/alerts/stats` returns total, by-floor, by-category, time window, and severity filters.
- Realtime alert envelopes are broadcast to websocket clients with `alerts` and `dashboard` ticket scopes.
- The web alert hook reads `/api/alerts`, `/api/alerts/taxonomy`, and `/api/alerts/stats`; dashboard and analytics pages also subscribe to `/ws/alerts`.

## Notifications

`NotificationService.notify` runs after alert event parsing. It formats localized alert text and attempts WhatsApp and email dispatch using configured recipients. Notification failures are logged and do not fail alert creation.

This is acceptable for read-only architecture mapping, but production readiness needs explicit provider/runtime evidence because notification dispatch is best-effort.

## Realtime Fanout

Alerts-service publishes Redis envelopes to `ALERTS_EVENT_CHANNEL` or `alerts:realtime`. API Gateway `RealtimeWsService` subscribes to that channel and broadcasts alert payloads to websocket clients whose tenant and ticket scope match.

Browser clients call `/api/ws/ticket` through the web BFF, then connect to `/ws/alerts` with a short-lived ticket subprotocol. Query-token websocket auth is rejected, bearer websocket auth is disabled, tickets are scoped, and ticket JTIs are consumed once.

Architecture blocker: the websocket server is mounted only when `ENABLE_GATEWAY_ALERTS_WS=true` and route groups include `core` or are unset. Alert REST controllers live in the `alerts` route bundle. If production splits `api-gateway-core` and `api-gateway-alerts`, `/ws/alerts` ownership/routing must be explicitly decided and validated.

## Tenant Isolation

Observed tenant checks:

- Gateway routes read tenantId from the `Tenant` decorator.
- Gateway alert list and stats resolve scoped camera permissions before forwarding to alerts-service.
- Gateway internal RPC payloads carry tenantId and internal token.
- Alerts-service domain handlers require internal token and tenantId.
- Alert create, list, stats, dedupe lookup, daily rollup, camera lookup, agent lookup, zone lookup, and taxonomy lookup include tenantId.
- Realtime Redis envelopes include tenantId and websocket broadcast filters by tenantId and ticket scope.
- Websocket tickets bind tenantId, subject, roles, session identifiers, scope, expiry, and one-time JTI consumption.
- Watchlist lookups and watchlist match ingest forwarding include tenantId.

Tenant isolation is architecturally present, but production readiness still requires an end-to-end negative proof that spans ingest, storage, REST reads, stats, realtime, dashboard, and watchlist side effects.

## DB Ownership

Alerts-service owns:

- `alerts`
- `alert_types`
- `alerts_daily`

Alerts-service also reads topology-derived support models in its own domain imports:

- `cameras`
- `agents`
- `zones`

The feature depends on MongoDB through Mongoose models and Redis for realtime fanout. Redis is not durable alert authority.

## E2E Coverage

Coverage is `partial`.

Existing tests cover many contracts: gateway permissions, BFF routing, alert taxonomy, alert tags, watchlist policy UI, tenant product checks, media ingest mapping, alert idempotency, taxonomy defaults, stats grouping, websocket ticketing, and realtime service behavior.

Missing is one non-production end-to-end validation that proves a service-client media alert ingest flows through API Gateway to alerts-service persistence, signed snapshot or recording URLs, watchlist match forwarding, notification dispatch, Redis fanout, dashboard widgets, and browser websocket receipt with tenant-negative assertions.

## Runtime Status

Runtime status is `blocked` for production readiness, not because the source map is absent, but because runtime proof is incomplete and websocket ownership is unresolved across route-group deployments.

Required runtime evidence:

- Redis configured for alerts-service publication and gateway subscription.
- `WS_TICKET_SECRET` configured.
- `INTERNAL_SERVICE_TOKEN` configured across gateway, alerts-service, and watchlist-service.
- GCS alert media signing configured if private snapshot/recording media is expected.
- Notification provider configuration verified.
- `/ws/alerts` routed to the gateway instance that actually mounts the websocket server.

## Architecture Risks

- Realtime websocket ownership is split from the alerts HTTP gateway.
- REST persistence can succeed while realtime fanout is disabled by missing Redis.
- No single checked proof spans ingest, DB, media, watchlist, notifications, Redis, dashboard, and browser websocket receipt.
- Notification dispatch is best-effort and needs separate provider proof.
- Alert taxonomy tenant ownership is implied by service queries but optional in the schema.
- Some secondary alert indexes are not tenant-prefixed, creating a future scale/governance risk.

## Required Remediation

- Decide and document `/ws/alerts` deployment ownership, then enforce it with a deployment/config validator.
- Add the missing non-production end-to-end proof for alert ingest through user-facing and service-client paths.
- Add runtime evidence for Redis, websocket tickets, internal tokens, GCS signing, notification providers, and watchlist connectivity.
- Tighten tenant-scoped taxonomy governance.
- Review Mongo indexes for tenant-prefixed alert history query patterns.

## Production Readiness

`productionReady=false`.

Phase 8E validates the alerts architecture map only. It does not approve production promotion, public ingress, synthetic ingest, DB mutation, live runtime mutation, alert source mutation, gateway source mutation, or package changes.
