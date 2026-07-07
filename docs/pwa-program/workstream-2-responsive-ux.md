# Workstream 2: Responsive UX and Design System Delivery

## Scope and source baseline

This document is grounded in the current `apps/web` implementation, especially:

- `apps/web/components/layout/app-shell.tsx`
- `apps/web/components/layout/top-bar.tsx`
- `apps/web/components/layout/sidebar.tsx`
- `apps/web/components/layout/context-panel.tsx`
- `apps/web/lib/shell-context.ts`
- `apps/web/components/dashboard/hub-dashboard.tsx`
- `apps/web/components/live/live-grid.tsx`
- `apps/web/app/alerts/page.tsx`
- `apps/web/app/analytics/page.tsx`
- `apps/web/app/inventory/page.tsx`
- `apps/web/app/recordings/page.tsx`
- `apps/web/app/settings/page.tsx`
- `apps/web/app/iam/page.tsx` via `apps/web/components/iam/iam-page.tsx`
- `apps/web/app/devices/page.tsx`
- `apps/web/store/*.ts`
- `apps/web/hooks/use-mock-data.ts`

The app already has a usable shell, mobile sheets, dialogs, drawers, and page-level loading/error handling. It does not yet have a shared responsive contract or a shared UX state library beyond `AccessDeniedState` and page-specific skeletons.

## 1. Breakpoints and screen classes

`apps/web/tailwind.config.ts` does not override Tailwind breakpoints, so the active breakpoint system is the Tailwind default:

| Tailwind | Range | Workstream screen class | UX intent |
| --- | --- | --- | --- |
| base | `<640px` | `phone` | One-column, sheet-first navigation, stacked cards, no persistent side panels |
| `sm` | `640-767px` | `large-phone` | Same shell as phone, slightly wider forms/cards, two-up only for compact metrics |
| `md` | `768-1023px` | `tablet` | Main content can become two-column, but shell navigation still behaves as overlay/sheet |
| `lg` | `1024-1279px` | `laptop` | Left rail becomes persistent/hover-expand; right context stays on-demand |
| `xl` | `1280-1535px` | `desktop` | Full shell: left rail + main content + persistent right context panel where supported |
| `2xl` | `>=1536px` | `ops-wall` | Dense dashboards may expand to 4-up metrics/data regions; avoid stretching forms |

### Current shell contract from code

| Screen class | Current behavior | Keep/change |
| --- | --- | --- |
| `phone`, `large-phone` | Sidebar hidden; `TopBar` uses left `Sheet` for nav and right `Sheet` for context/actions | Keep |
| `tablet` | Same trigger model as mobile; content can widen but shell still behaves like overlay | Keep |
| `laptop` | Left sidebar visible at `lg`, hover-expands from `w-16` to `w-60`; right panel still not persistent | Keep |
| `desktop+` | Context panel becomes persistent at `xl` with `w-[280px]` | Keep |

### Recommended screen-class rules

- `phone`: design for thumb reach, bottom-safe actions, no horizontal scrolling as the primary interaction.
- `tablet`: allow split content sections, but do not introduce always-on tertiary regions.
- `laptop`: optimize for mouse + keyboard and high-density monitoring workflows.
- `desktop+`: permit persistent filter/action side panels and multi-panel operational layouts.

## 2. Component adaptation rules

### Shell and layout primitives

- `AppShell` is the canonical responsive shell. New authenticated pages should inherit its behavior, not create their own nav model.
- `TopBar` owns mobile nav and mobile context-panel triggers. Do not add page-local hamburger controls.
- `ContextPanel` remains route-driven via `shell-context.ts`. Pages with filters/actions/insights should register context content rather than rendering ad hoc right-side columns.

### Cards

- KPI and monitoring cards may go `1-up` on `phone`, `2-up` on `sm/md`, `3-4-up` on `lg+`.
- Cards with live media must preserve aspect ratio and avoid nested scroll regions.
- Camera/media cards should keep controls in overlay chrome, not below-fold action bars.
- Dense alert or recording cards can replace tables on `<lg`.

### Charts

- Charts should collapse tooltips/legends before shrinking plot area below usefulness.
- On `phone`, prefer one chart per row with summary stats above it.
- On `tablet`, two charts per row is acceptable only when legends are short and axes remain readable.

### Tables and dense grids

- Desktop-first tables are already used in Alerts, Analytics, Inventory, and Devices.
- On `<lg`, wide tables should not default to `overflow-x-auto` as the primary UX for operational tasks.
- Convert to stacked record cards or grouped lists on `phone/tablet` when the desktop layout has more than 4 columns or includes images/actions.

### Dialogs, sheets, drawers

- Use `Dialog` for authoring and edit flows on `lg+`.
- Use full-width or near-full-width `Sheet`/`Drawer` for detail inspection on `phone/tablet`.
- Right-side detail surfaces should become bottom or full-height drawers on `phone` unless lateral comparison is essential.

### Forms

- Single-column by default through `md`.
- Two-column form groups only for related, short fields and only from `md` upward.
- Submit actions should stay visible near the end of the form and remain full-width on `phone`.
- Validation must be inline and field-adjacent; do not rely only on toasts.

## 3. Navigation patterns by device

### Phone and large-phone

- Primary nav: left `Sheet` from `TopBar`.
- Secondary/context actions: right `Sheet` from `TopBar` if the route maps to `filters`, `insights`, or `actions`.
- Page-local floating triggers are acceptable only for high-value operational content already proven in code, such as Dashboard alerts.
- Avoid three simultaneous navigation layers.

### Tablet

- Keep the same shell triggers as phone for consistency.
- Page body may shift to split panes, but navigation should still be explicit and dismissible.
- Context tools should stay in sheet/drawer form until `xl`.

### Laptop

- Primary nav becomes persistent left rail with hover-expand.
- Context actions remain on-demand unless the route explicitly uses the shell context panel on `xl+`.
- High-density operational pages may use internal secondary tabs/filters in the content area.

### Desktop and ops-wall

- Primary nav: persistent left rail.
- Secondary context: persistent right panel for routes registered in `shell-context.ts`.
- In-page tertiary navigation may use tabs, accordions, or grouped sections, but not additional floating sidebars unless the page is a monitoring workspace.

## 4. Table, list, and card patterns

### Alerts

Current state:

- Desktop uses a virtualized, row-based alert list with many columns and a right-side detail `Sheet`.
- Filters are registered into the shell context panel.

Responsive rule:

- `lg+`: keep the current table/list model.
- `<lg`: replace the wide row layout with alert cards showing severity, camera, time, location, snapshot, and one primary action.
- Detail stays in `Sheet`/drawer; filters stay in shell context sheet, not inline above the list.

### Live

Current state:

- `LiveGrid` is already card-first and virtualized.
- Camera cards adapt well; this module is the strongest current mobile baseline.

Responsive rule:

- `phone`: single-column camera stream list.
- `sm/md`: two-up where aspect ratios remain stable.
- `lg+`: dynamic multi-column grid based on available width.

### Dashboard

Current state:

- Mixed dashboard/cards/charts/map plus a floating alerts side panel and floating player.

Responsive rule:

- `phone`: sequence as overview KPIs -> active issue summary -> floor/map entry point -> alerts trigger.
- Move fixed side alerts into bottom-sheet-first behavior.
- Floating player should become full-width bottom sheet on `phone`, not a fixed lower-right window.

### Analytics

Current state:

- KPI cards, charts, and several `overflow-x-auto` data tables.
- Slide-over detail panel uses fixed right side widths.

Responsive rule:

- `lg+`: charts + tables remain.
- `<lg`: replace multi-column directory tables with segmented lists/cards by entity type.
- Drill-down panel becomes full-height drawer.

### Inventory and Devices

Current state:

- These are admin-heavy desktop pages with tables, tabs, dialogs, and multi-section forms.

Responsive rule:

- `lg+`: keep table + dialog workflows.
- `<lg`: use grouped cards/accordions instead of full tables; edit/create flows should move from center dialogs toward sheet/fullscreen forms.

### Recordings

Current state:

- Filter-heavy timeline/list surface with drawer details.

Responsive rule:

- Keep drawer-based detail.
- Convert camera timeline rows to stacked camera sections on `<lg`.
- Time-range and camera filters should live in shell context or collapsible filter sheet, not stay permanently inline.

## 5. Form patterns

### Current baseline

- Settings, Inventory, IAM, Devices, Reports, Login, and Register all use hand-built forms.
- Input primitives are shared (`Input`, `Textarea`, `Select`, `Label`, `Button`), but composition and validation feedback are inconsistent.
- Inventory uses Zod for entity validation; most other forms use local state and imperative error handling.

### Required form contract

- Field width:
  - `phone/md`: one column.
  - `lg+`: two columns only for short fields such as IDs, status, scope, type.
- Actions:
  - Primary submit full-width on `phone`.
  - Primary + secondary inline from `sm` upward when space permits.
- Validation:
  - Show field-level text below the control.
  - Keep toast notifications for async outcome, not for basic required-field errors.
- Long forms:
  - Break into titled sections.
  - Use sticky footers only when the form exceeds one viewport.
- Dangerous actions:
  - Keep confirmation dialogs.
  - On mobile, convert confirmation dialogs to full-width bottom sheets if the copy is longer than a single paragraph.

### Module-specific form notes

- Inventory camera/agent dialogs should become fullscreen sheets on `<lg`.
- IAM assignment and role management are too dense for side-by-side desktop forms on `phone`; use stepwise sections.
- Devices page currently exposes three separate technical forms. On mobile these should collapse into segmented panels with one active task at a time.
- Login already adapts well with a single focused auth form on the right and marketing context on `lg+`.

## 6. UX state library

### 6.1 Current state management baseline

Today the app uses:

- Zustand for client UI/session-adjacent state:
  - `store/shell.ts`
  - `store/filters.ts`
  - `store/live-grid.ts`
  - `store/alertsStream.ts`
- Custom fetch hooks in `hooks/use-mock-data.ts`
- Page-local `useState` for async UX state

This is sufficient for local UI state. It is not a shared UX state library for rendering consistent loading/empty/error/offline/conflict surfaces.

### 6.2 Existing reusable state surfaces

- `AccessDeniedState` is the only clear shared page-state component.
- Route loading files provide page-specific skeletons for Alerts, Inventory, Live, Recordings, and Settings.
- Live and Analytics already expose connectivity states (`connected`, `reconnecting`, `stale`, offline camera counts), but only within their modules.

### 6.3 Required shared UX state library

Workstream 2 should standardize the following render surfaces:

| State | Current baseline | Required shared pattern |
| --- | --- | --- |
| Loading | Page-specific skeletons and inline spinners | `PageSkeleton`, `SectionSkeleton`, `InlineSpinner` |
| Empty | Inline text like "No alerts", "Awaiting data", "No devices enrolled yet" | `EmptyState` with icon, title, body, optional CTA |
| Error | Ad hoc inline red banners/text blocks | `ErrorState` and `InlineError` with retry action |
| Offline | Present only as module-specific badges/counts | `ConnectivityState` for websocket/API offline or stale feed |
| Syncing | Implicit only via spinners/loading text | `SyncState` for background refresh, revalidation, sending report, downloading cert, etc. |
| Conflict | No shared treatment | `ConflictState` for stale edits, duplicate writes, registration collisions |
| Permission denied | `AccessDeniedState` exists | Keep and extend with optional permission key / escalation CTA |

### 6.4 Behavioral definitions

- `loading`: first-load blocking fetch, skeleton visible, actions disabled.
- `syncing`: existing content remains visible while background mutation/refetch occurs; use subtle status chip or inline progress, not full skeleton replacement.
- `empty`: request succeeded and returned no actionable records.
- `error`: request failed and no safe fallback data is present.
- `offline`: websocket disconnected, stream stale, or client cannot reach live endpoint; page remains usable in degraded mode where possible.
- `conflict`: user action cannot be safely applied because server state changed or a duplicate entity exists.
- `permission denied`: authenticated user lacks capability; render shared denied surface, not silent empty state.

### 6.5 State usage by module

- Dashboard: needs `offline`, `syncing`, `empty`, `permission denied`.
- Live: needs `offline`, `syncing`, `permission denied`, stream-level degraded badges.
- Alerts: needs `loading`, `empty`, `error`, `permission denied`, export-in-progress.
- Analytics: needs `loading`, `syncing`, `offline`, `error`, `permission denied`.
- Inventory/Settings/IAM/Devices: needs `loading`, `error`, `conflict`, `permission denied`, mutation-progress states.
- Recordings: needs `loading`, `empty`, `error`, asset-expiry/signed-link refresh state.

## 7. Module UX prioritization summary

Priority is based on current user value, data density, and the gap between current behavior and a reliable PWA/mobile experience.

| Priority | Module | Why it matters | Responsive focus |
| --- | --- | --- | --- |
| P0 | Dashboard | Primary landing surface; most operationally visible; currently mixes fixed overlays with dense content | Collapse floating side elements, simplify content order, mobile-first alert/player behavior |
| P0 | Live | Core operational workflow; already card-first and close to responsive | Finish small-screen polish, fullscreen/player and filter ergonomics |
| P0 | Alerts | High-frequency triage workflow; current desktop row model is too wide for mobile | Card-based mobile list, preserved filter sheet, fast detail drawer |
| P1 | Recordings | Important investigation workflow; filter heavy but structurally adaptable | Mobile filter sheet, stacked timelines, cleaner detail drawer |
| P1 | Analytics | Business-critical but dense and desktop-oriented | Replace mobile table overflow with segmented cards/lists, responsive drill-down |
| P1 | Inventory | Admin-heavy but used to unblock field operations | Sheet/fullscreen edit flows, card/accordion mobile structure |
| P2 | Settings | Form-heavy, less frequent | Standardize sections, validation, modal-to-sheet conversion |
| P2 | IAM | Dense expert admin UI; low casual/mobile value | Preserve desktop richness, offer reduced mobile view rather than full parity |
| P2 | Devices | Technical admin surface with tables and certificate flows | Mobile segmentation and safer mutation states |
| P3 | Reports | Low-frequency utility workflow | Basic responsive form polish |
| P3 | Docs | Low-risk read-only content | Keep simple card layout |
| P3 | Login/Register | Already structurally acceptable | Minor spacing/contrast polish only |

## 8. Delivery recommendations

- Treat `AppShell`, `TopBar`, `Sidebar`, and `ContextPanel` as the non-negotiable shell contract.
- Standardize the shared UX state library before broad page rewrites; state inconsistency is a larger current issue than component styling.
- Prioritize Dashboard, Live, and Alerts first. They define perceived product quality and account for most operational usage.
- For admin modules, prefer graceful reduction on mobile over full desktop parity. The current app is strongest when it uses cards, sheets, and drawers rather than dense tables and modal forms.
