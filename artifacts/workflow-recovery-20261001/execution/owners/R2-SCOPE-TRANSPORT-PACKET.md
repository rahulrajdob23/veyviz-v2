# Owner lane checkpoint, 2026-10-02

## Analytics executable reproduction and fix

Root cause: `AnalyticsService.mergeInfrastructureAlerts()` selected owner groups by converted array length. Legitimate Alerts `byFloorCategory:[]` and `byZoneCategory:[]` therefore fell back to copied Analytics legacy counts. One caller, `getInfrastructure()`, reads both owners concurrently.

New regression failed against existing code: expected empty groups; received copied legacy floor/zone count 9. Minimum repair tests raw owner-array presence instead of converted length. Missing owner-group fallback and transport-error propagation remain unchanged and have a runnable check. Focused gateway suite passes 20 tests (isolated client mocks; not connected owner acceptance).

Run from `services/api-gateway`: `rtk proxy node ../../node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/api/analytics/analytics.service.spec.ts`.

## R2 proposed contract

Draft strict schemas exist in `libs/contracts/src/report-owner-summary.ts`; no R2 owner implementation, transport helper or connected acceptance exists yet. New commands are `lpr.report_summary`, `recordings.report_summary`; extend `watchlist.report_summary` additively.

Request: tenant, site, distinct effective camera IDs, trusted allowed camera IDs, safe integer `[from,to)`; max 500 cameras and 31 days. Scope response must be the independently validated effective scope. Metadata per subsection: ISO `capturedAt`, nullable ISO `dataThrough`, completeness, basis and reason. No known watermark exists; null is mandatory rather than using capture time/latest retained event.

LPR current tenant-wide policy inventory is independent of entry-time visits and decision-time actions. Six decision values plus unknown; count deduplicated decision events and distinct decided visits separately. Deduplication uses persisted action ID, then principal/idempotency key for legacy retry identity. Existing entry-time summary is preserved. Watchlist current tenant-wide profile inventory is independent of retained historical match decisions. Existing delete path deletes Mongo matches when a profile is deleted; R2 needs to retain historical matches across profile deletion while tenant purge remains unchanged. Recordings intervals are clipped and unioned per camera; indexed coverage and independently confirmed available-object coverage remain separate. Object/URL pointers alone are never availability proof. Byte availability never establishes decoded playback; playback remains unavailable absent a playback proof.

## Scope transport decision requiring review

Source evidence: topology `cameras.list` protects internal token, requires tenant, filters `query.siteId` (and optionally `query.cameraId`) in `CamerasService.list()`. Page limit is 200; response rows carry `tenantId`, canonical camera resource `id`, local `cameraId`, `siteId`. `sites.list` is tenant-filtered and returns site id+tenant. Existing LPR uses a hardened local `createInternalTcpClient()` with TLS CA, minVersion TLS1.2, verification, environment configuration and test-only TLS fallback. Watchlist/Recordings lack a client creator. Shared package currently depends only on Zod; do not add Nest runtime dependencies there or import another service's source.

Jev direct review selected independent topology resolution over caller subset/echo (confidence 0.99). This is advisory; source verification above establishes available route behavior, not runtime connected acceptance.

Proposed minimum: dependency-free shared validator receives an injected async lookup callback. Owners use their own internal transport boundary. Resolve tenant/site existence first (including empty camera scopes), then bounded paginated `cameras.list` for that tenant/site. Reject any response tenant/site mismatch, malformed row, missing requested resource, unauthorized camera or truncation. Use canonical resource ID and existing supported local-ID alias consistently; normalize dedupe before response echo. At most 3 camera pages for 500-scope cap; requesting at most one extra page distinguishes a larger inventory from complete traversal. If paging exceeds bound, return unavailable/partial explicitly; never fabricate a complete empty scope. Topology timeout fails the summary read; Reports records unavailable rather than a zero. Validate before any inventory/period aggregation.

Transport code must reuse existing hardened configuration behavior in each owner package. A dependency-free shared TLS-options/client-config builder is possible without Nest dependencies; each owner supplies its installed `ClientProxyFactory`. Review required before implementing helper/transport, as root directed.

## Required executable checks after review

Schema rejects extra fields, unsafe intervals, >31 days, >500 cameras and unauthorized requested camera. Scope tests: two tenants/two sites, foreign/missing camera, malformed/wrong-scope topology reply, empty legitimate site, nonexistent empty site, truncated pagination, transport failure.

Real local Mongo owner integration uses separate UUID-named DB with retained fixtures; topology and storage adapters substituted in local checks are explicitly labeled. LPR golden zero visits/two policies, before-window entry/inside decision, two decisions/one visit/idempotent retry, exact-to exclusion. Watchlist three profiles/two matches and deleted profile retention. Recordings `[100,200)` indexed union80/gaps20; first+third confirmed media union50, unknown stays unknown, duplicate/boundary rows add zero; second camera has independent union.

No deployment, WhatsApp/email, customer data or staging mutation performed in this lane.
