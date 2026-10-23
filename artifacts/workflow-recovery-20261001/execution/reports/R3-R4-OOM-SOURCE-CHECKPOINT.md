# Source freeze while host memory is exhausted

Root requested no further shells/suites and a stop-safe checkpoint. Existing owner fixtures remain retained. No deployment, external notification, credential mutation or cleanup occurred.

## Accepted proof before the latest deltas

- D2 five focused suites / 60 PASS: `v2-all-final.log`.
- Actual Analytics -> durable sender -> authenticated Alerts TCP -> real owner Mongo, including lost acknowledgement after owner commit and restart duplicate receipt: `v2-alerts-connected-after.log` / JSON. Adapters for notification/provider/storage/workflow are controlled and do not send externally.
- Reports prior R1/R2/R5, actual Alerts deadline, GCS/Mongo artifact and real owner coverage facts remain in `EVIDENCE.md`.
- Drawing R4 pure helper 13 PASS/build and mutation oracles are recorded by its owner in `R4-FORECAST-HELPER-EVIDENCE.md`; this is not runtime forecast availability.

## Latest unverified Analytics deltas

`measurement-v2.service.ts`: emittedAt future skew and safe-integer acquisition checks. `measurement-config-projection.service.ts`: validate rule timezone. `measurement-v2.service.spec.ts`: real outbox-persistence rollback for frame/config transaction and counter control with both display flags off, same-epoch regression/new-epoch discontinuity. These were added after 60 PASS; latest attempt failed before tests during confirmed host OOM. `v2-faults-counters.log` retains Node dependency-read failure; PowerShell CLR startup failed 8007000e. Existing controller LF convention restored exactly.

Smallest pending serial check (after memory recovery):

```
rtk proxy node artifacts/workflow-recovery-20261001/execution/reports/run-v2-focused.cjs
rtk proxy node node_modules/typescript/bin/tsc -p services/analytics/tsconfig.build.json
```

## R3 concrete source integration, unverified

Modified `services/reports/src/services/reports.service.ts`, `report-incident-facts.ts`, `report-incident-projection.service.ts`; added `report-source-reconciliation.ts`.

New runs select explicit `REPORTS_INCIDENT_SOURCE_MODE` legacy/shadow/owner, default owner. Owner failures never invoke the legacy path. Shadow reads both and selects legacy only under its declared mode, with no fallback on failed owner read. Old frozen runs return before reading this mode. Counts remain detection-event-time grouped membership; no open/closed lifecycle metric is invented.

Owner and legacy facts now retain bounded member IDs, revision basis, revision, coverage and overflow evidence. Shadow freezes source/window/metric diagnostics. Independent journal-v1 and changes-v2 revision spaces remain not_comparable, even when counts coincide. Comparable same-revision evidence can distinguish membership, totals, buckets and dimensions. Missing source, identity, same-revision proof or completeness remains not_comparable. Missing close feed alone does not block these count-only metrics, per Astra scoped ruling.

Required next specs: mode default/invalid/selection, missing source, different independent revision basis, equal totals but different IDs, correction/reassignment dimensions, incomplete/overflow evidence; service no-fallback and saved-run mode reversal. Existing real projection abort/cursor/restart/repair/correction/delete/reassignment/overflow tests remain required. No R3 family completion claim.

## R4 typed adapter, not yet wired to Reports runtime

Added `report-forecast-owner-adapter.ts`. It requires a strict exact historical tenant/site/camera scope, owner throughRevision/source version, contiguous completeFrom/completeThrough event-time interval, and durable owner checkpoint provenance. Existing baselineComplete or retained revision is insufficient. Missing descriptor produces an unavailable frozen diagnostic. Synthetic manifest authority is rejected by default and allowed only by an explicitly invoked local helper fixture seam; it never means tenant readiness. Daily bucket bounds and fixed revision are checked before invoking the approved pure forecast method.

Remaining integration: register/call an actual authenticated scoped history reader only when real owner coverage authority exists; attach the result to the frozen template, add safe render/contract support and integration specs. No existing field proves 84-day event-time coverage. Do not introduce oldest-record/config-derived completeness. An isolated actual-owner 84-day fixture plus explicit synthetic manifest can prove adapter/render integration after memory recovery, not general owner retention authority. Latest adapter has not been built or tested.

Smallest Reports check after source/spec integration resumes:

```
rtk proxy node node_modules/typescript/bin/tsc -p services/reports/tsconfig.build.json
```

Then run only the new reconciliation/adapter specs and existing projection/service affected tests serially. Do not count an old Web build as proof for new report metadata/rendering. Root owns context, generated command catalog and architecture inventory.
