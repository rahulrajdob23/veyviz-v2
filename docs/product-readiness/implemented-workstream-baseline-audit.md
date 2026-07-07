# Implemented Workstream Baseline Audit

Date: 2026-07-04
Branch audited: `codex/fpc-final-integration`
Base context: product-readiness implementation wave already merged upstream
Verdict: `VERIFIED_WITH_PROOF_GAPS`

This audit checks the already-implemented product-readiness workstreams. It does not rebuild features and does not recommend architecture rewrites. Gaps below are proof or hardening gaps unless a feature is actually absent.

## Git Verification

The five known workstream commits are not direct ancestors of the audited branch, but `git cherry -v HEAD <sha>` reports patch-equivalent entries for each commit. That means the exact SHAs are not present in branch ancestry, while equivalent patches are represented in the current tree.

| Workstream                                        | Known SHA  | Ancestor of HEAD | Patch-equivalent in HEAD    | Audit Status                     |
| ------------------------------------------------- | ---------- | ---------------- | --------------------------- | -------------------------------- |
| Ops ledger replay-safe event contracts            | `327c8d06` | No               | Yes                         | Verified with ancestry proof gap |
| LPR visit decisions separated from vehicle policy | `5ba90bb7` | No               | Yes                         | Verified with ancestry proof gap |
| Queue/alerts/report provenance                    | `69dc1eec` | No               | Yes                         | Verified with ancestry proof gap |
| Forensics processor contract readiness            | `fbe5b53e` | No               | Yes                         | Verified with ancestry proof gap |
| Integration merge head                            | `6e7e930f` | No               | Yes for constituent patches | Verified with ancestry proof gap |

## Workstream Evidence

### Ops Ledger Replay-Safe Event Contracts

Primary source evidence:

- `libs/shared/src/domain/operations-ledger.ts`
- `services/analytics/src/services/operations-ledger.service.ts`
- `services/analytics/src/models/operations-ledger-outbox-event.model.ts`
- `services/analytics/src/models/operations-ingestion-checkpoint.model.ts`

Proof tests:

- `services/analytics/src/services/operations-ledger.service.spec.ts`
- `services/operations-ledger/src/operations-ledger-source-foundation.spec.mjs`

Current-tree proof points:

- Shared `OperationsLedgerEventContractEnvelopeSchema` requires replay-safe fields including `dedupeKey`, optional `replayKey`, and `sourceEventId`.
- Analytics normalizes inbound ledger event contracts, publishes to an outbox, supports replay filters, and stores checkpoint/dead-letter state.
- Tests cover source contract shape, replay-safe fields, LPR decision envelopes, queue analytics provenance, and source foundation guarantees.

Remaining proof/hardening gaps:

- Exact SHA `327c8d06` is not an ancestor of the audited branch; patch equivalence is the available Git proof.
- Live replay drill and long-running replay idempotency evidence are captured as closure hardening, not as missing feature work.

### LPR Visit Decisions Separated From Vehicle Policy

Primary source evidence:

- `services/api-gateway/src/dto/lpr.dto.ts`
- `services/api-gateway/src/api/lpr/lpr.controller.ts`
- `services/analytics/src/domains/lpr/lpr.commands.ts`
- `services/analytics/src/models/lpr-visit-session.model.ts`
- `apps/web/lib/lnpr.ts`
- `apps/web/app/[locale]/lnpr/page.tsx`

Proof tests:

- `services/api-gateway/src/dto/lpr.dto.spec.ts`
- `services/api-gateway/src/api/lpr/lpr.controller.spec.ts`
- `services/analytics/src/domains/analytics/analytics.service.spec.ts`
- `apps/web/lib/lnpr.spec.ts`
- `apps/web/tests/e2e/lnpr.spec.ts`

Current-tree proof points:

- `LprVisitDecisionCreateSchema` accepts first-class visit decisions without treating them as durable vehicle policy modes.
- API Gateway forwards visit decisions to analytics without updating vehicle policy.
- Web normalization tracks `visitDecisions` and `latestVisitDecision` separately from watchlist/vehicle policy posture.
- E2E coverage asserts authorized users can record visit decisions without changing vehicle policy.

Remaining proof/hardening gaps:

- Exact SHA `5ba90bb7` is not an ancestor of the audited branch; patch equivalence is the available Git proof.
- API Gateway LPR read cutover remains intentionally out of scope per guardrail; this is not a missing feature for this audit.

### Queue/Alerts/Report Provenance

Primary source evidence:

- `libs/shared/src/domain/ai-rule-criteria.ts`
- `libs/shared/src/domain/report-contract.ts`
- `services/analytics/src/services/analytics.service.ts`
- `services/reports/src/services/reports.service.ts`
- `services/reports/src/services/report-template.builder.ts`
- `apps/web/lib/ai-rule-alert-summary.ts`
- `apps/web/lib/alerts-export.ts`
- `apps/web/app/[locale]/alerts/page.tsx`

Proof tests:

- `services/analytics/src/services/analytics.service.spec.ts`
- `services/reports/src/services/reports.service.spec.ts`
- `services/reports/src/services/report-template.builder.spec.ts`
- `apps/web/lib/ai-rule-alert-summary.spec.ts`
- `apps/web/components/ExportButtons.spec.ts`

Current-tree proof points:

- AI rule criteria includes rule name, criteria revision/hash/summary, and queue thresholds.
- Analytics attaches AI-rule provenance to queue measurements and threshold alerts.
- Reports aggregate queue breach provenance per tenant without crossing tenant boundaries.
- Alert UI and export tests preserve visible queue provenance and do not invent legacy `ruleIntent`.

Remaining proof/hardening gaps:

- Exact SHA `69dc1eec` is not an ancestor of the audited branch; patch equivalence is the available Git proof.
- Live provider delivery and report artifact delivery are proven separately by closure artifacts; live provider canaries remain blocked until approved inputs are exercised.

### Forensics Processor Contract Readiness

Primary source evidence:

- `services/api-gateway/src/dto/forensics.dto.ts`
- `services/api-gateway/src/api/forensics/forensics.service.ts`
- `apps/web/components/forensics/forensics-workspace.tsx`
- `libs/shared/src/types.ts`

Proof tests:

- `services/api-gateway/src/api/forensics/forensics.service.spec.ts`
- `apps/web/tests/e2e/forensics.spec.ts`
- `apps/web/tests/e2e/helpers/forensics-fixtures.ts`

Current-tree proof points:

- DTOs expose processor contract status, callback status, callback client summary, processor provenance, and task/search processor metadata.
- API Gateway maps disabled processor failures into a public processor-not-configured contract instead of leaking internal failure modes.
- Status mapping includes processor job IDs, callback history, evidence refs, and partial failure state.
- Web E2E coverage verifies disabled-processor copy and callback result handling.

Remaining proof/hardening gaps:

- Exact SHA `fbe5b53e` is not an ancestor of the audited branch; patch equivalence is the available Git proof.
- Live Helm values still keep the forensics processor disabled with a placeholder URL, so live processor execution is a deployment/input blocker, not a missing source feature.

### Integration Merge Head

Primary source evidence:

- Constituent workstream source files listed above.
- Closure integration branch includes additional final-production hardening/proof artifacts under `docs/product-readiness`, `docs/deploy`, and `artifacts`.

Proof tests:

- Constituent workstream tests listed above.
- Integration proof artifacts:
  - `artifacts/product-readiness/final-production-closure-agent-matrix.json`
  - `artifacts/deploy/cloudbuild-run.json`
  - `artifacts/deploy/final-production-closure-terraform-helm-proof.json`
  - `artifacts/product-proof/full-production-uat-proof.json`
  - `artifacts/provider-canaries/live-provider-proof.json`
  - `artifacts/ops-proof/live-ops-proof.json`

Current-tree proof points:

- `git cherry -v HEAD 6e7e930f` reports patch-equivalent constituent commits for ops ledger, LPR, provenance, and forensics.
- Wave 1 hardening commits are merged into `codex/fpc-final-integration`.

Remaining proof/hardening gaps:

- Exact merge SHA `6e7e930f` is not an ancestor of the audited branch. The current branch carries patch-equivalent constituent work, not the literal merge commit.
- Final production closure remains `NO_GO` because live inputs and deployment proofs are blocked; this does not invalidate the source implementation baseline.

## Validation Run

Safe validation performed during this audit/closure pass:

- `git merge-base --is-ancestor <sha> HEAD` for all known workstream SHAs.
- `git cherry -v HEAD <sha>` for all known workstream SHAs.
- `rg` source/test evidence checks across the current tree.
- `node -e "JSON.parse(...)"` for generated JSON artifacts.
- `git diff --check`.
- Focused source tests were run during the closure wave for alerts, reports, API Gateway, analytics, and LPR areas; see the final closure artifact for the full command list and blockers.
