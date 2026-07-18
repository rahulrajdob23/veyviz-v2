# TPC Thread Work Recovery Audit

Date: 2026-07-09

## Purpose

This audit starts the Total Production Closure (TPC) execution by recovering already-completed work before rebuilding anything. The authoritative closure path is:

1. `codex/tpc-final-integration`
2. `codex/prd-total-production-closure`
3. proposed back to `codex/product-readiness-integration` only after a truthful GO/NO_GO artifact exists

The current working branch is `codex/product-readiness-integration` at `bb7fd0336fb73c16228ff13ff17f78012c92c11e`. The TPC worktrees were created from `origin/codex/prd-final-production-closure` at `ef21fd4165b5d17539494721a92dc8ef3bfb92ff`.

## Created TPC Worktrees

All requested `codex/tpc-*` lane branches now exist locally at `E:/Quadbridge/Veyviz/codex-worktrees/*`:

- `codex/tpc-delivery-closeout`
- `codex/tpc-ledger-closeout`
- `codex/tpc-native-lpr-closeout`
- `codex/tpc-gateway-contracts-closeout`
- `codex/tpc-observability-db-closeout`
- `codex/tpc-live-uat-closeout`
- `codex/tpc-provider-canaries-closeout`
- `codex/tpc-deployment-closeout`
- `codex/tpc-recordings-routing-fix`
- `codex/tpc-product-stream-diagnostics`
- `codex/tpc-service-client-hdai-proof`
- `codex/tpc-live-tab-sd-proof`
- `codex/tpc-simultaneous-sd-hdai-proof`
- `codex/tpc-rpi-edge-plan`
- `codex/tpc-rpi-publisher-inventory`
- `codex/tpc-rpi-publisher-watchdog`
- `codex/tpc-rpi-stream-diagnostics`
- `codex/tpc-rpi-product-e2e-proof`
- `codex/tpc-final-integration`

## Recovery Classification

| Work | Source | TPC lane | Classification | Notes |
| --- | --- | --- | --- | --- |
| Durable notification/report delivery source | `codex/fpc-delivery-outbox`, `codex/fpc-delivery-runtime` | `tpc-delivery-closeout` | `CHERRY_PICK` | Needs live provider proof, TTL audit proof, and index verification before closure. |
| Operations Ledger outbox/replay/dead-letter source | `codex/fpc-ledger-transport`, `codex/fpc-ledger-runtime` | `tpc-ledger-closeout` | `CHERRY_PICK` | Needs live replay, stale calibration dead-letter, queue breach, LPR decision, and tenant isolation proof. |
| Native LPR authority source/cutover | `codex/fpc-native-lpr-authority`, `codex/fpc-native-lpr-cutover` | `tpc-native-lpr-closeout` | `CHERRY_PICK` | Must not be called production until Helm flag, parity proof, rollback proof, and tenant proof pass. |
| API Gateway command contract hardening | `codex/fpc-api-gateway-contracts`, `codex/fpc-api-contracts` | `tpc-gateway-contracts-closeout` | `CHERRY_PICK` | Must be extended from contract hardening into closure gates for gateway-owned orchestration risk. |
| Observability and DB ownership proof source | `codex/fpc-observability`, `codex/fpc-observability-db`, `codex/fpc-db-ownership`, `codex/fpc-ops-proof` | `tpc-observability-db-closeout` | `CHERRY_PICK` | Runtime metrics, restore proof, and DB authority remain proof-sensitive. |
| Full UAT proof/blockers | `codex/fpc-live-uat`, `codex/fpc-full-uat-proof` | `tpc-live-uat-closeout` | `CHERRY_PICK` | Existing proof includes blockers; rerun with KGF and Pukalakkatt current-path data. |
| Provider canary proof/blockers | `codex/fpc-provider-canaries`, provider canary artifacts | `tpc-provider-canaries-closeout` | `CHERRY_PICK` | Webhook receiver remains paused/rejected; provider delivery IDs need current proof. |
| Cloud Build/Terraform/Helm closure evidence | `codex/fpc-cloudbuild-digests`, `codex/fpc-terraform-helm-deploy`, `codex/fpc-deploy` | `tpc-deployment-closeout` | `CHERRY_PICK` | Old evidence is intake only; final deployment must use digest-pinned Helm and approved Terraform path. |
| Alerts image modal, alert video modal, recordings playback/proxy work | current dirty tree plus detached deploy worktrees `deploy-web-alert-media-*`, `deploy-web-recordings-*`, `deploy-recordings-rpc404-*`, `deploy-recording-thumbnails-*`, `deploy-media-pins-*` | `tpc-recordings-routing-fix` | `PORT_MANUALLY` | Need reconcile into one tracked lane; live UI has regressed before, so add browser proof. |
| Live stream classification and MediaMTX/publisher diagnostics | current artifacts plus product stream work | `tpc-product-stream-diagnostics` | `PORT_MANUALLY` | Must distinguish auth failure from publisher absence/source offline. |
| Service-client `hd_ai` stream proof | existing vendor/service-client proof artifacts | `tpc-service-client-hdai-proof` | `PORT_MANUALLY` | Need actual tool/proof for `hd_ai`, wrong-tenant denial, and publisher state. |
| Browser Live tab `sd` proof | existing live-tab work only partially evidenced | `tpc-live-tab-sd-proof` | `PORT_MANUALLY` | Needs Playwright proof and scoped/unscoped user behavior. |
| Simultaneous `sd` + `hd_ai` proof | not found as complete branch | `tpc-simultaneous-sd-hdai-proof` | `PORT_MANUALLY` | Needs new combined proof tool and live evidence. |
| RPI edge RCA/inventory/watchdog/diagnostics/e2e proof | no complete TPC branch found | `tpc-rpi-*` lanes | `PORT_MANUALLY` | Requires SSH read/proof and edge scripts; no secrets may be committed. |
| Product contract/vendor guide/watchlist evidence fixes | current dirty tree | relevant TPC lanes and docs | `PORT_MANUALLY` | Includes vendor contract, watchlist match binding, linked alert evidence, and RCA documentation. |
| Architecture split claims and remediation plan | architecture docs and TPC plan | core lanes | `MERGE_AS_IS` for inventory, `PORT_MANUALLY` for fixes | Claims are valid as risk inventory; production closure requires implementation/proof or exact blocker. |

## Current Dirty Work To Preserve

The current `codex/product-readiness-integration` worktree has uncommitted work in:

- alert media UI and Playwright proof;
- watchlist match binding/UI and tests;
- vendor guide/spec/bible/checklist updates;
- alert/watchlist service tests and types;
- API Gateway media service and recordings service media behavior;
- topology live-state stream diagnostics;
- RCA and product-chain proof documentation.

These changes must be ported into the correct `codex/tpc-*` lanes before final integration. They must not be lost, and they must not be treated as production proof until tests and live-safe validation pass.

## Stale Or Conflicting Guidance

The repo `context/PROJECT.md`, `context/RUNBOOK.md`, and `context/DECISIONS.md` still describe a VM/Compose production default (`veyviz-phase-3`). The TPC closure plan and current approved environment require GKE/Terraform/Helm/Cloud Build for `vevyiz-tenants`. Treat VM/Compose guidance as local or legacy mirror unless explicitly approved for local validation.

## Known Blockers At Recovery Start

- No TPC lane has yet been merged into `codex/tpc-final-integration`.
- `codex/prd-total-production-closure` is not created yet.
- Existing final proof artifacts still say `NO_GO`, not production GO.
- Webhook receiver proof is paused/invalid: watchlist signature and topology auth have not been accepted by receiver.
- RPI/edge five-camera `sd` + `hd_ai` proof is not complete.
- Full native LPR authority, Ledger durable runtime proof, DB ownership/restore proof, and full live UAT remain unproven for final GO.
- The current branch contains dirty but important fixes; they must be preserved and reconciled into TPC branches.

## Next Execution Steps

1. Port current dirty media/watchlist/vendor-contract fixes into the relevant TPC lanes.
2. Cherry-pick FPC source branches into their corresponding TPC lanes and rerun focused tests.
3. Produce `.BLOCKED.json` artifacts for any lane where runtime evidence cannot be completed honestly.
4. Merge only verified lane branches into `codex/tpc-final-integration`.
5. Produce `total-production-closure-go-no-go` with GO only if every required gate is actually proven.
