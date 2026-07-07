# Veyviz Mobile App V1 Integration Plan

## Target repository

The implementation target is `accumenbridge/veyviz-mobile-app-v1`.

This repository contains the latest Veyviz web application and already follows the Veyviz monorepo model with `apps/*`, `services/*`, and `libs/*` workspaces. The mobile application is added under `apps/mobile` so web and mobile can share the same repository, backend contracts, deployment context, and future API client.

## Non-negotiable UI rule

The uploaded Stitch screens are the source of truth.

The mobile implementation must not recreate, redesign, recolor, rename, reword, or relayout those screens. No React Native screen should attempt to imitate the design. The app must load the exact exported Stitch `code.html` or `screen.png` assets.

## Phase 1 scope

Phase 1 is operator review, monitoring, triage, and export.

Phase 1 includes:

- Sign In
- MFA
- Site Selection
- Dashboard / Operator Center
- Live Monitoring
- Alert Review
- LNPR/LPR Review
- Recordings and Export
- Read-only Analytics inside Dashboard or operational tabs
- Settings / Account
- fallback states: offline, API error, permission denied, maintenance, storage full

Phase 2/backend-dependent controls are visible only as disabled/reference paths until the backend explicitly supports them.

## Repository layout

```text
apps/
  web/
    public/
      mobile-preview/
        stitch/
          ...exact uploaded Stitch assets...
  mobile/
    App.tsx
    src/
      stitch/
        screenHost.ts
        screenRegistry.ts
        types.ts
      services/
        veyvizPorts.ts
libs/
  shared/
services/
  api-gateway/
```

## Exact screen asset hosting

The exact uploaded Stitch screen bundle belongs under:

```text
apps/web/public/mobile-preview/stitch/
```

The folder structure inside the bundle must be preserved exactly. Example expected paths:

```text
apps/web/public/mobile-preview/stitch/a02_sign_in_redesigned/code.html
apps/web/public/mobile-preview/stitch/c01_dashboard_operator_center_v3/code.html
apps/web/public/mobile-preview/stitch/h01_settings_home_1e9fb22b.png/screen.png
```

The mobile app reads from this static asset root. In local development, run the web app and point mobile to:

```text
EXPO_PUBLIC_STITCH_ASSET_BASE_URL=http://localhost:3000/mobile-preview/stitch
```

For deployed previews, point it to the hosted web application:

```text
EXPO_PUBLIC_STITCH_ASSET_BASE_URL=https://<veyviz-web-host>/mobile-preview/stitch
```

## Mobile implementation rule

`apps/mobile/App.tsx` is only a host and navigator.

It may:

- load the current exact Stitch screen
- keep navigation history
- inject transparent click handlers into exact HTML/image screens
- route allowed Phase 1 taps
- block Phase 2/backend-pending actions from pretending success

It may not:

- define screen colors
- define screen copy
- rebuild cards/buttons/layouts
- replace Stitch screens with React Native equivalents

## Backend plan

Backend wiring is intentionally not implemented in this phase.

The mobile app exposes backend ports in `apps/mobile/src/services/veyvizPorts.ts` so later wiring can happen without touching the visual screens.

Future shared contract plan:

```text
apps/web    -> libs/api-client -> services/api-gateway
apps/mobile -> libs/api-client -> services/api-gateway
```

Planned environment variables:

```text
NEXT_PUBLIC_API_BASE_URL
EXPO_PUBLIC_API_BASE_URL
```

## Navigation model

After login and site selection, the app has exactly five bottom tabs:

- Live
- Alerts
- Dashboard
- LNPR
- Recordings

Dashboard is the landing screen after site selection.

Analytics is not a sixth bottom tab. Analytics screens remain reachable from Dashboard and relevant operational tabs only.

## Demo order

Recommended test flow:

1. Sign In
2. MFA
3. Site Selection
4. Dashboard
5. Critical alert -> Alert Detail -> Evidence Viewer
6. Back to Dashboard
7. Live tab -> Camera Detail
8. LNPR tab -> Plate Hit Triage -> Vehicle History
9. Recordings tab -> Playback -> Export -> Export Complete
10. Dashboard -> Operational Analytics -> Analytics Overview
11. Alerts -> Alert Analytics
12. LNPR -> LNPR Analytics
13. Settings -> Security -> Active Sessions
14. System states: Offline, Permission Denied, Storage Full
15. Phase 2 references: Acknowledge, Assign, Resolve, Incident, Watchlist Admin, Legal Hold

## Ready-for-merge criteria

- Exact Stitch assets are present under `apps/web/public/mobile-preview/stitch/`.
- `apps/mobile` loads only exact Stitch assets.
- Phase 1 screen-to-screen flow works.
- No custom screen UI exists in mobile code.
- Backend remains modular and unwired unless separately approved.
