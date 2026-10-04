# Assigned-site recipient connected browser

Prepared only. Root owns serialized execution and current Web/Gateway builds. No launch, build, dependency installation, deployment, or external message occurred during preparation.

From `E:/vw/veyviz-mobile-app-v2`, after current native Reports/Gateway builds and the Web build:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/reports/recipient-site-connected-browser.cjs
```

Prerequisites: the owned Mongo replica set at `mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal`; unused loopback ports 3001/3100; installed Chromium/Playwright; fresh `apps/web/.next/BUILD_ID`. The runner checks every imported owner source/dist modification time and hashes those pairs; it also checks the seven affected Web product sources precede BUILD_ID. Stale compiled code fails before owner/browser execution. Existing `notifications-ui/local-upstreams.cjs` is reused read-only and hash recorded; its DNS mapping affects only the Web child process, preserving native upstream allowlists.

The runner creates a unique bounded `recipient_ui_<UUID>` database and UUID tenant. Actual `SiteSchema` fixture rows siteA/siteB are persisted, with an empty native camera registry. Actual Topology domain/controller serve site reads over authenticated TCP. Actual Reports settings/domain/controller validate assignments using that native owner, persist via `ReportSettingsService`, and expose settings over TCP. Actual Gateway Reports/Sites controllers, proxies, Zod DTOs, RolesGuard, PermissionsGuard, permission-resolver injection, I18n and ProblemDetailsFilter remain active. Native local E2E session/IAM/legal admission and the explicitly controlled Gateway identity/grant leaf are declared fixture seams, not Keycloak/live IAM proof.

Five serial browser variants:

1. Actual editor starts B-only with a second unassigned recipient. Removing B and assigning A using a focused checkbox/Space performs real BFF/Gateway/native writes. A fresh Mongo connection with native settings reader and page reload confirm A, enabled/useConfigured flags, and the unassigned warning.
2. Report site A is unavailable for B-only configuration; the actual A edit enables its Send checkbox. Site B, all and unknown remain disabled after A-only assignment. Checking the checkbox never submits a report.
3. Browser goes offline with cached A, adds a new recipient through the actual editor, and queues an emails-only write. A separate real guarded owner request revokes A while offline. Actual online replay adds the email while preserving the current empty server assignments; cold owner and reload must show no restored grant.
4. Arabic 390px actual settings control checks RTL, localized structural labels, keyboard mutation, cold A+B readback, and whole-page horizontal bounds. A diagnostic screenshot is retained. Normal synthetic fixture addresses/site labels are bounded; this does not claim arbitrary long content coverage.
5. Native viewer UI redirects from Settings to `/en` (Dashboard) and has no recipient editor; actual viewer mutation is 403, other-tenant site configuration is 400, and supplied tenant authority is 400. Native settings and source counts stay unchanged. The foreign identity leaf receives general admin permission deliberately so refusal depends on actual tenant-owned site validation.

Every diagnostic cold read creates a fresh Mongo connection and invokes native `ReportSettingsService`; it counts the native model-declared report run/job/attempt collections and foreign settings. All must remain zero except the owned settings/site fixtures. The private loopback GET is keyed with a synthetic fixture capability and never writes. No product page/API route is fulfilled or manufactured. Settings are changed only through actual authenticated domain/public routes; the only direct fixture writes are the two owned native Topology SiteSchema inputs.

Generation, committed PDF/attachment authority, SMTP, retry/provider effects, camera/report fact admission and product forecast coverage are outside this browser subset. SMTP credentials/storage are removed; schedule is disabled; no outbox worker is constructed; no report request is submitted. Independent actual recipient-site native owner proof remains mandatory for those cases. The unsupported best-effort PWA audit endpoint and unrelated settings panels are not counted as successful owner workflows.

Receipts/logs/manifest/test trace output use unique `recipient-site-browser-<UTC>-<UUID>` names and `wx`; prior receipts are never overwritten. Cleanup closes only owned children/Nest apps/clients/connections. No collection deletion, fixture cleanup, other-tenant data mutation or global host/DNS change is performed. Native proof fixtures remain retained for cold review.

The first actual run (`recipient-site-browser-2026-10-02T13-53-23.940Z-dad64d0c-b0ec-415a-8043-e6b5434f8d75`) passed four cases. Case five stopped before its direct-write checks because the test expected the Settings page's denial title. Its retained snapshot instead shows Dashboard. Source `components/layout/menu-route-gate.tsx` redirects a denied authenticated menu to the first permitted route, and `lib/menu-config.ts` selects Dashboard `/` first for this viewer. The revised assertion checks that actual redirect and missing recipient controls; every original write-denial/cold-read oracle remains. The before-fix spec is retained as `recipient-site-browser-before-viewer-assertion-dad64d0c.spec.ts`. This is a fixture expectation correction, with no product changes; the revised fifth case remains pending root's serialized run.
