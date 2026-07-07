# Full Production UAT Proof

Date: 2026-07-04

Machine-readable proof:
`artifacts/product-proof/full-production-uat-proof.json`.

Live seed blocker:
`artifacts/product-proof/full-production-uat.BLOCKED.json`.

This packet closes the full multi-tenant UAT proof in source, mock, and
non-mutating modes for the integrated production closure branch. It does not
deploy, does not seed production, does not call live providers, and does not
mutate production data because the required seed approval variables were not
present in this worktree.

## Guardrails

- No production deployment was run.
- No production seed or live data mutation was run.
- No provider email, WhatsApp, webhook receiver, forensics processor, object
  storage, or report delivery call was made from this branch.
- No credentials or signed URLs are recorded in this proof packet.
- Live proof remains blocked until both approval variables are present exactly:
  `VEYVIZ_MULTI_TENANT_SEED_APPROVED=I_APPROVE_MULTI_TENANT_SEED` and
  `VEYVIZ_PRODUCTION_SEED_APPROVED=I_APPROVE_PRODUCTION_SEED`.

## Tenant And Role Scope

The proof model uses Tenant A (`kgf-studio`) and Tenant B
(`pukalakkatt-builders`) as disjoint production-proof tenants. Tenant A success
means the expected resource and workflow is present for Tenant A. Tenant B
denial/absence means the same proof excludes Tenant A resources when acting as
Tenant B and expects `403` or `404` for cross-tenant reads.

Role coverage is represented across the chains:

- Admin: queue, analytics, ledger review, reports, LPR policy, and topology
  setup paths allowed where scoped to the tenant.
- Viewer: read-only product views allowed, write/review/report execution denied.
- Scoped user: limited camera/resource scope; cross-scope and cross-tenant
  absence required.
- Service client: alert/media/LPR ingest allowed only with tenant-scoped service
  client identity and required permissions.

## Required Chains

| Chain                                                                        | Source/mock status                       | Live status                                    | Evidence                                                                      |
| ---------------------------------------------------------------------------- | ---------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------- |
| Tenant A success and Tenant B denial/absence                                 | Passed                                   | Blocked for live seed                          | `full-production-uat-proof.json#chains.tenant-isolation`                      |
| Admin, viewer, and scoped users                                              | Passed                                   | Blocked for live credentials                   | `full-production-uat-proof.json#chains.role-scope`                            |
| Queue event to alert to Analytics to Ledger to resolve to report             | Passed                                   | Blocked for live mutation                      | `full-production-uat-proof.json#chains.queue-alert-analytics-ledger-report`   |
| LPR plate to policy to visit to decision to Ledger to report/export          | Passed                                   | Blocked for live mutation/export               | `full-production-uat-proof.json#chains.lpr-policy-visit-ledger-report-export` |
| Alert media upload URL to object to alert to signed preview to expiry denial | Passed                                   | Blocked for live object write/read             | `full-production-uat-proof.json#chains.alert-media-upload-preview-expiry`     |
| Forensics disabled proof                                                     | Passed                                   | Live processor proof blocked unless configured | `full-production-uat-proof.json#chains.forensics-disabled-live-gate`          |
| Reports artifact and delivery status                                         | Passed for artifact/status contract      | Blocked for live SMTP delivery                 | `full-production-uat-proof.json#chains.report-artifact-delivery-status`       |
| Webhooks receiver proof or explicit no-push production decision              | Passed for mock receiver                 | Blocked for live receiver/no-push evidence     | `full-production-uat-proof.json#chains.webhook-receiver-or-no-push`           |
| Empty, error, and timeout states                                             | Passed in source contracts               | Live UX proof not run                          | `full-production-uat-proof.json#chains.empty-error-timeout-states`            |
| Export provenance                                                            | Passed in report/export source contracts | Live export not run                            | `full-production-uat-proof.json#chains.export-provenance`                     |
| No cross-tenant leakage                                                      | Passed in source/mock contracts          | Blocked for live seed                          | `full-production-uat-proof.json#chains.no-cross-tenant-leakage`               |

## Prior Work Ported

Useful prior proof work from `codex/prd-proof-product-chains` was folded into
this packet as the chain taxonomy, evidence mapping, and mock/source pass versus
live-blocked distinction.

Useful prior seed work from `codex/prd-multi-tenant-production-seed` was folded
into this packet as the Tenant A/Tenant B seed model, denial matrix, approval
gate, and blocked live-seed resume contract. The live seed itself was not run.

## Blocked Live Proof

Because the required approval variables are missing, live seed and live proof
must resume from the BLOCKED artifact instead of being attempted here. The
blocked artifact records the exact PowerShell resume command and the expected
non-secret variables that must be supplied by the operator environment.

## Validation

Safe validation for this packet:

```powershell
node --test tools/deploy/product-proof-runner.test.mjs
node apps/web/node_modules/@playwright/test/cli.js test --config apps/web/playwright.config.ts tests/e2e/product-readiness/mock-multi-tenant-product-readiness.spec.ts --project=chromium
node node_modules/jest/bin/jest.js --runTestsByPath src/services/reports.service.spec.ts --runInBand --testNamePattern "aggregates queue breach|attaches source-backed evidence|enqueues report PDF"
node node_modules/jest/bin/jest.js --runTestsByPath src/services/operations-ledger.service.spec.ts --runInBand --testNamePattern "LPR visit decisions|queue breach|replays LPR"
node tools/quality/vendor-integration-mock-canary.mjs
node tools/quality/vendor-webhook-delivery-mock-canary.mjs
node tools/quality/vendor-provider-mock-canary.mjs
node tools/quality/forensics-processor-mock-canary.mjs
node --test tools/quality/vendor-webhook-delivery-mock-canary.test.mjs tools/quality/forensics-processor-mock-canary.test.mjs
node -e "JSON.parse(require('node:fs').readFileSync('artifacts/product-proof/full-production-uat-proof.json','utf8')); JSON.parse(require('node:fs').readFileSync('artifacts/product-proof/full-production-uat.BLOCKED.json','utf8')); console.log('full-production-uat proof JSON parse ok')"
git diff --check
```

The `pnpm run check:vendor-integration:mock-canary` wrapper was also attempted,
but the Codex runtime stopped in dependency status/install handling with
`ERR_PNPM_IGNORED_BUILDS` before the canary script ran. No build-script approval
policy was changed; the underlying safe canary entry points were run directly
with `node` instead.

## Rollback

No live rollback is required because this packet does not deploy or mutate live
data. Revert the proof commit to remove the proof doc/artifacts and restore the
branch to its prior source state.
