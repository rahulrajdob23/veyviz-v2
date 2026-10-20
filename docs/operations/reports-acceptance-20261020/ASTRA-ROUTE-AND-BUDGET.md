# Astra review: Reports route and completion budget -20October2026

Status: read-only review complete; no image build, deployment, settings mutation or acceptance execution started. The existing Reports route needs a bounded repair before a runnable release command can be produced.

## Findings

The readiness gate accepted capability descriptions instead of delivered transaction-level inputs. Scripts and credentials existed, but nobody proved that the new Reports source/digest could enter the release lane while preserving release182. Similarly, fixture plans were treated as future deliveries rather than working actors, transport, fault controls and independent expected results. These were execution/planning failures, not evidence the product objective is impossible.

Astra verified an existing Reports1 Cloud component lane in tools/deploy/cloud-runtime/component-selection.mjs:18,201-239. Its same-capture merger retains current inventory and changes only Reports. The concrete Reports resolver tools/deploy/reports-component-reuse.mjs:65-101,280-306 first demands historical e5626dad and its Dockerfile-only patch; the newer merger runs afterward. Therefore a new packet alone cannot admit the current application fix. Prior statement 'no Reports route' was too broad; 'no ready admission for this source' is accurate.

## Concrete bounded repair and release route

1. Extend the existing Reports-specific source descriptor to admit the exact reviewed application delta and its actual native Cloud Build image origin. Preserve the historical descriptor and negative tests. Coordinate the corresponding source-resume/custody checks, including assert-reviewed-runtime-custody.mjs:1617-1677; do not relax the release-wide preservation rules.
2. Build only reports-service from the reviewed fix-bearing source in Cloud Build and capture the real image digest. The already passed124 tests are not an image build.
3. Verify the current staging release still matches retained baseline182 full chart, values, manifest and hooks; reuse those materials if unchanged. Prepare current source/configuration pins, actual image provenance and an unexpired RuntimeIteration/custody packet for the existing Reports1 lane.
4. Qualify the descriptor changes and negative cases in Cloud. Select the same new Reports digest for owner and printer, preserving every other workload image, setting, secret reference and hook. Use canonical tools/deploy/invoke-veyviz-staging-deploy.ps1 Runtime in Cloud, with30minute Helm convergence and existing rollback/preservation rules.
5. Verify ready owner/printer image IDs and rerun the original concurrent-generation/recovery assertions directly in staging. No acceptance award before actual behavior passes. Do not reuse the mobile-specific updater or invoke a broad full-stack rollout as a substitute.

This is an extension of the existing Reports lane, not a new release platform. It is a workable implementation design, NOT an already executed or fully qualified route. No executable command is claimed until the source/image admission and concrete packet exist.

## Acceptance-scope correction before execution

The imported historical ledger is not the approved shortened procedure. R17's old live epoch/abort/retry/correction/gap sequence and synthetic-history staging certification must not become unconditional new gates when the approved plan permits qualified synthetic/backtest contracts plus actual staging unavailable-state evidence. Preserve historical methods and explicit omissions without relabeling them current passes. Actual history_coverage_unavailable remains distinct from insufficient-certified-history and needs mapping to the approved oracle, not a new certification project.

Reconcile R15's old genuine-provider method and R01's original detection-specific fixture similarly against the approved behavior and supported controls. Disabled AI proves fallback only; arbitrary method substitution cannot prove required behavior. Do not weaken retained product requirements, invent additional requirements, or count these review decisions as test results.

## Budget estimate, not a completion guarantee

Meter at review start47percent. Additional same-meter percentage points estimated by Astra:

- Scope reconciliation and exact route design:0.5-1.
- Reports lane repair, Cloud qualification, image build, rollout and R02 retest:2-4.
- Available approved family batches with working owned fixtures:3-5.
- One bounded defect/recovery allowance and final preservation:1.5-2.
- Total planning envelope:7-12points, meaning54-59percent from47. Rollout/R02 checkpoint approximately50-52percent.

There is no defensible exact token cost for all18 completion while genuine inputs remain undelivered. Tokens cannot substitute for an owned raw-MIME capture destination, usable machine actors/fault controls or actual spoken screen-reader access. This estimate is not spending authorization or a promise of all18 passing. No new execution budget was assumed from the request for this review.
