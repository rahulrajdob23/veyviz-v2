# Watchlist Vendor Contract UAT Proof

## Scope

This proof covers the TPC live-UAT lane slice for watchlist match binding and vendor contract clarity. It ports the in-thread fixes into `codex/tpc-live-uat-closeout` so they can be merged into `codex/tpc-final-integration` instead of remaining as untracked working-tree changes.

## Result

Source, unit, and mocked browser proof passed for:

- `watchlist_match` alerts forwarding to Watchlist.
- Stable person matching from explicit person id fields.
- Safe fallback matching from tenant-owned UUID tags only when the person exists in the same tenant.
- Match rows carrying `alertId` so a person match can open linked alert/media evidence.
- Watchlist person context listing all match evidence.
- Vendor guide requirements for canonical camera identity, stable watchlist person id, private media proxy usage, and multiple face attachments.

This is not a full live production UAT pass. Live KGF/Pukalakkatt end-to-end UAT remains part of the full TPC deployment/UAT lanes.

## Files

- `apps/web/components/watchlist/watchlist-workspace.tsx`
- `apps/web/tests/e2e/watchlist.spec.ts`
- `libs/shared/src/types.ts`
- `services/alerts/src/app.service.ts`
- `services/alerts/src/alert-idempotency.spec.ts`
- `services/watchlist/src/dto/watchlist.dto.ts`
- `services/watchlist/src/services/watchlist.store.ts`
- `services/watchlist/src/services/watchlist.store.spec.ts`
- `tools/quality/vendor-bible-contract.test.mjs`
- `docs/external-service-ingest-guide.md`
- `docs/external-service-ingest-spec.md`
- `docs/gke-ai-service-integration-bible.md`
- `docs/vendor/veyviz-ai-service-recovery-handoff.md`
- `docs/vendor/veyviz-service-client-vendor-integration-bible-v1.md`
- `docs/vendor/veyviz-vendor-service-client-return-checklist-v1.md`

## Validation

- `node --test tools/quality/vendor-bible-contract.test.mjs`
- `node node_modules/typescript/bin/tsc -p libs/shared/tsconfig.build.json`
- `node node_modules/jest/bin/jest.js watchlist.store --runInBand`
- `node node_modules/jest/bin/jest.js alert-idempotency --runInBand`
- `node node_modules/@playwright/test/cli.js test tests/e2e/watchlist.spec.ts --project=chromium -g "person context lists all match evidence"`
- `git diff --check`

## Open Blockers

- `TPC_LIVE_UAT_NOT_DEPLOYED`: the full live KGF/Pukalakkatt browser and API UAT has not been run from the TPC final integrated branch.
- `TPC_PROVIDER_WEBHOOKS_PAUSED`: webhook receiver proof remains paused/blocked by receiver configuration and is not claimed green here.
