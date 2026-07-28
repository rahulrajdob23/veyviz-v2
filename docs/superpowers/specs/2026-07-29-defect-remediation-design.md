# Track E — discovered-defect remediation: design

Date: 2026-07-29. Every defect found during the cost/fit investigation, with its fix.
Product Owner direction: fix all of them in-program. Receipts live in
`docs/web-simplification/guardrails/*.md`.

## E1 — Integration-subscription split-brain (outbound sync webhooks dead)

Admin sync-webhook config saves to Postgres
(`device-identity/.../integration-subscription.store.ts:14-49`); the dispatcher polls
Mongo `integration_subscriptions`, which nothing writes (`main.mjs:80`;
`device-identity-migration.ts:294-295` is a migration _source_ only). Push delivery is
therefore dead in production while looking configured.

**Fix (respects data authority):** split config from delivery state.

- Config authority stays device-identity. New internal RPC
  `integration.subscriptions.list-enabled` returning enabled subscriptions per domain;
  dispatcher calls it on a short-TTL cache (~30 s) instead of reading Mongo config.
  (`integration.subscription.active` already exists for forensics — same pattern.)
- Delivery progress (cursor, consecutive failures, dead-letter) moves to a
  dispatcher-owned Mongo collection `integration_delivery_state`, keyed by
  tenant/client/domain. `markSuccess`/`markFailure` write there; config is never mutated
  by the dispatcher.
- Contract change ⇒ regenerate `contracts:catalog`, keep `contracts:check` at green.
- Admin visibility: subscription read API joins delivery state (lastDeliveredAt,
  lastError, deadLetteredAt) so the UI can show whether a webhook is actually flowing.
- Cleanup in the same lane: honor per-client `signingSecretRef` for watchlist/topology or
  reject it at save with a clear message (today it silently falls back to the platform
  secret, `integration-subscriptions.service.ts:18,141-148`); delete the unread
  `INTEGRATION_SUBSCRIPTIONS_COLLECTION`/`TOPOLOGY_SYNC_EVENTS_COLLECTION` configmap env
  vars; remove the producer-less `ForensicsProcessorEventSchema` config surface or wire
  it — decide by whether the forensics processor contract needs those events (default:
  remove).
- Proof: end-to-end test — save a subscription via the API, emit a watchlist change,
  assert signed delivery + cursor advance + dead-letter on a failing endpoint.

## E2 — Silent WhatsApp failure (watchlist policy projection)

Watchlist recipient/policy edits reach the sender only through watchlist-service's 5-s
projection into `alert_types` (`watchlist-alert-policy.service.ts:62-96`). If the
projector is down or stalled, edits save and look applied while alerts route to the stale
list. No error surfaces.

**Fix (reuse the AI-HD toggle pattern — desired vs applied):**

- `PUT /api/watchlist/alert-policy` response and `GET` include `projectionStatus`
  (`pending | applied | failed`, with `appliedRevision` vs `revision`).
- Watchlist workspace UI shows the same Applying…/Applied/Error badge the AI HD toggle
  uses; a policy stuck `pending` > 60 s renders Error.
- watchlist-service health endpoint reports oldest pending projection age; alert rule on
  it (lands with the monitoring that survives GMP narrowing — SYSTEM_COMPONENTS stays,
  so this is a service-exposed health signal, not a billed metric).
- Test: kill the alerts RPC in a spec, edit a policy, assert the API/UI reports
  non-applied instead of lying.

## E3 — `notification_routing` decoy (Settings recipients that never receive)

Settings → NotificationSettings writes `notification_routing`; the only consumer is
`resolveRecipientLabels` (`notification.service.ts:275-292`) — display labels, never send
targets. An admin adding a WhatsApp number there believes they enabled alerting.

**Decision needed (Product Owner), two honest options:**

- **Recommended:** make it real — `NotificationService.notify` merges
  `notification_routing` recipients as tenant-global defaults, applied when the resolved
  policy chain (`app.service.ts:588-591`) yields no recipients for a channel. Additive,
  matches what the UI already implies.
- Alternative: relabel the UI section to "display labels" and drop recipient semantics.

Either way the current state — a config surface that silently does nothing — ends.

## E4 — operations-ledger dead notification model

`void this.notificationAttemptModel;` (`operations-ledger-domain.service.ts:1894`).
Delete the model and its collection wiring. Pure removal; no consumer exists.

## E5 — ClamAV cross-pack gate hazard

ClamAV is gated by the `reports` service pack while **watchlist uploads also require it**
(`CLAMAV_REQUIRED=true` in both). Disabling reports for a cell would fail-close watchlist
face enrolment. Fix: gate ClamAV on `reports OR watchlist` in the chart (and the
render-helm-runtime-bundle builder), with a chart test asserting it.

## E6 — TURN and machine-ingress single points of failure

- coturn `replicas: 1` carries 100% of live media. Fix: 2 replicas + PDB behind the
  existing LoadBalancer (`--use-auth-secret` holds no cross-allocation state; confirm
  in-flight allocation behavior first). Also lift the `__DEV__` guard on candidate-type
  logging (`mobileWhepSessionRuntime.ts:262-263`) so relay usage is finally measurable.
- machine-ingress-tcp-gateway `replicas: 1` is the only camera ingress. Same treatment:
  2 replicas + PDB. On a single-node cluster this protects against pod death, not node
  death — stated, not hidden.

## E7 — MongoDB backup is ~5 KB (durability hole)

Covered as Track C0 (hard prerequisite for the rebuild): fix the mongodump scope, prove a
restore by document counts in a scratch instance, add a backup-size alert.

## E8 — Notification provider go-live (enterprise release requirement)

All providers ship no-send (Twilio disabled, AiSensy dry-run, SMTP disabled, Expo
no-send, provider callbacks disabled). Enterprise release requires real delivery:

- Product Owner supplies provider credentials (Twilio or AiSensy, SMTP, Expo/FCM).
- Enable `ALERTS|REPORTS_DELIVERY_CALLBACK_V1_ENABLED` **with** the providers — enabling
  sends without callbacks freezes every job at `submitted`, never `delivered`/`read`.
- Verify the full truth chain on a live alert: queued → sending → submitted → delivered
  (callback) with the customer-facing state correct in UI.
- Gated behind its own release train (train 6); secrets go through Secret Manager, never
  the repo.

## E9 — Small verifications and doc lies

- Verify whether alert-media uploads are ClamAV-scanned (only reports/watchlist scanning
  was confirmed). If unscanned, present the risk decision — external AI is mTLS-scoped
  but still an upload path.
- `services/legal/README.md` claims the service receives no runtime traffic; the gateway
  calls it on every consent gate. Correct the README.
- `/api/forensics/webhook` is an inbound callback alias — note it in the vendor docs so
  nobody "fixes" it as an outbound webhook.

## Sequencing

E1, E2, E3 (if approved), E4, E5, E9 are source changes on release train 1 (no
downtime). E6 rides train 1's Helm changes. E7 is C0. E8 is train 6. Each fix lands with
its own test and its own revertable commit.
