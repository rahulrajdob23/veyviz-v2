# Veyviz Mobile v2 — Insights Group Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development` (recommended)
> or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`)
> syntax for tracking.

**Goal:** Build the design's two vehicle-and-analysis surfaces — the **Insights overlay** (alert
analytics, camera availability, vehicle activity, occupancy) and the **Plates tab** (number-plate
log and vehicle visit detail).

> ## ⚠ Corrected 2026-07-27 — read this before any task below
>
> This plan was written from an extracted list of copy strings, never from the design's own markup.
> That is how it came to describe an **Insights tab** the prototype has never had. Corrected against
> `docs/design/mobile-v2/Veyviz Mobile v2.dc.html` (overlay markup **566–685**, Plates tab **418–456**,
> plate-activity overlay **997–1032**, visit detail **1033–1070**, `tabDef` **1315**) and the
> screenshots in `docs/design/mobile-v2/screenshots/`.
>
> **Structural facts that override everything later in this file:**
>
> 1. The bottom navigation is **Home · Live · Alerts · Plates · More** (`tabDef`, line 1315). There is
>    no Insights tab and there never was. `navigation/routes.ts` and `TAB_ORDER` already say so.
> 2. **Insights is an overlay**, opened by a 42×42 bar-chart button (`aria-label="Insights"`, glyph
>    `M4 20V10M10 20V4M16 20v-7M22 20H2`) that sits in the top bar of Home (217), Alerts (322),
>    Live (383), Plates (437) and the plate-activity overlay (1006). It is **absent from More**.
>    Built: `insights/InsightsOverlay.tsx` (one `Modal` above the tab navigator) plus `<InsightsButton />`.
> 3. **The fourth tab is Plates.** Built: `navigation/tabs/PlatesTab.tsx` →
>    `insights/PlatesNavigator.tsx` → `LnprListScreen` + `VehicleVisitDetailScreen`.
> 4. `InsightsTab.tsx` **no longer exists and must not be recreated.** `InsightsNavigator.tsx` is
>    **void** — the whole of Task 9 Step 2 and Step 3 below is superseded; see Task 9's own banner.
> 5. Notification and deep-link destinations for a vehicle visit point at **Plates**, not Insights:
>    `navigation/linking.ts` maps `lnpr → { tab: 'Plates', screen: 'VehicleVisitDetail' }`, and
>    `REGISTERED_ROUTES.Plates` is `['PlatesList', 'VehicleVisitDetail']` (`navigation/routes.ts`).
>
> **What already exists on disk** (verified 2026-07-27 against `apps/mobile/src/redesign-v2/`):
>
> | File                                                                                                | State                                                                            |
> | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
> | `insights/analyticsProjection.ts` + `.contract.test.mjs`                                            | built (Task 1) — but see the corrections in Task 1's banner                      |
> | `insights/lnprProjection.ts`                                                                        | built — this is the plan's `vehicleProjection.ts` under its real name (Task 3)   |
> | `insights/InsightsHomeScreen.tsx`                                                                   | built as a generic section renderer, **not** as the design's five cards (Task 6) |
> | `insights/InsightsOverlay.tsx`                                                                      | built — the overlay, `InsightsButton`, and `useAnalytics`                        |
> | `insights/LnprListScreen.tsx`                                                                       | built — this is the plan's `VehicleActivityScreen` under its real name (Task 7)  |
> | `insights/VehicleVisitDetailScreen.tsx` + `useVehicleVisitDetail.ts`                                | built **without triage** (Task 8)                                                |
> | `insights/PlatesNavigator.tsx`, `navigation/tabs/PlatesTab.tsx`                                     | built (Task 9, corrected form)                                                   |
> | `insights/records.ts`                                                                               | built — local re-export of the shared record readers                             |
> | `tests/render/v2/insights-home.render.test.tsx`, `lnpr.render.test.tsx`                             | built                                                                            |
> | `insights/watchlistProjection.ts`, `triageOptions.ts`, `components/`, `WatchlistActivityScreen.tsx` | **not built**                                                                    |
> | `insights/InsightsNavigator.tsx`, `useVehicleVisits.ts`, `navigation/tabs/InsightsTab.tsx`          | **must never be built**                                                          |
>
> **The largest remaining behavioural defect.** `analyticsScopeNotice` in
> `insights/analyticsProjection.ts`
> refuses to render Insights unless a single site is selected, and `InsightsOverlay.tsx:45-47` never
> fetches without one. The design's default scope **is** all-sites — the screenshots read
> `Mehta Group · All sites` with every number populated. This gate must be removed, not adjusted.
> It is blocked on a contract change: see **Missing contracts**, item M1.
>
> **⚠ Line numbers into `insights/analyticsProjection.ts` anywhere in this plan are stale.** The file
> was rewritten at 2026-07-27 23:55, after this correction pass, and its contract test is currently
> failing against it. Cite that module by symbol name and re-check before quoting a line. See the
> red-gate banner at the head of Task 1.
>
> **Why the wrong tab bar was so easy to believe:** the prototype's _script_ still carries dead
> Insights state — `tabInsights:s.tab==='insights'` (line 1394), a `defaultTab` prop whose enum lists
> `"insights"` (line 1071), and an `onMoreTap` fallback that sets `tab:'insights'` (line 1425). None of
> them has a matching `sc-if` body and none appears in `tabDef` (line 1315). They are leftovers. Do not
> take any of the three as evidence of a fifth tab and reopen this.

**Architecture:** `getAnalytics` returns five sections, each carrying its own
`status: 'available' | 'partial' | 'unavailable'` and an optional `reason`. That status drives
presentation directly: an unavailable section is removed from the layout, a partial one says so.
The API already tells the truth here, so the UI's job is to relay it rather than infer it.

**Tech Stack:** React Native 0.81.5, Expo 54, React Navigation 7.
Tests: `node --test` contract tests plus `jest-expo` render tests.

**Design authority, in this order:**

1. `docs/design/mobile-v2/Veyviz Mobile v2.dc.html` — the prototype **markup**. Read it with
   `sed -n 'A,Bp'`, never whole (1461 lines). Ranges: overlay 566-685, Plates tab 418-456,
   plate-activity overlay 997-1032, visit detail 1033-1070, handlers 1273-1440.
2. `docs/design/mobile-v2/screenshots/01..03-insights-breakdowns.png`.
3. `docs/design/mobile-v2/docs/mobile-design-v2/DESIGN_SYSTEM.md` — 73 lines, read it whole.
4. `artifacts/mobile-v2-ground-truth/design/overlay-insights.md` and `tab-plates.md` — element-level
   readings of 1 and 2, with every element's intent stated.

**Do not build from** `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-design-copy.md`. It is a
list of strings with no structure, and building from it is exactly how this plan came to describe a
tab bar the design never had while every test stayed green.
`docs/design/mobile-v2/docs/mobile-design-v2/INFORMATION_ARCHITECTURE.md` (lines 10, 34, 53) and
`SCREEN_INVENTORY.md` (line 41) **still name Insights as the fourth tab** and will re-seed the
mistake — they are stale and are being corrected separately.

**Payload authority:** `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-payload-ground-truth.md`,
plus the **Backend wiring** section below, which cites the live routes and permissions directly.
Where this plan and those disagree, they are right.

**Depends on:** the foundation revision (`2026-07-26-veyviz-mobile-v2-foundation-revision.md`, tasks
R0–R8, all of which must be complete), the shell/home plan, the alerts plan's Task 1, **and the
watchlist contract change described below**.

This plan is **not** independent of the alerts plan. Task 2 imports `projectAlerts` and `AlertSeverity`
from `apps/mobile/src/redesign-v2/alerts/alertProjection.ts`, which the alerts plan's Task 1 creates.
Starting Task 2 before that file exists produces a module-not-found error that reads like a path typo
and is not one. Tasks 1, 3, 4 have no such dependency and may start as soon as R8 lands.

### The watchlist fields exist on the wire only because of commit `a6403641`

`projectedAlertSchema` (`services/mobile-experience/src/contracts.ts:307-323`) is `.strict()`. Any
field it does not list is stripped before the alert row leaves the backend. Its field list is exactly:
`id?`, `title?`, `severity`, `status`, `cameraId?`, `cameraName?`, `siteId?`, `floorId?`, `zoneId?`,
`occurredAt?`, `acknowledgedAt?`, `hasPreview`, `hasClip`.

Commit `a6403641`, planned in
`docs/superpowers/plans/2026-07-27-veyviz-mobile-v2-watchlist-contract.md`, adds exactly two more
fields, both **top-level on the row**: `typeKey` and `watchlistPersonName`. **It has landed**, so
Task 2, Task 5's `WatchlistMatchCard`, Task 7's `WatchlistActivityScreen` and Task 10 Step 4 are
unblocked and may be built against those two fields.

It deliberately does **not** add `similarity` or `similarityThreshold`. The biometric confidence
score does not cross the boundary, for privacy reasons documented in that plan. Consequences for this
plan, all of which are already applied below:

- There is no `category`, no `type`, no `alertTypeKey` and **no `payload`** on an alert row. Reading
  any of them yields `undefined` on every tenant.
- Watchlist detection is exactly `typeKey === 'watchlist_match'`. Nothing hedges across other names.
- No match percentage and no threshold are projected or rendered anywhere in this plan.

Both signatures are restated in full under "Interfaces consumed" below, so nothing here requires
opening the alerts plan.

## The two watchlists are different features

This is the single most important rule in this plan, and the design spec calls it out explicitly
(§2.4).

|                  | People watchlist                                                                                                                           | Vehicle / plate watchlist                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| What it watches  | Registered persons, matched by face                                                                                                        | Number plates                                                                            |
| Source on mobile | `getAlerts`, then alerts whose top-level `typeKey` is `watchlist_match`, with the person name in the row's top-level `watchlistPersonName` | `getLnprVisits` / `searchVehicleHistoryByPlate`, with the disposition field on the visit |
| Screen           | Watchlist activity                                                                                                                         | Vehicle activity                                                                         |

They are never merged into one list, never share a heading, and never share a filter. A person match
and a plate hit answer different questions for the user.

The **person registry** — browsing enrolled people, their faces, per-person history — has no mobile
route and is **not built here**. See spec §9. Watchlist activity is a match feed only.

**How the watchlist key arrives.** The backend sends it as a top-level `typeKey` on the alert row
(commit `a6403641`). `projectedAlertSchema` is `.strict()`, so no other spelling survives the
boundary. Detection is exactly `typeKey === 'watchlist_match'`. Earlier drafts hedged across
`category`, `type` and `alertTypeKey`; none of those fields exists, so the hedge is dead code, and
matching on `category` alone left this screen **permanently empty** — and an empty security feed
reads as "nothing happened".

> **Still needs a privacy sign-off before release.**
> The confidence score is not the issue: it never reaches the device at all, because
> `projectedAlertSchema` does not carry `similarity` or `similarityThreshold` and commit `a6403641`
> deliberately did not add them. What does reach the device is a **named individual on a face-match
> feed**, shown to any operator holding the `watchlist` capability with no evidence-authorisation
> gate in front of it — unlike LPR evidence, which passes through `mapNativeLnprMedia`'s owner check.
> That asymmetry is a product and legal decision, not an implementation one. Raise it with whoever
> owns biometric data handling before release. **Do not change the behaviour as part of executing
> this plan.**

## Global Constraints

Every constraint in the foundation plan applies unchanged. In addition:

- A section whose `status` is `unavailable` is removed from the layout entirely. Never render it
  empty, and never render its `reason` verbatim — that string is diagnostic, not customer copy.
- A section whose `status` is `partial` renders with an explicit note that it is incomplete.
- Occupancy appears only when its section reports `available` or `partial`. Many sites do not have
  it, and an empty occupancy chart implies zero people rather than no sensor.
- `MobileAnalyticsMetric.value` is `number | string`. Never assume it is numeric.
- Use visual summaries, not dense tables.
- Reuse `mapNativeLnprMedia` for LNPR evidence **state**, but supply v2's own human copy. The
  existing `lnprEvidenceMessage` wording — "through an authenticated owner check", "by its owner",
  "for your current role or camera scope" — is internal language the design forbids. Its returned
  state is `CanonicalLprMediaState`; **validate it, never cast it**.
- Rows carry `siteId` / `zoneId` / `cameraId`, **not names** (ground truth §2). Resolve every human
  label through `resolveLocation` / `resolveCameraName` from `state/nameResolution.ts` (R1), and omit
  any level that will not resolve. Never fall back to an identifier.
- Every list is capped server-side at `DEFAULT_PAGE_LIMIT = 50` (ground truth §3). Every list loader
  in this plan reports `truncation` so `ResourceBoundary`'s "Showing N · more not loaded" line is
  reachable (R5).
- `searchVehicleHistoryByPlate` **throws** for a value over 32 characters
  (`requirePlateSearch`, `veyvizPorts.ts:1141-1147`). Plate search is debounced by 300 ms and the
  input is capped at 32 characters.
- **Triage never calls `api.triageLnprHit` directly.** `requireIdempotencyKey`
  (`veyvizPorts.ts:1149-1155`) throws synchronously for anything under 16 characters, including
  `undefined`. Go through `NativeMobileLnprTriageRuntime.triage`, which owns durable key generation
  and replay. See Task 8.
- **Insights is not scoped to a single site.** The design's default is `All sites` and the server
  already supports it (`MobileV1AnalyticsQuerySchema.siteId` is optional). Any code path that refuses
  to render or refuses to fetch without a selected site is a defect. See **Missing contracts M1**.
- **No label on either surface is derived from a server key.** Every label in the design is authored.
  Map the keys the server actually sends; drop what is unmapped. Never deslug, never pass a key
  through, never render a bucket key or a section name raw. This is the `crowd_threshold_exceeded`
  leak, and it is live on Insights today (`InsightsHomeScreen.tsx:90, 130`). The deslugger to delete is
  `humanizeKey` in `insights/analyticsProjection.ts` — **not** `deslugKey`, which does not exist
  anywhere in this repo. Leave `alerts/alertProjection.ts`'s separate `humanizeKey` alone.
- **Never present a count derived from a capped array as a total.** `sections.cameras.cameras[]` caps
  at 100 and every list caps at 50. `visits.length` is a page size, not `312 plate reads`.
- Every failure branch renders copy. A branch that returns `null` on failure produces a control that
  does nothing when tapped, which on a security audit action is worse than an error message.

## Interfaces consumed

| Symbol                                                                            | Module                                   |
| --------------------------------------------------------------------------------- | ---------------------------------------- |
| `getAnalytics(session, siteId, window, signal?)` → `MobileAnalyticsResponse`      | `VeyvizApiPorts`                         |
| `getAlerts(session, siteId?, page?, filters?)` → `CanonicalAlert[]`               | `VeyvizApiPorts`                         |
| `getLnprVisits(session, siteId?, page?, filters?)` → `CanonicalLprVisit[]`        | `VeyvizApiPorts`                         |
| `getLnprVisitDetail(session, visitId)` → `CanonicalLprVisit`                      | `VeyvizApiPorts`                         |
| `getVehicleHistory(session, visitId, query?)` → `CanonicalLprVisit[]`             | `VeyvizApiPorts`                         |
| `searchVehicleHistoryByPlate(session, plateText, query?)` → `CanonicalLprVisit[]` | `VeyvizApiPorts`                         |
| `mapNativeLnprMedia(visit)` → `{ evidence, captures }`                            | `src/services/mobileLnprPresentation`    |
| `NativeMobileLnprTriageRuntime.triage(session, visitId, input)`                   | `src/services/mobileLnprTriageRuntime`   |
| `projectAlerts`, `AlertSummary`, `AlertSeverity`                                  | `redesign-v2/alerts/alertProjection`     |
| `resolveLocation`, `resolveCameraName`, `NameMaps`                                | `redesign-v2/state/nameResolution` (R1)  |
| `readString`, `readNumber`, `readRecord`, `readRows`                              | `redesign-v2/state/records` (R1)         |
| `useServices()` → `Services`                                                      | `redesign-v2/state/ServicesContext` (R6) |
| `useResource`, `PAGE_LIMIT`                                                       | `redesign-v2/state/useResource` (R5)     |
| `MobileAnalyticsWindow` = `'24h' \| '7d' \| '30d'`                                | `src/services/veyvizPorts`               |

`triageLnprHit` is deliberately **absent** from this table. Nothing in this plan calls it directly;
Task 8 explains why.

Restated in full so this plan is self-contained (R1, R5, R6 and the alerts plan's Task 1 all land
before Task 2 runs):

```ts
// redesign-v2/state/records.ts (R1)
export function readString(record: unknown, ...keys: string[]): string | null;
export function readNumber(record: unknown, ...keys: string[]): number | null;
export function readBoolean(record: unknown, ...keys: string[]): boolean | null;
export function readRows(record: unknown, ...keys: string[]): unknown[];
export function readRecord(record: unknown, ...keys: string[]): Record<string, unknown> | null;

// redesign-v2/state/nameResolution.ts (R1)
export type NameMaps = {
  camera: ReadonlyMap<string, string>;
  site: ReadonlyMap<string, string>;
  zone: ReadonlyMap<string, string>;
};
export function resolveCameraName(maps: NameMaps, cameraId: string | null): string | null;
export function resolveLocation(maps: NameMaps, row: unknown): string; // '' when nothing resolves

// redesign-v2/state/useResource.ts (R5) - the `deps` option was removed; `loader` is the dependency
export const PAGE_LIMIT = 50; // matches DEFAULT_PAGE_LIMIT in veyvizPorts.ts
export type LoaderResult<T> =
  | { ok: true; data: T; truncation?: { shown: number; capped: boolean }; stale?: boolean }
  | { ok: false; error: MobileApiError };
export function useResource<T>(
  loader: (signal: AbortSignal) => Promise<LoaderResult<T>>,
  options?: { isEmpty?: (data: T) => boolean },
): ResourceState<T> & { reload: () => void; refreshing: boolean };

// redesign-v2/alerts/alertProjection.ts (alerts plan, Task 1)
export type AlertSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info' | 'unknown';
export type AlertStatus = 'open' | 'acknowledged' | 'resolved' | 'closed' | 'unknown';
export type AlertSummary = {
  id: string;
  typeKey: string | null; // the row's top-level typeKey; no other spelling exists
  title: string;
  severity: AlertSeverity;
  status: AlertStatus;
  cameraId: string | null;
  cameraName: string | null; // resolved through NameMaps; never an identifier
  location: string; // resolved through NameMaps; '' when nothing resolves
  occurredAt: string | null;
  isWatchlistMatch: boolean; // typeKey === 'watchlist_match'
  watchlistPersonName: string | null;
  // No match score. projectedAlertSchema is .strict() and carries neither
  // `similarity` nor `similarityThreshold`; commit a6403641 deliberately left them out.
};
export function projectAlerts(rows: unknown[], maps: NameMaps): AlertSummary[];

// redesign-v2/state/ServicesContext.tsx (R6) - the fields this plan reads
export function useServices(): {
  api: VeyvizApiPorts;
  session: AuthSession;
  triageRuntime: NativeMobileLnprTriageRuntime;
  access: { granted: CapabilityName[]; canAcknowledge: boolean; canTriage: boolean };
  names: NameMaps;
  onOpenAccount: () => void;
  /* ...and the rest of Services, unused here */
};

// redesign-v2/design-system/components - AppShell after R6 Step 3 and R7 Step 1.
// `sites` and `onOpenAccount` are read from useServices() inside TopBar, so no screen
// passes them and no screen hard-codes sites={[]}. `title` is now actually rendered,
// and `onBack` renders a 44x44 labelled back control. EVERY PUSHED SCREEN PASSES IT.
export function AppShell(props: {
  title: string;
  onBack?: () => void;
  children: React.ReactNode;
  trailing?: React.ReactNode;
}): JSX.Element;

export function ResourceBoundary<T>(props: {
  state: ResourceState<T>;
  children: (data: T) => React.ReactNode;
  emptyTitle: string;
  emptyBody: string;
  onRetry?: () => void;
}): JSX.Element;

export function EmptyState(props: { icon: string; title: string; body: string }): JSX.Element;

// src/services/mobileLnprTriageRuntime.ts (existing runtime, do not modify)
export type NativeLnprTriageResult =
  | { status: 'recorded'; visitId: string; replayed: boolean; occurredAt: string }
  | { status: 'unauthorized' | 'forbidden' | 'retryable-error' | 'rejected'; visitId: string }
  | {
      status: 'local-error';
      visitId?: string;
      reason:
        | 'invalid-authority'
        | 'invalid-input'
        | 'secure-storage'
        | 'namespace-full'
        | 'random-source';
    };

class NativeMobileLnprTriageRuntime {
  triage(
    session: AuthSession,
    visitId: string, // a VISIT id - see the note below
    input: { decision: TriageDecision; note?: string },
  ): Promise<NativeLnprTriageResult>;
}
```

> **The runtime's second argument is a visit id.** The port names its parameter `hitId` only because
> the route is `/api/mobile/v1/lpr/hits/{id}/triage` (`veyvizPorts.ts:726-728`), but the runtime is
> the intended caller and its contract is a visit id:
>
> - the parameter is declared `visitId` and normalised to `normalizedVisitId`
>   (`mobileLnprTriageRuntime.ts:41-51`), and is the in-flight de-duplication scope key (`:53`);
> - the receipt check is `result.data.visitId !== visitId → retryable-error` (`:112-117`), comparing
>   the receipt against **that same argument** — so that argument must be a visit id;
> - the repo's mock agrees: `/lpr/hits/visit-1/triage` returns `visitId: 'visit-1'`
>   (`veyvizPorts.contract.test.mjs:337-345`), and v1 passes its LPR route id straight through
>   (`NativeApp.tsx:2341`).
>
> So `visit.id` is correct. Pass it.

`MobileLnprTriageInput.decision` is one of `denied_entry`, `authorized_once`,
`authorized_by_manager`, `false_read`, `escalated`, `resolved` (`veyvizPorts.ts:206-213`).

---

## Backend wiring

Every route, permission and field these two surfaces actually touch. Verified 2026-07-27 against
`services/api-gateway/src/api/mobile/mobile-read.controller.ts`,
`services/mobile-experience/src/mobile-experience.service.ts`, `libs/contracts/src/mobile-v1.ts` and
`apps/mobile/src/services/veyvizPorts.ts`. A wrong citation here becomes wrong code, so cite from this
table rather than from memory.

### 1. Insights overlay — `insights/InsightsOverlay.tsx` → `InsightsHomeScreen.tsx`

|                 |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Endpoint        | `GET /api/mobile/v1/analytics?siteId&window`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Controller      | `mobile-read.controller.ts:319-339`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Permission      | `@RequirePermission('analytics.kpis.read')` (`:321`), `@Roles('admin','viewer')` (`:320`), `Cache-Control: private, no-store` (`:322`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Query schema    | `MobileV1AnalyticsQuerySchema` — `libs/contracts/src/mobile-v1.ts:43-48`. `siteId` is **optional**; `window` is `'24h' \| '7d' \| '30d'`, server default `'24h'`                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Response schema | `MobileV1AnalyticsResponseSchema` — `libs/contracts/src/mobile-v1.ts:96-119`, `.strict()`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Producer        | `MobileExperienceService.analytics` — `mobile-experience.service.ts:651-790`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Mobile port     | `getAnalytics` — interface `veyvizPorts.ts:303-308`, HTTP call `:582-591`, response parse `parseMobileAnalyticsResponse` `:905`                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Projection      | `insights/analyticsProjection.ts` — cite by **symbol, not line**: the file is being rewritten concurrently and every line number in this plan drifts. Real exports as of 2026-07-28: `AnalyticsWindow`, `ANALYTICS_WINDOWS`, `DEFAULT_ANALYTICS_WINDOW` (`'7d'`), `windowLabel`, `formatMetricValue`, `humanizeKey`, `updatedLabel`, `projectCompleteness`, `projectAlertAnalytics`, `projectCameraAvailability`, `projectVehicleActivity`, `projectOccupancy`, `analyticsScopeNotice`. **`projectAnalytics` and `projectSection` no longer exist in the module** — see the red-gate warning under Task 1 |
| Hook            | `useAnalytics` inside `InsightsOverlay.tsx:40-55` (not a separate file)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

**What each section really contains** — this is narrower than the plan's tasks assume:

| Section     | Fields that arrive                                                                                                                                                                                                                                              | Source                                         |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `overview`  | `metrics`: `totalVisitors`, `currentOccupancy`, `avgDwellMinutes`, `activeZones`. `points`: the owner trend series; each point's `key` is the owner's `_id`, `values` is up to 8 numeric fields                                                                 | `service.ts:742-748`, `:1255-1276`             |
| `alerts`    | `metrics`: exactly one, `{ key: 'total' }`. `points`: **always `[]`**. `buckets`: `byStatus` + `bySeverity` + `byCategory`, each `{ key, value, category }` where `category` is the literal discriminator `'status' \| 'severity' \| 'category'`, capped at 100 | `service.ts:1296-1319`                         |
| `cameras`   | `cameras[]`: `id`, `name?`, `status: 'online' \| 'offline' \| 'degraded'`, `siteId?`, `floorId?`, `zoneId?`, `updatedAt?`. **Capped at 100 rows**                                                                                                               | `service.ts:750-758`, `mobile-v1.ts:73-83, 92` |
| `occupancy` | `metrics`: `currentOccupancy`, `avgDwellMinutes`, `activeZones` only. `points`: the same trend series. `buckets`: floor traffic                                                                                                                                 | `service.ts:780-786`                           |
| `lpr`       | `metrics`: `totalVisits`, `uniqueVehicles`, `monitoredHits`, `restrictedHits`, `averageDwellMinutes`. `points`, `buckets`, `cameras` all `[]`                                                                                                                   | `service.ts:1321-1336`                         |

Each section carries `status` and an optional `reason`. Observed `reason` values are
`camera_scope_empty` (`service.ts:680`), `forbidden`, `owner_unavailable` (`:762`), `disabled`
(`:766-768`). **None of them is customer copy** — `analyticsProjection.ts` already reads and discards
them, keep it that way.

Sections gate themselves on their own permission before they gate on `analytics.kpis.read`: the alerts
section needs `alerts.alerts.read` (`service.ts:701, 723`) and the LPR section needs
`analytics.lnpr.read` **and** the `lnpr` capability switch (`service.ts:702-703, 732`). A viewer
without those gets `status: 'unavailable'`, not an error.

### 2. Plates tab list — `insights/LnprListScreen.tsx`, loaded by `PlatesNavigator.tsx:25-45`

|              |                                                                                                                                                                                                                                              |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Endpoint     | `POST /api/mobile/v1/lpr/visits/search`                                                                                                                                                                                                      |
| Controller   | `mobile-read.controller.ts:616-634`                                                                                                                                                                                                          |
| Permission   | `analytics.lnpr.read` (`:618`)                                                                                                                                                                                                               |
| Mobile port  | `getLnprVisits` — `veyvizPorts.ts:670-682`                                                                                                                                                                                                   |
| Request body | `page` (1…10 000), `limit` = `DEFAULT_PAGE_LIMIT` = **50, hard-coded and not caller-settable** (`veyvizPorts.ts:434, 674`), `siteId`, plus `mobileLnprQuery(filters)` (`:1127`) which accepts `siteId/floorId/zoneId/cameraId/from/to/order` |
| Projection   | `projectLnprVisit` — `lnprProjection.ts:49-69`                                                                                                                                                                                               |
| Truncation   | `PlatesNavigator.tsx:39-41` → `ResourceBoundary` "Showing N · more not loaded"                                                                                                                                                               |

Fields consumed per row, with the hedges the projection really applies: `id \| visitId`;
`plateText \| plate \| licensePlate`; `direction`; disposition from
`policyStatus \| watchlistStatus \| status \| decision \| severity`, normalised to
`watchlist \| unknown \| known` or **`null`** (`lnprProjection.ts:38-47`); `occurredAt \| firstSeenAt`.
The human `where` line is `cameraName` if the row carries one, **otherwise** `resolveCameraName` over
`cameraId`, joined to `resolveLocation(siteId/floorId/zoneId)` — every level that cannot be named is
dropped, never replaced by an id (`:55-66`).

`GET /api/mobile/v1/lpr/visits` (`mobile-read.controller.ts:571-573`) also exists and the phone does
not use it. Do not switch to it: it has no filter body.

### 3. Plate search — contract exists, screen does not call it

|             |                                                                                             |
| ----------- | ------------------------------------------------------------------------------------------- |
| Endpoint    | `POST /api/mobile/v1/lpr/plates/history`                                                    |
| Controller  | `mobile-read.controller.ts:635-653`, permission `analytics.lnpr.read` (`:637`)              |
| Mobile port | `searchVehicleHistoryByPlate` — `veyvizPorts.ts:712-725`                                    |
| Guard       | `requirePlateSearch` **throws** for a value over 32 characters — `veyvizPorts.ts:1141-1147` |

`LnprListScreen` filters the page already fetched and never calls this (documented at
`LnprListScreen.tsx:8-11`). That is a deliberate, correct choice **while** the truncation banner is on
screen. It stops being correct the moment a `312`-style total is added — see Missing contracts M11.

### 4. Vehicle visit detail — `VehicleVisitDetailScreen.tsx` via `useVehicleVisitDetail.ts`

| Call                 | Route                                        | Permission                | Cite                                                               |
| -------------------- | -------------------------------------------- | ------------------------- | ------------------------------------------------------------------ |
| `getLnprVisitDetail` | `GET /api/mobile/v1/lpr/visits/:id`          | `analytics.lnpr.read`     | controller `:677-696` (perm `:679`), port `veyvizPorts.ts:683-690` |
| `getVehicleHistory`  | `POST /api/mobile/v1/lpr/visits/:id/history` | `analytics.lnpr.read`     | controller `:591-615` (perm `:593`), port `veyvizPorts.ts:691-711` |
| `listSites`          | `GET /api/mobile/v1/sites`                   | `topology.sites.read`     | controller `:135-137`, port `veyvizPorts.ts:564-565`               |
| `listZones`          | `GET /api/zones`                             | — (shared topology route) | port `veyvizPorts.ts:566-567`                                      |
| `getCameras`         | `GET /api/mobile/v1/cameras`                 | `camera.registry.read`    | controller `:341-343`                                              |

All five run for one screen (`useVehicleVisitDetail.ts:34-45`); the last four are only there to build
`NameMaps` so no identifier reaches the owner. Detail-only fields — `entrySnapshot`, `exitSnapshot`,
`relationRefs.evidence.{state, alertRef, evidenceRef}` (`canonicalModels.ts:97-111`) — exist **only**
on this call; both list callers pass `detail = false`, which `lnprProjection.ts:91-94` records.
Projection: `projectVehicleVisitDetail` (`lnprProjection.ts:117-125`) via `mapNativeLnprMedia`.

> **Stale comment in shipped code.** `useVehicleVisitDetail.ts:7` still says the deep link is
> ``lnpr` -> Insights / VehicleVisitDetail`. It is `Plates` now (`navigation/linking.ts`). Fix the
> comment when this file is next touched.

### 5. Triage — wired in the API, absent from the design

|                |                                                                                                          |
| -------------- | -------------------------------------------------------------------------------------------------------- |
| Endpoint       | `POST /api/mobile/v1/lpr/hits/:id/triage`                                                                |
| Controller     | `mobile-read.controller.ts:654-676`                                                                      |
| Permission     | **`lpr.visits.annotate`** (`:656`) — a different permission from `analytics.lnpr.read`                   |
| Mobile port    | `triageLnprHit` — `veyvizPorts.ts:726-739`; `requireIdempotencyKey` throws under 16 chars (`:1149-1155`) |
| Correct caller | `NativeMobileLnprTriageRuntime.triage`, never the port directly                                          |

**The design draws no triage control.** Prototype lines 1033-1070 give the visit detail exactly two
buttons: `View evidence` (`openEvidence`) and `Related alert`. There is no decision list, no note
field and no outcome message anywhere in the prototype. Task 8 builds all of it. That is a product
addition, not design fidelity — see Open decisions.

### 6. People watchlist — not built, and it is an Alerts call

`getAlerts` → `GET /api/mobile/v1/alerts`, permission `alerts.alerts.read`
(`mobile-read.controller.ts:361-363`). Detection is `typeKey === 'watchlist_match'` on the row, with
the name in `watchlistPersonName`; both are top-level and both exist only because of commit
`a6403641`. Nothing in the Insights overlay's own contract carries a person match.

---

## Missing contracts

Everything the design shows that no endpoint sends today. Ordered by how much of the design it blocks.
"Additive-safe" means: a new optional field on a `.strict()` mobile-only Zod schema, breaking nothing.

| #       | What the design shows                                                                                                                                             | Where                                              | What has to be added                                                                                                                                                                                                                                                                                                                                                                     | Safety                                                                                                                                       |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **M1**  | Insights renders at scope **`Mehta Group · All sites`** — that is the screenshots' default state                                                                  | overlay header, `01/02/03-insights-breakdowns.png` | **Nothing on the server.** `MobileV1AnalyticsQuerySchema.siteId` is already optional (`mobile-v1.ts:45`) and `mobile-experience.service.ts:667` already handles `siteId ?? null`. The blocker is entirely on the phone: `requireIdentifier(siteId)` (`veyvizPorts.ts:586`) and the port type `siteId: string` (`:305`). Widen both to `string \| undefined`, drop `analyticsScopeNotice` | Mobile-only. Additive-safe                                                                                                                   |
| **M2**  | Every previous-period figure: `↓ 18%`, `prev 12`, `prev 294`, `prev 7`, `prev 5`                                                                                  | cards 2 and 4                                      | An optional `previousValue` (and `unit`-matching semantics) on `MobileV1AnalyticsMetricSchema`, or a sibling `previous` metrics array per section. `mobile-experience.service.ts` must query the owner services for the preceding equal window                                                                                                                                           | Additive-safe; touches `libs/contracts/src/mobile-v1.ts`, which gateway **and** mobile-experience import                                     |
| **M3**  | The narrative sentence — the single most important element on the surface                                                                                         | card 1                                             | Either a server-authored sentence, or M2's numbers plus the top-driver site (M7) and a phone-side template                                                                                                                                                                                                                                                                               | **Open decision**, see below                                                                                                                 |
| **M4**  | `Updated 4 min ago · Complete`                                                                                                                                    | header                                             | `generatedAt` already exists and gives "4 min ago". **Completeness has no field** — per-section `status` exists, but no roll-up                                                                                                                                                                                                                                                          | Additive-safe                                                                                                                                |
| **M5**  | 7-bar alert chart with `M T W T F S S` and the worst day in `--danger`                                                                                            | card 2                                             | `sections.alerts.points` is hard-coded `[]` (`service.ts:1303`). Needs per-day alert counts plus an outlier flag. `overview.points` keys are owner `_id` values, not weekdays — do not guess a mapping                                                                                                                                                                                   | Additive-safe                                                                                                                                |
| **M6**  | `OPERATIONAL 4 · prev 7 ↓ 43%` and type rows like `Cold storage door held open`                                                                                   | card 2                                             | `alerts.buckets` carries raw keys (`crowd_threshold_exceeded`). Needs a `displayName` per bucket **or** an owned type-key→English table on the phone. Also needs per-category previous totals (M2) and share                                                                                                                                                                             | Additive-safe. **Language rule: a raw key must never reach the screen — this is the same leak already fixed in `alerts/alertProjection.ts`** |
| **M7**  | `Top contributor: Central Warehouse · Loading Bay`                                                                                                                | card 2                                             | Top-contributing site id + floor/zone ids (names resolve client-side through `NameMaps`)                                                                                                                                                                                                                                                                                                 | Additive-safe                                                                                                                                |
| **M8**  | `94%`, `198 of 210 cameras available`, `1 site needs attention · 12 offline`, `3 are paused off-screen`, and the per-site `Ground › Loading Bay · 2 offline` rows | card 3                                             | **`cameras[]` is capped at 100** (`mobile-v1.ts:92`, `service.ts:757`). A 210-camera portfolio cannot be counted on the phone; counting the array silently under-reports. Availability totals, per-status counts and per-site roll-ups must arrive as metrics/buckets                                                                                                                    | Additive-safe. **Do not raise the 100 cap to make phone-side counting work**                                                                 |
| **M9**  | `312 visits · prev 294`, `186 unique plates`, `4 watchlist hits`, `Unknown/Known/Watchlist` shares, `Entry 168 · Exit 144`, `busiest gate`                        | card 4                                             | `totalVisits` and `uniqueVehicles` map cleanly. **`watchlist hits` maps to nothing** — the wire has two fields, `monitoredHits` and `restrictedHits`, and the design shows one number. Disposition shares, entry/exit split and busiest gate have no fields at all                                                                                                                       | Additive-safe. **The `monitoredHits` vs `restrictedHits` mapping is an open decision, not an implementation detail**                         |
| **M10** | `142 now · peak 218 · avg 96`, `MG Road Store · within safe limit`, and `Shown only for sites with an occupancy sensor. Others are hidden, not zero.`             | card 5                                             | `currentOccupancy` exists. Missing: period peak, period **average occupancy** (`avgDwellMinutes` is dwell time — rendering it as `avg 96` would be a lie), a sensor-presence flag so a site can be hidden rather than zeroed, the site display name, and a safe-limit verdict                                                                                                            | Additive-safe                                                                                                                                |
| **M11** | Plates summary card: `312` / `plate reads · 4 watchlist hits` / `↑ 6% vs last week` / 7-bar trend                                                                 | tab-plates 4a–4d                                   | No plates endpoint returns a total; `getLnprVisits` returns at most 50 rows. **`visits.length` must never be rendered as the total.** Cheapest correct route: read `sections.lpr` from `/analytics` (already carries `totalVisits`) rather than adding a summary to the LPR search response                                                                                              | Additive-safe. Reusing `/analytics` adds **nothing** to any contract                                                                         |
| **M12** | 84×60 vehicle snapshot on every plate row                                                                                                                         | tab-plates 9a                                      | `entrySnapshot`/`exitSnapshot` exist on `CanonicalLprVisit` but list calls pass `detail = false`, so no snapshot reaches a row. Needs a thumbnail reference on the search response, or an accepted departure                                                                                                                                                                             | Additive-safe, but it puts image URLs on a list — check evidence authorisation before proposing it                                           |
| **M13** | Filter button on Plates (`openFilter`, prototype line 437)                                                                                                        | tab-plates 7                                       | **The contract already exists** — `mobileLnprQuery` accepts `siteId/floorId/zoneId/cameraId/from/to/order` (`veyvizPorts.ts:1127`). What is missing is screen D4, which no plan owns                                                                                                                                                                                                     | No contract change                                                                                                                           |
| **M14** | Active-filter indicator dot                                                                                                                                       | tab-plates 7                                       | Live (383) and Alerts (322) draw `{{ filterActive }}`; **Plates does not**. A filter can be left on with no signal                                                                                                                                                                                                                                                                       | Design gap, not a contract gap                                                                                                               |
| **M15** | `Visit history` list — `Entry · Main Gate  Today 21:04`                                                                                                           | plate-detail, prototype 1057-1061                  | `getVehicleHistory` already answers this and `useVehicleVisitDetail.ts:44` already calls it. Only the rendering is missing                                                                                                                                                                                                                                                               | No contract change                                                                                                                           |

**States the design never draws, for either surface** — loading, error, empty, offline, and what
`Complete` looks like when it is not complete. The build has already invented copy for several
(`Nothing to show yet`, `No plate activity yet`, `Time unknown`). Keep them; record them as additions
in the build log, never as design fidelity.

---

## Web application impact

`api-gateway` serves this phone app **and** `app.veyviz.com`. The exposure is narrower than it looks,
and the narrow part is the part that matters.

**Routes are not shared.** The web analytics page calls `/api/analytics/global-kpis`,
`/api/analytics/trends`, `/api/analytics/leaderboards`, `/api/analytics/hot-cold-zones` and friends
(`apps/web/app/[locale]/analytics/page.tsx:815-832`). Nothing under `apps/web` calls
`/api/mobile/v1/*`. Adding an optional field to `MobileV1Analytics*Schema` or to the LPR mobile
responses therefore **cannot break a web page**.

**Three things genuinely are shared.**

1. **The permission vocabulary.** `analytics.kpis.read`, `analytics.trends.read`,
   `analytics.lnpr.read` and `lpr.visits.annotate` are the same names the web enforces
   (`apps/web/lib/access-control.ts:28-31`, `services/api-gateway/src/api/iam/iam.controller.ts:41-44`).
   Adding a permission, or widening what an existing one grants, changes who can see what **on the
   website too**.
2. **The downstream owner-service commands.** `analytics.kpis`, `analytics.trends`,
   `analytics.floor_traffic` and `lpr.visit_summary` (`services/mobile-experience/src/contracts.ts:216-231`)
   are the same commands `/api/analytics/*` and `/api/lpr/*` route to
   (`services/api-gateway/src/api/lpr/lpr-authority-routing.service.ts:141`). Changing what one of them
   _returns_ changes what the website reads.
3. **`libs/contracts/src/mobile-v1.ts`** is imported by the gateway controller, the mobile-experience
   service and `libs/contracts/src/api-gateway-commands.ts`. A retype there ripples into all three.

**Rules that follow, for every change in Missing contracts.**

1. **Add optional fields; never rename, retype or repurpose an existing one.** Both the mobile section
   schema and `projectedAlertSchema` are `.strict()`, so a field that was not added is _stripped or
   rejected_, never silently forwarded — the screen renders `undefined` and no test fails. Adding the
   field to the schema is part of the same change as reading it.
2. **Never change an owner service's existing response to suit the phone.** If `lpr.visit_summary`
   needs an entry/exit split, add a new field on the owner response and let the web ignore it. Do not
   redefine `monitoredHits`.
3. **Never add or widen a permission for this work.** A new number on Insights must be readable under
   a permission that already gates the section it appears in.
4. **Do not raise the 100-camera cap** (M8). Send counts.
5. **Watch the biometric surface.** M6's type display names and the people-watchlist feed both put
   named individuals or event descriptions on screen; the privacy sign-off already flagged in this
   plan applies to any contract that widens what leaves the boundary.

**Deployment: local only.** Every change described here is built and proven locally —
`pnpm run typecheck`, `pnpm test`, `pnpm run test:render`, and `pnpm run release:docker:verify` for
anything touching `libs/contracts`, the gateway or mobile-experience. **Nothing is deployed.**
Production changes go through Cloud Build, Terraform and Helm against `veyviz-product`, and only on a
separate, explicit instruction.

---

## Open decisions — no repository file answers these

1. **Who authors the narrative sentence (M3)?** Server-side prose is untranslatable and escapes
   design review; phone-side templating keeps the wording in the design system but needs M2 and M7
   first. Decide before Task 5.
2. **What is a `watchlist hit` (M9)?** The wire has `monitoredHits` and `restrictedHits`; the design
   shows one number labelled `watchlist hits`. Sum, pick one, or show two — a product answer.
3. **Does the phone ship triage at all?** The API supports it under `lpr.visits.annotate` and Task 8
   builds a full decision UI, but **the design draws no triage control anywhere**. Either the design
   is incomplete or the capability is web-only. Do not build Task 8's triage on the assumption that
   silence means yes.
4. **Do the category headers and type rows in card 2 filter Alerts when tapped?** The prototype makes
   them inert, yet the handler is named `goAlertsFiltered` and its button says
   `Open filtered alerts →` while resetting every filter to `'all'` (prototype line 1431 region).
   Building the literal behaviour ships a button whose label is a lie.
5. **What does a non-`Complete` Insights surface look like (M4)?** The word changes, the dot turns
   `--warning`, affected cards are flagged individually — the design draws only the healthy case.

## File Structure

Names below are the **real** ones on disk. Where a task body still uses the old name, the mapping is
given in the right-hand column; do not create a second file under the plan's original name.

```
apps/mobile/src/redesign-v2/
  insights/
    analyticsProjection.ts            BUILT   pure: sections -> presentable sections
    lnprProjection.ts                 BUILT   pure: LPR visits -> vehicle activity (list + detail)
                                              ( = the plan's "vehicleProjection.ts" )
    records.ts                        BUILT   local re-export of state/records + nameResolution
    InsightsHomeScreen.tsx            BUILT   the overlay's body (generic sections, not the design's cards)
    InsightsOverlay.tsx               BUILT   the Modal, <InsightsButton />, and useAnalytics
    LnprListScreen.tsx                BUILT   ( = the plan's "VehicleActivityScreen.tsx" )
    VehicleVisitDetailScreen.tsx      BUILT   no triage yet
    useVehicleVisitDetail.ts          BUILT   ( = part of the plan's "useVehicleVisits.ts" )
    PlatesNavigator.tsx               BUILT   default export, no props; owns the list loader
    watchlistProjection.ts            TODO    blocked on Open decision 4 - nothing consumes it
    triageOptions.ts                  TODO    blocked on Open decision 3 - design draws no triage
    components/                       TODO    the design's five cards, one component each:
                                              WhatChangedCard  AlertAnalyticsCard
                                              CameraAvailabilityCard  VehicleActivityCard
                                              OccupancyCard  PlannedPanel  VehicleVisitCard
                                              (NOT TrendCard - the design has no generic card)
    WatchlistActivityScreen.tsx       TODO    blocked on Open decision 4
  navigation/tabs/
    PlatesTab.tsx                     BUILT   `export { default } from '../../insights/PlatesNavigator'`
```

**Deleted / never to be created:** `insights/InsightsNavigator.tsx`, `insights/useAnalytics.ts` (the
hook lives inside `InsightsOverlay.tsx`), `insights/useVehicleVisits.ts` (the loader lives inside
`PlatesNavigator.tsx`), and `navigation/tabs/InsightsTab.tsx`.

`AppTabs.tsx` **was** modified — once, to mount `InsightsOverlayProvider` around the tab navigator and
to put `PlatesTab` in the fourth slot. That is done; no further feature plan touches it. This plan does
not touch `RedesignV2App.tsx` or `package.json`.

---

## ⚠ Tab and overlay registration — DONE, and authoritative over anything later in this file

This section previously described mounting an **Insights tab**. That tab does not exist in the design
(`tabDef`, prototype line 1315) and has been removed from the build. Both surfaces are now registered:

**The Plates tab** — `navigation/tabs/PlatesTab.tsx` is one line:

```tsx
// apps/mobile/src/redesign-v2/navigation/tabs/PlatesTab.tsx
export { default } from '../../insights/PlatesNavigator';
```

`PlatesNavigator` is a **default export taking no props** (it reads `useServices()` and `useScope()`
itself). A named export alone makes that re-export `undefined` and the tab renders nothing with every
test still green — that failure mode is real, it is just attached to `PlatesNavigator` now.

**The Insights overlay** — `AppTabs.tsx` wraps the whole `Tab.Navigator` in
`<InsightsOverlayProvider>` (`insights/InsightsOverlay.tsx`). Home, Live, Alerts and Plates each drop
an `<InsightsButton />` into their top bar; all four open the same Modal. `More` does **not** get one.

Requirements that still bind:

- `TAB_ORDER` in `navigation/routes.ts` is `Home, Live, Alerts, Plates, More`. Do not add a sixth tab
  and do not swap Plates out.
- Register the Plates stack's screens in `REGISTERED_ROUTES.Plates` (`['PlatesList',
'VehicleVisitDetail']`) — `linking.ts` will only route a notification at a screen listed there.
- **No feature plan edits `AppTabs.tsx` or `RedesignV2App.tsx` again.** The overlay provider and the
  Plates entry are already in place.
- There is no `InsightsTab.tsx`, no `insightsTab.ts` and no `InsightsNavigator.tsx`. Creating any of
  them re-introduces the defect this section exists to record.

Why this matters more than it looks: navigator render tests mount navigators directly and never go
through `AppTabs`, so a tab that was never wired still passes every test in this plan. The failure is
silent. `tests/render/v2/app-tabs.render.test.tsx` is the one test that catches it — keep it asserting
the five tab labels by name.

---

## Task 1: Analytics projection

**Files:**

> ### ✅ BUILT — with three defects to fix, not rebuild
>
> `insights/analyticsProjection.ts` and `analyticsProjection.contract.test.mjs` exist. Exported names
> differ from this task's: `ProjectedSection` / `ProjectedMetric` / `ProjectedPoint`, not
> `PresentableSection` / `PresentableMetric`. Use the real names.
>
> **🔴 THE GATE IS RED RIGHT NOW — check this before you believe anything below.**
> `analyticsProjection.ts` was rewritten on 2026-07-27 at 23:55, after this plan's correction pass,
> into the design's five cards. `analyticsProjection.contract.test.mjs` was **not** updated with it and
> still calls `m.projectAnalytics(...)` and `m.projectSection(...)`, neither of which the module
> exports any more. `node --test src/redesign-v2/insights/analyticsProjection.contract.test.mjs` fails
> with `TypeError: m.projectSection is not a function`. Whoever picks up Task 1 owns rewriting that
> test against the real exports; do not report this task green until it runs.
>
> **Fix these; do not rewrite the module. Cite by symbol — line numbers in this plan are stale.**
>
> 1. **`analyticsScopeNotice` must be deleted.** It refuses to render Insights without a
>    single site, and `InsightsOverlay.tsx:45-47` never fetches without one (`code: 'no_site_scope'`).
>    The design's default scope
>    **is** `All sites` — every screenshot shows `Mehta Group · All sites` with populated numbers. The
>    server already allows it; see **Missing contracts M1**.
> 2. **`humanizeKey` must go — it is _not_ called `deslugKey`.** An earlier draft of this plan named a
>    symbol that has never existed; grepping for `deslugKey` finds nothing and the leak survives. The
>    real function is `export function humanizeKey(key: string | number)` in
>    `insights/analyticsProjection.ts`, and it is applied to `bucket.key` and to `metric.key` (via
>    `.toLowerCase()`). Every label on this surface is authored in the design
>    (`total · prev 12`, `unique plates`, `watchlist hits`). Deriving `Lpr count` from a server key is
>    machine-shaped English, and its sibling — passing an unmapped key straight through — is the same
>    class of leak as `crowd_threshold_exceeded` on Alerts. Map the ten keys the server actually sends
>    (listed in **Backend wiring §1**) and drop anything unmapped rather than deslugging it.
>    Note `alerts/alertProjection.ts` has its **own separate** `humanizeKey` used by
>    `alertFilters.ts` and `AlertCard.tsx` — that one is out of scope; do not delete it.
> 3. **`projectCameraAvailability` (the plan's old `projectCameraSummary`) counts `section.cameras`,
>    which is capped at 100 rows.**
>    The design says `198 of 210 cameras available`. Counting a capped array under-reports and the
>    owner has no way to tell. Blocked on **M8**; until then this must not be presented as a portfolio
>    total. The module already declares `const CAMERA_PAGE_CAP = 100` — that constant is the honesty
>    hook, not a licence to render the count as a total.
>
> Also note: the old `projectPoints` fallback (`points` empty → render `buckets`) is **gone** from the
> rewritten module; do not go looking for it. The underlying fact still binds: for the alerts
> section `points` is **always** `[]` (`mobile-experience.service.ts:1303`), so the design's per-day
> `M T W T F S S` series cannot be drawn from the wire at all (**M5**), and status/severity/category
> buckets are the only thing there is to show. The "alert trend" the plan describes does not exist yet.
>
> And: the module now exports `ANALYTICS_WINDOWS` and `DEFAULT_ANALYTICS_WINDOW = '7d'`, which match
> the design's `24h · 7 days · 30 days` selector defaulting to `7 days` (prototype 1428,
> screenshot `01-insights-breakdowns.png`). `InsightsOverlay.tsx:48` still hard-codes `'7d'` and the
> selector is not wired to anything — see Task 6.

- Create: `apps/mobile/src/redesign-v2/insights/analyticsProjection.ts`
- Test: `apps/mobile/src/redesign-v2/insights/analyticsProjection.contract.test.mjs`

**Interfaces:**

- Produces:

```ts
export type SectionName = 'overview' | 'alerts' | 'cameras' | 'occupancy' | 'lpr';

export type PresentableMetric = { key: string; label: string; value: string };

export type PresentableSection = {
  name: SectionName;
  title: string;
  visible: boolean;
  partial: boolean;
  metrics: PresentableMetric[];
  points: Array<{ key: string; total: number }>;
};

export function projectSection(name: SectionName, section: unknown): PresentableSection;
export function projectAnalytics(response: unknown): PresentableSection[];
export function formatMetricValue(value: unknown, unit?: string): string;

// 🚫 VOID — DO NOT EXPORT THIS. The premise is wrong: the server's `siteId` is optional
// (mobile-v1.ts:45) and the design's default scope IS all sites. `requireIdentifier(siteId)`
// (veyvizPorts.ts:586) is the thing to widen to `string | undefined`, not the thing to
// write copy around. See the Task 1 banner defect 1 and Missing contracts M1.
// export function analyticsScopeNotice(
//   siteId: string | null | undefined,
// ): { title: string; body: string } | null;
```

**Fixtures come from the repo.** Every payload below is copied from
`apps/mobile/src/services/veyvizPorts.contract.test.mjs:117-169` — the mock server this repo already
ships. It reports `overview`, `alerts` and `cameras` as `available`, `occupancy` as `partial` with
`reason: 'owner_unavailable'`, and `lpr` as `unavailable` with `reason: 'disabled'`. Two consequences
an invented fixture hides:

1. **Occupancy is visible here, and `lpr` is not.** The earlier draft asserted the opposite.
2. **The real metric keys are camelCase** — `totalVisitors`, `currentOccupancy`, `total` — not the
   snake_case the earlier draft assumed, and the alerts section carries its breakdown in `buckets`
   (a scalar `value` per key) with `points` empty. A projection that reads only `points` and only
   de-slugs underscores renders `CurrentOccupancy` above an empty chart.

`parseMobileAnalyticsResponse` (`veyvizPorts.ts:905-965`) rejects the **whole** response unless all
five sections parse, and guarantees `metrics`, `points`, `buckets` and `cameras` are arrays on every
section. So a section is never partly-shaped; it is either well-formed or the request failed.

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/insights/analyticsProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/insights/analyticsProjection.ts');

// Copied verbatim from veyvizPorts.contract.test.mjs:117-169.
const response = {
  generatedAt: '2026-07-18T10:00:00.000Z',
  scope: {
    tenantId: 'tenant-a',
    siteId: 'site-1',
    cameraIds: ['camera-1'],
    window: '7d',
    from: '2026-07-17T10:00:00.000Z',
    to: '2026-07-18T10:00:00.000Z',
  },
  sections: {
    overview: {
      status: 'available',
      metrics: [{ key: 'totalVisitors', value: 14 }],
      points: [],
      buckets: [],
      cameras: [],
    },
    alerts: {
      status: 'available',
      metrics: [{ key: 'total', value: 3 }],
      points: [],
      buckets: [{ key: 'critical', value: 2, category: 'severity' }],
      cameras: [],
    },
    cameras: {
      status: 'available',
      metrics: [],
      points: [],
      buckets: [],
      cameras: [{ id: 'camera-1', name: 'Gate', status: 'online' }],
    },
    occupancy: {
      status: 'partial',
      reason: 'owner_unavailable',
      metrics: [{ key: 'currentOccupancy', value: 8 }],
      points: [],
      buckets: [],
      cameras: [],
    },
    lpr: {
      status: 'unavailable',
      reason: 'disabled',
      metrics: [],
      points: [],
      buckets: [],
      cameras: [],
    },
  },
};

test('the repo fixture projects exactly the sections the API reported', () => {
  assert.deepEqual(
    m.projectAnalytics(response).map((section) => section.name),
    ['overview', 'alerts', 'cameras', 'occupancy'],
  );
});

test('the unavailable section is removed from the layout entirely', () => {
  assert.equal(m.projectSection('lpr', response.sections.lpr).visible, false);
});

test('the partial section is shown and flagged as incomplete', () => {
  const section = m.projectSection('occupancy', response.sections.occupancy);
  assert.equal(section.visible, true);
  assert.equal(section.partial, true);
});

test('an available section is shown without a partial flag', () => {
  const section = m.projectSection('overview', response.sections.overview);
  assert.equal(section.visible, true);
  assert.equal(section.partial, false);
});

test('no diagnostic reason ever reaches customer copy', () => {
  const rendered = JSON.stringify(m.projectAnalytics(response));
  for (const reason of ['owner_unavailable', 'disabled', 'upstream_service_timeout']) {
    assert.equal(rendered.includes(reason), false, reason);
  }
  const other = m.projectSection('occupancy', {
    status: 'unavailable',
    reason: 'upstream_service_timeout',
    metrics: [],
    points: [],
    buckets: [],
    cameras: [],
  });
  assert.equal(JSON.stringify(other).includes('upstream_service_timeout'), false);
});

test('a missing section is treated as unavailable, not as empty data', () => {
  assert.equal(m.projectSection('occupancy', undefined).visible, false);
  assert.equal(m.projectSection('occupancy', null).visible, false);
});

test('camelCase keys the API actually sends become human labels', () => {
  const overview = m.projectSection('overview', response.sections.overview);
  assert.equal(overview.metrics[0].label, 'Visitors counted');
  const occupancy = m.projectSection('occupancy', response.sections.occupancy);
  assert.equal(occupancy.metrics[0].label, 'People now');
});

test('an unmapped key is de-slugged rather than shown raw, in either casing', () => {
  const section = m.projectSection('cameras', {
    status: 'available',
    metrics: [
      { key: 'cameras_online', value: 18 },
      { key: 'peakVehicleCount', value: 4 },
    ],
    points: [],
    buckets: [],
    cameras: [],
  });
  assert.equal(section.metrics[0].label, 'Cameras online');
  assert.equal(section.metrics[1].label, 'Peak vehicle count');
  for (const metric of section.metrics) {
    assert.equal(metric.label.includes('_'), false, metric.key);
    assert.equal(/[a-z][A-Z]/.test(metric.label), false, metric.key);
  }
});

test('a numeric metric renders as a number and a unit is appended', () => {
  assert.equal(m.formatMetricValue(18), '18');
  assert.equal(m.formatMetricValue(94, '%'), '94%');
});

test('a string metric is passed through rather than coerced', () => {
  assert.equal(m.formatMetricValue('Not measured'), 'Not measured');
});

test('an unreadable metric is a dash, never a zero', () => {
  assert.equal(m.formatMetricValue(undefined), '\u2014');
  assert.equal(m.formatMetricValue(null), '\u2014');
  assert.equal(m.formatMetricValue(Number.NaN), '\u2014');
});

test('points are summed per bucket so a chart has one total per key', () => {
  const section = m.projectSection('alerts', {
    status: 'available',
    metrics: [],
    buckets: [],
    cameras: [],
    points: [
      { key: 'mon', values: { critical: 2, high: 1 } },
      { key: 'tue', values: { critical: 1 } },
    ],
  });
  assert.deepEqual(section.points, [
    { key: 'mon', total: 3 },
    { key: 'tue', total: 1 },
  ]);
});

test('a section whose breakdown arrives as buckets still charts', () => {
  // The repo fixture's alerts section has points: [] and buckets: [{key:'critical', value:2}].
  // Reading only `points` renders an available section as a blank card.
  const section = m.projectSection('alerts', response.sections.alerts);
  assert.deepEqual(section.points, [{ key: 'critical', total: 2 }]);
});

test('a camera section with no metrics is summarised from the camera list it does carry', () => {
  const section = m.projectSection('cameras', response.sections.cameras);
  assert.deepEqual(
    section.metrics.map((metric) => [metric.label, metric.value]),
    [['Cameras online', '1']],
  );
});

test('degraded cameras are counted as their own state, never folded into offline', () => {
  const section = m.projectSection('cameras', {
    status: 'available',
    metrics: [],
    points: [],
    buckets: [],
    cameras: [
      { id: 'c1', status: 'online' },
      { id: 'c2', status: 'offline' },
      { id: 'c3', status: 'degraded' },
    ],
  });
  assert.deepEqual(
    section.metrics.map((metric) => [metric.label, metric.value]),
    [
      ['Cameras online', '1'],
      ['Cameras offline', '1'],
      ['Cameras with a problem', '1'],
    ],
  );
});

test('a missing response yields nothing rather than an empty dashboard', () => {
  assert.deepEqual(m.projectAnalytics(null), []);
});

// 🚫 VOID — DELETE BOTH TESTS, DO NOT WRITE THEM.
// They pin the all-sites gate this task's banner orders removed. All sites is the
// design's DEFAULT scope (screenshots: "Mehta Group . All sites", fully populated),
// so a notice that refuses to render is the defect, not the guard. Replace with:
//
// test('an all-sites response projects sections like any other', () => {
//   assert.ok(m.projectAnalytics(allSitesResponse).length > 0);
// });
//
// test('the all-sites scope is not a special case', () => {
//   assert.equal(typeof m.analyticsScopeNotice, 'undefined');
// });
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/insights/analyticsProjection.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/insights/analyticsProjection.ts
import { readNumber, readRecord, readRows, readString } from '../state/records';

export type SectionName = 'overview' | 'alerts' | 'cameras' | 'occupancy' | 'lpr';

export type PresentableMetric = { key: string; label: string; value: string };

export type PresentableSection = {
  name: SectionName;
  title: string;
  visible: boolean;
  partial: boolean;
  metrics: PresentableMetric[];
  points: Array<{ key: string; total: number }>;
};

const SECTION_ORDER: SectionName[] = ['overview', 'alerts', 'cameras', 'occupancy', 'lpr'];

const SECTION_TITLES: Record<SectionName, string> = {
  overview: 'Current overview',
  alerts: 'Alerts over time',
  cameras: 'Camera availability',
  occupancy: 'How busy it has been',
  // Deliberately NOT 'Vehicle activity': that is the name of a destination on this
  // same screen, and two different things must not share one label.
  lpr: 'Vehicles over time',
};

// Only keys observed in a real payload get a hand-written name
// (veyvizPorts.contract.test.mjs:132, :154). Everything else is de-slugged, so an
// internal key never reaches the user and nothing here is guessed. Add an entry
// when a real key is seen, not before.
const METRIC_LABELS: Record<string, string> = {
  totalVisitors: 'Visitors counted',
  currentOccupancy: 'People now',
};

function humanise(key: string): string {
  const known = METRIC_LABELS[key];
  if (known) return known;
  // The API sends camelCase (`currentOccupancy`), and other tenants send
  // snake_case. Splitting only on underscores leaves 'CurrentOccupancy' on screen.
  const words = key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// MobileAnalyticsCamera.status is a validated union of exactly these three
// (veyvizPorts.ts:99-107, :1000-1004), so counting them invents nothing.
// `degraded` is its own state: folding it into offline would report a fault that
// was not reported, and folding it into online would hide one.
const CAMERA_STATE_LABELS: Array<[string, string]> = [
  ['online', 'Cameras online'],
  ['offline', 'Cameras offline'],
  ['degraded', 'Cameras with a problem'],
];

function metricsFromCameras(section: unknown): PresentableMetric[] {
  const rows = readRows(section, 'cameras');
  if (rows.length === 0) return [];
  return CAMERA_STATE_LABELS.flatMap(([state, label]) => {
    const count = rows.filter((row) => readString(row, 'status') === state).length;
    // A zero for a state nobody is in is noise; a zero for the state the section
    // is about is information. Only 'online' is always worth stating.
    if (count === 0 && state !== 'online') return [];
    return [{ key: `cameras_${state}`, label, value: String(count) }];
  });
}

function chartPoints(section: unknown): Array<{ key: string; total: number }> {
  const points = readRows(section, 'points').flatMap((point) => {
    const key = readString(point, 'key') ?? String(readNumber(point, 'key') ?? '');
    if (!key) return [];
    const values = readRecord(point, 'values') ?? {};
    const total = Object.values(values).reduce<number>(
      (sum, value) => (typeof value === 'number' && Number.isFinite(value) ? sum + value : sum),
      0,
    );
    return [{ key, total }];
  });
  if (points.length > 0) return points;

  // The repo's own alerts section ships points: [] and the breakdown in buckets
  // (veyvizPorts.contract.test.mjs:141). Reading only `points` renders a section
  // the API called available as a blank card.
  return readRows(section, 'buckets').flatMap((bucket) => {
    const key = readString(bucket, 'key');
    const total = readNumber(bucket, 'value');
    return key && total !== null ? [{ key, total }] : [];
  });
}

export function formatMetricValue(value: unknown, unit?: string): string {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) {
    return unit ? `${value}${unit}` : String(value);
  }
  // Unknown is a dash. Rendering 0 here would invent a measurement.
  return '\u2014';
}

export function projectSection(name: SectionName, section: unknown): PresentableSection {
  const status = readString(section, 'status');
  // Anything not positively reported as available or partial is treated as absent.
  // `reason` is read nowhere: it is a diagnostic string, not customer copy.
  const visible = status === 'available' || status === 'partial';

  const metrics: PresentableMetric[] = [];
  for (const metric of readRows(section, 'metrics')) {
    const key = readString(metric, 'key');
    if (!key) continue;
    metrics.push({
      key,
      label: humanise(key),
      // `value` is number | string by contract, so it is never coerced.
      value: formatMetricValue(
        (metric as Record<string, unknown>).value,
        readString(metric, 'unit') ?? undefined,
      ),
    });
  }

  return {
    name,
    title: SECTION_TITLES[name],
    visible,
    partial: status === 'partial',
    // A section that reported no metrics but did report cameras is summarised from
    // those; the repo's own cameras section is exactly that shape.
    metrics: metrics.length > 0 ? metrics : metricsFromCameras(section),
    points: chartPoints(section),
  };
}

export function projectAnalytics(response: unknown): PresentableSection[] {
  const sections = readRecord(response, 'sections');
  if (!sections) return [];
  return SECTION_ORDER.map((name) => projectSection(name, sections[name])).filter(
    (section) => section.visible,
  );
}

// 🚫 VOID — DO NOT WRITE THIS FUNCTION, AND DELETE THE ONE ALREADY ON DISK
// (`analyticsScopeNotice` in analyticsProjection.ts — find it by name; the line
// numbers in this plan are stale). "Analytics is per-site by contract" is false:
// MobileV1AnalyticsQuerySchema.siteId is optional (mobile-v1.ts:45) and the service
// already handles `siteId ?? null` (mobile-experience.service.ts:667). The only thing
// that refuses all-sites is the phone's own requireIdentifier(siteId)
// (veyvizPorts.ts:586). Widen the port; do not write copy that turns the design's
// default scope into a dead end. Missing contracts M1.
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/insights/analyticsProjection.contract.test.mjs`
  Expected: PASS — eighteen tests.

- [ ] **Step 5: Commit**

  R0 discovers `src/**/*.contract.test.mjs` by glob; there is no test list to append to.

```bash
git add apps/mobile/src/redesign-v2/insights/
git commit -m "feat(mobile): project analytics sections and hide what is unavailable"
```

---

## Task 2: People-watchlist match projection

**Files:**

> ### ⚠ NOT BUILT — and it has no destination screen in the design
>
> Nothing in the design consumes this projection. The Insights overlay's answer to "where do I see
> face matches?" is the dashed **Planned** panel: _"Face-match profiles, confirmed matches, score and
> event-time decision. Needs a dedicated Watchlist mobile contract before it can be wired — matches
> currently surface inside Alerts."_ Read Task 7's banner before starting this. Building the
> projection is cheap and harmless; building a screen for it contradicts the design.

- Create: `apps/mobile/src/redesign-v2/insights/watchlistProjection.ts`
- Test: `apps/mobile/src/redesign-v2/insights/watchlistProjection.contract.test.mjs`

**Depends on the alerts plan's Task 1** (`../alerts/alertProjection` must exist before this task runs)
**and on commit `a6403641`**, which put `typeKey` and `watchlistPersonName` on the alert row. That
commit has landed; without it every match projected here would be filtered out and this screen would
be permanently empty.

**Interfaces:**

- Consumes, from `../alerts/alertProjection` (created by the alerts plan, Task 1):

```ts
export type AlertSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info' | 'unknown';

export type AlertSummary = {
  id: string;
  typeKey: string | null; // the row's top-level typeKey; no other spelling exists
  title: string;
  severity: AlertSeverity;
  status: 'open' | 'acknowledged' | 'resolved' | 'closed' | 'unknown';
  cameraId: string | null;
  cameraName: string | null;
  location: string;
  occurredAt: string | null;
  isWatchlistMatch: boolean; // typeKey === 'watchlist_match'
  watchlistPersonName: string | null;
};

export function projectAlerts(rows: unknown[], maps: NameMaps): AlertSummary[];
```

and `NameMaps` from `../state/nameResolution` (R1).

- Produces:

```ts
export type WatchlistMatch = {
  alertId: string;
  personName: string;
  riskLabel: 'High risk' | 'Medium risk' | 'Low risk' | 'Risk unknown';
  cameraName: string | null;
  location: string;
  occurredAt: string | null;
};

export function projectWatchlistMatches(alertRows: unknown[], maps: NameMaps): WatchlistMatch[];
```

**Two things this task gets right that the earlier draft got wrong.**

1. **Detection is `typeKey === 'watchlist_match'`, and nothing else.** `projectedAlertSchema`
   (`contracts.ts:307-323`) is `.strict()`, and commit `a6403641` added `typeKey` as a top-level
   field. `category`, `type` and `alertTypeKey` do not exist on any row on any tenant, so hedging
   across them is dead code that hides the one comparison that works. `projectAlerts` already does
   this comparison; this module reads `isWatchlistMatch` and never touches raw fields.

2. **There is no score, so none is projected.** The earlier draft read `watchlistPersonName`,
   `similarity` and `similarityThreshold` out of an alert `payload`. **There is no `payload` on an
   alert row**, and `similarity` / `similarityThreshold` were deliberately kept off the wire by
   `a6403641` on privacy grounds. `WatchlistMatch` therefore has no `matchPercent` and no
   `thresholdPercent`, no card renders a percentage, and the person name comes from
   `AlertSummary.watchlistPersonName` — the only place it now exists.

**No server-side type filter is sent.** `MobileAlertFilters` offers `severity`, `status`, `type`,
`category`, `search`, `floorId`, `zoneId`, `cameraId`, `from`, `to` (`veyvizPorts.ts:136-146`) and
has **no `typeKey` field**. Narrowing the request on `type` or `category` — neither of which the
backend populates — returns an empty page, and an empty security feed is indistinguishable from
"nobody was seen". So the request is unfiltered and selection happens here. The cost is the 50-row
page cap, which Task 9's loader reports as truncation so a partial list is visibly partial.

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/insights/watchlistProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/insights/watchlistProjection.ts');
const { buildNameMaps } = loadServiceModule('../redesign-v2/state/nameResolution.ts');

// Camera/site/zone shapes from veyvizPorts.contract.test.mjs (:100, :174-178, :321).
const maps = buildNameMaps({
  cameras: [{ id: 'camera-1', cameraId: 'camera-1', name: 'Main Gate' }],
  sites: [{ id: 'site-1', name: 'Warehouse' }],
  zones: [{ id: 'zone-1', name: 'Loading Bay' }],
});

// Every field here is one projectedAlertSchema actually emits (contracts.ts:307-323),
// plus the two commit a6403641 added: top-level typeKey and watchlistPersonName.
// The schema is .strict(), so nothing else survives the boundary - in particular
// there is no payload, no category, no type, no alertTypeKey, no similarity.
const match = {
  id: 'alert-1',
  title: 'Watchlist match',
  severity: 'high',
  status: 'open',
  cameraId: 'camera-1',
  cameraName: null,
  siteId: 'site-1',
  floorId: null,
  zoneId: 'zone-1',
  occurredAt: '2026-07-26T11:00:00.000Z',
  acknowledgedAt: null,
  hasPreview: false,
  hasClip: false,
  typeKey: 'watchlist_match',
  watchlistPersonName: 'Ravi Menon',
};

test('a match is detected from the top-level typeKey the backend actually sends', () => {
  assert.equal(m.projectWatchlistMatches([match], maps).length, 1);
});

test('a person match carries who, how risky, and where', () => {
  const [row] = m.projectWatchlistMatches([match], maps);
  assert.equal(row.personName, 'Ravi Menon');
  assert.equal(row.riskLabel, 'High risk');
  assert.equal(row.cameraName, 'Main Gate');
  // resolveLocation joins the levels it could name; assert both, not the separator.
  assert.match(row.location, /^Warehouse .*Loading Bay$/);
});

test('an identifier is never rendered where a name belongs', () => {
  const [row] = m.projectWatchlistMatches(
    [{ ...match, cameraId: 'camera-nope', siteId: 'site-nope', zoneId: 'zone-nope' }],
    maps,
  );
  assert.equal(row.cameraName, null);
  assert.equal(row.location, '');
  const rendered = JSON.stringify(row);
  for (const id of ['camera-nope', 'site-nope', 'zone-nope']) {
    assert.equal(rendered.includes(id), false, id);
  }
});

test('vehicle and plate alerts never appear in the people feed', () => {
  const rows = m.projectWatchlistMatches(
    [
      match,
      { ...match, id: 'a2', typeKey: 'lpr_hit', watchlistPersonName: null },
      { ...match, id: 'a3', typeKey: 'perimeter_breach', watchlistPersonName: null },
      { ...match, id: 'a4', typeKey: null, watchlistPersonName: null },
    ],
    maps,
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].alertId, 'alert-1');
});

test('risk is worded, not shown as a severity code', () => {
  const risk = (severity) => m.projectWatchlistMatches([{ ...match, severity }], maps)[0].riskLabel;
  assert.equal(risk('critical'), 'High risk');
  assert.equal(risk('high'), 'High risk');
  assert.equal(risk('medium'), 'Medium risk');
  assert.equal(risk('low'), 'Low risk');
  assert.equal(risk(undefined), 'Risk unknown');
  assert.equal(risk('sev-3'), 'Risk unknown');
});

test('an unnamed person is still shown, described rather than identified', () => {
  const [row] = m.projectWatchlistMatches([{ ...match, watchlistPersonName: null }], maps);
  assert.equal(row.personName, 'Unnamed person');
});

test('no confidence score is projected, because none crosses the boundary', () => {
  // projectedAlertSchema is .strict() and commit a6403641 deliberately left
  // similarity and similarityThreshold out. Even if a row somehow carried them,
  // no biometric number may reach a card that names a person.
  const [row] = m.projectWatchlistMatches(
    [{ ...match, similarity: 0.91, similarityThreshold: 0.8 }],
    maps,
  );
  assert.equal('matchPercent' in row, false);
  assert.equal('thresholdPercent' in row, false);
  const rendered = JSON.stringify(row);
  assert.equal(rendered.includes('similarity'), false);
  assert.equal(rendered.includes('0.91'), false);
});

test('a match with no readable identifier is not listed, because it cannot be opened', () => {
  assert.deepEqual(m.projectWatchlistMatches([{ typeKey: 'watchlist_match' }], maps), []);
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/insights/watchlistProjection.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/insights/watchlistProjection.ts
import { projectAlerts, type AlertSeverity } from '../alerts/alertProjection';
import type { NameMaps } from '../state/nameResolution';

export type WatchlistMatch = {
  alertId: string;
  personName: string;
  riskLabel: 'High risk' | 'Medium risk' | 'Low risk' | 'Risk unknown';
  cameraName: string | null;
  location: string;
  occurredAt: string | null;
};

const RISK_LABELS: Record<AlertSeverity, WatchlistMatch['riskLabel']> = {
  critical: 'High risk',
  high: 'High risk',
  medium: 'Medium risk',
  low: 'Low risk',
  info: 'Low risk',
  unknown: 'Risk unknown',
};

// projectedAlertSchema (contracts.ts:307-323) is .strict(). The only two watchlist
// fields on the wire are top-level `typeKey` and `watchlistPersonName`, added by
// commit a6403641. There is no `payload` to open, no `category`/`type`/`alertTypeKey`
// to hedge across, and no `similarity`: the biometric confidence deliberately never
// leaves the backend. So there is nothing to read here that projectAlerts has not
// already read, and no number that could be mistaken for a face-match confidence.
//
// `maps` comes from services.names (R6). Alerts carry siteId/zoneId/cameraId, not
// names, and projectAlerts resolves them, omitting any level it cannot name.
export function projectWatchlistMatches(alertRows: unknown[], maps: NameMaps): WatchlistMatch[] {
  return projectAlerts(alertRows, maps)
    .filter((alert) => alert.isWatchlistMatch)
    .map((alert) => ({
      alertId: alert.id,
      // A match with no name is still real and still worth surfacing.
      personName: alert.watchlistPersonName ?? 'Unnamed person',
      riskLabel: RISK_LABELS[alert.severity],
      cameraName: alert.cameraName,
      location: alert.location,
      occurredAt: alert.occurredAt,
    }));
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/insights/watchlistProjection.contract.test.mjs`
  Expected: PASS — eight tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/insights/
git commit -m "feat(mobile): project people-watchlist matches separately from vehicle activity"
```

---

## Task 3: Vehicle activity projection

**Files:**

> ### ✅ BUILT as `insights/lnprProjection.ts` — different name, different vocabulary
>
> Do **not** create `vehicleProjection.ts`. The shipped module is `lnprProjection.ts` and its
> disposition vocabulary is the design's own (`Veyviz Mobile v2.dc.html` line 1274 and the four filter
> chips at 418-456): **`watchlist` · `unknown` · `known`**, plus `null` when nothing resolves. This
> task's `'restricted' | 'watchlist' | 'logged'` is not a vocabulary the design uses anywhere — read
> `LnprDisposition` (`lnprProjection.ts:27`) and `LNPR_DISPOSITION_PRESENTATION` (`:85-89`) instead.
>
> Two gaps against the design, both real:
>
> 1. **`formatLnprOccurredAt` (`:79-83`) returns `toLocaleString()`** — a full locale date-time on
>    every row. The design's row caption is a relative age at 11px: `Entry · 12m`. Answer "how long
>    ago", not "when exactly". Keep `Time unknown` for the unparseable case; that invention is good.
> 2. **No thumbnail.** The design's row leads with an 84×60 vehicle snapshot; the projection has no
>    field for one and the list call cannot supply one. See **Missing contracts M12**.

- ~~Create: `apps/mobile/src/redesign-v2/insights/vehicleProjection.ts`~~ — 🚫 **VOID.** The module is
  built as `insights/lnprProjection.ts`. Correct that file in place.
- ~~Test: `apps/mobile/src/redesign-v2/insights/vehicleProjection.contract.test.mjs`~~ — 🚫 **VOID.**
  Every `vehicleProjection` path, type name (`VehicleDisposition`, `VehicleVisit`) and disposition
  literal (`'restricted' | 'watchlist' | 'logged'`) in the rest of this task is superseded by
  `LnprDisposition` = `'watchlist' | 'unknown' | 'known' | null` and `ProjectedVehicleVisit`. Read the
  shipped module before copying anything below.

**Interfaces:**

- Consumes: `mapNativeLnprMedia` from `../../services/mobileLnprPresentation`; `NameMaps`,
  `resolveCameraName`, `resolveLocation` from `../state/nameResolution` (R1).
- Produces:

```ts
export type VehicleEvidenceState = 'available' | 'restricted' | 'processing' | 'missing';
export type VehicleDisposition = 'restricted' | 'watchlist' | 'logged';

// What a LIST row can support. Nothing here needs detail === true.
export type VehicleVisit = {
  id: string; // also the id triage is recorded against
  plateText: string | null;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  occurredAt: string | null;
  direction: string | null; // 'Arriving' | 'Leaving' | null, never a raw token
  disposition: VehicleDisposition;
  cameraName: string | null; // resolved; never an identifier
  location: string; // resolved; '' when nothing resolves
};

// Only what getLnprVisitDetail adds. Never built from a list row.
export type VehicleVisitDetail = VehicleVisit & {
  vehicleLabel: string | null; // composed from vehicle.make/model/color/category
  evidenceState: VehicleEvidenceState;
  evidenceMessage: string;
};

export function projectVehicleVisits(rows: unknown[], maps: NameMaps): VehicleVisit[];
export function projectVehicleVisitDetail(row: unknown, maps: NameMaps): VehicleVisitDetail | null;
export function vehicleEvidenceCopy(state: VehicleEvidenceState): string;
export function dispositionLabel(disposition: VehicleDisposition): string | null;
```

### A list row is not a detail row, and the difference is load-bearing

`projectLprVisit` (`services/mobile-experience/src/projection.ts:145-166`) builds a base row, and
line `:167` is `if (!detail) return base;`. `vehicle`, `entrySnapshot`, `exitSnapshot` and
`relationRefs` are attached **only** when `detail === true`. Both
`mobile-experience.service.ts:359` and `:461` call `projectLprVisit(row, false, ...)`, so **every
row from `getLnprVisits`, `searchVehicleHistoryByPlate` and `getVehicleHistory` carries no vehicle
data and no evidence at all.**

Two consequences, both of which an earlier draft got wrong:

- **`vehicleLabel` and `vehicleType` do not exist on any row, at any depth.** They were invented.
  The vehicle description lives at `vehicle.make` / `vehicle.model` / `vehicle.color` /
  `vehicle.category` (`projection.ts:243-249`), on a **detail** row only.
- **Calling `mapNativeLnprMedia` on a list row always returns `missing`**, because `relationRefs` is
  not there. Rendering "No picture was captured for this visit" on every card is a false statement
  about evidence on a security screen, including on visits that do have a picture. So a **list card
  renders no evidence sentence at all** and `VehicleVisit` has no evidence fields to render one
  from. The sentence appears on the detail screen, where the answer is real.

**Field names come from v1's production readers, not from the type.** `CanonicalLprVisit` is
`CanonicalRecord & { id, cameraId?, plateText?, occurredAt?, relationRefs?, entrySnapshot?,
exitSnapshot? }` (`canonicalModels.ts:97-111`) — an open record that says almost nothing. The hedges
below are exactly `mapLnprVisit` and `lnprDisposition` at `NativeApp.tsx:4962-4995`, which render
this data against real tenants today, and match the base row `projectLprVisit` emits:

| Value       | Fields, in order                                                              | On a list row?  |
| ----------- | ----------------------------------------------------------------------------- | --------------- |
| Plate       | `plateText`, `plate`, `licensePlate`                                          | yes             |
| First seen  | `firstSeenAt`, `entryAt`, `startedAt`, `createdAt`                            | yes             |
| Last seen   | `lastSeenAt`, `exitAt`, `endedAt`, `updatedAt`                                | yes             |
| Occurred    | `occurredAt`, `firstSeenAt`                                                   | yes             |
| Restriction | `policyStatus`, `status`, `decision`, plus boolean `restrictEntry`            | yes             |
| Watchlist   | `watchlistStatus`, plus boolean `alertOnDetection`                            | yes             |
| Direction   | `direction`                                                                   | yes             |
| Location    | `cameraId`, `siteId`, `zoneId` — **identifiers**, resolved through `NameMaps` | yes             |
| Vehicle     | `vehicle.make`, `vehicle.model`, `vehicle.color`, `vehicle.category`          | **detail only** |
| Evidence    | `relationRefs`, via `mapNativeLnprMedia`                                      | **detail only** |

**`severity` is deliberately absent from the restriction chain.** An earlier draft matched
`readString(row, 'policyStatus', 'status', 'decision', 'severity')` against `/critical/i`. Every base
row carries `severity` (`projection.ts:154`), so a routine `severity: 'critical'` sighting was
labelled "Entry not allowed" on a vehicle nobody had refused. Restriction is a policy decision, not a
severity; only policy fields are read for it.

The earlier draft also read `ts`, `camera`, `siteName`, `zoneName`, `site`, `zone` and
`isWatchlisted`. None of those is emitted by `projectLprVisit` or read by v1.

`id` is also the id triage is recorded against — the triage runtime's second argument is a visit id
(see "Interfaces consumed"). No separate hit-id field is read, because none exists in any payload
this repo can demonstrate.

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/insights/vehicleProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/insights/vehicleProjection.ts');
const { buildNameMaps } = loadServiceModule('../redesign-v2/state/nameResolution.ts');

const maps = buildNameMaps({
  cameras: [{ id: 'camera-1', cameraId: 'camera-1', name: 'Main Gate' }],
  sites: [{ id: 'site-1', name: 'Warehouse' }],
  zones: [{ id: 'zone-1', name: 'Loading Bay' }],
});

// veyvizPorts.contract.test.mjs:347-352 - this is the whole row the list endpoint returns.
const listRow = { id: 'visit-1', cameraId: 'camera-1', plateText: 'KA01AB1234' };

test('the row the API actually returns projects without inventing anything', () => {
  const [visit] = m.projectVehicleVisits([listRow], maps);
  assert.equal(visit.id, 'visit-1');
  assert.equal(visit.plateText, 'KA01AB1234');
  assert.equal(visit.cameraName, 'Main Gate');
  assert.equal(visit.location, '');
  assert.equal(visit.firstSeenAt, null);
  assert.equal(visit.lastSeenAt, null);
  assert.equal(visit.occurredAt, null);
  assert.equal(visit.direction, null);
  assert.equal(visit.disposition, 'logged');
});

test('a list row claims nothing about evidence or the vehicle, because it knows nothing', () => {
  // projection.ts:167 is `if (!detail) return base;`, and both list callers pass
  // detail = false (mobile-experience.service.ts:359, :461). A list row therefore
  // has no relationRefs and no vehicle. Reporting 'missing' here would state that
  // no picture was captured on visits that do have one.
  const [visit] = m.projectVehicleVisits([listRow], maps);
  assert.equal('evidenceState' in visit, false);
  assert.equal('evidenceMessage' in visit, false);
  assert.equal('vehicleLabel' in visit, false);
});

test('a visit without an identifier is dropped, because it could not be opened', () => {
  assert.deepEqual(m.projectVehicleVisits([{ plateText: 'KA01AB1234' }], maps), []);
});

test('a plate masked by the API is shown exactly as masked, not treated as unread', () => {
  // veyvizPorts.contract.test.mjs:328 - the search endpoint returns '****1234'.
  const [visit] = m.projectVehicleVisits([{ id: 'visit-1', plateText: '****1234' }], maps);
  assert.equal(visit.plateText, '****1234');
});

test('an unread plate stays unknown rather than becoming an empty string', () => {
  const [visit] = m.projectVehicleVisits([{ id: 'visit-1' }], maps);
  assert.equal(visit.plateText, null);
});

test('the plate reads every field name v1 reads', () => {
  for (const key of ['plateText', 'plate', 'licensePlate']) {
    const [visit] = m.projectVehicleVisits([{ id: 'v', [key]: 'KA01AB1234' }], maps);
    assert.equal(visit.plateText, 'KA01AB1234', key);
  }
});

test('first and last seen read every field name v1 reads', () => {
  for (const key of ['firstSeenAt', 'entryAt', 'startedAt', 'createdAt']) {
    const [visit] = m.projectVehicleVisits([{ id: 'v', [key]: '2026-07-26T11:00:00.000Z' }], maps);
    assert.equal(visit.firstSeenAt, '2026-07-26T11:00:00.000Z', key);
  }
  for (const key of ['lastSeenAt', 'exitAt', 'endedAt', 'updatedAt']) {
    const [visit] = m.projectVehicleVisits([{ id: 'v', [key]: '2026-07-26T12:00:00.000Z' }], maps);
    assert.equal(visit.lastSeenAt, '2026-07-26T12:00:00.000Z', key);
  }
});

test('a visit with no occurredAt falls back to when it was first seen, not to now', () => {
  const [visit] = m.projectVehicleVisits(
    [{ id: 'v', firstSeenAt: '2026-07-26T11:00:00.000Z' }],
    maps,
  );
  assert.equal(visit.occurredAt, '2026-07-26T11:00:00.000Z');
  assert.equal(m.projectVehicleVisits([{ id: 'v' }], maps)[0].occurredAt, null);
});

test('camera and location are resolved from identifiers, and an id is never rendered', () => {
  const [named] = m.projectVehicleVisits(
    [{ id: 'v', cameraId: 'camera-1', siteId: 'site-1', zoneId: 'zone-1' }],
    maps,
  );
  assert.equal(named.cameraName, 'Main Gate');
  assert.equal(named.location, 'Warehouse \u00B7 Loading Bay');

  const [unknown] = m.projectVehicleVisits(
    [{ id: 'v', cameraId: 'camera-nope', siteId: 'site-nope', zoneId: 'zone-nope' }],
    maps,
  );
  assert.equal(unknown.cameraName, null);
  assert.equal(unknown.location, '');
  const rendered = JSON.stringify(unknown);
  for (const id of ['camera-nope', 'site-nope', 'zone-nope']) {
    assert.equal(rendered.includes(id), false, id);
  }
});

test('the vehicle watchlist is detected the way v1 detects it', () => {
  // NativeApp.tsx:4988-4993.
  for (const status of ['watchlist', 'match', 'hit', 'listed']) {
    const [visit] = m.projectVehicleVisits([{ id: 'v', watchlistStatus: status }], maps);
    assert.equal(visit.disposition, 'watchlist', status);
  }
  assert.equal(
    m.projectVehicleVisits([{ id: 'v', alertOnDetection: true }], maps)[0].disposition,
    'watchlist',
  );
});

test('a restricted vehicle is a different state from a watchlisted one', () => {
  // NativeApp.tsx:4986-4987 - restriction wins over the watchlist flag.
  for (const policy of ['restricted', 'deny', 'blocked', 'critical']) {
    const [visit] = m.projectVehicleVisits([{ id: 'v', policyStatus: policy }], maps);
    assert.equal(visit.disposition, 'restricted', policy);
  }
  assert.equal(
    m.projectVehicleVisits([{ id: 'v', restrictEntry: true }], maps)[0].disposition,
    'restricted',
  );
  assert.equal(m.projectVehicleVisits([{ id: 'v' }], maps)[0].disposition, 'logged');
});

test('a severe sighting is not a refusal, because severity is not a policy decision', () => {
  // Every base row carries severity (projection.ts:154). Matching it against
  // /critical/i labelled ordinary critical sightings "Entry not allowed" on a
  // vehicle nobody had refused.
  const [visit] = m.projectVehicleVisits([{ id: 'v', severity: 'critical' }], maps);
  assert.equal(visit.disposition, 'logged');
  assert.equal(m.dispositionLabel(visit.disposition), null);
});

test('a disposition is worded, and an ordinary visit gets no badge at all', () => {
  assert.equal(m.dispositionLabel('watchlist'), 'On the vehicle watchlist');
  assert.match(m.dispositionLabel('restricted'), /entry/i);
  assert.equal(m.dispositionLabel('logged'), null);
  for (const state of ['watchlist', 'restricted']) {
    assert.equal(m.dispositionLabel(state).includes('_'), false, state);
  }
});

test('the vehicle description is composed from the detail row and only from there', () => {
  // projection.ts:243-249 is the whole shape: make, model, color, category.
  const detail = m.projectVehicleVisitDetail(
    { id: 'v', vehicle: { make: 'Toyota', model: 'Hiace', color: 'White', category: 'van' } },
    maps,
  );
  assert.equal(detail.vehicleLabel, 'White Toyota Hiace van');

  // Partial vehicle data still says something rather than nothing.
  assert.equal(
    m.projectVehicleVisitDetail({ id: 'v', vehicle: { color: 'White', category: 'van' } }, maps)
      .vehicleLabel,
    'White van',
  );

  // No vehicle block at all is unknown, not an empty string.
  assert.equal(m.projectVehicleVisitDetail({ id: 'v' }, maps).vehicleLabel, null);
  assert.equal(m.projectVehicleVisitDetail({ id: 'v', vehicle: {} }, maps).vehicleLabel, null);
});

test('a detail row without an identifier yields nothing to open', () => {
  assert.equal(m.projectVehicleVisitDetail({ plateText: 'KA01AB1234' }, maps), null);
  assert.equal(m.projectVehicleVisitDetail(null, maps), null);
});

test('direction is worded, and an unrecognised token is omitted rather than shown raw', () => {
  const direction = (value) =>
    m.projectVehicleVisits([{ id: 'v', direction: value }], maps)[0].direction;
  assert.equal(direction('in'), 'Arriving');
  assert.equal(direction('inbound'), 'Arriving');
  assert.equal(direction('exit'), 'Leaving');
  assert.equal(direction('outbound'), 'Leaving');
  assert.equal(direction('lane_3_ne'), null);
  assert.equal(direction(undefined), null);
});

test('the evidence state is always one this screen can render, never whatever arrived', () => {
  // Detail only: relationRefs is attached at projection.ts:166, inside the
  // `if (!detail)` guard, so no list row can ever answer this question.
  const state = (relationRefs) =>
    m.projectVehicleVisitDetail({ id: 'v', relationRefs }, maps).evidenceState;
  assert.equal(state({ evidence: { state: 'restricted' } }), 'restricted');
  assert.equal(state({ evidence: { state: 'available' } }), 'available');
  assert.equal(state({ evidence: { state: 'brand_new_state' } }), 'missing');
  assert.equal(state(undefined), 'missing');
});

test('evidence copy is human, never internal wording', () => {
  for (const state of ['available', 'restricted', 'processing', 'missing']) {
    const copy = m.vehicleEvidenceCopy(state);
    assert.equal(copy.includes('owner'), false, state);
    assert.equal(copy.includes('scope'), false, state);
    assert.ok(copy.length > 0, state);
  }
});

test('restricted evidence is explained as permission, not as absence', () => {
  assert.match(m.vehicleEvidenceCopy('restricted'), /access|permission/i);
  assert.match(m.vehicleEvidenceCopy('missing'), /no picture|nothing/i);
});

test('the id triage is recorded against is the visit id the API returned', () => {
  // The triage runtime's second argument is a visit id (mobileLnprTriageRuntime.ts:41-51,
  // :112-117), so nothing else has to be resolved for a decision to be recordable.
  assert.equal(m.projectVehicleVisits([listRow], maps)[0].id, 'visit-1');
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/insights/vehicleProjection.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/insights/vehicleProjection.ts
import type { CanonicalLprVisit } from '../../services/canonicalModels';
import { mapNativeLnprMedia } from '../../services/mobileLnprPresentation';
import { resolveCameraName, resolveLocation, type NameMaps } from '../state/nameResolution';
import { readBoolean, readRecord, readString } from '../state/records';

export type VehicleEvidenceState = 'available' | 'restricted' | 'processing' | 'missing';
export type VehicleDisposition = 'restricted' | 'watchlist' | 'logged';

// Exactly what projectLprVisit's BASE row can support (projection.ts:145-164).
// No vehicle fields and no evidence fields: line :167 returns base before either is
// attached, and both list callers pass detail = false.
export type VehicleVisit = {
  id: string;
  plateText: string | null;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  occurredAt: string | null;
  direction: string | null;
  disposition: VehicleDisposition;
  cameraName: string | null;
  location: string;
};

// Everything getLnprVisitDetail adds on top. Only ever built from a detail row.
export type VehicleVisitDetail = VehicleVisit & {
  vehicleLabel: string | null;
  evidenceState: VehicleEvidenceState;
  evidenceMessage: string;
};

// The existing runtime resolves evidence state correctly, but its copy is internal
// wording. Reuse the state machine, replace the words.
export function vehicleEvidenceCopy(state: VehicleEvidenceState): string {
  switch (state) {
    case 'available':
      return 'Picture available';
    case 'restricted':
      return 'You do not have access to this picture';
    case 'processing':
      return 'Picture is being prepared';
    default:
      return 'No picture was captured for this visit';
  }
}

export function dispositionLabel(disposition: VehicleDisposition): string | null {
  if (disposition === 'watchlist') return 'On the vehicle watchlist';
  if (disposition === 'restricted') return 'Entry not allowed';
  // An ordinary visit gets no badge. A badge saying "normal" is noise that makes
  // the two that matter harder to spot.
  return null;
}

// A real type guard, not a cast. mapNativeLnprMedia returns CanonicalLprMediaState,
// which today has the same four members - but a cast would silently pass a fifth
// through to a switch that has no case for it.
function asEvidenceState(value: unknown): VehicleEvidenceState {
  return value === 'available' || value === 'restricted' || value === 'processing'
    ? value
    : 'missing';
}

// v1's lnprDisposition, NativeApp.tsx:4983-4995. Restriction is checked first:
// a vehicle that is both restricted and watchlisted is a refusal, not a sighting.
//
// `severity` is NOT in this chain. Every base row carries it (projection.ts:154),
// so including it made every `severity: 'critical'` sighting read "Entry not
// allowed" on a vehicle nobody had refused. Restriction is a policy decision.
function readDisposition(row: unknown): VehicleDisposition {
  const policy = readString(row, 'policyStatus', 'status', 'decision') ?? '';
  const watchlist = readString(row, 'watchlistStatus') ?? '';
  if (
    readBoolean(row, 'restrictEntry') === true ||
    /restrict|deny|blocked|critical/i.test(policy)
  ) {
    return 'restricted';
  }
  if (
    readBoolean(row, 'alertOnDetection') === true ||
    /watch|match|hit|listed/i.test(watchlist) ||
    /watch/i.test(policy)
  ) {
    return 'watchlist';
  }
  return 'logged';
}

// `direction` is a real field (ground truth section 1) but its vocabulary is not pinned
// anywhere in this repo. Recognised values are worded; anything else is omitted,
// because rendering `lane_3_ne` as a label is exactly what spec section 12 forbids.
function readDirection(row: unknown): string | null {
  const raw = readString(row, 'direction')?.toLowerCase() ?? '';
  if (/\b(in|inbound|entry|enter|entering|arriving|arrival)\b/.test(raw)) return 'Arriving';
  if (/\b(out|outbound|exit|exiting|leaving|departure|departing)\b/.test(raw)) return 'Leaving';
  return null;
}

function projectBase(row: unknown, maps: NameMaps): VehicleVisit | null {
  const id = readString(row, 'id', 'visitId');
  if (!id) return null;
  return {
    // Also the id triage is recorded against: the runtime takes a visit id.
    id,
    // An unread plate is unknown, not blank. NativeApp.tsx:4970.
    plateText: readString(row, 'plateText', 'plate', 'licensePlate'),
    firstSeenAt: readString(row, 'firstSeenAt', 'entryAt', 'startedAt', 'createdAt'),
    lastSeenAt: readString(row, 'lastSeenAt', 'exitAt', 'endedAt', 'updatedAt'),
    occurredAt: readString(row, 'occurredAt', 'firstSeenAt'),
    direction: readDirection(row),
    disposition: readDisposition(row),
    cameraName:
      readString(row, 'cameraName') ?? resolveCameraName(maps, readString(row, 'cameraId')),
    location: resolveLocation(maps, row),
  };
}

// `maps` comes from services.names (R6). Rows carry cameraId/siteId/zoneId, never
// names (ground truth section 2), and any level that will not resolve is omitted.
//
// No evidence and no vehicle description. projectLprVisit returns the base row at
// :167 for every list caller, so mapNativeLnprMedia would answer 'missing' on every
// card, including cards for visits that do have a picture. Saying nothing is honest;
// saying "No picture was captured for this visit" is not.
export function projectVehicleVisits(rows: unknown[], maps: NameMaps): VehicleVisit[] {
  const visits: VehicleVisit[] = [];
  for (const row of rows) {
    const visit = projectBase(row, maps);
    if (visit) visits.push(visit);
  }
  return visits;
}

// projection.ts:243-249 is the whole vehicle shape. Colour first, then make and
// model, then the category, because that is the order a person describes a vehicle
// to another person. Any part that did not arrive is left out rather than padded.
function readVehicleLabel(row: unknown): string | null {
  const vehicle = readRecord(row, 'vehicle');
  if (!vehicle) return null;
  const label = [
    readString(vehicle, 'color'),
    readString(vehicle, 'make'),
    readString(vehicle, 'model'),
    readString(vehicle, 'category'),
  ]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join(' ')
    .trim();
  return label || null;
}

// Detail rows only: getLnprVisitDetail is the only caller that gets
// projectLprVisit(row, true, ...), so it is the only source of `vehicle` and
// `relationRefs`. Passing a list row here would answer 'missing' every time.
export function projectVehicleVisitDetail(row: unknown, maps: NameMaps): VehicleVisitDetail | null {
  const base = projectBase(row, maps);
  if (!base) return null;

  // The row is known to be a record by this point; the cast narrows it for the
  // existing helper's signature. Its *result* is validated rather than cast.
  const { evidence } = mapNativeLnprMedia(row as CanonicalLprVisit);
  const evidenceState = asEvidenceState(evidence.state);

  return {
    ...base,
    vehicleLabel: readVehicleLabel(row),
    evidenceState,
    evidenceMessage: vehicleEvidenceCopy(evidenceState),
  };
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/insights/vehicleProjection.contract.test.mjs`
  Expected: PASS — twenty tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/insights/
git commit -m "feat(mobile): project vehicle visits from the fields the API returns"
```

---

## Task 4: Triage options

**Files:**

> ### ⚠ NOT BUILT — blocked on Open decision 3
>
> The six decisions are real in the API (`veyvizPorts.ts:206-213`) and gated by `lpr.visits.annotate`
> (`mobile-read.controller.ts:656`). **The design draws no triage control anywhere** — the visit
> detail's two buttons are `View evidence` and `Related alert` (prototype 1033-1070). Do not build
> this until someone decides whether triage belongs on the phone at all. If the answer is yes, the
> labels here are an addition to the design and must be recorded as one.

- Create: `apps/mobile/src/redesign-v2/insights/triageOptions.ts`
- Test: `apps/mobile/src/redesign-v2/insights/triageOptions.contract.test.mjs`

**Interfaces:**

- Produces:

```ts
export type TriageDecision =
  | 'denied_entry'
  | 'authorized_once'
  | 'authorized_by_manager'
  | 'false_read'
  | 'escalated'
  | 'resolved';

export const TRIAGE_OPTIONS: ReadonlyArray<{ decision: TriageDecision; label: string }>;
export function triageConfirmation(decision: TriageDecision): string;

// Mirrors NativeLnprTriageResult['status'] (mobileLnprTriageRuntime.ts:6-9), declared
// here rather than imported so this module stays a pure, contract-testable .ts file.
export type TriageOutcome =
  | 'recorded'
  | 'unauthorized'
  | 'forbidden'
  | 'retryable-error'
  | 'rejected'
  | 'local-error';

export function triageOutcomeMessage(
  outcome: TriageOutcome,
  decision: TriageDecision,
): { message: string; recorded: boolean };
```

**Why an outcome message exists at all.** `NativeMobileLnprTriageRuntime.triage` never throws and
never returns a bare boolean: it returns one of six statuses. The earlier draft mapped everything
that was not a success to `null` and rendered nothing, so an operator who tapped "Refused entry" on
an expired session saw the screen do absolutely nothing. Every one of the six gets copy.

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/insights/triageOptions.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/insights/triageOptions.ts');

test('every API decision is offered exactly once', () => {
  assert.deepEqual(m.TRIAGE_OPTIONS.map((option) => option.decision).sort(), [
    'authorized_by_manager',
    'authorized_once',
    'denied_entry',
    'escalated',
    'false_read',
    'resolved',
  ]);
});

test('no decision key is ever shown to the user', () => {
  for (const option of m.TRIAGE_OPTIONS) {
    assert.equal(option.label.includes('_'), false, option.decision);
    assert.notEqual(option.label, option.decision);
  }
});

test('each decision has its own confirmation, so feedback is specific', () => {
  const messages = m.TRIAGE_OPTIONS.map((option) => m.triageConfirmation(option.decision));
  assert.equal(new Set(messages).size, messages.length);
  for (const message of messages) assert.equal(message.includes('_'), false);
});

const OUTCOMES = [
  'recorded',
  'unauthorized',
  'forbidden',
  'retryable-error',
  'rejected',
  'local-error',
];

test('every outcome the runtime can return produces user-visible copy', () => {
  // mobileLnprTriageRuntime.ts:6-9 - these six are the whole union.
  for (const outcome of OUTCOMES) {
    const result = m.triageOutcomeMessage(outcome, 'denied_entry');
    assert.ok(result.message.length > 0, outcome);
    assert.equal(result.message.includes('_'), false, outcome);
    assert.equal(result.message.includes('-'), false, outcome);
  }
});

test('only a recorded outcome claims the decision was recorded', () => {
  assert.equal(m.triageOutcomeMessage('recorded', 'denied_entry').recorded, true);
  assert.equal(
    m.triageOutcomeMessage('recorded', 'denied_entry').message,
    m.triageConfirmation('denied_entry'),
  );
  for (const outcome of OUTCOMES.filter((value) => value !== 'recorded')) {
    const result = m.triageOutcomeMessage(outcome, 'denied_entry');
    assert.equal(result.recorded, false, outcome);
    assert.equal(/recorded as/i.test(result.message), false, outcome);
  }
});

test('an expired session is not reported as a permission refusal', () => {
  // 401 and 403 are different problems: one needs a new sign-in, the other cannot
  // be fixed by the user at all. Ground truth section 4.
  const expired = m.triageOutcomeMessage('unauthorized', 'denied_entry').message;
  const refused = m.triageOutcomeMessage('forbidden', 'denied_entry').message;
  assert.notEqual(expired, refused);
  assert.match(expired, /sign in/i);
  assert.match(refused, /permission/i);
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/insights/triageOptions.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/insights/triageOptions.ts
export type TriageDecision =
  | 'denied_entry'
  | 'authorized_once'
  | 'authorized_by_manager'
  | 'false_read'
  | 'escalated'
  | 'resolved';

export const TRIAGE_OPTIONS: ReadonlyArray<{ decision: TriageDecision; label: string }> = [
  { decision: 'authorized_once', label: 'Allowed this time' },
  { decision: 'authorized_by_manager', label: 'Allowed by a manager' },
  { decision: 'denied_entry', label: 'Refused entry' },
  { decision: 'false_read', label: 'Plate was misread' },
  { decision: 'escalated', label: 'Passed to someone else' },
  { decision: 'resolved', label: 'Dealt with' },
];

const CONFIRMATIONS: Record<TriageDecision, string> = {
  authorized_once: 'Recorded as allowed this time.',
  authorized_by_manager: 'Recorded as allowed by a manager.',
  denied_entry: 'Recorded as refused entry.',
  false_read: 'Recorded as a misread plate.',
  escalated: 'Passed on for someone else to handle.',
  resolved: 'Marked as dealt with.',
};

export function triageConfirmation(decision: TriageDecision): string {
  return CONFIRMATIONS[decision];
}

// The six statuses NativeMobileLnprTriageRuntime.triage can resolve with
// (mobileLnprTriageRuntime.ts:6-9). It never throws, so every one of these is a
// branch the operator can reach, and every one of them needs words on screen.
export type TriageOutcome =
  | 'recorded'
  | 'unauthorized'
  | 'forbidden'
  | 'retryable-error'
  | 'rejected'
  | 'local-error';

const OUTCOME_COPY: Record<Exclude<TriageOutcome, 'recorded'>, string> = {
  // 401. An authentication problem, not a permission one: the user can fix this.
  unauthorized: 'Your session has expired. Sign in again, then record this decision.',
  // 403. The user cannot fix this, so it is not offered as a retry.
  forbidden: 'You do not have permission to record a decision on this vehicle.',
  // The server declined the decision - already triaged, or the hit has moved on.
  rejected: 'That decision was not accepted. Reopen the visit and try again.',
  'retryable-error': 'We could not record that decision. Try again.',
  // Durable storage, key generation or the pending-intent namespace on this device.
  'local-error': 'We could not save that decision on this device. Try again.',
};

export function triageOutcomeMessage(
  outcome: TriageOutcome,
  decision: TriageDecision,
): { message: string; recorded: boolean } {
  if (outcome === 'recorded') {
    return { message: triageConfirmation(decision), recorded: true };
  }
  return { message: OUTCOME_COPY[outcome], recorded: false };
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/insights/triageOptions.contract.test.mjs`
  Expected: PASS — six tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/insights/
git commit -m "feat(mobile): offer vehicle triage decisions in plain language"
```

---

## Task 5: Insights cards

**Files:**

> ### ⚠ NOT BUILT — and the card set is wrong
>
> The design has **five named cards**, in this order (prototype 566-685), and no others:
>
> 1. **What changed this week** — eyebrow, one narrative sentence, `Review alerts` + `View plates`
> 2. **Alert analytics** — `↓ 18%`, `8 total · prev 12`, `2 active now`, 7-bar day chart with the
>    worst day in `--danger`, `Top contributor: …`, category→type breakdown, `Open filtered alerts →`
> 3. **Camera availability** — 94% donut, `198 of 210 cameras available`,
>    `1 site needs attention · 12 offline`, `Offline ≠ degraded — 3 are paused off-screen, not down.`,
>    `By site › floor › zone` rows
> 4. **Vehicle activity (LNPR)** — `7 days` badge, three metrics, `By disposition` share rows,
>    `Entry 168 · Exit 144 · busiest gate: …`, `Open plate activity →`
> 5. **Occupancy** — the sensor caveat **above** the number, `142 now · peak 218 · avg 96`, a
>    plain-English safe-limit verdict
>
> Plus two **Planned** panels: 1.5px **dashed** border on a **transparent** background with an
> `--intel`-on-`--intelSoft` uppercase micro-tag. They must not look like cards, because they hold no
> data. Do not render them as a filled `surface2` card with a neutral pill.
>
> There is no `TrendCard`, no `Overview` card and no `Alerts trend` card in the design. Each of the
> five above is a purpose-built shape, not one generic card reused five times. Most of them are
> blocked on **Missing contracts M2, M5-M11** — build the shapes for the data that exists and leave
> the rest honestly absent rather than inventing numbers.

- ~~Create: `apps/mobile/src/redesign-v2/insights/components/TrendCard.tsx`~~ — 🚫 **VOID.** A generic
  section card is not a shape the design draws. Build the five named cards above, one component each.
- ~~Create: `apps/mobile/src/redesign-v2/insights/components/WatchlistMatchCard.tsx`~~ — 🚫 **blocked**
  on Open decision 4 (is there a people-watchlist screen at all?). Nothing consumes it today.
- Create: `apps/mobile/src/redesign-v2/insights/components/VehicleVisitCard.tsx` — the Plates row.
  Fields come from `ProjectedVehicleVisit`, **not** the `VehicleVisit` shape written below.
- Create: `apps/mobile/src/redesign-v2/insights/components/index.ts`
- Test: `apps/mobile/tests/render/v2/insights-cards.render.test.tsx`

> **The code in Steps 1-3 below is stale in two ways an implementer will otherwise copy verbatim.**
> Its `disposition: 'logged'` and `direction: 'Arriving'` are the deleted vocabulary — the shipped and
> design-correct values are `'watchlist' | 'unknown' | 'known' | null` and `Entry` / `Exit`
> (prototype 1274-1278). And its `TrendCard` assertions describe a card the design has no equivalent
> of. Treat the steps as a source of _test technique_, not of copy or field names.

**Interfaces:**

- Produces:
  - `TrendCard({ section })` — metrics row plus a simple bar row from `points`, no table.
  - `WatchlistMatchCard({ match, onPress })`
  - `VehicleVisitCard({ visit, onPress })`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/insights-cards.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import {
  TrendCard,
  VehicleVisitCard,
  WatchlistMatchCard,
} from '../../../src/redesign-v2/insights/components';

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

// No matchPercent and no thresholdPercent: no confidence score crosses the
// boundary, so no card can render one.
const match = {
  alertId: 'alert-1',
  personName: 'Ravi Menon',
  riskLabel: 'High risk' as const,
  cameraName: 'Main Gate',
  location: 'Loading Bay',
  occurredAt: null,
};

// A LIST row. No vehicleLabel and no evidence fields exist on one, so
// VehicleVisitCard has nothing to render for either.
const visit = {
  id: 'visit-1',
  plateText: 'KA01AB1234',
  firstSeenAt: '2026-07-26T11:00:00.000Z',
  lastSeenAt: '2026-07-26T11:04:00.000Z',
  occurredAt: '2026-07-26T11:00:00.000Z',
  direction: 'Arriving' as const,
  disposition: 'logged' as const,
  cameraName: 'Main Gate',
  location: 'Loading Bay',
};

describe('v2 insights cards', () => {
  it('shows a section as a summary, not a table', () => {
    const view = wrap(
      <TrendCard
        section={{
          name: 'cameras',
          title: 'Camera availability',
          visible: true,
          partial: false,
          metrics: [{ key: 'cameras_online', label: 'Cameras online', value: '18' }],
          points: [{ key: 'mon', total: 3 }],
        }}
      />,
    );
    expect(view.getByText('Camera availability')).toBeTruthy();
    expect(view.getByText('Cameras online')).toBeTruthy();
    expect(view.getByText('18')).toBeTruthy();
  });

  it('says when a section is incomplete', () => {
    const view = wrap(
      <TrendCard
        section={{
          name: 'alerts',
          title: 'Alerts over time',
          visible: true,
          partial: true,
          metrics: [],
          points: [],
        }}
      />,
    );
    expect(view.getByText('Some information is missing')).toBeTruthy();
  });

  it('shows who was matched, how risky it is, and where', () => {
    const view = wrap(<WatchlistMatchCard match={match} onPress={jest.fn()} />);
    expect(view.getByText('Ravi Menon')).toBeTruthy();
    expect(view.getByText('High risk')).toBeTruthy();
    expect(view.getByText(/Main Gate/)).toBeTruthy();
  });

  it('never renders a match percentage, because none exists', () => {
    // similarity and similarityThreshold are not on the wire (commit a6403641).
    const view = wrap(<WatchlistMatchCard match={match} onPress={jest.fn()} />);
    expect(view.queryByText(/%/)).toBeNull();
    expect(view.queryByText(/match/i)).toBeNull();
  });

  it('shows a plate in a monospace treatment', () => {
    const view = wrap(<VehicleVisitCard visit={visit} onPress={jest.fn()} />);
    expect(view.getByText('KA01AB1234')).toBeTruthy();
  });

  it('makes no claim about evidence on a list card', () => {
    // A list row has no relationRefs, so any evidence sentence here would be
    // invented. Cards that said "No picture was captured for this visit" said it
    // on every visit, including the ones with a picture.
    const view = wrap(<VehicleVisitCard visit={visit} onPress={jest.fn()} />);
    expect(view.queryByText(/picture/i)).toBeNull();
    expect(view.queryByText(/no picture was captured/i)).toBeNull();
  });

  it('says a plate was not read rather than showing a blank', () => {
    const view = wrap(
      <VehicleVisitCard visit={{ ...visit, plateText: null }} onPress={jest.fn()} />,
    );
    expect(view.getByText('Plate not read')).toBeTruthy();
  });

  it('says which way the vehicle went', () => {
    const view = wrap(<VehicleVisitCard visit={visit} onPress={jest.fn()} />);
    expect(view.getByText('Arriving')).toBeTruthy();
  });

  it('omits the direction line when the direction did not arrive', () => {
    const view = wrap(
      <VehicleVisitCard visit={{ ...visit, direction: null }} onPress={jest.fn()} />,
    );
    expect(view.queryByText(/Arriving|Leaving/)).toBeNull();
  });

  it('flags a plate-watchlist hit as a vehicle matter', () => {
    const view = wrap(
      <VehicleVisitCard visit={{ ...visit, disposition: 'watchlist' }} onPress={jest.fn()} />,
    );
    expect(view.getByText('On the vehicle watchlist')).toBeTruthy();
  });

  it('does not call a refused vehicle a watchlist match', () => {
    const view = wrap(
      <VehicleVisitCard visit={{ ...visit, disposition: 'restricted' }} onPress={jest.fn()} />,
    );
    expect(view.getByText('Entry not allowed')).toBeTruthy();
    expect(view.queryByText('On the vehicle watchlist')).toBeNull();
  });

  it('gives an ordinary visit no badge at all', () => {
    const view = wrap(<VehicleVisitCard visit={visit} onPress={jest.fn()} />);
    expect(view.queryByText('On the vehicle watchlist')).toBeNull();
    expect(view.queryByText('Entry not allowed')).toBeNull();
  });

  it('opens a visit on tap', () => {
    const onPress = jest.fn();
    const view = wrap(<VehicleVisitCard visit={visit} onPress={onPress} />);
    fireEvent.press(view.getByRole('button'));
    expect(onPress).toHaveBeenCalledWith(visit);
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/insights-cards.render.test.tsx`
  Expected: FAIL — modules do not exist.

- [ ] **Step 3: Write `TrendCard.tsx`**

```tsx
// apps/mobile/src/redesign-v2/insights/components/TrendCard.tsx
import React from 'react';
import { Text, View } from 'react-native';

import { SectionHeader } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import type { PresentableSection } from '../analyticsProjection';

export function TrendCard({ section }: { section: PresentableSection }) {
  const theme = useTheme();
  const peak = section.points.reduce((max, point) => Math.max(max, point.total), 0);

  return (
    <View
      style={{
        gap: theme.spacing.xs,
        padding: theme.spacing.md,
        borderRadius: theme.radius.lg,
        borderWidth: 1,
        borderColor: theme.color.border,
        backgroundColor: theme.color.surface,
      }}
    >
      <SectionHeader title={section.title} />

      {section.partial ? (
        <Text style={{ color: theme.color.warning, fontSize: theme.fontSize.caption }}>
          Some information is missing
        </Text>
      ) : null}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.md }}>
        {section.metrics.map((metric) => (
          <View key={metric.key}>
            <Text
              style={{
                color: theme.color.text,
                fontSize: theme.fontSize.title,
                fontWeight: theme.fontWeight.heavy,
                fontVariant: ['tabular-nums'],
              }}
            >
              {metric.value}
            </Text>
            <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>
              {metric.label}
            </Text>
          </View>
        ))}
      </View>

      {/* A simple proportional bar row rather than a dense table. */}
      {section.points.length > 0 ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-end',
            gap: 2,
            height: 48,
          }}
        >
          {section.points.map((point) => (
            <View
              accessible
              accessibilityLabel={`${point.key}: ${point.total}`}
              key={point.key}
              style={{
                flex: 1,
                height: peak > 0 ? Math.max(2, (point.total / peak) * 48) : 2,
                borderRadius: theme.radius.sm,
                backgroundColor: theme.color.primary,
              }}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}
```

- [ ] **Step 4: Write `WatchlistMatchCard.tsx` and `VehicleVisitCard.tsx`**

```tsx
// apps/mobile/src/redesign-v2/insights/components/WatchlistMatchCard.tsx
import React from 'react';
import { Pressable, Text } from 'react-native';

import { FreshnessLabel, StatusPill } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import type { WatchlistMatch } from '../watchlistProjection';

export function WatchlistMatchCard({
  match,
  onPress,
}: {
  match: WatchlistMatch;
  onPress: (match: WatchlistMatch) => void;
}) {
  const theme = useTheme();
  const where = [match.cameraName, match.location].filter(Boolean).join(' \u00B7 ');

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${match.personName}. ${match.riskLabel}. ${where}`}
      onPress={() => onPress(match)}
      style={({ pressed }) => ({
        gap: 2,
        padding: theme.spacing.md,
        minHeight: theme.touch.minimum,
        borderRadius: theme.radius.lg,
        borderWidth: 1,
        borderColor: theme.color.border,
        backgroundColor: theme.color.surface,
        transform: [{ scale: pressed ? 0.98 : 1 }],
      })}
    >
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.section,
          fontWeight: theme.fontWeight.bold,
        }}
      >
        {match.personName}
      </Text>

      <StatusPill
        icon="person-search"
        label={match.riskLabel}
        tone={match.riskLabel === 'High risk' ? 'danger' : 'intel'}
      />

      {/* No confidence score. `similarity` and `similarityThreshold` are not on the
          alert row (commit a6403641 left them out on privacy grounds), so there is
          nothing to render and nothing to invent. Person, risk, place, time. */}

      {where ? (
        <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>{where}</Text>
      ) : null}

      <FreshnessLabel observedAt={match.occurredAt} />
    </Pressable>
  );
}
```

```tsx
// apps/mobile/src/redesign-v2/insights/components/VehicleVisitCard.tsx
import React from 'react';
import { Pressable, Text } from 'react-native';

import { FreshnessLabel, StatusPill } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import { dispositionLabel, type VehicleVisit } from '../vehicleProjection';

export function VehicleVisitCard({
  visit,
  onPress,
}: {
  visit: VehicleVisit;
  onPress: (visit: VehicleVisit) => void;
}) {
  const theme = useTheme();
  // Every part is already a resolved human name or null, so filtering nulls here
  // can never leave an identifier on screen.
  const where = [visit.cameraName, visit.location].filter(Boolean).join(' \u00B7 ');
  const badge = dispositionLabel(visit.disposition);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${visit.plateText ?? 'Plate not read'}. ${where}`}
      onPress={() => onPress(visit)}
      style={({ pressed }) => ({
        gap: 2,
        padding: theme.spacing.md,
        minHeight: theme.touch.minimum,
        borderRadius: theme.radius.lg,
        borderWidth: 1,
        borderColor: theme.color.border,
        backgroundColor: theme.color.surface,
        transform: [{ scale: pressed ? 0.98 : 1 }],
      })}
    >
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.section,
          fontWeight: theme.fontWeight.bold,
          // Plates read as identifiers, so they get the monospace treatment.
          fontVariant: ['tabular-nums'],
          letterSpacing: 1,
        }}
      >
        {visit.plateText ?? 'Plate not read'}
      </Text>

      {/* This is the vehicle watchlist. It is never conflated with the people one,
          and a refusal is not relabelled as a sighting. */}
      {badge ? (
        <StatusPill
          icon="directions-car"
          label={badge}
          tone={visit.disposition === 'restricted' ? 'danger' : 'warning'}
        />
      ) : null}

      {visit.direction ? (
        <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>
          {visit.direction}
        </Text>
      ) : null}

      {where ? (
        <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>{where}</Text>
      ) : null}

      {/* No evidence sentence and no vehicle description. A list row is
          projectLprVisit's BASE row (projection.ts:167): it carries neither
          `relationRefs` nor `vehicle`, so any sentence here would be a claim about
          data this card has never seen. Both belong on the detail screen, which
          fetches getLnprVisitDetail and can answer honestly. */}

      <FreshnessLabel observedAt={visit.occurredAt} />
    </Pressable>
  );
}
```

```ts
// apps/mobile/src/redesign-v2/insights/components/index.ts
export { TrendCard } from './TrendCard';
export { WatchlistMatchCard } from './WatchlistMatchCard';
export { VehicleVisitCard } from './VehicleVisitCard';
```

- [ ] **Step 5: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/insights-cards.render.test.tsx`
  Expected: PASS — thirteen tests.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/redesign-v2/insights/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 insights trend, watchlist and vehicle cards"
```

---

## Task 6: Insights home screen

**Files:**

> ### ⚠ BUILT, but as a generic section renderer — this is the overlay's body, not a tab screen
>
> `InsightsHomeScreen.tsx` exists and is rendered inside `InsightsOverlay.tsx`'s `Modal`. It takes
> `onClose`, not `onBack`, and it has **no navigator around it**.
>
> **What the design has and this screen does not:**
>
> - the `24h / 7 days / 30 days` segmented selector — `InsightsOverlay.tsx:48` hardcodes `'7d'`, so
>   the owner cannot change the span at all
> - the scope subtitle `Mehta Group · All sites`
> - the freshness line `Updated 4 min ago · Complete` with its `--healthy` dot
> - an X close button top-right (it uses `AppShell`'s back chevron)
> - the five cards above; it renders one generic `SectionPanel` per server section
>
> **What it invented and the design does not have:** `Choose a site to see insights` (delete — M1),
> a per-section `Partial` pill with `Some of this could not be loaded.` (the design's completeness
> signal is **one word in the header**, not a per-card pill), a `Planned` `SectionHeader` above the
> dashed panels, and `Overview` / `Alerts trend` section titles.
>
> **Language violation, live right now:** `InsightsHomeScreen.tsx:130` renders
> `` `${point.key}: ${point.total}` `` verbatim, and `:90` falls back to `section.name` raw. Whatever
> the server puts in a bucket key — a severity code, an event slug, an ISO timestamp — reaches the
> owner unmodified. This is the same leak already fixed on Alerts. Fix it here.

- Create: `apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx`
- Test: `apps/mobile/tests/render/v2/insights-home.render.test.tsx`

**Interfaces:**

- Produces:

```ts
export function InsightsHomeScreen(props: {
  state: ResourceState<PresentableSection[]>;
  window: MobileAnalyticsWindow;
  siteId: string | undefined; // drives the "choose a site" state
  onChangeWindow: (next: MobileAnalyticsWindow) => void;
  onOpenWatchlist: () => void;
  onOpenVehicles: () => void;
  onRetry: () => void;
}): JSX.Element;
```

No `sites` prop and no `onOpenAccount` prop: `AppShell` reads both from `useServices()` (R6 Step 3).
No `onBack` either — this is a tab root, not a pushed screen.

> 🚫 **The paragraph below is void and its premise is inverted.** All sites is the design's _default_
> scope, not an error state — the three screenshots read `Mehta Group · All sites` with every card
> populated. `useAnalytics` "cannot call `getAnalytics` without a site" only because the phone's own
> `requireIdentifier(siteId)` (`veyvizPorts.ts:586`) forbids it; the server does not
> (`mobile-v1.ts:45`). Fix M1 and the empty-dashboard case disappears rather than needing copy.
> Every `scopeNotice` / `siteId={undefined}` branch in the code and tests below goes with it.

~~**The empty-dashboard defect.** `useAnalytics` cannot call `getAnalytics` without a site, so on the
default `all-sites` scope it returns no sections. The earlier draft let that fall through to
`ResourceBoundary`'s empty state, so the first thing a new user saw on this tab was "Nothing to
summarise yet" — the app blaming the data for a question it never asked, with no hint of what to do.
When there is no site, this screen renders `analyticsScopeNotice` instead, which names the control
the user has to touch.~~

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/insights-home.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { InsightsHomeScreen } from '../../../src/redesign-v2/insights/InsightsHomeScreen';

// Shaped by projectAnalytics from the repo's own analytics fixture: overview,
// alerts and cameras available, occupancy partial, lpr absent.
const sections = [
  {
    name: 'overview' as const,
    title: 'Current overview',
    visible: true,
    partial: false,
    metrics: [{ key: 'totalVisitors', label: 'Visitors counted', value: '14' }],
    points: [],
  },
  {
    name: 'cameras' as const,
    title: 'Camera availability',
    visible: true,
    partial: false,
    metrics: [{ key: 'cameras_online', label: 'Cameras online', value: '1' }],
    points: [],
  },
];

const props = {
  window: '7d' as const,
  siteId: 'site-1',
  onChangeWindow: jest.fn(),
  onOpenWatchlist: jest.fn(),
  onOpenVehicles: jest.fn(),
  onRetry: jest.fn(),
};

// AppShell reads sites and onOpenAccount from useServices() (R6), so every screen
// test needs the provider. Only the two fields the shell touches are stubbed.
const services = { sites: [{ id: 'site-1', name: 'HQ' }], onOpenAccount: jest.fn() } as never;

const wrap = (node: React.ReactElement, granted: string[] = ['analytics', 'lnpr', 'watchlist']) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services}>
        <CapabilityProvider granted={granted}>
          <ScopeProvider>{node}</ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

describe('InsightsHomeScreen', () => {
  it('shows the sections the API said are available', () => {
    const view = wrap(
      <InsightsHomeScreen
        {...props}
        state={{ status: 'ready', data: sections, error: null, truncated: null }}
      />,
    );
    expect(view.getByText('Current overview')).toBeTruthy();
    expect(view.getByText('Camera availability')).toBeTruthy();
  });

  it('never renders a section the API withheld', () => {
    const view = wrap(
      <InsightsHomeScreen
        {...props}
        state={{ status: 'ready', data: sections, error: null, truncated: null }}
      />,
    );
    expect(view.queryByText('How busy it has been')).toBeNull();
  });

  it('lets the user change the time window', () => {
    const view = wrap(
      <InsightsHomeScreen
        {...props}
        state={{ status: 'ready', data: sections, error: null, truncated: null }}
      />,
    );
    fireEvent.press(view.getByRole('button', { name: 'Last 30 days' }));
    expect(props.onChangeWindow).toHaveBeenCalledWith('30d');
  });

  it('offers the two watchlists as separate destinations', () => {
    const view = wrap(
      <InsightsHomeScreen
        {...props}
        state={{ status: 'ready', data: sections, error: null, truncated: null }}
      />,
    );
    expect(view.getByRole('button', { name: 'Watchlist activity' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Vehicle activity' })).toBeTruthy();
  });

  it('hides vehicle activity when the workspace has no plate recognition', () => {
    const view = wrap(
      <InsightsHomeScreen
        {...props}
        state={{ status: 'ready', data: sections, error: null, truncated: null }}
      />,
      ['analytics'],
    );
    expect(view.queryByRole('button', { name: 'Vehicle activity' })).toBeNull();
  });

  it('reports offline rather than an empty dashboard', () => {
    const view = wrap(
      <InsightsHomeScreen
        {...props}
        state={{ status: 'offline', data: null, error: null, truncated: null }}
      />,
    );
    expect(view.getByText("You're offline")).toBeTruthy();
  });

  it('asks the user to choose a site instead of claiming there is nothing to show', () => {
    const view = wrap(
      <InsightsHomeScreen
        {...props}
        siteId={undefined}
        state={{ status: 'empty', data: [], error: null, truncated: null }}
      />,
    );
    // 🚫 VOID — these two assertions pin the all-sites gate. Invert the test:
    // with siteId undefined the screen must RENDER the sections, and
    // expect(view.queryByText('Choose a site to see insights')).toBeNull().
    expect(view.getByText('Choose a site to see insights')).toBeTruthy();
    expect(view.getByText(/site selector/i)).toBeTruthy();
    expect(view.queryByText('Nothing to summarise yet')).toBeNull();
  });

  it('still offers both destinations while no site is chosen', () => {
    // The watchlist and vehicle feeds are not site-gated the way analytics is;
    // hiding them here would strand the user on a screen with nothing on it.
    const view = wrap(
      <InsightsHomeScreen
        {...props}
        siteId={undefined}
        state={{ status: 'empty', data: [], error: null, truncated: null }}
      />,
    );
    expect(view.getByRole('button', { name: 'Watchlist activity' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Vehicle activity' })).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/insights-home.render.test.tsx`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```tsx
// apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx
import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import type { MobileAnalyticsWindow } from '../../services/veyvizPorts';
import {
  AppShell,
  EmptyState,
  ResourceBoundary,
  SecondaryButton,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import type { ResourceState } from '../state/resourceState';
import { TrendCard } from './components';
import { analyticsScopeNotice, type PresentableSection } from './analyticsProjection';

const WINDOWS: Array<{ value: MobileAnalyticsWindow; label: string }> = [
  { value: '24h', label: 'Last 24 hours' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
];

export function InsightsHomeScreen({
  state,
  window,
  siteId,
  onChangeWindow,
  onOpenWatchlist,
  onOpenVehicles,
  onRetry,
}: {
  state: ResourceState<PresentableSection[]>;
  window: MobileAnalyticsWindow;
  siteId: string | undefined;
  onChangeWindow: (next: MobileAnalyticsWindow) => void;
  onOpenWatchlist: () => void;
  onOpenVehicles: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  const watchlistEnabled = useCapability('watchlist');
  const lnprEnabled = useCapability('lnpr');
  const scopeNotice = analyticsScopeNotice(siteId); // 🚫 VOID — delete this line and every
  // `scopeNotice` branch below it. All sites renders; it does not ask. See M1.

  // AppShell takes sites and onOpenAccount from useServices() (R6). This is a tab
  // root, so there is nothing to go back to and no onBack is passed.
  return (
    <AppShell title="Insights">
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        <View style={{ flexDirection: 'row', gap: theme.spacing.xxs }}>
          {WINDOWS.map((option) => {
            const active = option.value === window;
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={option.label}
                accessibilityState={{ selected: active }}
                key={option.value}
                onPress={() => onChangeWindow(option.value)}
                style={{
                  flex: 1,
                  minHeight: theme.touch.minimum,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: theme.radius.pill,
                  borderWidth: 1,
                  borderColor: active ? theme.color.primary : theme.color.border,
                  backgroundColor: active ? theme.color.primarySoft : 'transparent',
                }}
              >
                <Text
                  style={{
                    color: active ? theme.color.primary : theme.color.text2,
                    fontSize: theme.fontSize.label,
                  }}
                >
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Analytics is per-site by contract. Without a site there was no request,
            so reporting "nothing to summarise" would be a claim we never checked. */}
        {scopeNotice ? (
          <EmptyState icon="place" title={scopeNotice.title} body={scopeNotice.body} />
        ) : (
          <ResourceBoundary
            state={state}
            emptyTitle="Nothing to summarise yet"
            emptyBody="Once there is activity at this site, trends appear here."
            onRetry={onRetry}
          >
            {(sections) => (
              <View style={{ gap: theme.spacing.md }}>
                {sections.map((section) => (
                  <TrendCard key={section.name} section={section} />
                ))}
              </View>
            )}
          </ResourceBoundary>
        )}

        {/* Two separate destinations. People and vehicles are different features. */}
        {watchlistEnabled ? (
          <SecondaryButton label="Watchlist activity" onPress={onOpenWatchlist} />
        ) : null}
        {lnprEnabled ? <SecondaryButton label="Vehicle activity" onPress={onOpenVehicles} /> : null}
      </ScrollView>
    </AppShell>
  );
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/insights-home.render.test.tsx`
  Expected: PASS — eight tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/insights/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 insights home driven by section availability"
```

---

## Task 7: Watchlist activity and vehicle activity screens

**Files:**

> ### Split: vehicle activity is BUILT as the Plates tab; watchlist activity is NOT BUILT
>
> **`VehicleActivityScreen.tsx` does not exist and must not be created.** The design does not have a
> "vehicle activity" sub-screen of Insights — it has a **Plates tab** (prototype 418-456), and that is
> `insights/LnprListScreen.tsx`, tested by `tests/render/v2/lnpr.render.test.tsx`. Correct it in
> place; do not build a second screen.
>
> Corrections to `LnprListScreen.tsx` against the design:
>
> - **Delete the duplicate title.** `AppShell` already renders `Number plates` (`:92`) and the body
>   then renders `Plate activity` again (`:102`). `Plate activity` is the _overlay's_ title, under the
>   eyebrow `Vehicles · LNPR` (prototype line 1001), not the tab's. The tab has one title.
> - **Add the summary card above the list** — `312` / `plate reads · 4 watchlist hits` /
>   `↑ 6% vs last week` / the 7-bar day chart. The design leads with volume, then exceptions, then
>   rows; the build opens straight onto a list, so an owner cannot answer "is this a normal week".
>   Blocked on **M11** — the total must come from the server, never from `visits.length`.
> - **Add the scope subtitle.** The design's is `LNPR · Mehta Group · {{ currentSite }}` (prototype
>   line 421). An earlier draft of this banner said to drop `LNPR` because "the design system's
>   language rule bans it" — **that is wrong and was not checked.** `DESIGN_SYSTEM.md:82` bans
>   `WHEP/SDP/ICE/SMTP`, upstream service names, resource ids, agent ids and raw exceptions. `LNPR`
>   is on none of those lists, and the design prints it twice: here and as the card title
>   `Vehicle activity (LNPR)` (prototype 647). Ship the design's string. If someone still wants the
>   acronym gone, that is a copy decision to raise, not a rule to cite.
> - **Tint the disposition chips** — Watchlist `--intel`, Unknown `--warning`, Known `--healthy`
>   (`:126-138` renders all four in the same primary/surface pair). The chip is what teaches the pill.
> - **Add the Filter button** beside Insights (`openFilter`, prototype 437). The contract already
>   exists (**M13**); the screen does not. `LnprListScreen.tsx:107` records this omission honestly.
> - **Row thumbnail** — blocked on **M12**.
>
> Keep what the build has that the design lacks: working chips, working search, the truncation banner,
> `Time unknown`, and the empty/filtered-empty copy. Record them as additions, not fidelity.
>
> **`WatchlistActivityScreen.tsx` is genuinely unbuilt.** Note before starting it: the design has no
> people-watchlist screen either. The overlay's only mention is the dashed **Planned** panel —
> `People watchlist analytics · Planned · "…Needs a dedicated Watchlist mobile contract before it can
be wired — matches currently surface inside Alerts."` The design's answer to "where do I see face
> matches?" is **Alerts**. Building a separate screen contradicts that. Resolve this before writing
> it; it is not a copy detail.

- Create: `apps/mobile/src/redesign-v2/insights/WatchlistActivityScreen.tsx` — **blocked** on Open
  decision 4. The design has no people-watchlist screen; its answer is the dashed `Planned` panel.
- ~~Create: `apps/mobile/src/redesign-v2/insights/VehicleActivityScreen.tsx`~~ — 🚫 **VOID.** Built as
  `insights/LnprListScreen.tsx`, the Plates tab root. Correct it in place per the banner above.
  Every `VehicleActivityScreen` signature and `VehicleVisit` / `'logged'` field name in the rest of
  this task refers to that file's shipped `ProjectedVehicleVisit` shape instead. It is a **tab root**,
  so it takes no `onBack`; the "both are pushed screens" note below is wrong for it.
- Test: `apps/mobile/tests/render/v2/lnpr.render.test.tsx` (exists) — not
  `insights-activity.render.test.tsx`

**Interfaces:**

- Produces:

```ts
export function WatchlistActivityScreen(props: {
  state: ResourceState<WatchlistMatch[]>;
  onOpenMatch: (match: WatchlistMatch) => void;
  onBack: () => void;
  onRetry: () => void;
}): JSX.Element;

export function VehicleActivityScreen(props: {
  state: ResourceState<VehicleVisit[]>;
  search: string;
  onChangeSearch: (next: string) => void;
  onOpenVisit: (visit: VehicleVisit) => void;
  onBack: () => void;
  onRetry: () => void;
}): JSX.Element;
```

Both are **pushed** screens, so both pass `onBack` to `AppShell` (R7 Step 1). Neither takes `sites`
or `onOpenAccount`; `AppShell` reads those from `useServices()` (R6 Step 3).

`PLATE_SEARCH_MAX = 32` is enforced here, at the input, because
`searchVehicleHistoryByPlate` **throws** on a longer value (`requirePlateSearch`,
`veyvizPorts.ts:1141-1147`) — a thrown port call is not a rejected promise the loader can turn into
an error state. The 300 ms debounce lives in `useVehicleVisits` (Task 9), so the box stays
responsive while the request does not fire per keystroke.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/insights-activity.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { WatchlistActivityScreen } from '../../../src/redesign-v2/insights/WatchlistActivityScreen';
import { VehicleActivityScreen } from '../../../src/redesign-v2/insights/VehicleActivityScreen';

const match = {
  alertId: 'alert-1',
  personName: 'Ravi Menon',
  riskLabel: 'High risk' as const,
  cameraName: 'Main Gate',
  location: 'Loading Bay',
  occurredAt: null,
};

// A list row: no vehicleLabel, no evidence fields.
const visit = {
  id: 'visit-1',
  plateText: 'KA01AB1234',
  firstSeenAt: null,
  lastSeenAt: null,
  occurredAt: null,
  direction: null,
  disposition: 'watchlist' as const,
  cameraName: 'Main Gate',
  location: 'Loading Bay',
};

// AppShell reads sites and onOpenAccount from useServices() (R6).
const services = { sites: [{ id: 'site-1', name: 'HQ' }], onOpenAccount: jest.fn() } as never;

const wrap = (node: React.ReactElement) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services}>
        <CapabilityProvider granted={['watchlist', 'lnpr']}>
          <ScopeProvider>{node}</ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

describe('v2 insights activity screens', () => {
  it('lists people matches under a people heading', () => {
    const view = wrap(
      <WatchlistActivityScreen
        state={{ status: 'ready', data: [match], error: null, truncated: null }}
        onOpenMatch={jest.fn()}
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('People seen')).toBeTruthy();
    expect(view.getByText('Ravi Menon')).toBeTruthy();
  });

  it('never shows a plate in the people feed', () => {
    const view = wrap(
      <WatchlistActivityScreen
        state={{ status: 'ready', data: [match], error: null, truncated: null }}
        onOpenMatch={jest.fn()}
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.queryByText(/KA01/)).toBeNull();
  });

  it('reassures when nobody on the watchlist has been seen', () => {
    const view = wrap(
      <WatchlistActivityScreen
        state={{ status: 'empty', data: [], error: null, truncated: null }}
        onOpenMatch={jest.fn()}
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Nobody on your watchlist has been seen')).toBeTruthy();
  });

  it('lists vehicle visits under a vehicle heading', () => {
    const view = wrap(
      <VehicleActivityScreen
        search=""
        state={{ status: 'ready', data: [visit], error: null, truncated: null }}
        onChangeSearch={jest.fn()}
        onOpenVisit={jest.fn()}
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Vehicles seen')).toBeTruthy();
    expect(view.getByText('KA01AB1234')).toBeTruthy();
  });

  it('never shows a person in the vehicle feed', () => {
    const view = wrap(
      <VehicleActivityScreen
        search=""
        state={{ status: 'ready', data: [visit], error: null, truncated: null }}
        onChangeSearch={jest.fn()}
        onOpenVisit={jest.fn()}
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.queryByText('Ravi Menon')).toBeNull();
  });

  it('never lets a plate search reach the length that makes the API throw', () => {
    const onChangeSearch = jest.fn();
    const view = wrap(
      <VehicleActivityScreen
        search=""
        state={{ status: 'ready', data: [visit], error: null, truncated: null }}
        onChangeSearch={onChangeSearch}
        onOpenVisit={jest.fn()}
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    fireEvent.changeText(view.getByLabelText('Search plates'), 'K'.repeat(40));
    expect(onChangeSearch).toHaveBeenCalledWith('K'.repeat(32));
  });

  it('gives a pushed screen a way back', () => {
    const onBack = jest.fn();
    const view = wrap(
      <WatchlistActivityScreen
        state={{ status: 'empty', data: [], error: null, truncated: null }}
        onOpenMatch={jest.fn()}
        onBack={onBack}
        onRetry={jest.fn()}
      />,
    );
    fireEvent.press(view.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/insights-activity.render.test.tsx`
  Expected: FAIL — modules do not exist.

- [ ] **Step 3: Write both screens**

```tsx
// apps/mobile/src/redesign-v2/insights/WatchlistActivityScreen.tsx
import React from 'react';
import { ScrollView, View } from 'react-native';

import { AppShell, ResourceBoundary, SectionHeader } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import type { ResourceState } from '../state/resourceState';
import { WatchlistMatchCard } from './components';
import type { WatchlistMatch } from './watchlistProjection';

// People only. Vehicle and plate activity lives on its own screen.
export function WatchlistActivityScreen({
  state,
  onOpenMatch,
  onBack,
  onRetry,
}: {
  state: ResourceState<WatchlistMatch[]>;
  onOpenMatch: (match: WatchlistMatch) => void;
  onBack: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  // `sites` and `onOpenAccount` come from useServices() inside AppShell (R6 Step 3).
  return (
    <AppShell title="Watchlist activity" onBack={onBack}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.xs }}>
        <SectionHeader title="People seen" />
        <ResourceBoundary
          state={state}
          emptyTitle="Nobody on your watchlist has been seen"
          // Only the most recent page of alerts is scanned, so this must not claim
          // more certainty than it has.
          emptyBody="Matches appear here as soon as they happen. Only the most recent alerts are checked."
          onRetry={onRetry}
        >
          {(matches) => (
            <View style={{ gap: theme.spacing.xs }}>
              {matches.map((match) => (
                <WatchlistMatchCard key={match.alertId} match={match} onPress={onOpenMatch} />
              ))}
            </View>
          )}
        </ResourceBoundary>
      </ScrollView>
    </AppShell>
  );
}
```

```tsx
// apps/mobile/src/redesign-v2/insights/VehicleActivityScreen.tsx
import React from 'react';
import { ScrollView, View } from 'react-native';

import { AppShell, ResourceBoundary, SectionHeader, TextField } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import type { ResourceState } from '../state/resourceState';
import { VehicleVisitCard } from './components';
import type { VehicleVisit } from './vehicleProjection';

// Vehicles and plates only. People matches live on the watchlist activity screen.

// searchVehicleHistoryByPlate throws - synchronously, before any request - for a
// value over 32 characters (requirePlateSearch, veyvizPorts.ts:1141-1147). Capping
// at the input is the only place that cannot be bypassed by a paste.
const PLATE_SEARCH_MAX = 32;

export function VehicleActivityScreen({
  state,
  search,
  onChangeSearch,
  onOpenVisit,
  onBack,
  onRetry,
}: {
  state: ResourceState<VehicleVisit[]>;
  search: string;
  onChangeSearch: (next: string) => void;
  onOpenVisit: (visit: VehicleVisit) => void;
  onBack: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  return (
    <AppShell title="Vehicle activity" onBack={onBack}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.xs }}>
        <TextField
          label="Search plates"
          onChangeText={(next) => onChangeSearch(next.slice(0, PLATE_SEARCH_MAX))}
          value={search}
        />
        <SectionHeader title="Vehicles seen" />
        <ResourceBoundary
          state={state}
          emptyTitle="No vehicles recorded"
          emptyBody="Vehicle visits appear here once plates are read."
          onRetry={onRetry}
        >
          {(visits) => (
            <View style={{ gap: theme.spacing.xs }}>
              {visits.map((visit) => (
                <VehicleVisitCard key={visit.id} onPress={onOpenVisit} visit={visit} />
              ))}
            </View>
          )}
        </ResourceBoundary>
      </ScrollView>
    </AppShell>
  );
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/insights-activity.render.test.tsx`
  Expected: PASS — seven tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/insights/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): separate people watchlist from vehicle activity screens"
```

---

## Task 8: Vehicle visit detail with triage

**Files:**

> ### ⚠ BUILT without triage — and the design draws no triage control at all
>
> `VehicleVisitDetailScreen.tsx` and `useVehicleVisitDetail.ts` exist and are mounted by
> `PlatesNavigator.tsx`. The self-fetch reasoning in this task is right and already implemented
> (`useVehicleVisitDetail.ts:34-45`), including the four extra calls that build `NameMaps` and the
> `getVehicleHistory` call.
>
> **Read this before building the triage half.** Prototype lines 1033-1070 are the whole visit-detail
> surface, and it contains exactly two actions: `View evidence` (`openEvidence`) and `Related alert`.
> There is **no decision list, no note field, no outcome message and no triage anywhere in the
> design** — not on this screen, not on any other. This task builds a full six-decision triage UI
> against `lpr.visits.annotate`, a permission nothing else on mobile uses. That is a product addition.
> It may well be the right one — the API supports it and `NativeMobileLnprTriageRuntime` exists — but
> it must be a decision, not an inference from silence. See **Open decisions, item 3**.
>
> **What the design has that the build does not:**
>
> - the 200px hero image with the plate overlaid in monospace at the bottom-left
> - the two-row facts card: location chain, then `Detected today · matched in 0.4s`
> - the **`Visit history`** list — `Entry · Main Gate  Today 21:04` rows with a leading dot, the most
>   recent in `--primary`. `getVehicleHistory` already answers this and `useVehicleVisitDetail`
>   already calls it (**M15**); only the rendering is missing
> - `View evidence` as a real destination. `PlatesNavigator.tsx:91` passes `onOpenEvidence={() =>
undefined}` because the evidence viewer lives in the Alerts stack and takes an `alertId`. Honest,
>   but the design's primary button currently does nothing.
>
> **Design defect not to port:** the prototype's `Related alert` button is wired to `closeOverlay`,
> and the back button `backLnpr` returns to the standalone `overlayLnpr` surface rather than to the
> Plates tab, so an owner who taps a row and presses back lands in a different, near-identical screen.
> `PlatesNavigator` already does the right thing (`navigation.goBack()`). Keep it.

- Create: `apps/mobile/src/redesign-v2/insights/VehicleVisitDetailScreen.tsx`
- Test: `apps/mobile/tests/render/v2/vehicle-visit-detail.render.test.tsx`

**Interfaces:**

- Produces:

```ts
export function VehicleVisitDetailScreen(props: {
  visit: VehicleVisit; // the list row that was tapped
  // Detail-only facts, resolved by the caller from getLnprVisitDetail. Null means
  // "not answered yet or could not be answered", and nothing is rendered for it.
  vehicleLabel: string | null;
  evidenceMessage: string | null;
  history: ResourceState<VehicleVisit[]>;
  canTriage: boolean; // services.access.canTriage
  triageBusy: boolean;
  triageResult: { message: string; recorded: boolean } | null;
  onTriage: (decision: TriageDecision) => void;
  onBack: () => void;
  onRetry: () => void;
}): JSX.Element;
```

### Why this screen fetches, and the list does not

The tapped `VehicleVisit` is a list row: `projectLprVisit` returns its base at
`projection.ts:167` before `vehicle` or `relationRefs` are attached, and both list callers pass
`detail = false` (`mobile-experience.service.ts:359`, `:461`). So the vehicle description and the
evidence state simply are not in the data this screen was handed.

`getLnprVisitDetail` is the **only** source of either. Task 9's binding calls it, runs the result
through `projectVehicleVisitDetail`, and passes `vehicleLabel` and `evidenceMessage` down. Until it
answers, both are `null` and this screen says nothing about them — it does not say "No picture was
captured for this visit", which is what a list row would have made it say on every single visit,
including the ones that do have a picture.

### Why triage did not work at all, and what replaces it

The earlier draft called:

```ts
const result = await api.triageLnprHit(session, visit.id, { decision });
onTriaged(result.ok ? triageConfirmation(decision) : null);
```

Two defects, and together they meant **the operator tapped a decision and nothing happened, ever**:

1. **`idempotencyKey` was omitted.** `requireIdempotencyKey` **throws** for anything shorter than 16
   characters, `undefined` included (`veyvizPorts.ts:734`, `:1149-1155`). It throws _synchronously,
   inside the port_, before any network call — so the `await` rejects, `onTriaged` never runs, and
   there is no `result.ok === false` to observe.
2. **The failure branch rendered `null`.** Even if the call had returned an error, the screen would
   have shown nothing. A silent no-op on an audited security decision is worse than an error: the
   operator believes the record was made.

The fix is to stop calling the port directly and use the runtime the repo already ships:

```ts
services.triageRuntime.triage(session, visit.id, { decision });
```

`NativeMobileLnprTriageRuntime.triage` (`mobileLnprTriageRuntime.ts:41-61`) generates a durable
32-byte idempotency key, persists the pending intent, replays the same key on retry, de-duplicates
concurrent taps for the same id, and resolves — never rejects — with one of six statuses. This is the
same pattern the alerts plan uses for acknowledgement.

**`visit.id` is the right second argument.** The port's parameter is called `hitId` because the route
is `/lpr/hits/{id}/triage`, but the runtime is the intended caller and its contract is a visit id: it
declares the parameter `visitId`, scopes de-duplication on it (`:41-53`), and checks the receipt with
`result.data.visitId !== visitId` (`:112-117`) — against that same argument. The repo's mock returns
`visitId: 'visit-1'` from `/lpr/hits/visit-1/triage`, and v1 passes its LPR route id straight through
(`NativeApp.tsx:2341`). **Do not invent a hit-id lookup.** A hedge on field names no payload carries
resolves to `null` for everyone, which hides the controls from every user — worse than the bug.

**Every branch renders words.** `triageResult` carries both the message and whether the decision was
actually recorded, so a failure can never be styled as a success.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/vehicle-visit-detail.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { VehicleVisitDetailScreen } from '../../../src/redesign-v2/insights/VehicleVisitDetailScreen';

// The list row that was tapped: base fields only.
const visit = {
  id: 'visit-1',
  plateText: 'KA01AB1234',
  firstSeenAt: '2026-07-26T11:00:00.000Z',
  lastSeenAt: '2026-07-26T11:04:00.000Z',
  occurredAt: '2026-07-26T11:00:00.000Z',
  direction: 'Arriving' as const,
  disposition: 'watchlist' as const,
  cameraName: 'Main Gate',
  location: 'Warehouse',
};

const props = {
  visit,
  // What getLnprVisitDetail added, resolved by the caller (Task 9).
  vehicleLabel: 'White Toyota Hiace van',
  evidenceMessage: 'Picture available',
  history: { status: 'empty' as const, data: [], error: null, truncated: null },
  canTriage: true,
  triageBusy: false,
  triageResult: null,
  onBack: jest.fn(),
  onTriage: jest.fn(),
  onRetry: jest.fn(),
};

// AppShell reads sites and onOpenAccount from useServices() (R6).
const services = { sites: [{ id: 'site-1', name: 'HQ' }], onOpenAccount: jest.fn() } as never;

const wrap = (node: React.ReactElement) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services}>
        <CapabilityProvider granted={['lnpr']}>
          <ScopeProvider>{node}</ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

describe('VehicleVisitDetailScreen', () => {
  it('shows the plate and where it was seen', () => {
    const view = wrap(<VehicleVisitDetailScreen {...props} />);
    expect(view.getByText('KA01AB1234')).toBeTruthy();
    expect(view.getByText('Main Gate \u00B7 Warehouse')).toBeTruthy();
  });

  it('shows what the vehicle was, which way it went, and what evidence exists', () => {
    const view = wrap(<VehicleVisitDetailScreen {...props} />);
    expect(view.getByText(/White Toyota Hiace van/)).toBeTruthy();
    expect(view.getByText(/Arriving/)).toBeTruthy();
    expect(view.getByText('Picture available')).toBeTruthy();
  });

  it('claims nothing about the vehicle or the picture before the detail fetch answers', () => {
    // Both are null until getLnprVisitDetail returns. Rendering "No picture was
    // captured for this visit" here would be a false statement about evidence.
    const view = wrap(
      <VehicleVisitDetailScreen {...props} vehicleLabel={null} evidenceMessage={null} />,
    );
    expect(view.queryByText(/picture/i)).toBeNull();
    expect(view.queryByText(/Toyota/)).toBeNull();
    // The base row facts are still shown: they never depended on the fetch.
    expect(view.getByText('KA01AB1234')).toBeTruthy();
  });

  it('offers triage decisions in plain language', () => {
    const view = wrap(<VehicleVisitDetailScreen {...props} />);
    expect(view.getByRole('button', { name: 'Refused entry' })).toBeTruthy();
    expect(view.queryByText('denied_entry')).toBeNull();
  });

  it('records a triage decision', () => {
    const view = wrap(<VehicleVisitDetailScreen {...props} />);
    fireEvent.press(view.getByRole('button', { name: 'Refused entry' }));
    expect(props.onTriage).toHaveBeenCalledWith('denied_entry');
  });

  it('hides triage entirely when the user is not authorised', () => {
    const view = wrap(<VehicleVisitDetailScreen {...props} canTriage={false} />);
    expect(view.queryByRole('button', { name: 'Refused entry' })).toBeNull();
    // Nothing was promised, so nothing is explained.
    expect(view.queryByText(/decision/i)).toBeNull();
  });

  it('confirms what was recorded', () => {
    const view = wrap(
      <VehicleVisitDetailScreen
        {...props}
        triageResult={{ message: 'Recorded as refused entry.', recorded: true }}
      />,
    );
    expect(view.getByText('Recorded as refused entry.')).toBeTruthy();
  });

  it('says what went wrong when a decision could not be recorded', () => {
    // The defect this replaces: a failed triage produced no copy whatsoever.
    const view = wrap(
      <VehicleVisitDetailScreen
        {...props}
        triageResult={{
          message: 'Your session has expired. Sign in again, then record this decision.',
          recorded: false,
        }}
      />,
    );
    expect(
      view.getByText('Your session has expired. Sign in again, then record this decision.'),
    ).toBeTruthy();
    expect(view.queryByText(/recorded as/i)).toBeNull();
  });

  it('does not take a second decision while the first is still being recorded', () => {
    const onTriage = jest.fn();
    const view = wrap(<VehicleVisitDetailScreen {...props} onTriage={onTriage} triageBusy />);
    fireEvent.press(view.getByRole('button', { name: 'Refused entry' }));
    expect(onTriage).not.toHaveBeenCalled();
  });

  it('says when this plate has not been seen before', () => {
    const view = wrap(<VehicleVisitDetailScreen {...props} />);
    expect(view.getByText('No earlier visits for this plate')).toBeTruthy();
  });

  it('gives the screen a way back', () => {
    const onBack = jest.fn();
    const view = wrap(<VehicleVisitDetailScreen {...props} onBack={onBack} />);
    fireEvent.press(view.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/vehicle-visit-detail.render.test.tsx`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```tsx
// apps/mobile/src/redesign-v2/insights/VehicleVisitDetailScreen.tsx
import React from 'react';
import { ScrollView, Text, View } from 'react-native';

import {
  AppShell,
  FreshnessLabel,
  ResourceBoundary,
  SecondaryButton,
  SectionHeader,
  StatusPill,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import type { ResourceState } from '../state/resourceState';
import { VehicleVisitCard } from './components';
import { TRIAGE_OPTIONS, type TriageDecision } from './triageOptions';
import { dispositionLabel, type VehicleVisit } from './vehicleProjection';

export function VehicleVisitDetailScreen({
  visit,
  vehicleLabel,
  evidenceMessage,
  history,
  canTriage,
  triageBusy,
  triageResult,
  onTriage,
  onBack,
  onRetry,
}: {
  visit: VehicleVisit;
  // Null until getLnprVisitDetail answers, and null if it could not. Nothing is
  // rendered for a null: a list row cannot answer either question, and guessing
  // "No picture was captured for this visit" is a false claim about evidence.
  vehicleLabel: string | null;
  evidenceMessage: string | null;
  history: ResourceState<VehicleVisit[]>;
  canTriage: boolean;
  triageBusy: boolean;
  triageResult: { message: string; recorded: boolean } | null;
  onTriage: (decision: TriageDecision) => void;
  onBack: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();

  const where = [visit.cameraName, visit.location].filter(Boolean).join(' \u00B7 ');
  // Two independent facts from two different fetches: the direction is on the list
  // row, the vehicle description only arrives with getLnprVisitDetail. Rendering
  // them as separate lines means neither waits for the other, and there is no
  // separator to strand when one of them is null.
  const badge = dispositionLabel(visit.disposition);

  return (
    <AppShell title="Vehicle visit" onBack={onBack}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        <Text
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.display,
            fontWeight: theme.fontWeight.heavy,
            letterSpacing: 2,
          }}
        >
          {visit.plateText ?? 'Plate not read'}
        </Text>

        {where ? (
          <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>{where}</Text>
        ) : null}
        {vehicleLabel ? (
          <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>
            {vehicleLabel}
          </Text>
        ) : null}
        {visit.direction ? (
          <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>
            {visit.direction}
          </Text>
        ) : null}
        <FreshnessLabel observedAt={visit.occurredAt} />

        {badge ? (
          <StatusPill
            icon="directions-car"
            label={badge}
            tone={visit.disposition === 'restricted' ? 'danger' : 'warning'}
          />
        ) : null}

        {/* Only once getLnprVisitDetail has answered. Silence is honest here;
            "No picture was captured for this visit" on unfetched data is not. */}
        {evidenceMessage ? (
          <Text style={{ color: theme.color.text3, fontSize: theme.fontSize.label }}>
            {evidenceMessage}
          </Text>
        ) : null}

        {/* Removed entirely when the user cannot triage: nothing was promised, so
            nothing needs explaining. */}
        {canTriage ? (
          <View style={{ gap: theme.spacing.xxs }}>
            <SectionHeader title="What happened" />
            {TRIAGE_OPTIONS.map((option) => (
              <SecondaryButton
                key={option.decision}
                disabled={triageBusy}
                label={option.label}
                onPress={() => onTriage(option.decision)}
              />
            ))}
          </View>
        ) : null}

        {/* Success and failure both get words, and failure is never styled as
            success. A tap that produced nothing at all was the original defect. */}
        {triageResult ? (
          <Text
            style={{
              color: triageResult.recorded ? theme.color.healthy : theme.color.warning,
              fontSize: theme.fontSize.label,
            }}
          >
            {triageResult.message}
          </Text>
        ) : null}

        <SectionHeader title="Earlier visits" />
        <ResourceBoundary
          state={history}
          emptyTitle="No earlier visits for this plate"
          emptyBody="This is the first time we have seen it."
          onRetry={onRetry}
        >
          {(rows) => (
            <View style={{ gap: theme.spacing.xs }}>
              {rows.map((row) => (
                <VehicleVisitCard key={row.id} onPress={() => undefined} visit={row} />
              ))}
            </View>
          )}
        </ResourceBoundary>
      </ScrollView>
    </AppShell>
  );
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/vehicle-visit-detail.render.test.tsx`
  Expected: PASS — eleven tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/insights/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 vehicle visit detail with plain-language triage"
```

---

## Task 9: Plates navigator and Insights overlay wiring

> ### 🚫 SUPERSEDED — this task built the wrong navigation, and the right one already exists
>
> Everything below describes an **Insights tab** stack (`InsightsNavigator`, `InsightsTab.tsx`,
> `useAnalytics.ts`, `useVehicleVisits.ts`) hosting InsightsHome → WatchlistActivity →
> VehicleActivity → VehicleVisitDetail. **The design has no Insights tab** (`tabDef`, prototype line
> 1315). Do not build any of those four files. Read the rest of this task only for the two things in
> it that are still true: the `getParent().navigate('Tabs', …)` cross-tab pattern, and the
> `VehicleVisitDetailBinding` `key={visit.id}` trick.
>
> **What was built instead, and is done:**
>
> | Design surface                | File                                | Notes                                                                                                                              |
> | ----------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
> | Plates tab stack              | `insights/PlatesNavigator.tsx`      | default export, no props; `PlatesList` → `VehicleVisitDetail`; owns the list loader inline (that is the plan's `useVehicleVisits`) |
> | Plates tab entry              | `navigation/tabs/PlatesTab.tsx`     | one re-export line                                                                                                                 |
> | Insights overlay              | `insights/InsightsOverlay.tsx`      | `InsightsOverlayProvider` (one `Modal`), `useInsightsOverlay()`, `<InsightsButton />`, and `useAnalytics` inline                   |
> | Overlay mount                 | `navigation/AppTabs.tsx`            | provider wraps the whole `Tab.Navigator`; `PlatesTab` is the fourth slot                                                           |
> | Tab order + registered routes | `navigation/routes.ts`              | `TAB_ORDER = Home, Live, Alerts, Plates, More`; `REGISTERED_ROUTES.Plates = ['PlatesList','VehicleVisitDetail']`                   |
> | Deep links + notifications    | `navigation/linking.ts`             | `lnpr → { tab: 'Plates', screen: 'VehicleVisitDetail', paramName: 'visitId' }`; URL `plates/:visitId`                              |
> | Detail data seam              | `insights/useVehicleVisitDetail.ts` | self-fetches by `visitId`, so a notification tap works without the list ever having run                                            |
>
> **Still open in this task's territory:**
>
> 1. `useAnalytics` (`InsightsOverlay.tsx:40-55`) hardcodes `'7d'` and refuses to fetch without a
>    site. It needs a window parameter driven by the header selector, and the site gate removed (M1).
> 2. `PlatesNavigator`'s loader never calls `searchVehicleHistoryByPlate`, so search is page-local.
>    Correct while the truncation banner is visible; revisit with M11.
> 3. `<InsightsButton />` is dropped into Plates (`LnprListScreen.tsx:112`). Confirm it is also in the
>    top bar of Home, Live and Alerts — the design puts it on all four — and **not** on More.

**Files:**

- ~~Create: `apps/mobile/src/redesign-v2/insights/useAnalytics.ts`~~ — void; the hook lives in
  `InsightsOverlay.tsx`
- ~~Create: `apps/mobile/src/redesign-v2/insights/useVehicleVisits.ts`~~ — void; the loader lives in
  `PlatesNavigator.tsx`
- ~~Create: `apps/mobile/src/redesign-v2/insights/InsightsNavigator.tsx`~~ — void; there is no
  Insights tab
- ~~Modify: `apps/mobile/src/redesign-v2/navigation/tabs/InsightsTab.tsx`~~ — void; the file is
  deleted and must not be recreated
- Done: `insights/PlatesNavigator.tsx`, `navigation/tabs/PlatesTab.tsx`, `insights/InsightsOverlay.tsx`
- Test: `apps/mobile/tests/render/v2/lnpr.render.test.tsx` and
  `apps/mobile/tests/render/v2/app-tabs.render.test.tsx` (the latter is the only test that catches an
  unwired tab)

**Interfaces:**

- Produces:

```ts
// useAnalytics.ts
export function useAnalytics(input: {
  api: VeyvizApiPorts;
  session: AuthSession;
  siteId: string | undefined;
  window: MobileAnalyticsWindow;
}): ResourceState<PresentableSection[]> & { reload: () => void };

export function useWatchlistMatches(input: {
  api: VeyvizApiPorts;
  session: AuthSession;
  siteId: string | undefined;
  names: NameMaps;
}): ResourceState<WatchlistMatch[]> & { reload: () => void };

// useVehicleVisits.ts
export function useVehicleVisits(input: {
  api: VeyvizApiPorts;
  session: AuthSession;
  siteId: string | undefined;
  search: string;
  names: NameMaps;
}): ResourceState<VehicleVisit[]> & { reload: () => void };

// InsightsNavigator.tsx
export function InsightsNavigator(): JSX.Element; // no props
export default InsightsNavigator; // REQUIRED: the tab re-export needs it
```

> 🚫 **VOID — the two paragraphs below name `InsightsNavigator` and `InsightsTab.tsx`, which are
> deleted and must never be recreated.** They are kept only because the _shape_ of the rule is still
> true, transferred to the file that really exists. Read them as being about
> `insights/PlatesNavigator.tsx` and `navigation/tabs/PlatesTab.tsx`.

`PlatesNavigator` takes **no props at all**. `api`, `session`, `triageRuntime`,
`access` and `names` all come from `useServices()`, and `canTriage` is `services.access.canTriage` —
resolved from the real permission payload by R3, not threaded down from a component this plan does
not touch.

The **default export is mandatory**, not stylistic. `PlatesTab.tsx` is
`export { default } from '../../insights/PlatesNavigator';`. With only a named export that
re-export is `undefined`, `AppTabs` renders nothing in the fourth slot, and every test in this plan
still passes because navigator tests mount `PlatesNavigator` directly. Only
`tests/render/v2/app-tabs.render.test.tsx` catches it.

- [x] ~~**Step 1: Write the hooks**~~ — 🚫 **VOID as written.** Both hooks exist inline in the files
      that use them: `useAnalytics` in `InsightsOverlay.tsx:40-55`, the visits loader in
      `PlatesNavigator.tsx:25-45`, and `useVehicleVisitDetail` in its own file. Do not create
      `useAnalytics.ts` or `useVehicleVisits.ts`. The code below is kept only as a reference for the
      `useResource` loader shape and the truncation reporting.

```ts
// apps/mobile/src/redesign-v2/insights/useAnalytics.ts
import { useCallback } from 'react';

import type {
  AuthSession,
  MobileAnalyticsWindow,
  VeyvizApiPorts,
} from '../../services/veyvizPorts';
import type { NameMaps } from '../state/nameResolution';
import { PAGE_LIMIT, useResource } from '../state/useResource';
import { projectAnalytics, type PresentableSection } from './analyticsProjection';
import { projectWatchlistMatches, type WatchlistMatch } from './watchlistProjection';

export function useAnalytics(input: {
  api: VeyvizApiPorts;
  session: AuthSession;
  siteId: string | undefined;
  window: MobileAnalyticsWindow;
}) {
  const { api, session, siteId, window } = input;

  const loader = useCallback(
    async (signal: AbortSignal) => {
      // getAnalytics puts siteId through requireIdentifier, which THROWS on an
      // empty value (veyvizPorts.ts:586, :1173-1177) - so there is no all-sites
      // request to make and calling it anyway would throw inside the loader.
      // InsightsHomeScreen renders analyticsScopeNotice for this case; it must
      // never reach the empty state, which would claim there is no activity.
      if (!siteId) return { ok: true as const, data: [] as PresentableSection[] };
      // getAnalytics is the only port that honours an AbortSignal (ground truth section 4).
      const result = await api.getAnalytics(session, siteId, window, signal);
      if (!result.ok) return { ok: false as const, error: result.error };
      return { ok: true as const, data: projectAnalytics(result.data) };
    },
    [api, session, siteId, window],
  );

  // R5 removed the `deps` option: the memoised loader is the dependency.
  return useResource<PresentableSection[]>(loader, {
    isEmpty: (sections) => sections.length === 0,
  });
}

export function useWatchlistMatches(input: {
  api: VeyvizApiPorts;
  session: AuthSession;
  siteId: string | undefined;
  names: NameMaps;
}) {
  const { api, session, siteId, names } = input;

  const loader = useCallback(async () => {
    // No server-side type filter. MobileAlertFilters (veyvizPorts.ts:136-146) has no
    // typeKey field, and the backend does not populate `type` or `category`, so
    // narrowing there returns an empty page. Selection happens in the projection,
    // on the top-level typeKey the row actually carries.
    const result = await api.getAlerts(session, siteId, 1);
    if (!result.ok) return { ok: false as const, error: result.error };
    return {
      ok: true as const,
      data: projectWatchlistMatches(result.data, names),
      // The alerts page is capped at 50 server-side, so matches may exist beyond it.
      // Reporting truncation is what makes that visible instead of implied.
      truncation: { shown: result.data.length, capped: result.data.length >= PAGE_LIMIT },
    };
  }, [api, session, siteId, names]);

  return useResource<WatchlistMatch[]>(loader, {
    isEmpty: (matches) => matches.length === 0,
  });
}
```

```ts
// apps/mobile/src/redesign-v2/insights/useVehicleVisits.ts
import { useCallback, useEffect, useState } from 'react';

import type { AuthSession, VeyvizApiPorts } from '../../services/veyvizPorts';
import type { NameMaps } from '../state/nameResolution';
import { PAGE_LIMIT, useResource } from '../state/useResource';
import { projectVehicleVisits, type VehicleVisit } from './vehicleProjection';

const SEARCH_DEBOUNCE_MS = 300;
const PLATE_SEARCH_MAX = 32;

// Feeding the search box straight into the loader fires one request per keystroke,
// and "warehouse gate camera four" would additionally throw inside requirePlateSearch
// (veyvizPorts.ts:1141-1147). Local, because it is used once.
function useDebounced(value: string, delayMs: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}

export function useVehicleVisits(input: {
  api: VeyvizApiPorts;
  session: AuthSession;
  siteId: string | undefined;
  search: string;
  names: NameMaps;
}) {
  const { api, session, siteId, search, names } = input;
  // Belt and braces: the screen caps the input, this caps what reaches the port.
  const trimmed = useDebounced(search, SEARCH_DEBOUNCE_MS).trim().slice(0, PLATE_SEARCH_MAX);

  const loader = useCallback(async () => {
    const result = trimmed
      ? await api.searchVehicleHistoryByPlate(session, trimmed, { siteId, page: 1 })
      : await api.getLnprVisits(session, siteId, 1);
    if (!result.ok) return { ok: false as const, error: result.error };
    return {
      ok: true as const,
      data: projectVehicleVisits(result.data, names),
      // Server cap is DEFAULT_PAGE_LIMIT = 50 on both endpoints. Page 1 is not the
      // whole set, and presenting it as complete is what spec section 7 forbids.
      truncation: { shown: result.data.length, capped: result.data.length >= PAGE_LIMIT },
    };
  }, [api, session, siteId, trimmed, names]);

  return useResource<VehicleVisit[]>(loader, {
    isEmpty: (visits) => visits.length === 0,
  });
}
```

- [x] ~~**Step 2: Write `InsightsNavigator.tsx`**~~ — 🚫 **VOID.** There is no Insights tab, so there
      is no Insights stack. The built equivalents are `insights/PlatesNavigator.tsx` (the Plates tab's
      two-screen stack) and `insights/InsightsOverlay.tsx` (the overlay). The only two things worth
      taking from the code below are the cross-tab `navigate('Tabs', { screen, params })` pattern —
      `PlatesNavigator.tsx:51-59` already uses it — and the `VehicleVisitDetailBinding`
      `key={visit.id}` reset.

```tsx
// apps/mobile/src/redesign-v2/insights/InsightsNavigator.tsx
import React, { useCallback, useState } from 'react';
import { CommonActions } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import type { MobileAnalyticsWindow } from '../../services/veyvizPorts';
import { useScope } from '../state/ScopeContext';
import { useServices } from '../state/ServicesContext';
import { PAGE_LIMIT, useResource } from '../state/useResource';
import { InsightsHomeScreen } from './InsightsHomeScreen';
import { VehicleActivityScreen } from './VehicleActivityScreen';
import { VehicleVisitDetailScreen } from './VehicleVisitDetailScreen';
import { WatchlistActivityScreen } from './WatchlistActivityScreen';
import { triageOutcomeMessage, type TriageDecision } from './triageOptions';
import {
  projectVehicleVisitDetail,
  projectVehicleVisits,
  type VehicleVisit,
  type VehicleVisitDetail,
} from './vehicleProjection';
import { useAnalytics, useWatchlistMatches } from './useAnalytics';
import { useVehicleVisits } from './useVehicleVisits';

const Stack = createNativeStackNavigator();

// No props: everything comes from the services seam (R6 Step 3).
export function InsightsNavigator() {
  const { api, session, names } = useServices();
  const { scope } = useScope();
  const siteId = scope.kind === 'site' ? scope.siteId : undefined;

  const [window, setWindow] = useState<MobileAnalyticsWindow>('7d');
  const [search, setSearch] = useState('');
  const [visit, setVisit] = useState<VehicleVisit | null>(null);

  const analytics = useAnalytics({ api, session, siteId, window });
  const matches = useWatchlistMatches({ api, session, siteId, names });
  const visits = useVehicleVisits({ api, session, siteId, search, names });

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="InsightsHome">
        {({ navigation }) => (
          <InsightsHomeScreen
            onChangeWindow={setWindow}
            onOpenVehicles={() => navigation.navigate('VehicleActivity')}
            onOpenWatchlist={() => navigation.navigate('WatchlistActivity')}
            onRetry={analytics.reload}
            siteId={siteId}
            state={analytics}
            window={window}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="WatchlistActivity">
        {({ navigation }) => (
          <WatchlistActivityScreen
            onBack={() => navigation.goBack()}
            // Cross-tab, through the root (R7 Step 2). 'AlertDetail' does not exist
            // in this stack, and the `as never` cast the earlier draft used silenced
            // the error that was right.
            onOpenMatch={(match) =>
              navigation.dispatch(
                CommonActions.navigate({
                  name: 'Tabs',
                  params: {
                    screen: 'Alerts',
                    params: { screen: 'AlertDetail', params: { alertId: match.alertId } },
                  },
                }),
              )
            }
            onRetry={matches.reload}
            state={matches}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="VehicleActivity">
        {({ navigation }) => (
          <VehicleActivityScreen
            onBack={() => navigation.goBack()}
            onChangeSearch={setSearch}
            onOpenVisit={(selected) => {
              setVisit(selected);
              navigation.navigate('VehicleVisitDetail');
            }}
            onRetry={visits.reload}
            search={search}
            state={visits}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="VehicleVisitDetail">
        {({ navigation }) =>
          visit ? (
            <VehicleVisitDetailBinding
              key={visit.id}
              onBack={() => navigation.goBack()}
              visit={visit}
            />
          ) : null
        }
      </Stack.Screen>
    </Stack.Navigator>
  );
}

// REQUIRED. navigation/tabs/InsightsTab.tsx is
// `export { default } from '../../insights/InsightsNavigator';`, so without this
// line the tab resolves to undefined and silently stays R6's placeholder.
export default InsightsNavigator;

// A binding component so the hooks are never called conditionally inside a screen
// callback. `key={visit.id}` resets its triage state when a different visit opens,
// which is why the parent no longer has to remember to clear it.
function VehicleVisitDetailBinding({ visit, onBack }: { visit: VehicleVisit; onBack: () => void }) {
  const { api, session, access, names, triageRuntime } = useServices();
  const [triageBusy, setTriageBusy] = useState(false);
  const [triageResult, setTriageResult] = useState<{ message: string; recorded: boolean } | null>(
    null,
  );

  // The tapped row is a LIST row: projectLprVisit returns its base at
  // projection.ts:167 and both list callers pass detail = false, so it carries no
  // `vehicle` and no `relationRefs`. getLnprVisitDetail is the only call that asks
  // for detail = true, and therefore the only source of the vehicle description and
  // the evidence state. Without it this screen would state "No picture was captured
  // for this visit" on every visit, including the ones with a picture.
  const detailLoader = useCallback(async () => {
    const result = await api.getLnprVisitDetail(session, visit.id);
    if (!result.ok) return { ok: false as const, error: result.error };
    return { ok: true as const, data: projectVehicleVisitDetail(result.data, names) };
  }, [api, session, visit.id, names]);

  // No ResourceBoundary around this one on purpose. The plate, place, time and
  // triage controls all come from the list row and must render immediately; only
  // the vehicle description and the evidence sentence wait on this fetch, and both
  // are simply omitted until it answers or if it fails.
  const detail = useResource<VehicleVisitDetail | null>(detailLoader);

  const historyLoader = useCallback(async () => {
    const result = await api.getVehicleHistory(session, visit.id);
    if (!result.ok) return { ok: false as const, error: result.error };
    const rows = projectVehicleVisits(result.data, names);
    return {
      ok: true as const,
      // The visit being viewed is not an "earlier visit" of itself.
      data: rows.filter((row) => row.id !== visit.id),
      truncation: { shown: rows.length, capped: result.data.length >= PAGE_LIMIT },
    };
  }, [api, session, visit.id, names]);

  const history = useResource<VehicleVisit[]>(historyLoader, {
    isEmpty: (rows) => rows.length === 0,
  });

  const onTriage = useCallback(
    async (decision: TriageDecision) => {
      // The runtime de-duplicates concurrent calls for the same scope anyway; this
      // guard is so the UI does not look inert while the first one is in flight.
      if (triageBusy) return;
      setTriageBusy(true);
      // The runtime owns the durable idempotency key requireIdempotencyKey demands,
      // replays it on retry, and RESOLVES with a status rather than rejecting. Its
      // second argument is a VISIT id (mobileLnprTriageRuntime.ts:41-53, :112-117).
      const result = await triageRuntime.triage(session, visit.id, { decision });
      setTriageBusy(false);
      // Never null: all six statuses map to copy.
      setTriageResult(triageOutcomeMessage(result.status, decision));
    },
    [triageBusy, triageRuntime, session, visit.id],
  );

  return (
    <VehicleVisitDetailScreen
      // From the real permission payload via R3's resolveAccess. Never assumed.
      canTriage={access.canTriage}
      // Null until getLnprVisitDetail answers, and null if it could not. The screen
      // renders nothing for a null rather than guessing at evidence that was never
      // fetched.
      evidenceMessage={detail.data?.evidenceMessage ?? null}
      history={history}
      onBack={onBack}
      onRetry={history.reload}
      onTriage={onTriage}
      triageBusy={triageBusy}
      triageResult={triageResult}
      vehicleLabel={detail.data?.vehicleLabel ?? null}
      visit={visit}
    />
  );
}
```

**`getLnprVisitDetail` is called here, and it is the only thing that can be.** `projectLprVisit`
returns its base row at `projection.ts:167` before `vehicle` and `relationRefs` are attached, and
every list caller passes `detail = false` (`mobile-experience.service.ts:359`, `:461`). So the list
row this screen was handed contains no vehicle description and no evidence at all. An earlier draft
skipped this fetch and read `vehicleLabel` / `vehicleType` off the list row instead; those fields
exist nowhere, so every visit rendered with no vehicle description and the sentence "No picture was
captured for this visit" — including visits that did have a picture.

- [ ] **Step 3: Add a navigator render test** — 🚫 the file below is void
      (`insights-navigator.render.test.tsx`). The built tests are
      `tests/render/v2/lnpr.render.test.tsx` and `tests/render/v2/insights-home.render.test.tsx`.
      Keep the lesson, apply it there.

  **The lesson, which still bites.** The earlier draft's test wrapped the navigator in a bare
  `ScopeProvider`, which defaults to `{ kind: 'all-sites' }`. `useAnalytics` therefore
  short-circuited, **the mocked `getAnalytics` was never called**, and the assertion that occupancy
  was hidden passed because nothing had rendered. That test would have gone green if the projection
  had returned every section, or none, or thrown the fixture away entirely.

  Note what that reveals: the all-sites short-circuit was never a design decision, it was a
  convenience that a green test then protected. Once **M1** lands and all-sites fetches for real, any
  test asserting "no fetch without a site" is asserting the defect. **Always assert the API was
  called** as well as what rendered.

```tsx
// apps/mobile/tests/render/v2/insights-navigator.render.test.tsx
import React from 'react';
import { render, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { useScope } from '../../../src/redesign-v2/state/ScopeContext';
import { buildNameMaps } from '../../../src/redesign-v2/state/nameResolution';
import { InsightsNavigator } from '../../../src/redesign-v2/insights/InsightsNavigator';

const ok = (data: unknown) => Promise.resolve({ ok: true, data, meta: {} });

// The analytics payload is copied from veyvizPorts.contract.test.mjs:117-169 - the
// repo's own mock server. It reports occupancy PARTIAL and lpr UNAVAILABLE, which is
// the opposite of what the earlier draft's invented fixture assumed.
const analyticsResponse = {
  generatedAt: '2026-07-18T10:00:00.000Z',
  scope: {
    tenantId: 'tenant-a',
    siteId: 'site-1',
    cameraIds: ['camera-1'],
    window: '7d',
    from: '2026-07-17T10:00:00.000Z',
    to: '2026-07-18T10:00:00.000Z',
  },
  sections: {
    overview: {
      status: 'available',
      metrics: [{ key: 'totalVisitors', value: 14 }],
      points: [],
      buckets: [],
      cameras: [],
    },
    alerts: {
      status: 'available',
      metrics: [{ key: 'total', value: 3 }],
      points: [],
      buckets: [{ key: 'critical', value: 2, category: 'severity' }],
      cameras: [],
    },
    cameras: {
      status: 'available',
      metrics: [],
      points: [],
      buckets: [],
      cameras: [{ id: 'camera-1', name: 'Gate', status: 'online' }],
    },
    occupancy: {
      status: 'partial',
      reason: 'owner_unavailable',
      metrics: [{ key: 'currentOccupancy', value: 8 }],
      points: [],
      buckets: [],
      cameras: [],
    },
    lpr: {
      status: 'unavailable',
      reason: 'disabled',
      metrics: [],
      points: [],
      buckets: [],
      cameras: [],
    },
  },
};

function makeServices(getAnalytics: jest.Mock) {
  return {
    api: {
      getAnalytics,
      getAlerts: () => ok([]),
      getLnprVisits: () => ok([]),
      getLnprVisitDetail: () => ok({ id: 'visit-1' }),
      getVehicleHistory: () => ok([]),
      searchVehicleHistoryByPlate: () => ok([]),
    },
    session: { accessToken: 'a', tenantId: 'tenant-a', principalId: 'user-1' },
    triageRuntime: { triage: jest.fn() },
    access: {
      granted: ['analytics', 'lnpr', 'watchlist'],
      canAcknowledge: false,
      canTriage: false,
    },
    names: buildNameMaps({ cameras: [], sites: [{ id: 'site-1', name: 'HQ' }], zones: [] }),
    sites: [{ id: 'site-1', name: 'HQ' }],
    onOpenAccount: jest.fn(),
  } as never;
}

// ScopeProvider has no initialScope prop, and its default is all-sites. Choosing a
// site is what makes the analytics loader run at all.
function ChooseSite({ children }: { children: React.ReactNode }) {
  const { setScope } = useScope();
  React.useEffect(() => {
    setScope({ kind: 'site', siteId: 'site-1', siteName: 'HQ' });
  }, [setScope]);
  return <>{children}</>;
}

const mount = (services: unknown, children: React.ReactNode) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={['analytics', 'lnpr', 'watchlist']}>
          <ScopeProvider>
            <NavigationContainer>{children}</NavigationContainer>
          </ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

describe('InsightsNavigator', () => {
  it('asks the API for the chosen site and renders what it answered', async () => {
    const getAnalytics = jest.fn(() => ok(analyticsResponse));
    const view = mount(
      makeServices(getAnalytics),
      <ChooseSite>
        <InsightsNavigator />
      </ChooseSite>,
    );

    // Without this the rest of the test proves nothing: an unrendered screen also
    // has no occupancy section.
    await waitFor(() => expect(getAnalytics).toHaveBeenCalled());
    expect(getAnalytics.mock.calls[0][1]).toBe('site-1');
    expect(getAnalytics.mock.calls[0][2]).toBe('7d');

    // The fixture reports occupancy PARTIAL, so it is shown and says so.
    await waitFor(() => expect(view.getByText('How busy it has been')).toBeTruthy());
    expect(view.getByText('Some information is missing')).toBeTruthy();
    expect(view.getByText('People now')).toBeTruthy();
    expect(view.getByText('8')).toBeTruthy();

    // ...and lpr UNAVAILABLE, so its section is absent from the layout entirely.
    expect(view.queryByText('Vehicles over time')).toBeNull();

    // No diagnostic reason string reaches the screen.
    expect(view.queryByText(/owner_unavailable|disabled/)).toBeNull();
  });

  it('asks the user to choose a site rather than calling an endpoint that would throw', async () => {
    const getAnalytics = jest.fn(() => ok(analyticsResponse));
    const view = mount(makeServices(getAnalytics), <InsightsNavigator />);

    await waitFor(() => expect(view.getByText('Choose a site to see insights')).toBeTruthy());
    expect(getAnalytics).not.toHaveBeenCalled();
    expect(view.queryByText('Nothing to summarise yet')).toBeNull();
  });
});
```

- [x] ~~**Step 4: Register the tab**~~ — 🚫 **VOID. This step registered a tab the design does not
      have.** Do not create `navigation/tabs/InsightsTab.tsx`. The equivalent, already done, is
      `navigation/tabs/PlatesTab.tsx` → `insights/PlatesNavigator.tsx`, plus
      `InsightsOverlayProvider` mounted in `AppTabs.tsx`. See "Tab and overlay registration" near the
      top of this document, which is authoritative.

  The one warning in the original step is still true and now attaches to `PlatesNavigator`: it must
  end with `export default PlatesNavigator;` and take no props. With only a named export the tab
  re-export is `undefined`, the tab renders nothing, and every test in this plan still passes —
  `tests/render/v2/app-tabs.render.test.tsx` is the only thing that catches it.

- [ ] **Step 5: Run the full suite and verify it passes**

  Run: `cd apps/mobile && pnpm run test:all`
  Expected: PASS, including every pre-existing v1 test.

  ~~New in this plan: 18 + 8 + 20 + 6 = **52 contract tests** across four projections, and
  13 + 8 + 7 + 11 + 2 = **41 render tests** across five suites.~~ 🚫 **Stale count.** It assumes
  `watchlistProjection`, `triageOptions`, `vehicleProjection` and `insights-activity` all exist. Two
  are blocked on Open decisions 3 and 4, one is renamed. Count what the corrected task list actually
  produces; do not treat these totals as a gate.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/redesign-v2/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): wire the v2 insights overlay and plates tab to analytics and vehicle data"
```

---

## Task 10: Device verification of the Insights overlay and the Plates tab

> **Never claim a device result from a screenshot.** Read the screen text back with `uiautomator
dump`; a screenshot can look right while the strings are wrong.

- [ ] **Step 0: Verify the navigation structure first**

```bash
cd apps/mobile
EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2 pnpm run android
```

Confirm the bottom bar reads **Home · Live · Alerts · Plates · More**, in that order. There must be
no Insights tab. Confirm the bar-chart Insights button appears in the top bar of Home, Live, Alerts
**and** Plates, is **absent** from More, and that all four open the same overlay above the tab bar.
Confirm hardware Back dismisses the overlay and returns to the tab underneath, rather than leaving
the app.

- [ ] **Step 1: Verify the all-sites default**

  Open Insights **without** choosing a site. The design's default scope is `All sites` and every
  number is populated (`screenshots/01-insights-breakdowns.png`). Confirm the surface renders, and
  that the words **"Choose a site to see insights"** appear **nowhere** — if they do, `M1` is not
  fixed. Then confirm the scope subtitle names the business and reads `All sites`.

- [ ] **Step 2: Verify section honesty**

  Pick a site in the scope selector. Confirm only the sections the API reports as available or
  partial appear; a partial section says so; occupancy is absent on a site without it rather than
  showing an empty chart; and no diagnostic reason string (`camera_scope_empty`, `owner_unavailable`,
  `forbidden`, `disabled`) appears anywhere.

  Confirm every label on screen is one the design authored. **No label may be derived from a server
  key.** If anything reads as `Lpr count`, `Anpr hits`, `Monitored hits`, a bare section name like
  `lpr`, or a raw bucket key like `crowd_threshold_exceeded`, that is the language leak recorded in
  Task 1 and Task 6 — fix the projection, do not add a deslug rule. The deslugger is `humanizeKey` in
  `insights/analyticsProjection.ts`; there is no `deslugKey` to grep for.

- [ ] **Step 2b: Run the Insights contract test and read the output, do not assume it is green**

  ```bash
  cd apps/mobile && node --test src/redesign-v2/insights/analyticsProjection.contract.test.mjs
  ```

  As of 2026-07-28 this **fails** — the test still calls `projectAnalytics` / `projectSection`, which
  the rewritten module no longer exports. A green Task 1 requires this command to pass against the
  real exports, not a rewritten module with an abandoned test beside it.

- [ ] **Step 3: Verify the triage receipt, before trusting any triage result**

  This is the one thing no test in this plan can settle, because only a real backend can answer it.

  `NativeMobileLnprTriageRuntime` rejects any receipt whose `visitId` does not equal the id it
  posted (`mobileLnprTriageRuntime.ts:112-117`) and reports `retryable-error`. The repo's mock
  returns `visitId: 'visit-1'` for `/lpr/hits/visit-1/triage`, so the check passes there.

  Record one real decision and inspect the response. **If the receipt's `visitId` is anything other
  than the `visit.id` that was posted, every triage will report a failure the server actually
  accepted** — the operator retries a decision that is already on the audit trail. That is a
  service-boundary defect, not a UI one: `src/services/` is outside this plan's scope, so stop and
  escalate rather than working around it in the screen.

- [ ] **Step 4: Verify the two watchlists are not conflated**

  **Only run this once a people-watchlist surface exists** — see Task 7's banner; the design's answer
  today is that face matches surface inside **Alerts**, and Insights shows a dashed `Planned` panel
  saying so. Until then, verify the panel instead: it is a dashed, transparent panel with an `intel`
  micro-tag, it names the blocker, and it is not tappable.

  When the surface does exist: confirm it contains only people, with names, risk, camera, place and
  time, and no plates; and that the Plates tab contains only plates, with the vehicle watchlist flag,
  and no person names. This is the single most important check in this plan.

  Confirm **no percentage appears anywhere on a watchlist card**. `similarity` and
  `similarityThreshold` are not on the wire (commit `a6403641` deliberately left them out), so a
  percentage on screen means something is fabricating a biometric confidence score.

  Confirm the people feed is **not empty on a tenant that has matches** — an empty feed here means
  `typeKey` is not arriving, and it looks exactly like "nothing happened".

- [ ] **Step 5: Verify names, never identifiers**

  On every card in both feeds, confirm no `site-`, `zone-`, `camera-` or `visit-` style string
  appears in any label. A level that cannot be named must be omitted, not substituted.

- [ ] **Step 6: Verify the time window**

  The design's selector is three chips — `24h` · `7 days` · `30 days`, default `7 days` — in a
  `--surface2` well in the sticky header. The active chip is a **solid inverted fill**, not a colour
  tint, so state does not rely on colour alone. `InsightsOverlay.tsx:48` currently hardcodes `'7d'`
  and there is no selector at all, so this step fails until that is built.

  Once built: switch between all three and confirm every figure changes, the selected chip is
  visibly marked, and the `7 days` badge inside the Vehicle activity card header follows the header
  selection.

- [ ] **Step 6b: Verify freshness and completeness**

  Confirm the header shows how stale the aggregate is and whether it is complete —
  `Updated 4 min ago · Complete` with a `--healthy` dot. Without it an owner cannot tell whether the
  comparison they are about to make is safe to make. The staleness half can be built today from
  `generatedAt`; the completeness half is blocked on **M4**.

- [ ] **Step 7: Verify plate search**

  Type a long plate quickly. Confirm the input stops at 32 characters, that requests do not fire per
  keystroke, and that the app does not crash — an uncapped value throws inside the port before any
  request is made.

  On a site with more than 50 visits, confirm the list reports "Showing 50 · more not loaded" rather
  than presenting page one as the complete history.

  Confirm **no vehicle activity card claims anything about a picture**. A list row carries no
  evidence, so any evidence sentence on a card is invented. Then open a visit whose evidence you know
  exists and confirm the **detail** screen says the picture is available and describes the vehicle.
  If the detail screen says "No picture was captured for this visit" on a visit that has one, the
  `getLnprVisitDetail` fetch is not happening or its result is not reaching the screen.

- [ ] **Step 7b: Verify the Plates tab against its own screenshot**

  Confirm the screen has **one** title (`Number plates`) and not a second `Plate activity` heading
  under it. Confirm the summary card is above the list — total reads, watchlist hits, the
  vs-last-week delta and the seven-day chart — and that its total is a server figure, **not** the
  number of rows on screen. Confirm the disposition chips are tinted (Watchlist purple, Unknown
  amber, Known green) so the chip matches the pill it filters to. Confirm each row's time reads as a
  relative age (`12m`, `1h`), not a full locale date-time.

- [ ] **Step 8: Verify triage, including its failures**

  **Only run this if Open decision 3 has been answered yes.** The design draws no triage control on
  the visit-detail screen; the two buttons there are `View evidence` and `Related alert`.

  As an authorised user, record a decision and confirm the confirmation names what was recorded, and
  that the buttons are inert while it is being recorded.

  Then force each failure and confirm **something is always said**:
  - Airplane mode → a retryable message, not a silent tap.
  - A revoked session → "Your session has expired…", not a permission message.
  - A user without the triage permission → no triage controls at all.

  A tap that produces no visible change is a failure of this step, whatever the server did.

- [ ] **Step 9: Verify accessibility**

  At font scale 2.0 with TalkBack on, confirm no text overlaps or clips, every icon and bar
  announces a name, every pushed screen has a reachable Back control, and hardware Back walks the
  stack back correctly.

- [ ] **Step 10: Record results and commit**

  Append an `Insights` section to `apps/mobile/src/redesign-v2/README.md`. Record every invented
  string (the empty states, `Time unknown`, the em-dash fallbacks) as an **addition**, separately from
  anything claimed as design fidelity.

```bash
git add apps/mobile/src/redesign-v2/README.md
git commit -m "docs(mobile): record v2 insights overlay and plates tab device verification"
```

> **Font scale 2.0 caveat.** Samsung ignores `settings put system font_scale`; set it in
> Settings > Display or Step 9 proves nothing.

---

## Follow-on plans

- More group: recordings, notifications, read-only reports, settings including the fingerprint
  toggle, and help.
- Responsive, accessibility and release readiness.
