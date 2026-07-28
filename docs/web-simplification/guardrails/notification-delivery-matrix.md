# Notification & alerting delivery matrix (guardrail)

Date: 2026-07-29. Every claim carries a file receipt; re-verify before relying on exact
line numbers.

Canonical enums: `libs/shared/src/domain/delivery-outbox.ts:42` `DELIVERY_CHANNELS =
['email','whatsapp','push']`; `:46` `DELIVERY_PROVIDERS = ['smtp','twilio','aisensy','expo']`.

## Channels: config surface → store → deliverer

| Channel                            | Admin configures at                                                                                                                    | Stored in                                                                                                                                          | Delivered by                                                                                            |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| WhatsApp (alerts)                  | Settings → `AlertTypesManager` (`apps/web/app/[locale]/settings/page.tsx:1011`) → `PATCH /api/alert-types/:id`                         | `alert_types.notifications` (`veyviz_prod_alerts`, `services/alerts/src/models/alert-type.model.ts:67-72`)                                         | alerts-service `NotificationService.sendWhatsapp` (`notification.service.ts:384`) → its delivery outbox |
| WhatsApp/email (watchlist)         | Watchlist workspace policy editor (`apps/web/components/watchlist/watchlist-workspace.tsx:1361`) → `PUT /api/watchlist/alert-policy`   | `watchlist_policies` (`veyviz_prod_watchlist`); legacy `watchlist_subscribers` phone numbers merged on read/write (`watchlist.store.ts:1427-1450`) | **only via the watchlist→alerts projection loop** (below), then alerts-service                          |
| Email (alerts)                     | same alert-types surface (`notifications.email`)                                                                                       | `alert_types`                                                                                                                                      | alerts-service `sendEmail` (`notification.service.ts:489`), SMTP adapter `:814`                         |
| Email (reports)                    | `GET/PUT /api/reports/recipients` (`reports.controller.ts:342,374`)                                                                    | `report_settings` (`veyviz_prod_reports`)                                                                                                          | reports-service (`reports.service.ts:2032-2066`) → its own outbox                                       |
| Push (Expo)                        | none (device self-registers `POST /api/mobile/v1/devices`; per-user opt-out)                                                           | `mobile_push_devices`, `mobile_preferences`                                                                                                        | mobile-experience `mobile-push-delivery.service.ts:113` → exp.host                                      |
| In-app inbox (mobile)              | none (derived from alert/report facts)                                                                                                 | `mobile_notifications`                                                                                                                             | mobile-experience inbox service, fed by `alert-fact-consumer.service.ts:78`                             |
| Sync webhooks (topology/watchlist) | service-client sync config (`PUT /api/service-clients/:id/{watchlist-sync,topology-sync}` / `PUT /api/integrations/:clientId/:domain`) | **Postgres** `device_identity_integration_subscriptions`                                                                                           | integration-dispatcher — **broken today, see split-brain defect**                                       |
| Realtime websocket                 | none                                                                                                                                   | —                                                                                                                                                  | `alerts:realtime` Redis pub/sub                                                                         |

## The projection loop ("silent WhatsApp failure" risk)

Watchlist recipient/policy edits do NOT reach the sender directly. `watchlist-service`
polls `watchlist_policies` every 5 s (`watchlist-alert-policy.service.ts:62-79`) and
projects each pending row into alerts via RPC `alert-types.upsert-owned-policy`
(`:90-96`); alerts stores it with `policyOwner:'watchlist'` + monotonic `policyRevision`
(`alert-types.service.ts:124-194`) and then rejects direct edits (`:298-305`).

**Failure mode:** watchlist-service down or projection stalled → policy edits persist and
look saved, but alerts keep routing to the _stale_ recipient list. No error surfaces
anywhere. Fix is Track E, defect E2.

Notification resolution order at alert-create (`services/alerts/src/app.service.ts:588-591`):
`watchlistPolicy?.notifications ?? globalWatchlistPolicy?.notifications ?? alertType.notifications`,
plus per-person `watchlist_people.alertPolicy.notifications` (`app.service.ts:811-867`).
`notifyOnSeverities` gates sends (`notification.service.ts:331-337`).

## Known decoys (do not "fix" by accident, fix deliberately — Track E)

- **`notification_routing` is display-only.** Settings → `NotificationSettings` writes
  `notification_routing` via `GET/PUT /api/alerts/notification-routing`, but the only
  consumer is `resolveRecipientLabels` (`notification.service.ts:275-292`) — labels for
  UI, never a send target. An admin adding recipients there gets nothing delivered. E3.
- **operations-ledger notification model is dead code**: model injected then discarded
  (`operations-ledger-domain.service.ts:1894` `void this.notificationAttemptModel;`). E4.
- `ALERTS_NOTIFICATION_NO_SEND_ENABLED` / `..._PROVIDER_MODE` are health-reporting only
  (`alerts-health.controller.ts:307-313`) — they do not gate sends.

## Outbox pipeline

Three **separate** `notification_delivery_jobs` collections in three DBs (alerts, reports,
mobile-experience — one per owner service). Claim = `findOneAndUpdate` with lease token
(`alerts/.../delivery-outbox.service.ts:496-525`); stale-lease recovery `:775-839`.
Truth states: `status` (queued…retry_dead), `providerAcceptanceState`, `deliveryState`
(test_mode…read), customer-facing via `toCustomerDeliveryState`
(`libs/shared/src/domain/delivery-outbox.ts:50-100`). `delivered`/`read` are reachable
**only** through the HMAC-verified provider callback
`POST /api/alerts|reports/provider-delivery-callbacks/v1`.

## Providers — all safe-default no-send today

| Provider           | Gate                                                 | Shipped default                            |
| ------------------ | ---------------------------------------------------- | ------------------------------------------ |
| Twilio WhatsApp    | `ALERTS_TWILIO_ENABLED` / `ALERTS_WHATSAPP_PROVIDER` | disabled                                   |
| AiSensy WhatsApp   | `AISENSY_DRY_RUN`                                    | dry-run true (`deliveryState:'test_mode'`) |
| SMTP (alerts)      | `ALERTS_EMAIL_ENABLED`                               | false, host `disabled.smtp.local`          |
| SMTP (reports)     | `SMTP_HOST/...`                                      | `report-email-enabled: 'false'`            |
| Expo push          | `MOBILE_PUSH_ENABLED` + provider mode                | `no-send`                                  |
| Provider callbacks | `ALERTS\|REPORTS_DELIVERY_CALLBACK_V1_ENABLED`       | false                                      |

Enterprise go-live of real delivery = Track E, item E8 (credentials + callback enable +
verified `delivered`/`read` transitions). Enabling providers without enabling callbacks
freezes every job at `submitted`.

## Load-bearing pods for configurable delivery

alerts-service (sender + outbox), watchlist-service (projection), reports-service,
mobile-experience-service (push + inbox + sole facts consumer), api-gateway-alerts
(taxonomy/routing edits AND provider callback endpoint), api-gateway-core (watchlist/
reports route groups), web (all config UIs), integration-dispatcher (sync webhooks).
