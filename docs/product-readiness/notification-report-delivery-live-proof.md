# Notification And Report Delivery TPC Proof

## Scope

This TPC delivery closeout lane recovers the durable delivery runtime work from `codex/fpc-delivery-runtime` into `codex/tpc-delivery-closeout`.

## Result

Recovered source proves:

- Alert notifications enqueue durable delivery jobs and attempts.
- Report delivery uses the durable delivery outbox path.
- Successful provider sends can store provider message ids.
- Failed sends are represented as delivery state rather than only logs.
- Delivery records are tenant-scoped and can be listed/retried/resend through service logic.
- Delivery proof templates and blocked live-proof artifacts are present.

This lane does not claim live provider acceptance. The live canary and deployment lanes must still run alert email, AiSensy/WhatsApp, report SMTP preflight, and report email against the deployed TPC release.

## Validation

- `node node_modules/typescript/bin/tsc -p libs/shared/tsconfig.build.json`
- `pnpm --filter @veyviz/alerts test -- delivery-outbox.service notification.service --runInBand`
- `pnpm --filter @veyviz/reports test -- reports.service --runInBand -t delivery`
- `git diff --check HEAD~1..HEAD`

## Open Blockers

- `TPC_DELIVERY_NOT_DEPLOYED`: delivery runtime changes are source/test proven, but not deployed from `codex/tpc-final-integration`.
- `TPC_DELIVERY_LIVE_PROVIDER_IDS_MISSING`: live alert email, WhatsApp/AiSensy, report SMTP preflight, and report email provider ids were not captured in this lane.
