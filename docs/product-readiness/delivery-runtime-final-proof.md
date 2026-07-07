# Delivery Runtime Final Proof

## Scope

This proof covers the source-side delivery runtime cutover pack for durable
alert notifications, durable report email delivery, report PDF artifact handoff,
and the shared alerts/reports delivery contract.

Approved environment constraint honored: this branch did not use
`surveillance-demo-490508`, did not deploy, did not mutate live runtime state,
did not apply Kubernetes changes, did not run Docker builds, and did not edit or
print secrets.

## Owned Files

- `libs/shared/src/domain/delivery-outbox.ts`
- `services/alerts/src/models/delivery-attempt.model.ts`
- `services/alerts/src/services/delivery-outbox.service.ts`
- `services/alerts/src/services/delivery-outbox.service.spec.ts`
- `services/reports/src/models/delivery-attempt.model.ts`
- `services/reports/src/services/delivery-outbox.service.ts`
- `services/reports/src/services/reports.service.ts`
- `services/reports/src/services/reports.service.spec.ts`
- `docs/product-readiness/delivery-runtime-final-proof.md`
- `artifacts/provider-canaries/delivery-runtime-source-proof.json`
- `artifacts/provider-canaries/delivery-runtime-live-proof-template.json`
- `artifacts/provider-canaries/delivery-runtime.BLOCKED.json`

## Implemented Source Behavior

- Alerts create durable delivery jobs and attempts for SMTP email and Twilio
  WhatsApp sends when tenant scope is present.
- Reports create durable delivery jobs and attempts for SMTP email sends.
- Alerts and reports use the shared delivery status/channel/provider contract in
  `@veyviz/shared`.
- Delivery attempts now persist `tenantId`, `sourceDomain`, `sourceId`,
  `recipientHash`, `recipientMasked`, `channel`, `provider`,
  `providerMessageId`, `status`, `retryAfter`, `failureReason`,
  `attemptCount`, `idempotencyKey`, `createdAt`, and `updatedAt`.
- Supported statuses are `queued`, `sending`, `sent`, `failed`,
  `retry_scheduled`, and `retry_dead`.
- SMTP and Twilio WhatsApp adapters return provider message identifiers into
  durable job/attempt state.
- Report delivery payloads include the generated PDF artifact metadata so the
  stored artifact can be correlated with the delivery job.
- Duplicate tenant/source/channel/recipient idempotency keys return the existing
  delivery job and do not resend.
- Tenant-scoped `listForTenant`, `retryForTenant`, and `resendForTenant` paths
  exist for status visibility and operator resend/retry.
- Provider failures are persisted with status, retry scheduling, and
  failureReason instead of being logged only.

## Validation

Focused tests run with direct Jest invocation because pnpm `.bin` shims were
not usable in this worktree:

- `node <jest.js> --runTestsByPath services/alerts/src/services/delivery-outbox.service.spec.ts --runInBand`
  - Result: passed, 8/8.
- `node <jest.js> --runTestsByPath services/reports/src/services/reports.service.spec.ts --runInBand`
  - Result: passed, 19/19.

Compile checks:

- `node <tsc> -p libs/shared/tsconfig.build.json`
  - Result: passed.
- `node <tsc> -p libs/contracts/tsconfig.build.json`
  - Result: passed.
- `node <tsc> -p libs/data-authority/tsconfig.build.json`
  - Result: passed.
- `node <tsc> -p services/alerts/tsconfig.build.json --noEmit`
  - Result: passed.
- `node <tsc> -p services/reports/tsconfig.build.json --noEmit`
  - Result: passed.

Verification caveat: `pnpm install --offline` restored local workspace links but
exited nonzero because pnpm build-script approval is required for native
packages. No dependency metadata was kept in the source diff.

## Migration And Rollback

Source migration/index plan exists at
`tools/migrations/20260704-notification-report-delivery-outbox-indexes.mjs`.
It was not applied.

Dry-run:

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

## Deployment And Proof Status

Deployment status: not deployed.

Live proof status: blocked until an operator authorizes real SMTP/Twilio canary
sends and approved production migration execution in `vevyiz-tenants`.

Runtime mutation performed: none.
