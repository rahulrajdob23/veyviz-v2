# R10/R11 isolated event lane — Root submission packet

Prepared source, not executed. Root alone admits the source, supplies the existing Cloud-only temporary replica-set Mongo URI and submits through the established lane (temporary-Mongo feasibility d70308e5). No host server/test/compiler, staging/browser request, global mode change, private correction invocation or live backfill was performed.

Source: `services/reports/src/services/report-event-acceptance.mongo.spec.ts`. Exact source/dependency pins: `event-remaining.pins.json`. Expected **one suite, two tests, two passed, zero failed/pending/skipped/todo**. Preserve build/install/test logs and statuses before enforcing the final gate; an absent URI is a failure, never a skipped suite.

## Existing Cloud dependency/execution recipe

Use the already established pinned Node builder `node@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32` and current immutable source capsule. No new image, dependency, server platform or fault controller is introduced.

```
corepack enable pnpm
pnpm install --frozen-lockfile --ignore-scripts --filter @veyviz/reports... --filter @veyviz/alerts...
pnpm --filter @veyviz/contracts build
pnpm --filter @veyviz/data-authority build
pnpm --filter @veyviz/shared build
pnpm --filter @veyviz/reports exec jest --runInBand --runTestsByPath src/services/report-event-acceptance.mongo.spec.ts --json --outputFile=/workspace/results/event-remaining.jest.json
```

Required inherited environment: `REPORTS_PROJECTION_MONGO_URI` from Root's existing temporary Mongo lane, `BUILD_ID`, `EVENT_ACCEPTANCE_SOURCE_REVISION` bound to admitted source, and optionally `REPORT_EVENT_ACCEPTANCE_OUTPUT=/workspace/results`. Never print the URI/credential environment. Transactions require the existing replica-set control, not standalone Mongo. The test chooses its own `workflow_reports_event_<UUID>` database; supplied URI database names cannot select a business database. No database deletion is performed.

All used Alert/AlertType, v1/v2 journal/cursor, Reports projection/bucket/receipt/cursor, reportRuns and supporting Reports models share that one connection/database per business case. `alerts_daily` is created and read through the same connection. All source/type/topology rows use a unique `event-fixture-<UUID>` tenant. The whole temporary database is retained in each receipt, with no unrelated tenant/state included.

## R10 business case

Two literal source detections, distinct incidents/cameras/days, start operational2/suspicious0. A controlled fixture writer uses the actual Alert schema's unique tenant/dedupe index and actual v1/v2 journal services in one transaction. One repeated source insert must be a duplicate, leaving2sources/2v1creates/2v2creates. This writer seam is explicitly not a claim of public staging ingest; normal staging ordered/duplicate/late behavior remains Root/source admission's separate lane.

The real public `AlertTaxonomyMaintenanceService.backfillTenant` first creates the baseline daily rollups. Then a fixture-owned AlertType configuration changes one custom type to suspicious, and public backfill performs the real Alert update + v2 correction transaction and rebuilds `alerts_daily`. Expected: source-a suspicious; exactly one correction at revision3, operational2→operational1/suspicious1, both daily totals remain1, Reports grouped incidents2/detections2, one projection mutation receipt. A repeated public backfill updates0alerts and creates no fourth journal row or second receipt. No private update/correction/backfill helper is invoked.

Real Mongo `ReportSnapshotsService` freezes the original actual Reports template before correction. After correction/repeat, the original complete data/HTML/native row must remain exactly unchanged. Before/after/final **whole fixture DB** manifests and independent literal expected counts are retained in `event-r10.actual.json`. No PDF or live-source chronology claim is substituted for that bounded result.

## R11 business case

Real public owner methods execute through an in-process replacement for TCP only: actual `AlertsDomainService` + actual AppService v1 read + actual v2 owner read + real Mongo Reports projection. There are no mocked incident summaries, no spied/replaced incident reader implementation and no synthetic v1/v2 response objects. Fixture topology inventories are real same-DB rows; unrelated domain owners explicitly remain unavailable.

After the same real classification correction, process-local mode sequence is **legacy→shadow→owner→legacy** with fresh explicit run IDs. Actual v1 append history stays operational2 while corrected v2 is operational1/suspicious1; both have2incidents/2detections. Every selected value and actual command is retained in a divergence table. Shadow must read both actual sources and select legacy; owner must never read legacy; rollback returns legacy data. A saved owner run must remain unchanged under legacy rollback and make no new owner read. The previous process mode and environment are restored in finally/afterEach.

The actual audit correctly says `not_comparable`/`different_revision_basis` for independent v1/v2 revision spaces. The packet does not fabricate matching bases or a `divergent` audit status. It records the actual classification difference beside that honest audit. This qualifies process-local selection/rollback at real-owner scope, not a live global rollout.

## Retention and acceptance boundary

Retain `event-remaining.jest.json`, full stdout/stderr/status, `event-r10.actual.json`, `event-r11.actual.json`, the exact source packet/pins and Root's temporary Mongo/runtime receipt. Require successful setup, exact1suite/2cases/all passed and both business receipts before any revised acceptance. Each receipt contains job database identity, actual raw scoped rows and frozen outcome hashes; no private URI is included.

No current R10/R11 award is claimed by preparation. Root combines actual passing Cloud receipts with the separately retained staging variants and decides the family status. Broad operator-label/source edits owned by others were preserved.

## Final Cloud candidate

Config: event-remaining.cloudbuild.json. Complete 408-file source closure: event-remaining.closure.json. Base 03c86d4f4edd0719c92107a5b9147c871b9eac57. Root must archive that HEAD and overlay the exact new test plus the listed Root-owned EN/AR i18n bytes; no uncommitted operator-label change is required. Closure is checked before install. The current native Reports e0b98 image is reference provenance only; these real-owner cases execute maintained source with the pinned Node builder and job-owned Mongo container, not a falsely claimed native Reports image execution. Cleanup runs after captured test/setup status, evidence is retained before the exact one-suite/two-test/zero-skip final gate. No submission or local execution performed.

Root helper closure correction: exact untracked report-generated-text.ts and .spec.ts now included as explicit Root overlays. Separate generated-text-quality-two-cases runs after dependencies, captures its own JSON/log/status, and has its own strict1suite/2passed/zero-failed/zero-skipped/zero-todo final assertions after retention. Event JSON remains independently exact1suite/2cases. Frozen complete closure now410files.

## Corrected packet after actual e6344256 setup failure

Root-declared pnpm patchedDependencies files are now pinned from base03c86d4f; no lockfile edits. Audited executed library builds: all plain tsc and all tsconfig support already pinned. Event suite now opt-in via REPORT_EVENT_ACCEPTANCE=1 in its dedicated Cloud step; absent activation normal Jest discovery skips it. Dedicated final gate still requires exact2passes/zero skips. Added separate history owner test and exact genuine EN/AR row inputs from qualified e3e54cc9 read, embedded with file hashes and copied to existing /workspace/r16-inputs route. Docker network alias reports-event-mongo satisfies history strict owner hostname guard. Three independent suites each require2passes; event/quality are never gated on history success. Retention and container cleanup remain before final gate. No local product execution or submission.
