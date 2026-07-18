# TPC Internal Contracts Final Proof

Status: `PASS`

This lane is intentionally proof-only because the code changes for internal command contracts landed in `codex/tpc-gateway-thinning-final` to avoid editing the shared `libs/contracts` and API Gateway dispatch files from two branches at once.

## Included Contract Work

- Source branch commit: `3ff82d48 chore(gateway): harden contracts and record thinning blockers`
- Final integration merge commit: `d7825517 Merge branch 'codex/tpc-gateway-thinning-final' into codex/tpc-final-integration`
- Generated internal command catalog refreshed from current source.
- Curated constants/schema parsing now cover:
  - analytics queue/LPR/LPR purpose commands
  - native LPR read/write commands
  - Operations Ledger events/review/decision/calibration publish commands
  - forensics search/callback commands
  - report run/send/summary/template/upload commands
  - alert create/notify/ingest/media metadata commands
  - notification delivery list/retry/resend commands
  - recording list/get/delete/signed-url/ingest/media metadata/thumbnail metadata commands
  - live camera list command
- `tools/quality/check-api-gateway-thinness.mjs` now guards against:
  - direct API Gateway DB ownership
  - raw high-risk `cmd`/`command` strings in gateway source

## Focused Validation

- `npx --yes pnpm@9.12.3 --filter @veyviz/contracts build`
- `npx --yes pnpm@9.12.3 --filter @veyviz/shared build`
- `npx --yes pnpm@9.12.3 --filter @veyviz/internal-rpc build`
- `node --test tools/quality/check-api-gateway-thinness.test.mjs`
- `node tools/quality/check-api-gateway-thinness.mjs --json`
- `node tools/contracts/check-internal-command-catalog.mjs`
- Current gateway thinning artifact JSON parse
- `git diff --check`
- `npx --yes pnpm@9.12.3 --filter @veyviz/api-gateway test -- --runTestsByPath src/common/internal-command-contracts.spec.ts src/api/lpr/lpr-authority-routing.service.spec.ts src/api/alerts/alerts.service.spec.ts src/api/reports/reports.controller.spec.ts src/api/topology/camera-calibrations.service.spec.ts src/api/media/media.service.spec.ts src/api/recordings/recordings.service.spec.ts src/api/live/live.service.spec.ts --runInBand --detectOpenHandles --forceExit`

Result: `8` API Gateway suites passed, `72` tests passed.

## Remaining Impact

Internal command-contract hardening and the deployed API Gateway thinning gate
pass. Domain state and decisions are behind service-owned facades; the gateway
retains authentication, tenant/permission validation, routing, and error
translation. See `tpc-gateway-thinning-final-proof.json`.
