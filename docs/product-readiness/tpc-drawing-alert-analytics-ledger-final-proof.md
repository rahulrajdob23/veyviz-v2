# TPC Drawing Alert Analytics Ledger Final Proof

Branch: `codex/tpc-drawing-alert-analytics-ledger-final`

Status: `SOURCE_VERIFIED_PENDING_DEPLOYMENT`

## Scope

Wave 1 Drawing -> Alert -> Analytics -> Ledger lane after recovery commit `a92c2e56` and the merged Wave 1 media, vendor/camera, and delivery lanes.

This proof covers the current-path AI-rule product chain in source:

- drawing/calibration contract alignment;
- published calibration forwarding from API Gateway to Operations Ledger;
- Operations Ledger drawing reference sync;
- queue measurements to alert, analytics history, and ledger evaluation;
- dwell measurements to alert and analytics history;
- restricted-zone dwell enforcement;
- count-zone measurements to analytics without pretending an incident happened;
- LPR gate measurements to LNPR read model and visit sessions.

No deployment, Terraform, Helm, Cloud Build, kubectl mutation, Docker build/push, DNS, Secret Manager, or runtime configuration change was performed in this lane.

## Changes Made

- Added `count_zone` to the strict AI-rule criteria sidecar contract.
- Added `count_data` to the strict AI-rule measurement event contract.
- Allowed topology criteria validation to discover published `count_zone` polygon rules.
- Allowed Mongo criteria records to persist `count_zone` criteria.
- Added analytics ingestion for `count_zone` measurements:
  - persists current count and history;
  - preserves rule/camera/calibration provenance;
  - evaluates Operations Ledger with calibrated polygon metadata;
  - does not create an alert by default, because count-zone is a measurement, not automatically an incident.
- Added explicit restricted-zone dwell measurability guard:
  - if a restricted-zone rule has `dwellThresholdSeconds`, AI must send `dwellSeconds`;
  - missing dwell timing now fails with `dwell not measurable` instead of silently skipping the alert path.

## Existing Source Proven

- The Drawing UI already reads published calibration separately from draft state and exposes chain status cards.
- API Gateway already forwards published calibration geometry to Operations Ledger after publish.
- Operations Ledger already syncs published line/polygon IDs into matching Operations Areas and unblocks rules stuck at `needs_published_drawing`.
- Stale AI analytics events that do not match the active published drawing refs already dead-letter instead of becoming false ledger evidence.

## Focused Validation

Passed:

- `npx --yes pnpm@9.12.3 --filter @veyviz/shared build`
- `npx --yes pnpm@9.12.3 --filter @veyviz/contracts build`
- `npx --yes pnpm@9.12.3 --filter @veyviz/internal-rpc build`
- `npx --yes pnpm@9.12.3 --filter @veyviz/web exec jest lib/calibration/advanced-ai-rule-contract.spec.ts --runInBand`
  - `8/8`
- `npx --yes pnpm@9.12.3 --filter @veyviz/topology test -- src/services/ai-rule-criteria.service.spec.ts --runInBand`
  - `13/13`
- `npx --yes pnpm@9.12.3 --filter @veyviz/analytics test -- src/services/analytics.service.spec.ts --runInBand -t "AI-rule|count-zone|dwell not measurable|restricted-zone dwell|LPR gate"`
  - `8` selected tests passed
- `npx --yes pnpm@9.12.3 --filter @veyviz/analytics test -- src/services/analytics.service.spec.ts --runInBand -t "ingests topology-validated queue measurements|turns dwell measurements"`
  - `2` selected tests passed
- `npx --yes pnpm@9.12.3 --filter @veyviz/analytics test -- src/services/operations-ledger.service.spec.ts --runInBand -t "syncs published calibration geometry|publishes drawing calibration event|dead-letters stale AI analytics events"`
  - `3` selected tests passed
- `npx --yes pnpm@9.12.3 --filter @veyviz/api-gateway test -- src/api/topology/camera-calibrations.service.spec.ts --runInBand`
  - `3/3`
- `git diff --check`
- JSON parse for `artifacts/product-readiness/tpc-drawing-alert-analytics-ledger-final-proof.json`
- Scoped secret/signed URL scan of changed lane files
  - reviewed finding: `INTERNAL_SERVICE_TOKEN` is an existing environment variable name, not a secret value.

Notes:

- API Gateway calibration tests initially failed because `@veyviz/internal-rpc` had not been built in this worktree. After building `@veyviz/contracts` and `@veyviz/internal-rpc`, the focused API Gateway test passed.
- Jest emitted existing `ts-jest` warnings about compiling workspace `dist/*.js` files while `allowJs` is disabled.

## Deployment Impact

Source contract and service behavior changed. Deployment remains reserved for the final Cloud Build/Terraform/Helm deployment branch after Wave 1 integration.

## Rollback

Revert this lane commit to remove `count_zone` sidecar/measurement acceptance and the explicit restricted-zone dwell measurability guard.

## Remaining Proof Boundary

This is not a production GO claim. After merge into `codex/tpc-final-integration`, the wider gate still must run deployed KGF and Pukalakkatt proof for:

- publish calibration -> AI readiness -> ledger drawing refs;
- queue -> alert -> analytics -> ledger -> report;
- dwell measurable -> alert -> analytics -> ledger;
- restricted-zone -> alert and ledger exception;
- count-zone -> analytics;
- LPR decision -> ledger event.
