# R10 late-event tail: prepared, not executed

Root admission is pending while W06 owns the heavy runtime slot. No R10 source write, native owner instance, projection catchup, browser, build, new store, identity/grant/session change, backfill, provider message or rollout was executed during this preparation. R10 remains open; this packet can add only the missing late-event observable.

The parent authorized preparing one business fixture in the retained isolated Reports store. The executor uses the existing `execution/lpr-effects/runtime.cjs` connection/deadline primitives and existing compiled `AlertsIncidentChangesService.appendInSession` and `ReportIncidentProjectionService.readFacts`. The source row is a labeled transactional fixture writer matching the retained native Mongo test seam. It is not a public Alerts creation/correction workflow or a human-authentication proof. No new orchestration server or storage privilege is required.

Read-only store inspection found `workflow_reports_forecast_49257e38aa3145bbac8bde52c7623446` at owner/projector revision 170, baseline complete, reset false, 170 source alerts/changes/detections, and existing UTC/Asia/Calcutta bucket cursors at 170. The retained report scope is tenant-a/site-a, resource-a/local-a, UTC, [1783641600000, 1790899200000). The executor fails before a write if this state or the required four existing late-event buckets changed. It also requires an unchanged baseline read and all pinned source/dist/helper hashes.

The one proposed transaction creates a unique `R10-late-<uuid>` source detection in the existing alerts collection with the existing incident/dimensions and old event-time, then invokes the actual Alerts append method. The expected new owner revision is 171. One native Reports read consumes that change. The oracle requires detection total +1, distinct incident total unchanged, only the existing hour/day detection buckets incremented for both retained timezones, no snapshot/reset, and every original source/detection/receipt row plus saved reports, incidents, catalogs and other collections unchanged. Full before/after EJSON custody is retained. Failure after commit retains failed-after custody and stops; it does not restore or delete data.

From the repository root, **only after root serializes and grants the native slot**:

```powershell
$env:R10_NATIVE_ADMISSION='granted'
rtk proxy node artifacts/workflow-recovery-20261001/execution/reports/R10-late-event-tail.cjs
```

Only after the actual main process exits 0, run one independent cold process using the exact absolute main receipt path returned by that command:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/reports/R10-late-event-independent-cold.cjs '<exact-absolute-R10-late-tail-main-uuid.json-path>'
```

The cold process starts no native owner and writes no database row. It independently rereads the whole store, verifies custody, the late event/change/detection/receipt and revision, scoped totals, bucket deltas, and frozen saved-report/incident/catalog/journal prefixes. A failed main is not admission for cold. Do not retry a committed tail as though revision 170 still applied.

Custody: [admission manifest](R10-late-tail-admission-20261005.json), [main executor](R10-late-event-tail.cjs), [cold reader](R10-late-event-independent-cold.cjs). Five selected source/dist pairs have recorded hashes and dist timestamps newer than source. This is bounded build provenance, not a complete dependency-graph rebuild or hermetic artifact proof. No build was started.

Retained evidence is reused, not replayed:

- [r3/r4 native owner receipt](r3-r4-real-owner.json): real hourly/daily growth, dedupe and frozen saved report facts/HTML.
- [native Mongo projection log](projection-mutation-real-mongo.log): transactional correction/day/floor movement, reassignment, delete, site movement, replay, cursor-write rollback, cold restart and bucket-cursor repair. These are consumer/source-writer seam proofs; a public correction workflow was not proved.
- [native recording coverage receipt](recording-coverage-admission-real-owner-2026-10-02T17-12-27.535Z-799aaec2-f539-42aa-96fe-6cdaa10366df.json): interval union 80000/gap 20000 versus raw sum 120000, separate cameras, SDK failure unknown, gap-fill current index 100000 and frozen saved reports after cold reads.
- [actual Analytics gauge receipt](summary-admission-real-analytics-2026-10-02T11-11-32.936Z-464a76fb-9c0b-44bf-9b4c-88434e1bdef3.json): latest count 7→27 with four saved reports frozen at 7. This retained route is legacy Analytics, not canonical v2; no new Analytics write is proposed.

The source-contract transition remains unsupported: the current Alerts page/snapshot caller and Reports projector are fixed to `alerts.incidents.changes.page.v2`; no registered native next-version producer/caller migration exists. Corrupting a stored cursor version would only prove a repair seam and must not stand in for a native upgrade. Public corrections use specific native maintenance paths; `alert-types.backfill` is outside this authorization. Actual native snapshot-gap recovery is not added by this tail and is not promoted from mock tests. No family acceptance follows from preparation or a late-tail pass.

Preparation checks passed: syntax for both executors; all recorded custody hashes and selected build freshness; scoped whitespace check; and an offline custody-guard check that accepts the permitted four-bucket delta and rejects a saved-report mutation. These checks started no owner and wrote no database row. Exact preparation check classifications are retained in [verification](R10-late-tail-preparation-verification-20261005.json).
