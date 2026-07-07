# Workstream 3: App Shell And Frontend Platform

## Scope and source baseline

This deliverable covers the shared responsive shell, provider stack, platform state wiring, and reusable layout behavior that make the rest of the PWA rollout possible.

Primary source areas:

- `apps/web/app/layout.tsx`
- `apps/web/app/globals.css`
- `apps/web/components/layout/app-shell.tsx`
- `apps/web/components/layout/top-bar.tsx`
- `apps/web/components/layout/sidebar.tsx`
- `apps/web/components/layout/context-panel.tsx`
- `apps/web/components/providers/app-providers.tsx`
- `apps/web/components/providers/pwa-provider.tsx`
- `apps/web/components/pwa/pwa-status.tsx`
- `apps/web/lib/logout.ts`
- `apps/web/lib/shell-context.ts`
- `apps/web/store/shell.ts`

## Delivered platform architecture

### Root layout and provider stack

- `layout.tsx` now publishes the PWA manifest, icons, application metadata, and mobile viewport configuration.
- `AppProviders` centralizes session, idle logout, theme, toast, and PWA runtime state so route pages do not register their own platform listeners.
- `globals.css` defines the shared responsive spacing contract, safe-area utilities, and shell visual primitives used across mobile, tablet, and desktop layouts.

### Responsive shell contract

- `AppShell` is now the single authenticated shell wrapper for the App Router surface.
- Auth-only routes use the shell; login/register/template routes intentionally render outside the operational shell chrome.
- The left navigation behaves as:
  - mobile/tablet: sheet-based overlay
  - laptop: persistent collapsed rail with hover expansion
  - desktop and larger: persistent rail plus persistent right context panel where the route provides one
- The main content region uses shared page padding and safe-area handling instead of per-page ad hoc spacing.

### Top bar and route-aware controls

- `TopBar` now owns:
  - mobile nav trigger
  - context-panel trigger for routes with filters/actions/insights
  - site selector
  - theme toggle
  - profile menu and logout
  - PWA install, offline, queue, sync, and update status
- `shell-context.ts` remains the route-to-context registry so filters and auxiliary actions stay route-driven instead of page-local.

## Frontend platform capabilities

### PWA platform state

- `PwaProvider` is the single runtime owner for:
  - online/offline state
  - installed/standalone detection
  - deferred install prompt handling
  - service worker registration and update detection
  - queue-count aggregation across approved offline workflows
  - reconnect-triggered queue flush
- `PwaStatus` gives routes a shared UI surface for install/update/offline/sync state instead of duplicating platform messaging.

### Logout and tenant/user cleanup

- `performLogout` now clears:
  - queue and snapshot data in IndexedDB
  - PWA runtime caches
  - session-scoped client persistence
  - legacy localStorage remnants used by earlier implementations
- The logout path explicitly preserves auth authority at the server while ensuring local installed-app state is cleared before redirect.

## Reusable responsive primitives now in force

- safe-area-aware padding and sticky header handling
- sheet-based mobile navigation and context actions
- persistent desktop context panel
- shared shell container behavior for page content
- centralized toast/theme/session/PWA providers

## Platform gaps intentionally left out of this pass

- module-by-module responsive rewrites for every admin-heavy route
- route-level offline read caches for dashboard, alerts, analytics, and recordings
- mobile-first redesign of IAM, devices, and advanced inventory CRUD
- automated browser coverage for authenticated cross-device shell flows

## Exit status for this implementation pass

- Shared shell for phone, tablet, desktop: implemented
- Platform provider stack: implemented
- Install/update/connectivity shell state: implemented
- Logout cleanup for installed/offline state: implemented
- Full feature-level responsive redesign: not complete in this pass
