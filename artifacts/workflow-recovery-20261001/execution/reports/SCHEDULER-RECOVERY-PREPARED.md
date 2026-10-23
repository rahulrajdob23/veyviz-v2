# R12 scheduler recovery — repaired and executed6 pass

Combined-source regression 2026-10-02: all6 actual scenarios pass again with recipient authority and public artifact repairs compiled, immutable `scheduler-recovery-real-mongo-2026-10-02T11-59-25.731Z-5de9bfad-a830-48aa-875a-92208cebb3ae.json`, log `scheduler-all-combined-recipient-guard.log`. Controlled provider/object/clock and cold-owner limits remain; no complete family or external delivery claim.

Root repair passes full55 focused checks/build and all6 actual cases in `scheduler-recovery-real-mongo-2026-10-02T10-53-22.144Z-5ee27574-a02c-42dc-a583-6e3075c20697.json`. Old expired tick resumes automatically using its persisted original context/identity; competing claims, frozen generation, lost ACK and non-idempotent uncertainty stay bounded. Original automatic-recovery failure retained; original runner preserved as `scheduler-recovery-before-automatic-repair.cjs`. First post-repair competing-owner failure was controlled adapter registration absent on one dispatcher; every owner now uses the declared same loopback leaf, not native unconfigured SMTP. Actual immutable PDFs persist. No physical kill, external delivery, GCS or full R12 acceptance. Original preparation below is historical.

Prepared 2026-10-02. Artifact-only ownership; no product source changed and no runtime test launched. JavaScript syntax check passed. This document is not an R12 acceptance receipt.

Frozen runner SHA256: `8c9264dc44e5eaa456b560e089bde82145b41808d30f8c9de1b6f820d7a29d12`.

From `E:/vw/veyviz-mobile-app-v2`, parent serial execution:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/reports/scheduler-recovery-real-mongo.cjs --case=crash-claim
```

This smallest baseline first claims a legitimate hourly due tick, abandons that owner without completing the tick, recreates the owner and connection, proves the still-active lease is exclusive, then calls actual `runScheduled()` at +6 fixture-clock minutes. The automatic oracle requires the original firing to be completed. Only afterward does it separately invoke the existing internal claim/run/complete methods for the original tick, testing token fencing and a single retained run/artifact/job/effect. Explicit internal replay cannot turn a failed automatic oracle into a pass. A reproduced gap exits 1 with status `failed_or_reproduced_gap`; a fixture failure is separately marked `failed` or `failed_setup`.

Full bounded preparation:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/reports/scheduler-recovery-real-mongo.cjs --case=all
```

Individual cases: `concurrent`, `manual`, `crash-claim`, `crash-generation`, `send-idempotent`, `send-uncertain`. Each gets a fresh UUID tenant; one UUID database is retained per invocation. Case operations have a 90-second deadline. Unique receipt filenames include timestamp and UUID and never overwrite existing evidence. The runner records source/dist/harness hashes, fixture clock, source audit, immutable snapshot hash, artifact metadata, natural source IDs, scheduler claims, delivery states, and independent cold query counts. It prints no internal token or provider credentials.

## Supported owner paths and oracles

| Boundary | Actual source | Runner action and independent oracle |
| --- | --- | --- |
| Schedule settings | `services/reports/src/domains/reports/reports.service.ts:214`; `services/reports/src/services/report-settings.service.ts:167` | Actual internally authenticated `reportSettingsSet()` writes real settings; no invented scheduler RPC. |
| Due decision and claim | `services/reports/src/services/reports.service.ts:933`, `:1183`, `:1247`; `models/scheduled-report-tick.model.ts` | Two independent owners race real `runScheduled()`. Actual unique-index Mongo tick claim; exactly one completed tick, frozen run, artifact, job, and sink effect. |
| Manual report | `services/reports/src/domains/reports/reports.service.ts:128`, `:163`, `:270` | Actual internally authenticated `run()` uses a stable caller key. Concurrent same-key manual calls and cold delayed replay keep one manual run and original interval. A same-period scheduled report is a distinct intended run today, so two logical artifacts/effects are expected for that mixed case. |
| Freeze and artifact CAS | `services/reports/src/services/report-snapshots.service.ts:42`, `:87`; `services/reports/src/services/reports.service.ts:1347`, `:1558` | Genuine `buildTemplateData()` queries Mongo and actual Alerts journal owner, freezes template/source audit/summary, and renders actual supported PDFKit bytes. Cold ReportRun and conditional local object records must agree. No completed report rows are seeded. |
| Recipient handoff | `services/reports/src/services/reports.service.ts:2591`, `:2676`; `services/reports/src/services/delivery-outbox.service.ts:205`, `:516`, `:644` | Only `createReportEmailAdapter()` is replaced with a persisted local provider leaf. Actual enqueue, natural key, lease, attempt, acceptance and lifecycle-event methods persist authoritative owner state. Automatic timer pump is paused to place deterministic faults; actual `processDueJobs()` is invoked. |
| Post-send restart | `services/reports/src/services/delivery-outbox.service.ts:727`, `:923` | Controlled failure of the real job acceptance update after the local provider has durably stored an effect. A new owner recovers after the actual lease expires. An explicitly provider-idempotent local adapter replays one receipt; non-idempotent SMTP semantics become `retry_dead`/`indeterminate` with one effect and no blind resend. |
| Report source audit | `services/alerts/src/domains/alerts/alerts.service.ts:365`; `services/alerts/src/app.service.ts:3175` | The in-process transport delegates to the actual authenticated Alerts domain/read methods over real Mongo. Fresh empty UUID input scope is genuine, not a fabricated report response. Scope/Analytics/history remain unavailable or partial. Retained R3/R4 ReportRun is cold-read for provenance only, never relabelled into the new tenant or copied as a product response. |

## Read-only source findings awaiting actual baseline

1. `runScheduled()` enumerates only the current due cron firing; there is no scan for old incomplete tick records. Its claim lease lasts five minutes, longer than the minute that identifies the firing. A cold owner six minutes after an hourly firing appears unable to resume that old firing automatically. Internal `claimScheduledTick()` can reclaim an old key if explicitly given it, which is a different boundary.
2. Manual `reports.run` owns a tenant/caller-key or UUID run identity. The domain does not accept caller `context.reportRunId` as authority. Scheduled identity is minute-derived. Period equality alone therefore does not establish a shared logical run or dedupe contract; this runner reports the actual distinct identities.
3. A real SMTP provider does not declare provider idempotency. After send acceptance cannot be persisted, the actual owner deliberately refuses automatic retry and records indeterminate acceptance. One local effect plus an indeterminate owner state is a safety proof, not proof of final recipient delivery or complete automatic R12 recovery.

## Prerequisites and proof limits

- Existing local Mongo replica set at `mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal`. No database drops, backfills, customer scopes, or external storage writes.
- Current compiled Reports and Alerts owners, installed runtime dependencies including PDFKit, and `r3-r4-real-owner.json` plus its retained frozen run. Root builds remain serial. Source and compiled hashes are captured separately; static hashes do not prove runtime acceptance.
- The renderer is actual supported PDFKit with its reduced-fidelity warning. Chromium design fidelity is not covered.
- Controlled local storage validates actual PDF SHA/size/report binding and persists one conditional object receipt. It does not prove GCS conditional generations, signing, or accessible links. Generated loopback links are explicitly unserved labels.
- Controlled provider leaves verify the attachment is the committed actual ReportRun PDF and persist effects before returning receipts. They never contact SMTP/email/WhatsApp. Idempotency of that fixture leaf cannot be transferred to a real SMTP provider.
- The clock and owner recreation are controlled crash seams, with real Mongo state and new connections. No physical worker abort, Gateway permission journey, or external provider delivery is claimed.
- Even all positive cases passing cannot promote full R12 while automatic old-tick recovery, accessible external artifact, or provider final-delivery boundaries remain unproved.
