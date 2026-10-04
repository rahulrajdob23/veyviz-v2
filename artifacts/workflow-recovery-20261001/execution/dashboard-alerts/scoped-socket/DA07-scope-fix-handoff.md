DA07 scope fix handoff — 2026-10-03T09:36:45.497Z

Implemented only the five leased Gateway files. All nine original source bytes matched the original DA07 freeze before edits and were separately retained. No source outside the lease was edited; four non-owned source pins and all seven compiled pins remain unchanged. Original per-file line endings retained. No build, deployment or acceptance status promotion.

Native upgrade: after real ticket consumption and authorizeWsTicket, resolveAllowedCameraIds uses tenant, user, deduped [sub,...signed principalIds], signed issuance sourceIp. Alerts resolves alerts.alerts.read; dashboard resolves independently alerts.alerts.read and dashboard.events.read; LNPR resolves analytics.lnpr.read. Exceptions reject the upgrade through existing catch; empty sets remain deny sets. Dashboard stats attach authorizer, origin/protocol/query-token checks, native tenant/session gate, ticket expiry and setServer are unchanged. Existing signed metadata fields now roundtrip in alerts/dashboard/LNPR as already in dashboard-stats, bounded and normalized on consumption.

Shared fanout checks the permission-specific camera set, authenticated subject and nonblank outer payload.cameraId for the three relays. A nested-only occupancy snapshot cannot authorize an aggregate. Both actual IAM identifiers are retained verbatim in camera sets. Forensics direct/Redis-failure/Redis-relay targeting remains unchanged. Principal invalidation matches any retained subject/group principal via the existing trim+opaque SHA256 hash; expansion remains a no-op.

Focused specs demonstrate 13 expected failures/24 passes before the product fix, then 37/37 passes; adjacent ticket/stats/tenant gate suite 70/70 across six suites. Use installed runner without pretest/build: rtk proxy node ../../node_modules/jest/bin/jest.js --runInBand src/ws/realtime-ws.service.spec.ts src/ws/ws-ticket-store.spec.ts src/api/ws/ws-ticket.service.spec.ts src/ws/dashboard-stats-subscriptions.spec.ts src/ws/dashboard-stats-trial-scope.spec.ts src/auth/tenant-state-ws-gate.spec.ts (cwd services/api-gateway). pnpm exec Jest shim missing; original attempt retained. No emitted product build files. Existing ts-jest allowJs warnings retained in log; no errors.

Custody: DA07-scope-fix-custody.json has all source before/after hashes, unchanged compiled hashes and 22 AST-text guard checks. Exact five deltas against pre-task source bytes: DA07-scope-fix-{main.ts,ws__realtime-ws.service.ts,ws__ws-ticket-store.ts,ws__realtime-ws.service.spec.ts,ws__ws-ticket-store.spec.ts}.patch. Each delta preserves earlier uncommitted source content.

Still required from root: canonical Gateway build (V07 now released), main TypeScript compilation, one original actual four-client same-alert wire run plus independent cold proof. Native group-only and sourceCidrs-conditioned authority and actual upgrade failure/metadata need real public ticket/native IAM/server observation. Class specs alone are not DA07 acceptance. No occupancy publisher was added or fabricated.

After SHA256s:
services/api-gateway/src/main.ts: e38ff2a7588794dd6dde24f2cd9cbc28b46dce31eb904267b07098010b757df6
services/api-gateway/src/ws/realtime-ws.service.ts: a24c960a5bab6c10357c8d659987a2f7e2e2eabe7be2d93cc0798eec67594bc5
services/api-gateway/src/ws/ws-ticket-store.ts: 303d4ff5ec91a19916450602e55abc5937d48db274b911d90cfed2867bb4172a
services/api-gateway/src/ws/realtime-ws.service.spec.ts: 3451e5db330c28ce9850a23b87b21998790534558d305f7d176fd20dc8f5f82e
services/api-gateway/src/ws/ws-ticket-store.spec.ts: 6665d3a4c81b006924dd2a64684b54d6322145c62200ca1b19be0691b4497a1f
