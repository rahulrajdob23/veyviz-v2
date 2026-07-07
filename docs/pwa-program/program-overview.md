# PWA Program Overview

## Coordinator decision

The implementation approach for this repo is:

- make `apps/web` an installable, responsive PWA shell
- keep auth and protected APIs online-authoritative
- add intentional offline behavior only for a bounded workflow
- ship the program with explicit workstream artifacts in this folder

## Workstream ownership

| Workstream                         | Owner                                               | Deliverable                                                                                                |
| ---------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 1. Product and architecture        | Codex coordinator                                   | `workstream-1-product-architecture.md`                                                                     |
| 2. Design system and responsive UX | Agent `Meitner`                                     | `workstream-2-responsive-ux.md`                                                                            |
| 3. App shell and frontend platform | Codex coordinator                                   | `workstream-3-app-shell-frontend-platform.md` and code changes under `apps/web/components/layout`, providers, and shell support files |
| 4. PWA and offline platform        | Agent `Popper` plus coordinator implementation      | `workstream-4-pwa-offline.md` and code changes under `apps/web/app`, `apps/web/lib/pwa`, `apps/web/public` |
| 5. Security and compliance         | Codex coordinator using Security Architect workflow | `workstream-5-security-compliance.md`                                                                      |
| 6. QA and release management       | Agent `Harvey`                                      | `workstream-6-qa-release.md`                                                                               |

## Implemented platform outcomes

- responsive shell updates for phone, tablet, and desktop behavior
- route-level responsive upgrades for alerts, dashboard, analytics, live, recordings, inventory, IAM, devices, and settings
- manifest and generated icon set
- install prompt, connectivity, queue, and update state surfaced in the header
- production service worker with safe shell/static caching and offline fallback page
- IndexedDB-backed offline queue and replay for report-recipient updates and polygon ROI bulk replace
- replay audit hooks in the report-recipient and polygons BFF routes
- tighter client-state cleanup on logout
- local automated regression coverage for smoke, accessibility, responsive shell, and PWA publication/offline entry behavior

## Remaining program work after this pass

- module-by-module mobile/tablet redesign beyond the shared shell
- broader offline-read caches for dashboard, alerts, analytics, and recordings metadata
- selective future offline-write candidates only after business and policy approval
- broader authenticated Playwright coverage for install/update/offline flows beyond the current public-entry and shell regression set
