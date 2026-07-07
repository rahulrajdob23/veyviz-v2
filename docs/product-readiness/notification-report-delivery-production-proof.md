# Notification And Report Delivery Production Proof

## Scope

This branch implements source-side durable delivery hardening for alert
notifications and report emails. No live provider send, live DB mutation,
Terraform mutation, Helm mutation, or production deployment was performed.

## Implemented

- Shared delivery contract in `@veyviz/shared` for statuses
  `queued`, `sending`, `sent`, `failed`, `retry_scheduled`, and `retry_dead`.
- Delivery jobs and attempts with `tenantId`, `sourceDomain`, `sourceId`,
  `recipientHash`, `recipientMasked`, `channel`, `provider`,
  `providerMessageId`, `status`, `retryAfter`, `failureReason`,
  `attemptCount`, idempotency key, and timestamps.
- SMTP and Twilio WhatsApp provider adapter abstraction.
- Alert notification path creates a delivery job and attempt per email or
  WhatsApp recipient when tenant scope is present.
- Report email path turns the generated PDF buffer into an attachment payload,
  then creates a delivery job and attempt per recipient.
- Tenant-scoped idempotency prevents duplicate provider sends for the same
  tenant/source/channel/recipient.
- Provider failures are persisted with visible status and failure reason.

## Migration And Rollback Plan

Migration/index required: yes.

Dry-run plan:

```bash
node tools/migrations/20260704-notification-report-delivery-outbox-indexes.mjs
```

Apply later only with operator approval:

```bash
node tools/migrations/20260704-notification-report-delivery-outbox-indexes.mjs --apply
```

Rollback:

```bash
node tools/migrations/20260704-notification-report-delivery-outbox-indexes.mjs --rollback --apply
```

The migration creates indexes on `notification_delivery_jobs` and
`notification_delivery_attempts`, including tenant-scoped idempotency uniqueness
and tenant/source/status lookups. It was not applied by this branch.

## Deployment Impact

Affected services after deployment: `alerts-service` and `reports-service`.
No `.env.vm`, DNS, Secret Manager, Terraform, live database, SMTP, or Twilio
state was changed.

## Live Proof Status

Source proof exists in
`artifacts/provider-canaries/notification-report-delivery-source-proof.json`.
Live provider proof remains blocked until an operator explicitly approves
non-test SMTP/Twilio sends and supplies the external canary evidence.
