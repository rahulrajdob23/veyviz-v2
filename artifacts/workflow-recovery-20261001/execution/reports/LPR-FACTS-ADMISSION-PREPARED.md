# R04 native LPR facts admission

Prepared only. Parent owns serial launch; this is not a runtime pass or full R04 acceptance.

From `E:/vw/veyviz-mobile-app-v2`:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/reports/lpr-facts-admission-real-owner.cjs
```

Requires existing replica-set Mongo `mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal`, installed root dependencies and fresh host LPR, Topology, Alerts, Reports, shared and contracts output. No PostgreSQL, Redis, Docker, credentials, deployment, external worker, provider, browser or database startup. Reports loads its actual nested runtime output under `services/reports/dist/services/reports/src/`. Existing `execution/lpr-effects/runtime.cjs` is reused unchanged for actual LPR owner/model/controller creation, clock seams, loopback TCP and Mongo setup. Port allocation uses the existing exported freePort in execution/ai-sync/runtime.cjs; both helper hashes are recorded and checked for changes.

One fresh UUID database, `workflow_lpr_facts_<32hex>` (51 characters), retains fixtures and two native report freezes. The owned tenant and unrelated tenant are unique UUID scopes. Native Topology camera/site schemas hold declared synthetic inputs; actual `sites.list` and stable paginated `cameras.list` TCP handlers validate LPR membership and Reports whole-site scope. The synthetic RTSP URL is never opened. Trusted internal principal/camera grant envelopes are input seams; no human IAM or machine certificate acceptance is claimed.

The expected table is declared before owner writes. With a one-hour half-open window `[from,to)` ending one minute before the runner starts:

| Supported owner write | Time | Expected period contribution |
|---|---|---|
| First recognition/visit | `from-1000ms` | 0 entry-time visits |
| Six unique `recordVisitDecision` calls on first visit | `from+1000...6000ms` | 6 decision events, 1 distinct decided visit, each supported state exactly 1 |
| Second recognition/visit with no decisions | `from+9000ms` | 1 entry-time visit, 0 decision events |
| Seventh distinct `resolved` decision on first visit | exactly `to` | Excluded from period decision totals |

The six states are `denied_entry`, `authorized_once`, `authorized_by_manager`, `false_read`, `escalated`, `resolved`. Actual `LprWriteController` and authority/materializer/outbox methods author the rows. An independent cold Mongo connection checks two visit entry times, six distinct action IDs plus the exact-to seventh, and the second visit's empty decision history. No action/source/completed row is directly fabricated. Owner clocks use the existing process-local `withClock` seam; host clock is unchanged.

Four policies are created through the supported owner controller, one in each current mode: log-only, monitor, restrict, auto-allow. A fifth policy belongs to an unrelated tenant. Actual `LprReadController`/`LprReadService` with native `LprWorkflowStore` executes `lpr.report_summary` over real Mongo aggregation and real Topology scope. The selected tenant yields visits1, decisionEvents6, distinctVisits1, six categories1, current policy inventory4. The unrelated tenant independently yields inventory1 and visits/decisions0. Policies remain explicitly current and tenant-wide; they do not become selected-site or period detection claims. Entry/decision facts retain `partial`, null `dataThrough` and the owner's reason because retained data has no completeness watermark. Capture time is not a watermark.

Wrong-site, wrong-camera and empty-permission summary requests must reject through the actual validators. Their actual sanitized RPC errors are retained without prescribing a new status contract. A wrong internal token must also reject. Independent digests of LPR visit/recognition/policy/outbox collections must stay unchanged. No owner authorization response is substituted.

Actual Reports requires its selected Alerts incident journal owner to generate a report, so the runner starts a genuine empty Alerts journal TCP owner. That owner creates no Alert/journal or external effect. The LPR escalation client is separately captured against a truly unserved loopback port; the native attempt leaves a truthful pending notification intent. A bounded TCP refusal probe ensures ephemeral fixture owners have not claimed that port. Analytics, Watchlist and Recordings use the unserved endpoint; the Forensics gateway is unset. Native Reports records those sources unavailable; `summaryInput` stays null. No fabricated available Analytics7 response or `GenerateSummaryInput` is supplied. Native LPR command/Analytics-summary intents remain pending; secondary dispatch/recovery and Operations Ledger effects are outside this aggregate proof.

`ReportsService.buildTemplateData` calls the actual owner clients and `ReportSnapshotsService.freeze` persists its native checked catalogue and aggregate site facts. Independent readback verifies exact entry/decision time bases, all decision categories, tenant-wide current inventory, partial historical coverage and the actual canonical camera access scope. Plate text, actor identity and source visit IDs must be absent from the frozen report. Storage/LLM/delivery are disabled; no PDF, provider or browser proof is claimed.

The supported owner then updates monitor policy to restrict and adds one authorized-once action to the second visit with an in-window fixture action time. Native readback becomes decisionEvents7/distinctVisits2/authorizedOnce2, inventory4 with monitor0/restrict2. A cold Reports owner reopening the original run must retain its exact snapshot hash and original facts. A new run over the same window must see the updated owner facts, while unavailable sources and null summary input remain truthful. No report freeze or summary success row is directly seeded.

Preflight pins 32 selected source hashes, including the actual ReportSettings service and model, checks compiled timestamps, records source/dist/runtime-helper/harness hashes and refuses source/dist/helper changes during execution. Reports recipient-site fields were reviewed as contextual additions after the parent's confirmed package freeze/build (`lpr-facts-current-settings-build.log`); only that service pin was advanced and the used model pair added. No delivery path runs here and no R13 recipient-site acceptance follows from these settings hashes. Missing/stale output fails visibly; parent should rebuild rather than bypass. Each run writes unique immutable timestamp/UUID receipt and stage files, retains failure evidence and fixtures, and does not overwrite a latest pointer. Per-stage deadlines plus a 180-second process watchdog bound runtime. Preparation `node --check` and source/dist freshness inspection passed; no owner/test/build/runtime was launched.

This is native LPR aggregate admission and freeze evidence only. Policy-hit execution, physical plate inference, identity infrastructure, reports delivery/storage, browser and full R04 acceptance remain separate gates.

Actual root execution: first runtime preflight failed0 at missing exported r.freePort; retained lpr-facts-admission-2026-10-02T12-57-34.896Z-dd905d7c-4bb3-43d2-a386-d662340b84c3.json. Existing actual exported AI helper imported, both helpers hash/change guarded; no owner/source/oracle weakening. Corrected actual runtime all6 PASS: lpr-facts-admission-2026-10-02T13-00-20.619Z-3f5e3d9b-4840-4478-9f24-2b7972689384.json. Exact native decision/period/currentinventory separation, foreign tenant and wrongscope/internaldenials, frozenaggregate noPII, mutation/cold same-run original/newrun updates. No delivery/PDF/browser/fullfamily acceptance.
