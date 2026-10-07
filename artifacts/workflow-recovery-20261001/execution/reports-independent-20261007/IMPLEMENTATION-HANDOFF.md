# Reports UI implementation handoff — 2026-10-07

**Two-file patch prepared and focused control passed. Parent integration required; no rollout or family acceptance.**

Base exact candidate: `6d719c83e979f575fd2cee88fc4d15ce2a5c3244`. Copied source and patch live only under this lane's `implementation/`; primary source/index and integration checkout not edited. Both live candidate files still match their original copied hashes. `git apply --check` against integration checkout exited0.

Patch: `implementation/ui-repair.patch`, SHA256 `0cc8b8f85361d9fadf1dc938e1bf662fe6c3fa28f5046f36cbcc4382188f0560`.

Diff: TopBar1added/1removed; Reports11added/2removed. Current reviewed Web image from source42bd excludes this patch. Parent must integrate/review and rebuild/sign/deploy the affected Web image through canonical lineage before live recheck; this lane performed none of those steps. Implementation qualification SHA256: `4bbb4038464add94111ddc2dfede786916761a6375b3962cb1596d19a88eee81`.

| Observed defect | Exact candidate disposition |
|---|---|
| Unnamed site selector | Already fixed: TopBar `aria-label`301; retained. |
| Long selected name wraps beyond fixed-height border | Unfixed. Patch adds `[&>span]:truncate` only to TopBar site trigger307; full accessible name retained; shared Select untouched. Radix icon is direct SVG, so scoped span rule targets value. |
| Summary error lacks announcement semantics | Unfixed. Patch adds `role=alert` to existing Reports error wrapper. Existing customer-safe text retained. |
| Disabled action loses focus to body | Unfixed. Patch captures actual focused action button in shared `post`, restores after loading clears only if focus still on body. Focus moved to another control is preserved. No timing delay or new dependency. |
| Preview drops Site/window | Already fixed: Reports `buildReportScopeLink('/reports/template', payload)` plus `report-run.ts` parameter builder. Retained; no repeat implementation. |
| History/download UI absent | Already fixed: Reports history/read/refresh controls and tenant-authorized artifact routes. Retained. |
| PDF heading/tag metadata | Already fixed: native renderer `tagged:true`154 / `outline:true`155 plus prior language changes. Retained; actual stored PDF still unproved. |

Runnable control from repo root:

`rtk proxy node artifacts/workflow-recovery-20261001/execution/reports-independent-20261007/implementation/focused-control.cjs`

Actual PASS receipt: `implementation/focused-control-result.json`, SHA256 `06a7bd3548df0268ee6fc93a760686f2b281b203721b23b6b39b317712b85ec4`. Original copied React page fails alert/focus checks; patched page passes error announcement structure, completion focus on failure/success, and preserving focus moved to Site. Real Tailwind generates scoped nowrap/ellipsis/overflow CSS absent from original. TypeScript transpilation diagnostics passed. Existing React/JSDOM/PostCSS/Tailwind used; no framework added.

This is an **isolated mocked component/CSS control**, not connected acceptance, real browser layout, speech or 200% zoom proof. Chromium disabled-button blur is explicitly modeled by body focus because JSDOM cannot reproduce it. Earlier bounded attempts timed out because a failing DOM-object equality assertion caused allocation failure after JSDOM's ineffective disabled `.blur()`; test seam corrected, product patch unchanged. First interrupted attempt had no result. No app/image build, fixture service, ADB, native device or deployment launched.

Direct Jev review uncertain (.52 acceptable/.44 correction/.04 insufficient; confidence.28), not approval. Exact receipt retained. Self-review checked shared `post` callers (run/summary), preserved permissions, delivery, retries, state, full label, and existing history/preview edits. Existing shared loading model permits overlapping actions; no broader concurrency claim or repair made here.

## Summary/preview failure source trace

Candidate summary: Reports page `buildReportPageRequest('summary', payload)` sends only window/site → `/web-api/reports/summary` mutation/auth proxy → Gateway `/api/reports/summary` `ReportWindowSchema` and `report.summary.read` → gateway Reports service internal TCP client configured by `REPORTS_SERVICE_HOST/PORT` (variable named `alertsClient` is historical, not ownership proof) → Reports controller `reports.summary` → domain service `buildTemplateData` → owner facts/readers and frozen summary text. Candidate helper explicitly strips run-only email/idempotency fields. Preview uses GET template-data with query scope/key, owner snapshot, and paired HTML.

Observed generic errors cannot distinguish invalid old payload, denied scope, network failure, owner refusal or malformed response. Exact old deployed request body/status/owner error was not captured. **Native backend cause unresolved; no backend patch invented.** Candidate contract fixes are present, pending deployment/readback. Do not repeat old failed probes merely to collect the same generic text; next discriminating check is exact candidate route/status/body after rollout.

## Zoom and next execution boundary

Supported IAB capability list inspected without opening a page: only visibility and viewport. Viewport API accepts height/width only; no genuine browser zoom control. Prior shortcuts left1280/DPR1 unchanged. No raw CDP, CSS zoom, DPR emulation, resize or native-API workaround used. Genuine 200% zoom remains unqualified.

No new staging probes or report generation. The earlier custom-title/naming explanation was unnecessary: if contract lacks a title field, scenario name plus retained exact report ID suffice. Report allowance remains unused because CURRENT DEPLOYED send-disabled transport is unproved; title absence is not an authorization blocker. Parent owns current rollout and post-rollout admission. Recheck selector long-name geometry, alert/focus task, exact summary/preview scope and history/download through candidate UI once deployed, then real stored multipage PDF and speech/zoom tasks.
