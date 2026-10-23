# Evidence inventory — workflow recovery (2026-10-01)

Scope: saved plans, checked-in browser specs/configuration, and saved deployment/QA records only. No tests or live endpoints were run for this inventory. The repository instructions distinguish local/mocked checks from connected staging acceptance; nothing here promotes a mock assertion to runtime proof.

## Plan work areas

Source plans:

- `C:/Users/rahul/.codex/visualizations/2026/09/26/01a0def6-b8a4-7713-8fcc-155b764d4c74/VEYVIZ-CONNECTED-WORKFLOW-FIX-PLAN.md`
- `C:/Users/rahul/.codex/visualizations/2026/09/26/01a0def6-b8a4-7713-8fcc-155b764d4c74/VEYVIZ-CONTINUING-IMPLEMENTATION-PLAN.md`

The connected-workflow plan numbers ten areas (`## Implementation plan`, `### 1–10`, lines 4–156): (1) Drawing rule names and Alert Type mapping; (2) independent queue/crowd conditions from one observation; (3) AI-initiated topology sync/readiness/MQTT wakeup; (4) Alerts-owned incident counts reconciled with Analytics; (5) LPR Visit Inspector without synchronous Operations Ledger; (6) Meta WhatsApp delivery proof; (7) Watchlist, Recordings and face-search acceptance harness; (8) operator UI fixes; (9) restore sidebar-obstruction fix; (10) test and rollout order. The headline acceptance requires saved decisions to survive publish, remote AI sync, incident creation, navigation, refresh and retry; Alerts and Analytics agree on incident count; an unavailable optional service cannot fail a durable operator choice. It expressly requires feature-specific staging journeys; mocked browser and local unit checks alone do not accept the release (plan lines 6–10).

The continuation's pending-work table numbers work areas 0–13 (plan lines 23–40): (0) deploy/verify baseline; (1) alert detail and filter persistence; (2) LPR Visit Inspector; (3) Drawing-to-Alert-Type mapping; (4) independent queue/crowd; (5) AI topology sync/readiness/MQTT; (6) WhatsApp/email delivery truth; (7) Watchlist; (8) recordings ingest/index/playback/handoffs; (9) face-search owner adapters/workflow; (10) Analytics validation; (11) site-wide Reports; (12) genuine multi-role UAT; (13) connected final acceptance. The table labels several as pending/partial at plan creation, not as current status.

Further numbered continuation sections: §3 common delivery method; §4 shared staging fixture pack; §5 Release 0 baseline; §6 Release 1 alert UX; §7 Release 2 LPR; §8 Release 3 Drawing mapping; §9 Release 4 independent rules; §10 Release 5 AI sync; §11 Release 6 delivery truth; §12 Release 7 Watchlist/Recordings/Face Search; §13 Release 8 Analytics; §14 Release 9 Reports; §15 role/tenant acceptance; §16 final connected journey; §17 hard gates; §18 per-release evidence; §19 backlog; §20 review record. These are detailed phases of the same work, not separate proof that the phases completed (plan headings lines 42–619).

### Named LPR decisions and acceptance

The plan says “all six decisions” without enumerating their names. The current browser suite supplies these exact action/decision pairs and consequences (`apps/web/tests/e2e/lnpr.spec.ts:1224–1238`):

| Button | Saved decision | Stated meaning |
|---|---|---|
| Denied entry | `denied_entry` | Adds denied-entry decision to this visit history. |
| Authorized once | `authorized_once` | Visit history only; does not open/control gate. |
| Authorized by manager | `authorized_by_manager` | Visit history only; does not verify manager or control gate. |
| False read | `false_read` | Visit history only; does not delete detection. |
| Escalated | `escalated` | Adds escalation and asks Alerts to create alert; delivery is separate. |
| Resolved | `resolved` | Adds resolved decision to visit history. |

Plan requirements include durable save and readback before final success; optional Ledger disabled by default and no client/call/claim/retry/new pending Ledger effect while disabled; escalation and Analytics via retryable durable secondary effects; cancel writes nothing; same idempotency key across uncertain timeout/retry and new key for each newly confirmed action; pending action-specific UI, readable failure/retry, saved-state readback, and “Saved; latest details unavailable” if readback alone fails; no inferred historical decision; evidence states `None`, `Processing`, `Available`, `Link expired`, `Access denied`, `Unavailable`; stale totals retain last-updated time and retry; vehicle policy kept distinct from current visit/gate control; Mongo policy upsert avoids duplicate `createdBy` in `$set`/`$setOnInsert` (connected plan lines 95–110; continuation §7, lines 147–194). Continuation tests explicitly require all six actions with Ledger unavailable, cancellation, duplicate click/timeout idempotency, readback failure, policy create/update/delete, side-effect failure resilience, mobile/keyboard/stale-data checks.

## Acceptance requirements carried by the plans

- **Notifications:** routing follows severity, with one approved WhatsApp template whose fixed slots are site/type/camera/location/time; policy details not settled by the template decision remain separate. Treat provider response as Submitted/Accepted, not delivery. Persist provider message ID; authenticate callbacks (`X-Hub-Signature-256`), resolve tenant from configured phone identity, apply only forward status transitions; absent callback remains unknown. Show Submitted/Delivered/Failed with provider time/reason. Prove one authorized WhatsApp recipient and one test email; capture alert/incident/job/provider IDs, callback and final UI; test invalid media/credentials, retries, timeout and duplicate/out-of-order callbacks (connected plan lines 112–119; continuation §11 lines 321–346).
- **Watchlist:** enable profile with owned reference image; verify AI sync and positive, non-match, below-threshold, duplicate results; positive result must show person/camera/time/evidence/Alert Type, one incident and one notification; disable/edit/delete propagate; validate image, permissions, site scope and second-tenant denial (connected plan lines 121–130; continuation §12 lines 350–359).
- **Recordings:** upload/index a real short playable clip through recording owner; find by exact site/camera/time and play same asset from Recordings, Dashboard alert, Alert detail and LPR; cover pending/partial indexing, missing object, expired signed URL, denied access, playback failure/retry and time bucket/offset; no raw storage URL to client/log/export (connected plan lines 121–130; continuation §12 lines 361–370).
- **Face search:** owner-backed authorization and result application (not just enablement flag); real search job consumed by controlled AI with partial/final/no-match/error cases; cancel/retry/duplicate/late result, worker restart, permission/site isolation, evidence and recording handoff; separate workflow proof from accuracy benchmarking (connected plan lines 121–130; continuation §12 lines 372–380).
- **Permissions:** use separate admin, operator, viewer, site-restricted, no-access and second-tenant identities. For each prove sidebar, direct URL, API authorization, site/camera scope, write refusal and deep-link denial. A hidden button is not permission proof; viewer is read-only and site-restricted users must not see or fetch another site's data (continuation §15 lines 516–538).
- **Connected acceptance/evidence:** the full journey verifies atomic publish/exact AI applied revision, below-threshold and each queue/crowd combination, duplicate retries, incident quiet period, evidence/handoffs/filter persistence, one email and WhatsApp lifecycle, Alerts/Analytics membership, report figures, role allow/deny, degraded states and rollback. Hard gates include tenant leak, permission bypass, lost durable decision, duplicate detection/notification, false AI-applied acknowledgement, unopenable evidence represented available, unreproducible report or broken rollback. Every release retains SHA/digests/run/revisions, fixture manifest, tests/traces/screenshots, owner readback and reconciliation; gaps say Not Tested (continuation §16–18, lines 540–593).

## What the checked-in browser tests actually assert

### Product-wide readiness

`apps/web/tests/e2e/product-readiness/product-wide-readiness.spec.ts:9–32` lists 14 routes and one read endpoint each, including LPR, Watchlist, Recordings, Reports, IAM and Forensics. `:34–42` skips unless both `E2E_PRODUCT_READINESS_RUN=1` and `E2E_PRODUCT_READINESS_AUTH_READY=1`. `:46–64` asserts route status below 500, non-empty body, no generic runtime-error text, and read API status below 500. Example: `expect(response.status(), ...).toBeLessThan(500)`. It does **not** assert route-specific records, correct figures, writes, notification lifecycle, owner readback or role/site isolation. This spec is a non-mutating availability smoke only.

### Recordings deep link

`apps/web/tests/e2e/recordings-deep-link.spec.ts:11–48` seeds a local admin session and forensics stubs, mocks the list and linked recording, and returns the literal body `test-media` with HTTP 206 for the clip. It asserts the requested linked ID is displayed as a video source and that list queries retain camera/from/to. `:58–75` mocks a 404 and asserts an unavailable message, no dialog, and one retry. This proves UI/deep-link behavior under synthetic responses; it does not upload/index real media, play an actual clip, expire signed access, or verify real denial behavior.

### Reports template

`apps/web/tests/e2e/report-template.spec.ts:15–60` mocks template-data and HTML endpoints, checks selected-site scope and refresh. `:65–160` checks fixture arithmetic and preview labels/values; sparse fixture behavior is tested at `:164–203`. `:206–326` mocks recipients/run/delivery/summary, then checks masked recipient, hidden private values, output, deterministic payload and idempotency handling; `:328–398` mocks recipient recheck/empty-recipient handling. These are fixture/UI/payload assertions. They do not establish that a connected report's values are sourced from owner APIs or reconcile against live records.

### LPR browser tests

`apps/web/tests/e2e/lnpr.spec.ts:400–697` provides route stubs for legal/IAM/cameras/alerts/analytics/LPR/media and visit decision endpoints; `:531–555` records and returns mocked decision/history responses. The six-action acceptance loop is at `:1224–1308`: it checks consequence, visit-only scope, plate/visit, cancel-with-no-write on first action, selected-button saving state, another action disabled, request decision, and mocked “saved and read back” UI. Other focused mock cases cover decision uncertainty/effects/permissions; examples include `:1180–1214`, `:1320–1388`, `:2238–2289`. They use `seedLocalSession` and intercepted endpoints, so they prove client contract/UX behavior against stubs, not persistence or authorization in a connected owner service.

`apps/web/tests/e2e/prod-lpr.spec.ts:119–171` is different: it uses `E2E_PROD_ADMIN_*` credentials, visits `/en/lnpr`, and checks admin route health, expected empty/list state, Inspector, session state and evidence trail. It does not submit one of the six decisions or test its persistence. `apps/web/tests/e2e/product-readiness/lpr-public-smoke.spec.ts:166–175` is a read-only authenticated tenant route check (HTTP 200 JSON), not decision workflow acceptance.

## Saved staging baseline and QA records

- `artifacts/deploy/veyviz-staging-greenfield/20261001T115537Z/helm-release-status.json` records source commit `b275164d7d41117ce8c6681eca31cb682ec16dee`, namespace/release `veyviz-staging`, revision **139**, status `deployed`, `complete: true`, observed `2026-10-01T15:17:46.3277679Z`. This establishes the saved Helm observation and source attribution only; it does not establish present runtime health or feature acceptance.
- No separately named 330-second stability report was found in the run directory. `workloads-live.json` does contain a saved observation with `ok: true`, `violations: []`, and `observationSeconds: 330`, observed `2026-10-01T15:23:19.559Z`. It is a finite workload observation for the named namespace/release; it does not report a source SHA or establish feature-specific acceptance or present runtime state.
- The `release-run.json` source and executor records both say `pushedReachable: false` while each records commit/upstreamCommit `b275164d7d41117ce8c6681eca31cb682ec16dee` and `clean: true`. Treat this as a provenance discrepancy to investigate; it does not by itself prove the deployment was unpushed. The Helm status record attributes revision 139 to that source commit.
- There is no smoke/matrix result in the 20261001 deployment directory. Saved protected-route matrix logs are older and disagree by run; keep each result separate. `docs/Veyviz_Operator_First_Programme/execution/evidence/staging-baseline-prod-matrix.txt` reports 2 passed / 1 failed, with the failure `Missing viewer username env` (the test run is 3 tests; no admin failure is recorded there). `artifacts/history-retention-20260925/qa/prod-matrix.txt` reports 1 passed / 2 failed: admin `/dashboard` flagged missing message `analytics.operatorFacts.mallPeopleEstimate (en)`; viewer username env missing. `artifacts/history-retention-20260925/qa-final/prod-matrix.txt` reports 1 passed / 2 failed: admin `/analytics` flagged two console HTTP 403s; viewer username env missing. `artifacts/history-retention-20260925/qa-final/auth-entry.txt` records 10/10 passed, and `artifacts/history-retention-20260925/qa/auth-entry-focused-rerun.txt` records 1/1 passed after a prior teardown issue. These historical records are not current runtime proof.

## Relevant commands/configuration discovered (not executed)

- Root `package.json:162`: `pnpm run e2e:staging:matrix` → `node tools/quality/run-staging-route-matrix.mjs`.
- Root `package.json:188`: `pnpm run release:docker:verify` → local Docker Compose verification script (requires configured local VM environment; not a connected staging check).
- Root `package.json:201`: `pnpm run test:e2e:runbook` → local E2E runbook.
- Web `apps/web/package.json:11–19`: `pnpm --filter @veyviz/web exec playwright test <spec>` or Web scripts `test:e2e`, `test:e2e:smoke`, and `test:e2e:release-signoff`.
- `apps/web/playwright.config.ts:4–24` runs Chromium, one worker, and normally starts the local E2E Web server. `apps/web/playwright.shared.ts:3,20–51` uses `E2E_WEB_BASE_URL` or defaults to `http://127.0.0.1:3100`; tests with explicit route mocks remain mocked even with the server booted. A connected staging run must explicitly disable the local server per the runbook/environment contract.
- The product-wide readiness spec separately requires the two opt-in variables above and uses a Playwright `request.get` against configured base URL, but only checks `<500`, not semantic correctness.

Evidence limits: inventory is based on source and saved text/JSON. No present service responses, live callback, live role test, media upload, or fresh smoke/matrix result was collected.
