# R14 native retained-artifact baseline; public access missing

Artifact-only preparation. Root owns all launches. No source/build/runtime/test has been changed or launched here.

```powershell
# Syntax only:
rtk proxy node --check artifacts/workflow-recovery-20261001/execution/reports/artifact-access-real-owner.cjs
# Actual bounded runner, root only after review/build readiness:
rtk proxy node artifacts/workflow-recovery-20261001/execution/reports/artifact-access-real-owner.cjs
```

The runner intentionally exits **1** after a passing native subset because the traced public R14 refresh/history/authorization door is absent. Its immutable receipt distinguishes a native owner pass from unrun public requirements. Do not call this family complete or change this exit to zero simply to green the matrix.

## Retained real prerequisite

- Immutable source receipt: `scheduler-recovery-real-mongo-2026-10-02T10-26-34.660Z-09fae908-812c-4d5f-844e-0d51a1a2405d.json`.
- Database: `workflow_reports_scheduler_09fae908812c4d5f844e0d51a1a2405d`, loopback replica set51469.
- Tenant: `scheduler-d8aeb94e-291c-4257-ae41-c9176a3e8873`.
- Exact original run: `RPT-schedulerd-20261002T110000-000`, absolute `[2026-10-02T10:00:00Z,2026-10-02T11:00:00Z)`, all-site, English/UTC.
- Retained actual PDFKit bytes:4257, SHA256 `69df84d73c10c5ef493444726b71f6cf1db8ef81ec38ed3a42c1c237867361ea`.
- Original generation `396fe58d-0b7e-4126-9531-e987e154c3dd`, renderer `enterprise-pdf-v1:pdfkit`, bucket/key/binding taken from the source receipt and independently validated against native ReportRun plus `fixture_local_objects` cold reads.
- Current compiled Reports and Gateway owners and dependencies required. The runner hashes compiled ReportsService/StorageService/ReportSnapshotsService/artifact binding and Gateway controller, plus source receipt and these two files.

## Every artifact caller traced

1. `services/reports/src/services/storage.service.ts`: `inspectReportArtifact` parses receipt metadata, recomputes report binding, compares exact committed identity, reads the verified generation and hashes actual downloaded bytes. `signReportArtifact` binds generation and creates an expiring read URL through the storage SDK leaf.
2. `services/reports/src/services/reports.service.ts`: the only runtime caller of `signReportArtifact` is public **service method** `run`. It first reads/builds the frozen template, reads tenant/run receipt, verifies stored bytes, conditionally saves the same artifact receipt, verifies again, then signs. An existing committed object's404 is thrown; it cannot fall into first-render creation.
3. `services/reports/src/services/report-snapshots.service.ts`: `readRun` filters exact tenant+reportRunId; `read` rejects different frozen scope; `saveArtifact` accepts the already saved first writer only if its exact identity matches.
4. `services/reports/src/domains/reports/reports.controller.ts` and `reports.service.ts`: authenticated internal `reports.run` constructs its own relative request identity. There is **no artifact read/refresh/history command**. The prepared replay uses the original absolute context directly at the actual service method boundary, as the supported internal scheduled replay does.
5. `services/api-gateway/src/api/reports/reports.controller.ts` and `src/services/reports.service.ts`: run/summary/upload/template/recipients/deliveries exist. There is **no public artifact route** or original-run read/refresh proxy. Strict public run input cannot accept `reportRunId/from/to`; the runner asserts actual compiled schema rejection and records compiled route metadata.
6. `apps/web/app/[locale]/reports/page.tsx`: records current reportId, summary and delivery status; exposes template navigation and delivery retry. There is **no saved artifact/history/version opening or URL refresh caller**.

## Runnable finite subset

| Sequence | Actual oracle | Limit |
| --- | --- | --- |
| Original receipt cold read | Exact tenant/run/snapshot/binding, PDF header/size/hash/generation | Actual retained source; no copied or invented PDF |
| Native storage inspection | Metadata and bytes through actual StorageService verified against cold Mongo | SDK transport is local controlled leaf, not GCS |
| Original absolute run replay | Same reportId/filename/version, emailfalse, existing bytes; render/upload counts0 | Internal owner replay, not public refresh |
| URL expires; independent cold owner replay refreshes | Old local URL403; fresh local URL200 and exact original4257 bytes; same immutable artifact, different expiry | Controlled local HMAC signer/expiry clock, no service-account signing |
| Wrong tenant snapshot read | Native owner refuses before signer invocation | Tenant-keyed snapshot isolation; not Gateway camera/principal authority |
| Changed frozen site scope | Actual owner409 before signer/object write/render | Actual frozen scope refusal; not an invented IAM grant |
| Missing committed object leaf fault | Native404, no key in safe message, no signing/render/replacement write | Fault injected only at object SDK leaf; source object never deleted |
| History after each variant | Whole original ReportRun and conditional object hashes unchanged | Safe readback/history preservation; no public UI history route |
| Public original-version selection | Actual strict run schema rejects arbitrary original run/interval selectors; route inventory recorded | Public refresh/download/denied-IAM checks remain unrun, R14 fails acceptance |

## Exact product gap for a follow-up owner contract

A narrow reviewed owner access contract must resolve a saved run by authenticated tenant+runId, expose original scope/version to a trusted Gateway authorization check, and read/refresh only its committed artifact. Gateway must apply the actual permission plus frozen site/camera authority **before signer invocation**, return safe unavailable/missing states, and never derive a replacement fresh run or infer authority from caller-supplied site. An opaque owner refresh/read link can then support cold history/version UI. This document proposes no schema or source implementation; root/owner source lane owns review and repair.

No public authorization success is manufactured. There is no fulfilled product response, substitute fake owner persistence, browser identity seam, storage upload, physical deletion, delivery enqueue, provider call or external network. The only server is verified127.0.0.1. Native Reports storage methods are unchanged; their SDK leaf is backed by the genuine retained object bytes and constrained to that exact key/generation. Renderer instrumentation counts and invokes the original method if reached; it supplies no fake PDF. Original receipt, DB and files stay retained and unchanged. No existing output file is overwritten; each launch writes a unique timestamp/UUID receipt with the explicit gap and exit1.
