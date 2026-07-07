# Workstream 1: Product And Architecture

## Scope and baseline

This deliverable is grounded in the current `apps/web` Next.js surface, route inventory, shell layout, auth model, and proxy APIs.

Primary source areas:

- `apps/web/app`
- `apps/web/components/layout`
- `apps/web/components/dashboard`
- `apps/web/components/live`
- `apps/web/components/iam`
- `apps/web/app/settings/page.tsx`
- `apps/web/app/inventory/page.tsx`
- `apps/web/app/recordings/page.tsx`
- `apps/web/middleware.ts`
- `apps/web/pages/api/auth/[...nextauth].ts`

## Route and module inventory

### Tier 1: ship first

| Route         | Module              | Current role                      | Device priority        | Offline posture                   |
| ------------- | ------------------- | --------------------------------- | ---------------------- | --------------------------------- |
| `/login`      | Authentication      | Entry and session recovery        | Mobile-primary         | Online-only                       |
| `/`           | Dashboard           | Primary operational landing page  | Cross-device           | Offline-read candidate            |
| `/alerts`     | Alert notifications | Critical incident feed            | Cross-device           | Offline-read candidate            |
| `/analytics`  | Analytics           | Trend and perimeter insights      | Tablet/desktop-primary | Offline-read candidate            |
| `/live`       | Live feed           | Real-time monitoring              | Tablet/desktop-primary | Online-only                       |
| `/recordings` | Recordings          | Search and replay                 | Tablet/desktop-primary | Metadata offline-read candidate   |
| `/reports`    | Reports             | Run and export reports            | Tablet/desktop-primary | Online-only                       |
| `/settings`   | Settings            | Alert rules and report recipients | Desktop-primary        | Selective offline-write candidate |

### Tier 2: ship next

| Route        | Module            | Current role                  | Device priority        | Offline posture                                |
| ------------ | ----------------- | ----------------------------- | ---------------------- | ---------------------------------------------- |
| `/devices`   | Device operations | Device inventory and mappings | Desktop-primary        | Online-only                                    |
| `/docs`      | Documentation     | User help                     | Cross-device           | Offline-read candidate                         |
| `/inventory` | Site topology     | Sites, floors, zones, cameras | Tablet/desktop-primary | Read-only offline candidate, writes restricted |

### Tier 3: desktop-primary / later

| Route                  | Module         | Current role                 | Device priority | Offline posture |
| ---------------------- | -------------- | ---------------------------- | --------------- | --------------- |
| `/iam`                 | Access control | Roles, permissions, bindings | Desktop-primary | Online-only     |
| `/admin/tools/drawing` | Admin tooling  | Authoring/maintenance        | Desktop-primary | Online-only     |

## Device usage map and suitability

### Phone

- Best suited today for auth, dashboard scan, alerts triage, lightweight reports access, and notifications/settings review.
- High-risk on phone: live monitoring, dense analytics, topology authoring, IAM, and device mapping.

### Tablet

- Best suited for dashboard, alerts, analytics, recordings, and supervised live monitoring.
- Tablet is the right compromise device for approvals, queue review, and field operations.
- Inventory and settings can work on tablet, but authoring-heavy screens still need careful containment.

### Desktop

- Remains the primary surface for topology management, settings administration, IAM, and device operations.
- Live monitoring walls and analytics comparison workflows are desktop/laptop-first.

## Flow priority matrix

| Journey                                | Business criticality       | Device target             | Release order                 |
| -------------------------------------- | -------------------------- | ------------------------- | ----------------------------- |
| Sign in / recover session              | Critical                   | Mobile + tablet + desktop | First                         |
| Dashboard scan                         | Critical                   | Mobile + tablet + desktop | First                         |
| Alerts review and triage               | Critical                   | Mobile + tablet + desktop | First                         |
| Live monitoring                        | Critical                   | Tablet + desktop          | First                         |
| Recording lookup                       | High                       | Tablet + desktop          | First                         |
| Analytics review                       | High                       | Tablet + desktop          | First                         |
| Report delivery configuration          | Medium                     | Desktop, fallback tablet  | First selective offline write |
| Alert type administration              | Medium                     | Desktop                   | Next                          |
| Inventory read                         | Medium                     | Tablet + desktop          | Next                          |
| Inventory write                        | Medium                     | Desktop                   | Later, online-first           |
| IAM administration                     | Critical but low-frequency | Desktop                   | Later                         |
| Device mapping and admin drawing tools | Specialized                | Desktop                   | Later                         |

## Offline eligibility matrix

| Journey                            | Eligibility                           | Rationale                                                              |
| ---------------------------------- | ------------------------------------- | ---------------------------------------------------------------------- |
| Login and session bootstrap        | Online-only                           | Keycloak and next-auth cookies must remain authoritative               |
| Dashboard shell                    | Offline-read                          | Safe if driven from previously synchronized summary state only         |
| Alerts list and summary            | Offline-read                          | Recent operational context is useful while disconnected                |
| Analytics summaries                | Offline-read                          | Historical slices are useful and low-risk compared with live streams   |
| Recordings metadata                | Offline-read                          | Metadata is useful; clip URLs and playback remain online-only          |
| Live feed                          | Online-only                           | Depends on short-lived stream tokens and WHEP transport                |
| Report delivery recipients         | Offline-write-queued                  | Low-volume admin mutation with deterministic last-write-wins semantics |
| Alert type configuration           | Online-only for now                   | More complex validation and higher policy risk                         |
| Inventory read                     | Offline-read later                    | Useful, but data volume and staleness handling need a second pass      |
| Inventory writes and polygon edits | Online-only in current implementation | Higher conflict and audit complexity                                   |
| IAM and device operations          | Online-only                           | Security-sensitive and high-impact                                     |

## Browser and support matrix

| Platform                 | Current support posture                             |
| ------------------------ | --------------------------------------------------- |
| Chrome / Edge on Windows | Primary support target                              |
| Chrome on Android        | Responsive support target                           |
| Safari on iPhone / iPad  | Responsive support target; install behavior differs |
| Safari on macOS          | Secondary support target                            |
| Firefox                  | Best-effort                                         |

## Technical architecture decisions

1. Use the App Router metadata path (`app/manifest.ts`) instead of a plugin wrapper so the manifest remains native to Next.js.
2. Keep service worker scope narrow: cache shell/static assets only, never authenticated BFF traffic by default.
3. Store queued offline work in IndexedDB rather than localStorage to reduce accidental exposure and allow scoped replay metadata.
4. Use user/tenant-scoped keys for offline state.
5. Keep install/update/connectivity state in a dedicated provider instead of scattering browser listeners across pages.
6. Restrict the first offline write workflow to report-recipient management because it is bounded, auditable, and deterministic.
7. Move analytics persistence from localStorage to sessionStorage to reduce device-loss exposure while preserving warm-session UX.

## Risk register

| Risk                                     | Impact | Mitigation                                                                        |
| ---------------------------------------- | ------ | --------------------------------------------------------------------------------- |
| Treating responsiveness as CSS-only      | High   | Centralize shell behavior and explicit device rules                               |
| Over-caching authenticated content       | High   | Do not cache `/web-api/*`, auth routes, or HTML snapshots in the service worker   |
| Queue replay without audit visibility    | High   | Mark replays with `x-pwa-replay` and record audit events in the BFF               |
| Session expiration in standalone mode    | High   | Preserve middleware and next-auth as source of truth; redirect on invalid session |
| Trying to support live workflows offline | High   | Explicitly block live feed, tokens, WHEP, and signed URLs from offline support    |
| Shared-device persistence leakage        | Medium | Clear PWA state and session-scoped storage on logout                              |

## Exit status for this implementation pass

- Responsive shell baseline: implemented
- Manifest and install/update plumbing: implemented
- Service worker baseline: implemented
- Offline fallback page: implemented
- Selective queued write flow: implemented for report delivery recipients
- Security cleanup for local/session persistence: partially implemented
- Full module-by-module mobile/tablet redesign: not part of this pass
