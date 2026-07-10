# Veyviz Mobile (`apps/mobile`)

Expo mobile host for the exact Veyviz Phase 1 Stitch screens.

## Scope

This app must not redesign the shared screens. It only hosts exact exported Stitch screens and wires Phase 1 navigation.

Do not add React Native replacements for screen UI. Do not change copy, colors, typography, spacing, or layout in mobile code.

## Folder split

- `apps/mobile` is the native mobile app.
- `apps/web/public/mobile-preview/stitch` is the static folder for exact Stitch screen files.

## Mobile v1 boundary

Mobile v1 is intentionally smaller than the web application. It covers operator review, monitoring, triage, recordings list, export, notifications, profile, security, and fallback states. Advanced investigation workspaces and camera/site administration remain web/admin workflows unless separately approved.

## How it works

- `App.tsx` keeps the current screen and back history.
- `src/stitch/screenRegistry.ts` maps approved screen IDs to exact Stitch asset paths and Phase 1 routes.
- `src/stitch/screenHost.ts` loads `code.html` or wraps `screen.png` without changing the visual design.
- `src/services/mobileApiClient.ts` scopes native requests to `/api/mobile/v1`, rejects web/platform API paths, and controls retry/offline policy.
- `src/services/veyvizPorts.ts` maps native app use cases to Mobile BFF endpoints only. The legacy exact-preview password/MFA auth paths remain fail-closed; production sign-in must use the PKCE code exchange port.

## Required asset root

Exact screen assets are expected under the latest web app static folder:

```text
apps/web/public/mobile-preview/stitch/
```

Additional support screens are expected under:

```text
apps/web/public/mobile-preview/stitch/additional_screens/
```

At runtime the app uses:

```text
EXPO_PUBLIC_STITCH_ASSET_BASE_URL
EXPO_PUBLIC_API_BASE_URL
```

Default for local web development:

```text
http://localhost:3000/mobile-preview/stitch
http://localhost:3000
```

For a real device, use your machine LAN IP instead of `localhost`.

## Run

```bash
pnpm install
pnpm --filter @veyviz/web dev
EXPO_PUBLIC_STITCH_ASSET_BASE_URL=http://localhost:3000/mobile-preview/stitch pnpm --filter @veyviz/mobile dev
```

## Test path

1. A02 Sign In - Redesigned
2. A04 MFA Challenge - Redesigned
3. A07 Site Selection
4. C01 Dashboard - Operator Center
5. Live, Alerts, Dashboard, LNPR, Recordings bottom tabs
6. Alert Detail -> Evidence Viewer
7. LNPR Detail/Triage -> Vehicle History
8. Recordings -> Export Setup -> Export Progress -> Export Complete
9. Settings -> Security -> Active Sessions

Analytics is not a sixth tab. It stays inside Dashboard and operational tabs.
