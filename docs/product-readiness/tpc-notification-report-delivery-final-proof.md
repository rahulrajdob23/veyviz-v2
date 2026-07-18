# TPC Notification And Report Delivery Final Proof

## Scope

This Wave 1 lane verifies the recovered notification/report delivery work from `codex/product-readiness-integration` on branch `codex/tpc-notification-report-delivery-final`.

The lane covers source and focused test proof only. It does not claim live provider delivery, production index application, or deployed runtime acceptance.

## What Is Proven

- Alert delivery jobs and attempts are durable and tenant-scoped.
- Report delivery uses the same durable job/attempt model.
- Delivery records store masked recipients and recipient hashes instead of raw addresses or phone numbers in proof APIs.
- Successful sends can persist provider message IDs, `acceptedAt`, `lastProviderStatus`, and 180-day `expiresAt` retention.
- Retryable failures persist `failureReason`, `retryAfter`, `lastAttemptAt`, and provider-safe status such as `timeout`.
- Terminal records prune heavy payloads into `payloadSummary`.
- Alerts and reports both define Mongo TTL indexes on `expiresAt`.
- Alert and report delivery proof routes are exposed through API Gateway with tenant-scoped controller tests.

## Files Owned

- `services/alerts/src/services/delivery-outbox.service.spec.ts`
- `docs/product-readiness/tpc-notification-report-delivery-final-proof.md`
- `artifacts/product-readiness/tpc-notification-report-delivery-final-proof.json`

The implementation files were recovered earlier in `codex/tpc-recover-product-readiness-fixes`; this lane adds focused proof hardening for the final TPC track.

## Focused Tests Run

- `npx --yes pnpm@9.12.3 --filter @veyviz/shared build` - PASS
- `npx --yes pnpm@9.12.3 --filter @veyviz/contracts build` - PASS
- `npx --yes pnpm@9.12.3 --filter @veyviz/internal-rpc build` - PASS
- `npx --yes pnpm@9.12.3 --filter @veyviz/alerts test -- src/services/delivery-outbox.service.spec.ts src/notification.service.spec.ts src/domains/alerts/alerts.service.spec.ts src/observability/notification-observability.spec.ts --runInBand` - PASS, 30 tests
- `npx --yes pnpm@9.12.3 --filter @veyviz/reports test -- src/services/delivery-outbox.service.spec.ts src/services/reports.service.spec.ts src/domains/reports/reports.service.spec.ts src/services/report-email-renderer.spec.ts src/observability/report-delivery-observability.spec.ts --runInBand` - PASS, 38 tests
- `npx --yes pnpm@9.12.3 --filter @veyviz/api-gateway test -- src/api/alerts/alerts.controller.spec.ts src/api/reports/reports.controller.spec.ts --runInBand` - PASS, 11 tests

## Deployment Impact

The production runtime still needs the final integrated branch to be built and deployed through the approved Cloud Build/Terraform/Helm path. No Terraform apply, Helm upgrade/install, Cloud Build submit, or live provider send was run in this lane.

## Remaining Blockers

- `TPC_DELIVERY_NOT_DEPLOYED`: The final integrated branch has not yet been deployed from this lane.
- `TPC_DELIVERY_INDEX_APPLY_PENDING`: Delivery indexes are present in schema and migration source, but live index application is not proven in this lane.
- `TPC_DELIVERY_LIVE_PROVIDER_IDS_MISSING`: Live alert email, AiSensy/WhatsApp, report SMTP preflight, and report email provider IDs are still provider-canary/deployment lane work.
- `TPC_DELIVERY_UI_LIVE_PROOF_PENDING`: Browser delivery proof is covered by existing Playwright specs, but local web-server startup was already blocked in the media lane; deployed/wide validation must run it later.

## Rollback Impact

This lane changes tests and proof artifacts only. Runtime rollback is governed by the recovered implementation branch and the final deployment lane.
