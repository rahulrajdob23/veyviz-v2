# Veyviz Mobile v1 Web Regression Baseline

Historical inventory only. It is not same-window web regression evidence and does not establish mobile backend support.

## Frozen Web Behavior

Mobile work must not change these web-visible behaviors:

- Web dashboard routes and dashboard snapshot response shape.
- Web alert list/detail/media behavior.
- Web camera registry/list default sorting.
- Web live stream access and lease behavior.
- Web recordings list, signed URL, media proxy, and deletion behavior.
- Web LNPR/LPR visit, policy, purpose, and decision routes.
- Web operations ledger routes and review/decision behavior.
- Web auth/session/IAM routes.

## Existing Backend Surfaces

| Surface | Primary API Gateway Files | Notes |
| --- | --- | --- |
| Dashboard | `services/api-gateway/src/api/dashboard/dashboard.controller.ts`, `dashboard.service.ts` | Forwards to analytics service snapshot/history/events. |
| Alerts | `services/api-gateway/src/api/alerts/alerts.controller.ts`, `alerts.service.ts` | Applies camera-scope filtering and sanitizes alert media URLs. |
| Cameras | `services/api-gateway/src/api/cameras/cameras.controller.ts`, `cameras.service.ts` | Forwards list/registry/stream-policy to topology. |
| Live | `services/api-gateway/src/api/live/live.controller.ts`, `live.service.ts`, lease services | Web live stream access and HD/SD lease behavior must remain unchanged. |
| Recordings | `services/api-gateway/src/api/recordings/recordings.controller.ts`, `recordings.service.ts` | Uses allowed camera ids for list/signed-url/get/delete. |
| LNPR/LPR | `services/api-gateway/src/api/lpr/lpr.controller.ts`, `lpr-authority-routing.service.ts` | Includes visit sessions, stats, policy, purpose, visitor log, authority flag, decision. |
| Operations | `services/api-gateway/src/api/operations-ledger/operations-ledger.controller.ts`, `operations-ledger.service.ts` | Existing admin/report/review behavior must stay web-compatible. |
| Auth/IAM | `services/api-gateway/src/api/iam/iam.controller.ts`, `auth/*` | Mobile must not weaken existing guards. |

## Existing Web Pages And Browser BFF Surfaces

- Dashboard page: `apps/web/app/[locale]/dashboard/page.tsx`
- Dashboard UI: `apps/web/components/dashboard/hub-dashboard.tsx`
- Alerts page: `apps/web/app/[locale]/alerts/page.tsx`
- Live page and grid/player: `apps/web/app/[locale]/live/page.tsx`, `apps/web/components/live/live-grid.tsx`, `apps/web/components/live/sd-playback-surface.tsx`, `apps/web/components/webrtc/WebRTCPlayer.tsx`
- Recordings page: `apps/web/app/[locale]/recordings/page.tsx`
- LNPR/LPR page and hooks: `apps/web/app/[locale]/lnpr/page.tsx`, `apps/web/hooks/use-lnpr.ts`, `apps/web/lib/lnpr.ts`
- Operations analytics: `apps/web/app/[locale]/analytics/page.tsx`
- Operations ledger: `apps/web/app/[locale]/operations-ledger/page.tsx`
- Web auth/session: `apps/web/pages/api/auth/[...nextauth].ts`, `apps/web/lib/auth/request-auth.ts`, `apps/web/lib/auth/session-store.ts`
- Web live browser BFF: `apps/web/app/web-api/live/whep/[...path]/route.ts`, `apps/web/app/web-api/live/stream-token/route.ts`

## Existing Topology Behavior

- Camera list in `services/topology/src/services/cameras.service.ts` sorts by `{ name: 1 }`.
- Camera registry in `services/topology/src/services/cameras.service.ts` also sorts by `{ name: 1 }`.
- Dashboard snapshot composition in `services/topology/src/services/dashboard.service.ts` merges registry data into snapshot floors/zones and preserves source order/fallback order.
- Camera model includes `siteId`, `agentId`, `zoneId`, `floorLabel`, `zoneLabel`, health, stream policy/runtime, LNPR flags, and AI rule intents in `services/topology/src/models/camera.model.ts`.

## High-Risk Files

Only modify these with explicit regression coverage:

- `apps/web/app/**`
- `apps/web/components/**`
- `apps/web/middleware.ts`
- `services/api-gateway/src/api/dashboard/**`
- `services/api-gateway/src/api/alerts/**`
- `services/api-gateway/src/api/cameras/**`
- `services/api-gateway/src/api/live/**`
- `apps/web/app/web-api/live/whep/[...path]/route.ts`
- `apps/web/app/web-api/live/client/whep/[...path]/route.ts`
- `apps/web/app/web-api/live/stream-token/route.ts`
- `apps/web/components/webrtc/WebRTCPlayer.tsx`
- `apps/web/components/live/sd-playback-surface.tsx`
- `apps/web/components/live/live-grid.tsx`
- `services/api-gateway/src/api/recordings/**`
- `services/api-gateway/src/api/lpr/**`
- `services/topology/src/services/cameras.service.ts`
- `services/topology/src/services/dashboard.service.ts`
- `services/topology/src/models/camera.model.ts`

## Focused Regression Commands

- `pnpm --filter @veyviz/web build`
- `pnpm --filter @veyviz/api-gateway build`
- `pnpm --filter @veyviz/topology build`
- `pnpm exec jest api-domain.module.spec.ts mobile-auth.service.spec.ts mobile-auth.controller.spec.ts --runInBand` from `services/api-gateway`
- `pnpm run release:docker:verify` before release-ready claims
