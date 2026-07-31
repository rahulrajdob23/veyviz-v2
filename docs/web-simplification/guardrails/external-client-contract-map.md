# External service-client contract map (guardrail)

Date: 2026-07-29. What a registered external client (vendor AI runtime, forensics
processor, analytics publisher) can send to or receive from the product, and which pods
carry each contract.

## Registration & identity

Owner: **device-identity** (Postgres). api-gateway is a thin RPC proxy
(`services/api-gateway/src/api/service-clients/service-clients.controller.ts`).

- Admin creates registration (`POST /api/service-clients`), issues a one-time bootstrap
  token; client exchanges token+CSR for a cert on the **public** `bootstrap-cert` path;
  self-rotation via mTLS. Cert SAN URI `urn:veyviz:service-client:<tenant>:<clientId>`
  is the identity (`service-client-mtls-identity.ts:200`).
- Purposes enum (`service-client.dto.ts:83-93`): alerts_ingest, recordings_ingest,
  lpr_recognitions_ingest, watchlist_sync, topology_sync, calibration_readiness,
  ai_rule_measurements_ingest, forensics_callbacks, self_cert_rotation.
- **device-identity is on the hot path of every mTLS request** (cert status + runtime
  permission fetch, `oidc.guard.ts:222-268`).

## Sync domains

| Domain    | Producer/storage                                                                                                                   | Client gets it via                                                                                                                          | Cursor recovery                                 |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| topology  | durable Mongo outbox `topology_sync_events`, per-tenant monotonic `seq` written in-txn (`topology-sync-outbox.service.ts:157-210`) | pull `GET /api/topology/snapshot` + `/changes?after=`; push: dispatcher pulls the outbox from its owner via the `topology.sync.changes` RPC | never expires                                   |
| watchlist | transient Redis stream `tenant:{t}:watchlist:change:stream`, `MAXLEN ~20000` (`watchlist.store.ts:89-95`)                          | pull `GET /api/watchlist/snapshot` + `/changes?after=`; push via dispatcher                                                                 | pull: 410 Gone → re-snapshot; push: dead-letter |
| forensics | Postgres subscription row only (processor URL)                                                                                     | not stream delivery — see below                                                                                                             | n/a                                             |

Per-domain config: `enabled, webhookUrl` (forensics: `processorEndpointUrl`),
`signingSecret(Ref)`, `subscribedEvents[]`, `replayWindowSeconds`. Webhook URLs must be
HTTPS, credential-free, inside env allowlist — enforced at save
(`integration-subscriptions.service.ts:186-271`) and again at delivery (`lib.mjs:103-137`).
Delivery signing: HMAC-SHA256 over `eventId.timestamp.body` → `X-Veyviz-Signature` +
event/cursor/tenant headers. Retry ladder `[0,1s,5s,30s,5m,30m,6h]`, 20 attempts / 24 h,
then dead-letter.

### DEFECT (E1): subscription split-brain — push path dead in production

Write path persists to **Postgres** `device_identity_integration_subscriptions`
(`integration-subscription.store.ts:14-49`). The dispatcher polls **Mongo**
`integration_subscriptions` (`main.mjs:80`), which nothing writes — it exists only as a
migration _source_ (`device-identity-migration.ts:294-295`). Admin-configured sync
webhooks therefore save successfully and never deliver. Also: per-client signing secrets
are ignored for watchlist/topology (forced to platform `env:DISPATCHER_SIGNING_SECRET`,
`integration-subscriptions.service.ts:18,141-148`), `ForensicsProcessorEventSchema`
events have no producer/consumer, and the dispatcher configmap's
`INTEGRATION_SUBSCRIPTIONS_COLLECTION` / `TOPOLOGY_SYNC_EVENTS_COLLECTION` env vars are
never read. Fix design: Track E, defect E1.

**Second split-brain, same shape (topology push).** The dispatcher also read
`topology_sync_events` from its own database `veyviz_prod_integrations`, while
topology-service writes that outbox into `veyviz_prod_topology` and cross-database access is
denied — so topology push was dead for the same reason even once config reached the
dispatcher. Fixed shape (E1b): config comes from device-identity over
`integration.subscriptions.list-enabled` (cached one TTL, last-good kept on failure), topology
events are pulled from their owner over `topology.sync.changes`, and delivery progress/failure
state lives in the dispatcher-owned `integration_delivery_state` collection, written back to
the config owner over `integration.subscriptions.report-delivery-state` so the admin screen can
show applied state instead of assuming it. Delivery still does not run in production until the
E1c deployment surface and its gated provisioning land.

## Forensics flow (direction matters)

1. User starts a search → forensics outbox → `ForensicsDispatchWorker` **calls out** to
   the tenant's processor URL (from the forensics subscription via
   `integration.subscription.active` RPC) with a `callbackUrl` in the body.
2. Processor **calls back in** on `POST /api/forensics/webhook` **or**
   `/api/forensics/callbacks/search-results` — identical inbound handlers requiring a
   client principal + `forensics.callbacks.write`. `/webhook` is a misnamed inbound alias.
3. Timeout `FORENSICS_TASK_TIMEOUT_MS` (default 15 m) → `timed_out`.

## Inbound ingest (mTLS edge, `.../ingest-api`)

`POST /api/media/alerts` (+ `/upload-url`), `/api/media/recordings` (+ `/upload-url`),
`/api/lpr/recognitions`, `/api/topology/ai-rule-measurements`,
`/api/topology/calibration-readiness`. Snapshot upload is two-step signed-PUT; tenant
prefix derives from the cert, not the body.

## Redis publisher lane (separate contract, not mTLS/webhooks)

redis-publisher-lifecycle issues credentials → external publisher writes to
redis-publisher-gateway on the tailnet (16379) → redis-publisher-bridge validates
allow-listed streams (`img:stream`, `analytics:perimeter/footfall/lnpr/stream`) and
forwards to internal Redis → analytics-service / lpr-service consume.

## Load-bearing pods per contract

| Contract                   | Pods                                                                          |
| -------------------------- | ----------------------------------------------------------------------------- |
| cert bootstrap/rotate      | ingress → api-gateway → device-identity (+ Cloud SQL)                         |
| every mTLS call            | api-gateway + device-identity                                                 |
| alert/recording/LPR ingest | api-gateway-alerts / core + owner service + storage                           |
| topology sync pull         | api-gateway-core + topology + Mongo                                           |
| watchlist sync pull        | api-gateway-core + watchlist + Mongo + **Redis** (loss ⇒ clients re-snapshot) |
| sync webhook push          | integration-dispatcher (+ E1 repair)                                          |
| forensics                  | api-gateway + forensics (+ facade) + device-identity + external processor     |
| vendor Redis publishing    | redis-publisher-{lifecycle,gateway,bridge}                                    |
