# TPC Product Readiness Recovery Final

## Summary

Wave 0 recovered `codex/product-readiness-integration` into the TPC line before new architecture work.

- Source branch: `codex/product-readiness-integration`
- Recovery branch: `codex/tpc-recover-product-readiness-fixes`
- Target integration branch: `codex/tpc-final-integration`
- TPC base before recovery: `4508d1da50b7a2d3883094dbf3f5e5b492299ced`

This recovery does not claim production GO. It only proves that product-readiness code, docs, and proof artifacts from this thread are no longer stranded outside TPC.

## Branch Recovery Result

The source branch had one local ahead commit and dirty working-tree changes.

- Local ahead commit `402bf787` is patch-equivalent to TPC commit `952d03fe`.
- The committed `codex/product-readiness-integration` branch was merged into `codex/tpc-recover-product-readiness-fixes`.
- Merge conflicts were resolved with TPC as the base of truth for shared architecture/runtime files.
- Product-readiness behavior missing from TPC was then layered back explicitly.

## Dirty File Classification

| Path                                                                     | Classification     | Result                                                                                                             |
| ------------------------------------------------------------------------ | ------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `.codex/config.toml`                                                     | LOCAL_TOOLING_ONLY | Not ported. Contains local MCP/tooling config with an API-key-shaped header.                                       |
| `context/CURRENT_TASK.md`                                                | LOCAL_TOOLING_ONLY | Not ported. Replaced by this recovery proof instead of session task-state.                                         |
| `apps/web/app/[locale]/alerts/page.tsx`                                  | PORTED             | Alert drawer delivery proof and in-app media behavior recovered.                                                   |
| `apps/web/components/watchlist/watchlist-workspace.tsx`                  | PORTED             | Already matched recovered TPC watchlist behavior after merge.                                                      |
| `apps/web/tests/e2e/alerts-media-dialog.spec.ts`                         | PORTED             | In-app snapshot/video proof plus masked delivery proof recovered.                                                  |
| `apps/web/tests/e2e/watchlist.spec.ts`                                   | PORTED             | Already matched recovered TPC watchlist behavior after merge.                                                      |
| `docs/architecture/product-readiness-rca-vendor-redis-tenant-proof.md`   | PORTED             | Recovered from product-readiness branch.                                                                           |
| `docs/external-service-ingest-guide.md`                                  | PORTED             | Current `vevyiz-tenants` bucket/media contract recovered.                                                          |
| `docs/external-service-ingest-spec.md`                                   | PORTED             | Vendor/service-client contract recovered.                                                                          |
| `docs/gke-ai-service-integration-bible.md`                               | PORTED             | Vendor integration guidance recovered.                                                                             |
| `docs/vendor/veyviz-ai-service-recovery-handoff.md`                      | PORTED             | Vendor handoff guidance recovered.                                                                                 |
| `docs/vendor/veyviz-service-client-vendor-integration-bible-v1.md`       | PORTED             | Watchlist person id and media contract guidance recovered.                                                         |
| `docs/vendor/veyviz-vendor-service-client-return-checklist-v1.md`        | PORTED             | Vendor return checklist recovered.                                                                                 |
| `libs/shared/src/types.ts`                                               | PORTED             | Shared watchlist/media types recovered.                                                                            |
| `services/alerts/src/alert-idempotency.spec.ts`                          | PORTED             | Private-media and watchlist alert binding coverage recovered.                                                      |
| `services/alerts/src/app.service.ts`                                     | PORTED             | Watchlist match binding and alert media behavior recovered.                                                        |
| `services/api-gateway/src/api/media/media.service.spec.ts`               | SUPERSEDED         | Thumbnail unavailable 404 test ported; older short-id assertions superseded by stricter canonical camera contract. |
| `services/api-gateway/src/api/media/media.service.ts`                    | PORTED             | Recording thumbnail unavailable maps to not-found; camera identity hardening preserved.                            |
| `services/api-gateway/src/dto/media.dto.ts`                              | PORTED             | Media DTO floor context support recovered.                                                                         |
| `services/recordings/src/services/recordings.service.spec.ts`            | PORTED             | Recording canonical camera behavior recovered.                                                                     |
| `services/recordings/src/services/recordings.service.ts`                 | PORTED             | Recording canonical camera behavior recovered.                                                                     |
| `services/topology/src/services/live-state.service.spec.ts`              | PORTED             | Live alert count behavior recovered.                                                                               |
| `services/topology/src/services/live-state.service.ts`                   | PORTED             | Live alert count behavior recovered.                                                                               |
| `services/watchlist/src/dto/watchlist.dto.ts`                            | PORTED             | Watchlist match fields recovered.                                                                                  |
| `services/watchlist/src/services/watchlist.store.spec.ts`                | PORTED             | Watchlist match evidence coverage recovered.                                                                       |
| `services/watchlist/src/services/watchlist.store.ts`                     | PORTED             | Watchlist match evidence behavior recovered.                                                                       |
| `tools/quality/vendor-bible-contract.test.mjs`                           | PORTED             | Vendor contract guardrails recovered.                                                                              |
| `docs/product-readiness/product-contract-chain-repair-proof-20260709.md` | SUPERSEDED         | Local dirty note about `.codex` replaced by this recovery audit.                                                   |
| `pnpm-workspace.yaml`                                                    | PORTED             | Workspace-level overrides added so current pnpm honors the lockfile override policy during focused tests.          |
| `libs/shared/src/domain/delivery-outbox.ts`                              | PORTED             | AiSensy provider, 180-day TTL helpers, sanitized failure/status helpers, and compact payload summaries recovered.  |
| `services/alerts/src/models/delivery-attempt.model.ts`                   | PORTED             | Delivery attempt TTL and provider-status fields recovered.                                                         |
| `services/alerts/src/services/delivery-outbox.service.ts`                | PORTED             | Alert delivery expiry, provider status, payload pruning, and proof response behavior recovered.                    |
| `services/reports/src/models/delivery-attempt.model.ts`                  | PORTED             | Report delivery attempt TTL and provider-status fields recovered.                                                  |
| `services/reports/src/services/delivery-outbox.service.ts`               | PORTED             | Report delivery expiry, provider status, payload pruning, and proof response behavior recovered.                   |

## Conflict Resolution

Conflicts were expected because TPC already contained closeout work in the same domains.

- TPC was kept for shared Helm, Terraform, command contracts, LPR authority, ledger authority, and delivery-outbox architecture files unless product-readiness had a newer concrete behavior.
- Product-readiness was kept for media UX, vendor camera/media contract docs, watchlist match binding, current-path proof artifacts, AiSensy/provider proof artifacts, live UAT proof artifacts, and recording thumbnail behavior.
- `context/CURRENT_TASK.md` and local Codex tooling were deliberately excluded from product recovery.

## Recovered Product Fix Families

- Private alert and recording media remains inside authenticated Veyviz proxy routes.
- Alert snapshot click opens in-app preview; alert recording click opens in-app video modal.
- Recording cards use generated/proxied thumbnail behavior and lazy video playback.
- Recording thumbnail misses map to a clean not-found response.
- Vendor camera identity contract is canonical-first with floor-scoped short-id migration support.
- Watchlist matches bind to stable person/evidence data when the payload contains a resolvable person id.
- Delivery audit/status proof is visible from alert detail without exposing raw recipients.
- Delivery jobs and attempts support AiSensy as a first-class provider, compact provider-safe proof, and 180-day TTL retention fields.
- AiSensy alert provider wiring, delivery TTL audit, SMTP username rotation, media deployment proofs, product-chain proofs, edge proof docs, and NO_GO proof artifacts are now represented in the TPC recovery branch.

## Focused Validation

Focused validation was run only for recovered/touched behavior.

| Check                                                                                                     | Result  | Notes                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @veyviz/shared build`                                                                      | PASS    | Rebuilt shared delivery contract after recovery.                                                                                                                        |
| `pnpm --filter @veyviz/alerts exec jest src/alert-idempotency.spec.ts --runInBand`                        | PASS    | 18 tests passed, including private media, camera contract, AI-rule, and watchlist forwarding coverage.                                                                  |
| `pnpm --filter @veyviz/reports exec jest src/services/delivery-outbox.service.spec.ts --runInBand`        | PASS    | 2 tests passed for report delivery TTL and compact SMTP acceptance proof.                                                                                               |
| `pnpm --filter @veyviz/api-gateway exec jest src/api/media/media.service.spec.ts --runInBand`             | PASS    | 29 tests passed for media ingest/proxy, recordings clip/range, and thumbnail handling.                                                                                  |
| `pnpm --filter @veyviz/web exec playwright test tests/e2e/alerts-media-dialog.spec.ts --project=chromium` | BLOCKED | Local Next web server did not become ready within the configured 240 second Playwright `webServer` timeout. No browser assertion failed because the spec did not start. |

## Still Not A Production GO

This recovery gate does not close the remaining production gates by itself.

Known remaining work remains in the TPC plan:

- focused validation of recovered lanes;
- merge into `codex/tpc-final-integration`;
- Wave 1 product truth branches where any recovered behavior still needs hardening;
- Wave 2/3 architecture remediation for gateway thinning and service authority;
- Wave 4 provider/stream/edge/ops proof;
- Cloud Build/Terraform/Helm deployment;
- wider live UAT only after focused lanes merge.

## Late Dirty Reconciliation

After Helm revision 348, the source worktree was checked again because it had
accumulated additional local modifications. No unrecovered product fix was
found.

- Watchlist UI/tests, media dialog tests, ingest guide, AI integration bible,
  media DTO, Watchlist DTO, Runtime Config Service template, edge docs, and the
  topology-split proof are byte-identical in TPC.
- Alert UI/service, recording owner, delivery tests, vendor contracts, runtime
  controller, Watchlist store, Helm bundles, shared types, and RCA changes were
  already ported and then advanced further in TPC.
- The dirty API Gateway recording-upload canonicalization is intentionally
  superseded: TPC delegates that business decision to Recordings Service.
- The dirty Topology selectable Mongo/Kubernetes refresh backends are
  intentionally superseded: TPC delegates to the extracted Runtime Config
  owner and publishes tenant snapshots.
- `.codex/config.toml` and `context/CURRENT_TASK.md` remain local-only.

Result: `PASS_NO_UNRECOVERED_PRODUCT_FIX`.

## Forbidden Mutation Check

No Terraform apply, Helm upgrade/install, Cloud Build submit, kubectl mutation, local docker build/push, Secret Manager mutation, or direct DB mutation was performed during this recovery step.
