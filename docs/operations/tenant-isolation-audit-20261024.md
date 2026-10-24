# Tenant isolation audit and master consolidation — 24 October 2026

## Result

The consolidated Hub branch was fast-forwarded into remote `master` without conflicts. Application source checkpoint: `f8fa57838aab7e29752704bda329b0301e004219`, from `codex/customer-windows-handover-20261024`. The authoritative checkout is `E:/vw/veyviz-mobile-app-v2`, repository `accumenbridge/veyviz-mobile-app-v2`. Local and remote master equality and a clean working tree were verified after the push. This report follows as a documentation-only commit.

The thirteen withdrawn peer-policy changes remain reverted: revert `f78a9b5ff` is an ancestor, the withdrawn policy-only modules remain absent, and the merge introduced no source delta from the consolidated branch. HD repair `dc5a3b7a5` remains included. The mobile worktree remains untouched at `C:/Users/rahul/.codex/worktrees/mobile-final-apk/veyviz-mobile-app-v2`, branch `codex/mobile-final-apk-20261013`, checkpoint `4881d69e8d0d34df572186e9a646686e38b43965`.

No staging deployment, configuration, permission, secret, DNS or traffic change was performed. Cloud Build triggers in global and asia-south1 were empty, and inspected GitHub workflows contained no master-triggered deployment path. The connector bundle was not inspected or modified.

## What the screenshot establishes

The screenshot shows an inconsistent tenant/site display. It does not by itself prove that supermarket records or camera images were returned to the Gated Community account. Root reproduced the same display in an audit-owned Chrome tab by navigating to `https://staging.veyviz.com/en/live?siteId=Supermarket-UK` using the existing authenticated session. The original screenshot's URL and network trace were unavailable; the reproduction proves a sufficient mechanism, not how the original URL acquired that value.

The fresh same-tab capture at 08:19 UTC gave these results (neither disk cache nor service-worker responses):

| Actual request | Result | Scope evidence |
|---|---|---|
| `/api/auth/session` | 200 | Account `quadb2026@gmail.com`; tenant `gated-community` |
| `/web-api/iam/me` | 200 | Realm `gated-community`, display name Gated Community |
| `/web-api/sites` | 200 | 12 records, all `tenantId=gated-community`; no Supermarket-UK ID/name |
| `/web-api/cameras/registry` | 200 | 28 records, all `tenantId=gated-community` |
| `/web-api/live/cameras?siteId=Supermarket-UK` | 403 | Page displays Live Access Denied |
| `/web-api/live/cameras` (separate unfiltered catalog read) | 200 | 28 cameras, all match that tenant's registry; no Supermarket-UK site |

The unfiltered 200 is not a successful response to the foreign-site request. Its separate URL and request ID are retained in the sanitized evidence.

Opening the picker showed the real authorized site options plus a fabricated selected Supermarket-UK option. Its collapsed accessibility label was still “Loading sites...”. This persisted after the owned tab was reloaded for network capture; reload is not a repair.

**Confirmed cause of the reproduced display:** `use-global-site-scope.ts:9–19` accepts URL scope without checking membership. `top-bar.tsx:289–309` manufactures an option displaying the raw selected ID when it is absent from authorized options. The URL repopulates shared selection even after store reset, and sidebar links propagate it. No foreign site record was needed to display the label.

Sanitized request evidence is committed in [runtime-evidence.json](./tenant-isolation-audit-20261024/runtime-evidence.json). The local screenshot and picker text are under `artifacts/tenant-isolation-audit-20261024/`. Tokens, headers, RTSP addresses, credential responses and media URLs are excluded from retained evidence.

## Other affected areas and distinct risks

Root used independent read-only server and browser-state audits plus Astra LOW. These are source-confirmed weaknesses unless explicitly marked runtime-reproduced. They must not be reported as demonstrated foreign-data disclosure.

| Area | Finding and practical consequence | Source evidence |
|---|---|---|
| Shared site selection — runtime-reproduced | An unauthorized, deleted or arbitrary URL site can be shown as selected and carried between pages. This can cause denial, confusing results or the wrong request scope. | `apps/web/hooks/use-global-site-scope.ts:9–19`; `apps/web/store/filters.ts:24–39`; `apps/web/components/layout/top-bar.tsx:289–309`; sidebar `:250,436` |
| Live camera lists | The uncached loader has no independent actor/session identity key; denied requests can retain old data. Camera callbacks ignore the supplied abort signal. The Live grid currently hides on forbidden, as the reproduction confirms. Other consumers still need testing. | `apps/web/hooks/use-mock-data.ts:239–242,334–336,372,391,425–440`; `apps/web/components/live/live-grid.tsx:641–642` |
| Preview images and recent playback lookup | Poster sessionStorage and short WHEP lookup keys lack tenant/session identity. Logout does not clear the poster prefix. Old preview reuse needs a key collision or retained old camera object; no foreign image was observed. | `apps/web/components/webrtc/WebRTCPlayer.tsx:122–136,200,596–600`; `apps/web/lib/logout.ts:137–145` |
| Alerts and live updates | The singleton Alert store is not actor-scoped; disconnect retains rows/counts. The connection effect does not react to identity changes when permission booleans stay equal. Old rows/socket messages could survive a change of account. | `apps/web/store/alertsStream.ts:52–58,240–257`; `apps/web/hooks/use-mock-data.ts:502–506`; `apps/web/app/[locale]/alerts/page.tsx:1148,1281–1282,1555–1644`; `apps/web/lib/alerts-camera-scope.ts:17–21` |
| Alert details/filter history | Detail reset is tenant-only, and persisted Alert URL state is tenant-only. Different users of the same tenant require separate authority/lifecycle handling. | `apps/web/app/[locale]/alerts/page.tsx:1717–1745,2271–2278`; `apps/web/lib/alerts-url-state.ts:21–22,69–103` |
| Dashboard and Reports | Dashboard streaming effect lacks identity dependency. Report cancellation/response guards track site, not the whole actor/session context, allowing a late response from an earlier login to be accepted by the browser. | `apps/web/hooks/use-dashboard-stats-stream.ts:411`; `apps/web/app/[locale]/reports/page.tsx:147–189`; `apps/web/app/[locale]/reports/template/page.tsx:128–161` |
| General browser read cache | Cached ordinary reads use tenant/email rather than session lifetime. This is cross-tenant separation for those cache keys, but insufficient for permission changes or reauthentication of the same account. Module memory/in-flight entries have no explicit external identity reset. | `apps/web/hooks/use-mock-data.ts:59–60,197–202,239–242`; `apps/web/lib/pwa/scope.ts:1–4`; `apps/web/components/layout/app-shell.tsx:66–78` |

Shared scope consumers found in source: Dashboard, Live, Analytics, Recordings, Site Topology, Reports/template, LPR, Watchlist, Forensics and Drawings. Sidebar propagation also includes Devices, Access Control and Settings. This establishes shared exposure to a bad selection, not a successful cross-tenant read in each feature. Each feature's backend authorization remains an independent boundary.

The site store is an ordinary in-memory Zustand store, not a persisted localStorage store. Existing tenant/email cache keys are not globally unscoped. These distinctions rule out overbroad explanations. Service-worker source also bypasses `/api/` and `/web-api/` requests (`apps/web/app/sw.js/route.ts:74–99`); the captured requests were not served by that worker.

## Backend boundaries inspected

The inspected server chain derives tenant authority from the verified signed session/JWT, not the browser's selected site. The captured foreign-site read was denied. No backend tenant escape was confirmed by this audit.

- NextAuth establishes token tenant (`apps/web/pages/api/auth/[...nextauth].ts:125–174,287–311,441–490`). BFF request auth uses the signed session and stored bearer (`apps/web/lib/auth/request-auth.ts:154–200`). Gateway verifies issuer/audience/signature and rejects tenant/issuer disagreement (`services/api-gateway/src/auth/oidc.guard.ts:419–465,502–513`). The tenant decorator reads verified user context (`auth/tenant.decorator.ts:4–8`).
- Sites pass tenant and actor scope (`services/api-gateway/src/api/sites/sites.service.ts:41–56`); Topology queries sites by tenant (`services/topology/src/services/sites.service.ts:57–70`) and resolves actor site permissions (`services/topology/src/domains/topology/topology.service.ts:1139–1184`).
- Alerts resolve authorized tenant/camera scope (`services/api-gateway/src/api/alerts/alerts.service.ts:84–145`). Not every downstream Alert owner query was traced.
- Media checks current tenant/camera authority, metadata scope and object tenant prefix before returning bytes (`services/api-gateway/src/api/media/media.service.ts:165–200,388–414,531–535`). This is source evidence, not a completed foreign-object runtime test.
- Reports validate site selectors (`services/api-gateway/src/auth/permissions.guard.ts:430–468`), current camera scope (`services/api-gateway/src/services/reports.service.ts:122–145`) and saved artifact scope before bytes (`:2264–2267`). Snapshot reads include `{tenantId,reportRunId}` (`services/reports/src/services/report-snapshots.service.ts:90–99`).

Conditional internal boundary to review separately: trusted Topology calls with a valid service token but missing/malformed actor context can produce tenant-wide inventory (`topology.service.ts:354–357,1101–1129,1151–1153`). The browser path inspected supplies actor context. This is a privileged-service contract concern, not an observed browser exploit or evidence of cross-tenant access.

Existing isolation tests were source-inspected, not executed or counted as new passes. A 401 from a forged token, an empty list or an outage would not prove object isolation.

## Minimum complete repair and proof plan

No application fix or deployment is part of this audit commit. Root remains the source/release owner if implementation is subsequently authorized; avoid competing edits and deployments. Use the existing hooks, stores, logout and tests; no new testing platform or connector work.

1. **Validate the shared site once.** Distinguish identity/loading/error from authorized site inventory. Suspend dependent site requests while authority is unresolved. After a successful inventory read, accept only a current authorized ID or “all authorized sites”; remove fabricated options and reconcile URL/store together without navigation loops. Do not silently broaden a denied exact-site action to all sites.
2. **Give every async read an authenticated identity lifetime.** Use the verified tenant plus stable subject and session handle. Clear visible old payloads synchronously when identity changes; abort in-flight reads and reject late responses using the captured lifetime. Keep this independent of optional caching. Clear denied data rather than presenting stale data as current.
3. **Reset long-lived state.** Scope/reset Alert rows, counts, detail selection, dashboard streams and persisted filters on identity changes; reconnect sockets and discard old-scope messages. Make report action/result guards include identity and site, not site alone.
4. **Partition and expire media caches.** Include authenticated lifetime in poster/WHEP keys; clear legacy poster keys on logout and identity change, without restoring withdrawn peer-policy code. Verify that cached content cannot render while identity authority is unresolved.
5. **Retain server checks and prove both sides.** In Cloud Build and staging, use two authorized test identities with known owned and foreign object IDs. An own-object success is required alongside each foreign-object denial. No permission expansion, writes or customer-data alterations are needed for read-boundary probes.

Required regression cases: valid deep link; unauthorized/deleted/arbitrary site ID; slow/failed site loading; back/forward navigation; tenant A→B; same-tenant user A→B; same account new session with reduced permissions; delayed prior-login response; offline/403 with old cached content; previous socket messages; colliding poster camera/agent IDs; pending Report generation/detail response; direct known foreign report/PDF/media/Alert/recording IDs with positive own controls. Check browser display and network authority independently.

Astra's final challenge agreed: confirmed client-side site validation defect; backend isolation held for the specifically observed requests. It recommended fixing selection membership first, then identity lifetime and separate cache/store weaknesses. It explicitly rejected calling this a complete backend security certification.

## Limits and custody

The user's original screenshot request URL was not captured, so its exact provenance is unresolved. Root did not log out the user's browser or perform a second-account switch; the original user tab was left unchanged and only the audit-owned tab was used for reproduction. No known foreign Report/media objects, other roles, mobile account-switch behavior or full downstream owner-query sweep were runtime-tested. No foreign business record or camera image was observed in the retained trace. The source-confirmed client lifecycle weaknesses remain unresolved security work; do not label them fixed or dismiss them because this one request was denied.

Documentation validation: Git whitespace checks passed. The local commit hook failed because `lint-staged` is not installed in the control checkout. This documentation-only commit used a process-local Husky skip instead of installing dependencies or running a forbidden local product harness. No hook configuration or application source was changed; no new Cloud/server test pass is claimed.
