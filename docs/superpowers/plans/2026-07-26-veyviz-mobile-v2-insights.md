# Veyviz Mobile v2 — Insights Group Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development` (recommended)
> or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`)
> syntax for tracking.

**Goal:** Build the v2 Insights tab — overview, alert and camera trends, occupancy where supported,
people-watchlist activity, and vehicle activity with visit detail and triage.

**Architecture:** `getAnalytics` returns five sections, each carrying its own
`status: 'available' | 'partial' | 'unavailable'` and an optional `reason`. That status drives
presentation directly: an unavailable section is removed from the layout, a partial one says so.
The API already tells the truth here, so the UI's job is to relay it rather than infer it.

**Tech Stack:** React Native 0.81.5, Expo 54, React Navigation 7.
Tests: `node --test` contract tests plus `jest-expo` render tests.

**Source spec:** `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-native-design.md`
**Read first:** `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-payload-ground-truth.md`. It is
authoritative for every payload and runtime behaviour in this plan. Where this plan and that document
disagree, that document is right.

**Depends on:** the foundation revision (`2026-07-26-veyviz-mobile-v2-foundation-revision.md`, tasks
R0–R8, all of which must be complete), the shell/home plan, **and the alerts plan's Task 1 only**.

This plan is **not** independent of the alerts plan. Task 2 imports `projectAlerts` and `AlertSeverity`
from `apps/mobile/src/redesign-v2/alerts/alertProjection.ts`, which the alerts plan's Task 1 creates.
Starting Task 2 before that file exists produces a module-not-found error that reads like a path typo
and is not one. Tasks 1, 3, 4 have no such dependency and may start as soon as R8 lands.

Both signatures are restated in full under "Interfaces consumed" below, so nothing here requires
opening the alerts plan.

## The two watchlists are different features

This is the single most important rule in this plan, and the design spec calls it out explicitly
(§2.4).

| | People watchlist | Vehicle / plate watchlist |
| --- | --- | --- |
| What it watches | Registered persons, matched by face | Number plates |
| Source on mobile | `getAlerts`, then alerts whose type key is `watchlist_match`, with person name and score in the alert `payload` | `getLnprVisits` / `searchVehicleHistoryByPlate`, with the disposition field on the visit |
| Screen | Watchlist activity | Vehicle activity |

They are never merged into one list, never share a heading, and never share a filter. A person match
and a plate hit answer different questions for the user.

The **person registry** — browsing enrolled people, their faces, per-person history — has no mobile
route and is **not built here**. See spec §9. Watchlist activity is a match feed only.

**How the watchlist key arrives.** Ground truth §1 and spec §2.4: the key is delivered as
`alertTypeKey`, and v1 additionally reads `category`, `type` and `typeKey`. Matching only on
`category` — which is what an earlier draft of this plan did — leaves this screen **permanently
empty**, and an empty security feed reads as "nothing happened". Detection therefore goes through
`readAlertTypeKey`, which hedges all four names. This plan never compares `row.category` directly.

> **Flagged for privacy review — behaviour deliberately unchanged.**
> The people feed shows a named individual, a risk label and a biometric match confidence to any
> operator holding the `watchlist` capability, with no evidence-authorisation gate in front of it —
> unlike LPR evidence, which passes through `mapNativeLnprMedia`'s owner check. That asymmetry is
> intentional in this plan because changing it is a product and legal decision, not an implementation
> one. Raise it with whoever owns biometric data handling before release. **Do not change the
> behaviour as part of executing this plan.**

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
- Every failure branch renders copy. A branch that returns `null` on failure produces a control that
  does nothing when tapped, which on a security audit action is worse than an error message.

## Interfaces consumed

| Symbol | Module |
| --- | --- |
| `getAnalytics(session, siteId, window, signal?)` → `MobileAnalyticsResponse` | `VeyvizApiPorts` |
| `getAlerts(session, siteId?, page?, filters?)` → `CanonicalAlert[]` | `VeyvizApiPorts` |
| `getLnprVisits(session, siteId?, page?, filters?)` → `CanonicalLprVisit[]` | `VeyvizApiPorts` |
| `getVehicleHistory(session, visitId, query?)` → `CanonicalLprVisit[]` | `VeyvizApiPorts` |
| `searchVehicleHistoryByPlate(session, plateText, query?)` → `CanonicalLprVisit[]` | `VeyvizApiPorts` |
| `mapNativeLnprMedia(visit)` → `{ evidence, captures }` | `src/services/mobileLnprPresentation` |
| `NativeMobileLnprTriageRuntime.triage(session, visitId, input)` | `src/services/mobileLnprTriageRuntime` |
| `projectAlerts`, `AlertSummary`, `AlertSeverity` | `redesign-v2/alerts/alertProjection` |
| `resolveLocation`, `resolveCameraName`, `NameMaps` | `redesign-v2/state/nameResolution` (R1) |
| `readString`, `readNumber`, `readRecord`, `readRows` | `redesign-v2/state/records` (R1) |
| `useServices()` → `Services` | `redesign-v2/state/ServicesContext` (R6) |
| `useResource`, `PAGE_LIMIT` | `redesign-v2/state/useResource` (R5) |
| `MobileAnalyticsWindow` = `'24h' \| '7d' \| '30d'` | `src/services/veyvizPorts` |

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
export function resolveLocation(maps: NameMaps, row: unknown): string;   // '' when nothing resolves

// redesign-v2/state/useResource.ts (R5) — the `deps` option was removed; `loader` is the dependency
export const PAGE_LIMIT = 50;   // matches DEFAULT_PAGE_LIMIT in veyvizPorts.ts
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
  typeKey: string | null;          // normalised from category/type/typeKey/alertTypeKey
  title: string;
  severity: AlertSeverity;
  status: AlertStatus;
  cameraId: string | null;
  cameraName: string | null;       // resolved through NameMaps; never an identifier
  location: string;                // resolved through NameMaps; '' when nothing resolves
  occurredAt: string | null;
  isWatchlistMatch: boolean;       // typeKey === 'watchlist_match'
  watchlistPersonName: string | null;
  matchScore: number | null;
};
export function projectAlerts(rows: unknown[], maps: NameMaps): AlertSummary[];

// redesign-v2/state/ServicesContext.tsx (R6) — the fields this plan reads
export function useServices(): {
  api: VeyvizApiPorts;
  session: AuthSession;
  triageRuntime: NativeMobileLnprTriageRuntime;
  access: { granted: CapabilityName[]; canAcknowledge: boolean; canTriage: boolean };
  names: NameMaps;
  onOpenAccount: () => void;
  /* …and the rest of Services, unused here */
};

// redesign-v2/design-system/components — AppShell after R6 Step 3 and R7 Step 1.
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
  | { status: 'local-error'; visitId?: string;
      reason: 'invalid-authority' | 'invalid-input' | 'secure-storage' | 'namespace-full' | 'random-source' };

class NativeMobileLnprTriageRuntime {
  triage(
    session: AuthSession,
    visitId: string,                                 // a VISIT id — see the note below
    input: { decision: TriageDecision; note?: string },
  ): Promise<NativeLnprTriageResult>;
}
```

> **The runtime's second argument is a visit id.** The port names its parameter `hitId` only because
> the route is `/api/mobile/v1/lpr/hits/{id}/triage` (`veyvizPorts.ts:726-728`), but the runtime is
> the intended caller and its contract is a visit id:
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

## File Structure

```
apps/mobile/src/redesign-v2/
  insights/
    analyticsProjection.ts            pure: sections -> presentable cards
    watchlistProjection.ts            pure: watchlist_match alerts -> people matches
    vehicleProjection.ts              pure: LPR visits -> vehicle activity
    triageOptions.ts                  pure: decision list + human labels
    components/
      TrendCard.tsx  WatchlistMatchCard.tsx  VehicleVisitCard.tsx  index.ts
    InsightsHomeScreen.tsx
    WatchlistActivityScreen.tsx
    VehicleActivityScreen.tsx
    VehicleVisitDetailScreen.tsx
    InsightsNavigator.tsx
    useAnalytics.ts
    useVehicleVisits.ts
  navigation/tabs/
    insightsTab.ts                    one line: the tab registration (R6 registry)
```

Nothing outside these paths is created or modified. In particular this plan does **not** touch
`AppTabs.tsx`, `RedesignV2App.tsx` or `package.json` — R0 discovers contract tests by glob and R6
made `AppTabs` a registry, so the four collision points the reviews found are gone.

---

## ⚠ Tab registration — authoritative, overrides anything later in this file

Four incompatible tab-registration designs existed across the plan set. **This is the one that gets
built** (foundation revision R6 Step 2). Any instruction later in this document that says otherwise —
editing `RedesignV2App.tsx`, adding an entry to a `screens` map, or creating a `insightsTab.ts`
re-export — is **void**.

R6 Step 2 creates five placeholder entry files. `AppTabs.tsx` statically imports all five and is
never edited again. To mount this tab, **replace the body of one file you alone own**:

```tsx
// apps/mobile/src/redesign-v2/navigation/tabs/InsightsTab.tsx
export { default } from '../../insights/InsightsNavigator';
```

Requirements:

- `InsightsNavigator` must be a **default export** and take **no props** — it reads `useServices()`.
- The file is `.tsx`, capitalised exactly `InsightsTab.tsx`. On Windows a `insightsTab.ts` resolves
  differently from `InsightsTab.tsx` and is silently ignored by Metro: no error, no tab, green tests.
- Add `Modify: apps/mobile/src/redesign-v2/navigation/tabs/InsightsTab.tsx` to that task's Files block.
- **Do not edit `AppTabs.tsx` or `RedesignV2App.tsx`.** They are written once, in R6, and are
  off-limits to every feature plan. Three plans previously edited `RedesignV2App.tsx` while asserting
  in the same paragraph that they did not — that is the exact five-way collision R6 exists to remove.

Why this matters more than it looks: navigator render tests mount navigators directly and never go
through `AppTabs`, so a tab that was never wired still passes every test in this plan. The failure is
silent — the app ships with a placeholder where this tab should be.

---

## Task 1: Analytics projection

**Files:**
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

// Analytics is measured per site. `getAnalytics` calls requireIdentifier(siteId), which throws
// on an empty string (veyvizPorts.ts:1173-1177), so there is no all-sites analytics call to make.
// This is the copy that says so, instead of an empty dashboard blaming the data.
export function analyticsScopeNotice(
  siteId: string | null | undefined,
): { title: string; body: string } | null;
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
      points: [], buckets: [], cameras: [],
    },
    alerts: {
      status: 'available',
      metrics: [{ key: 'total', value: 3 }],
      points: [], buckets: [{ key: 'critical', value: 2, category: 'severity' }], cameras: [],
    },
    cameras: {
      status: 'available',
      metrics: [], points: [], buckets: [],
      cameras: [{ id: 'camera-1', name: 'Gate', status: 'online' }],
    },
    occupancy: {
      status: 'partial',
      reason: 'owner_unavailable',
      metrics: [{ key: 'currentOccupancy', value: 8 }],
      points: [], buckets: [], cameras: [],
    },
    lpr: {
      status: 'unavailable',
      reason: 'disabled',
      metrics: [], points: [], buckets: [], cameras: [],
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
    status: 'unavailable', reason: 'upstream_service_timeout',
    metrics: [], points: [], buckets: [], cameras: [],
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
    metrics: [{ key: 'cameras_online', value: 18 }, { key: 'peakVehicleCount', value: 4 }],
    points: [], buckets: [], cameras: [],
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
  assert.equal(m.formatMetricValue(undefined), '—');
  assert.equal(m.formatMetricValue(null), '—');
  assert.equal(m.formatMetricValue(Number.NaN), '—');
});

test('points are summed per bucket so a chart has one total per key', () => {
  const section = m.projectSection('alerts', {
    status: 'available',
    metrics: [], buckets: [], cameras: [],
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
    metrics: [], points: [], buckets: [],
    cameras: [
      { id: 'c1', status: 'online' },
      { id: 'c2', status: 'offline' },
      { id: 'c3', status: 'degraded' },
    ],
  });
  assert.deepEqual(
    section.metrics.map((metric) => [metric.label, metric.value]),
    [['Cameras online', '1'], ['Cameras offline', '1'], ['Cameras with a problem', '1']],
  );
});

test('a missing response yields nothing rather than an empty dashboard', () => {
  assert.deepEqual(m.projectAnalytics(null), []);
});

test('the all-sites scope asks for a site instead of reporting no activity', () => {
  const notice = m.analyticsScopeNotice(undefined);
  assert.ok(notice);
  assert.equal(notice.title, 'Choose a site to see insights');
  // The copy must name the control the user has to use, or it is a dead end.
  assert.match(notice.body, /site selector/i);
  assert.equal(m.analyticsScopeNotice(null).title, notice.title);
  // An empty string is not a site either; getAnalytics would throw on it.
  assert.equal(m.analyticsScopeNotice('').title, notice.title);
});

test('a chosen site produces no notice, so the dashboard renders', () => {
  assert.equal(m.analyticsScopeNotice('site-1'), null);
});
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
  return '—';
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

// Analytics is per-site by contract: getAnalytics passes siteId through
// requireIdentifier (veyvizPorts.ts:586, :1173-1177), which throws on an empty
// value. So on the default all-sites scope there is no request to make — and
// "Nothing to summarise yet" would blame the data for a question never asked.
export function analyticsScopeNotice(
  siteId: string | null | undefined,
): { title: string; body: string } | null {
  if (siteId && siteId.trim()) return null;
  return {
    title: 'Choose a site to see insights',
    body: 'Insights are measured one site at a time. Pick a site from the site selector at the top of this screen.',
  };
}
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
- Create: `apps/mobile/src/redesign-v2/insights/watchlistProjection.ts`
- Test: `apps/mobile/src/redesign-v2/insights/watchlistProjection.contract.test.mjs`

**Depends on the alerts plan's Task 1.** `../alerts/alertProjection` must exist before this task runs.

**Interfaces:**
- Consumes, from `../alerts/alertProjection` (created by the alerts plan, Task 1):

```ts
export type AlertSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info' | 'unknown';

export type AlertSummary = {
  id: string;
  typeKey: string | null;          // normalised from category/type/typeKey/alertTypeKey
  title: string;
  severity: AlertSeverity;
  status: 'open' | 'acknowledged' | 'resolved' | 'closed' | 'unknown';
  cameraId: string | null;
  cameraName: string | null;
  location: string;
  occurredAt: string | null;
  isWatchlistMatch: boolean;       // typeKey === 'watchlist_match'
  watchlistPersonName: string | null;
  matchScore: number | null;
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
  matchPercent: number | null;
  thresholdPercent: number | null;
  cameraName: string | null;
  location: string;
  occurredAt: string | null;
};

export function projectWatchlistMatches(alertRows: unknown[], maps: NameMaps): WatchlistMatch[];
```

**Two things this task gets right that the earlier draft got wrong.**

1. **Detection is by type key, not `category`.** Spec §2.4: a match "emits an alert with
   `alertTypeKey: 'watchlist_match'`". `projectAlerts` sets `isWatchlistMatch` from
   `readAlertTypeKey`, which hedges `category`, `type`, `typeKey` **and** `alertTypeKey`. Comparing
   `row.category` directly — as the earlier draft did — leaves this screen permanently empty on any
   tenant that sends the key as `alertTypeKey`, which is the documented shape.

2. **The score is read only from `payload`.** Spec §2.4 puts `watchlistPersonName`, `similarity` and
   `similarityThreshold` inside the alert's `payload`. The earlier draft read
   `readRecord(row, 'payload') ?? row`, so an unrelated top-level `similarity` on any alert row would
   be rendered as a biometric confidence against a named person — the highest-stakes number in the
   app. This module reads the payload record or reports the match unscored. It does not use
   `AlertSummary.watchlistPersonName` or `AlertSummary.matchScore`, which retain that fallback.

**No server-side type filter is sent.** `MobileAlertFilters` offers `category` and `type`
(`veyvizPorts.ts:136-143`) and has no `alertTypeKey` field. Narrowing the request on a field that may
not carry the key returns an empty page, and an empty security feed is indistinguishable from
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

// Base row shape from veyvizPorts.contract.test.mjs:300-305; the watchlist fields
// and their placement inside `payload` are from design spec §2.4.
const match = {
  id: 'alert-1',
  alertTypeKey: 'watchlist_match',
  severity: 'high',
  occurredAt: '2026-07-26T11:00:00.000Z',
  cameraId: 'camera-1',
  siteId: 'site-1',
  zoneId: 'zone-1',
  payload: { watchlistPersonName: 'Ravi Menon', similarity: 0.91, similarityThreshold: 0.8 },
};

test('a match is detected from alertTypeKey, which is how spec §2.4 delivers the key', () => {
  assert.equal(m.projectWatchlistMatches([match], maps).length, 1);
});

test('the other three key names are detected too, so no tenant sees an empty feed', () => {
  for (const key of ['category', 'type', 'typeKey']) {
    const row = { id: 'alert-1', [key]: 'watchlist_match', payload: match.payload };
    assert.equal(m.projectWatchlistMatches([row], maps).length, 1, key);
  }
});

test('a person match carries who, how close, and where', () => {
  const [row] = m.projectWatchlistMatches([match], maps);
  assert.equal(row.personName, 'Ravi Menon');
  assert.equal(row.matchPercent, 91);
  assert.equal(row.thresholdPercent, 80);
  assert.equal(row.cameraName, 'Main Gate');
  assert.equal(row.location, 'Warehouse · Loading Bay');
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
      { id: 'a2', alertTypeKey: 'lpr_hit', payload: { plateText: 'KL07AB1234' } },
      { id: 'a3', alertTypeKey: 'perimeter_breach' },
    ],
    maps,
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].alertId, 'alert-1');
});

test('risk is worded, not shown as a severity code', () => {
  const risk = (severity) =>
    m.projectWatchlistMatches([{ ...match, severity }], maps)[0].riskLabel;
  assert.equal(risk('critical'), 'High risk');
  assert.equal(risk('high'), 'High risk');
  assert.equal(risk('medium'), 'Medium risk');
  assert.equal(risk('low'), 'Low risk');
  assert.equal(risk(undefined), 'Risk unknown');
  assert.equal(risk('sev-3'), 'Risk unknown');
});

test('an unnamed person is still shown, described rather than identified', () => {
  const [row] = m.projectWatchlistMatches([{ ...match, payload: { similarity: 0.84 } }], maps);
  assert.equal(row.personName, 'Unnamed person');
  assert.equal(row.matchPercent, 84);
});

test('a missing score stays unknown rather than becoming zero', () => {
  const [row] = m.projectWatchlistMatches(
    [{ ...match, payload: { watchlistPersonName: 'Ravi Menon' } }],
    maps,
  );
  assert.equal(row.matchPercent, null);
  assert.equal(row.thresholdPercent, null);
});

test('a top-level similarity is NOT a face-match confidence and is never shown as one', () => {
  // Guards the exact defect this reader exists to prevent: reading the row itself
  // when `payload` is absent would print an unrelated number as a biometric score
  // against a named person.
  const [row] = m.projectWatchlistMatches(
    [{ id: 'alert-1', alertTypeKey: 'watchlist_match', similarity: 0.99, similarityThreshold: 0.5,
       watchlistPersonName: 'Somebody Else' }],
    maps,
  );
  assert.equal(row.matchPercent, null);
  assert.equal(row.thresholdPercent, null);
  assert.equal(row.personName, 'Unnamed person');
});

test('a match with no readable identifier is not listed, because it cannot be opened', () => {
  assert.deepEqual(m.projectWatchlistMatches([{ alertTypeKey: 'watchlist_match' }], maps), []);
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
import { readNumber, readRecord, readString } from '../state/records';

export type WatchlistMatch = {
  alertId: string;
  personName: string;
  riskLabel: 'High risk' | 'Medium risk' | 'Low risk' | 'Risk unknown';
  matchPercent: number | null;
  thresholdPercent: number | null;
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

function toPercent(score: number | null): number | null {
  return score === null ? null : Math.round(score * 100);
}

type MatchDetail = { personName: string | null; score: number | null; threshold: number | null };

// Spec §2.4: a watchlist alert carries watchlistPersonName, similarity and
// similarityThreshold INSIDE its payload. Reading the row itself when `payload` is
// absent — which is what `readRecord(row, 'payload') ?? row` does, and what
// AlertSummary.matchScore still does — would let an unrelated top-level
// `similarity` be rendered as a biometric confidence against a named person. An
// unscored match is reported as unscored; it is never given a number from
// somewhere else. Collected in one pass so the rows are not re-scanned per match.
function matchDetailsById(rows: unknown[]): Map<string, MatchDetail> {
  const details = new Map<string, MatchDetail>();
  for (const row of rows) {
    const id = readString(row, 'id', 'alertId');
    if (!id) continue;
    const payload = readRecord(row, 'payload');
    details.set(id, {
      personName: readString(payload, 'watchlistPersonName'),
      score: readNumber(payload, 'similarity'),
      threshold: readNumber(payload, 'similarityThreshold'),
    });
  }
  return details;
}

// `maps` comes from services.names (R6). Alerts carry siteId/zoneId/cameraId, not
// names, and projectAlerts resolves them — omitting any level it cannot name.
export function projectWatchlistMatches(alertRows: unknown[], maps: NameMaps): WatchlistMatch[] {
  const details = matchDetailsById(alertRows);
  return projectAlerts(alertRows, maps)
    .filter((alert) => alert.isWatchlistMatch)
    .map((alert) => {
      const detail = details.get(alert.id);
      return {
        alertId: alert.id,
        // A match with no name is still real and still worth surfacing.
        personName: detail?.personName ?? 'Unnamed person',
        riskLabel: RISK_LABELS[alert.severity],
        matchPercent: toPercent(detail?.score ?? null),
        thresholdPercent: toPercent(detail?.threshold ?? null),
        cameraName: alert.cameraName,
        location: alert.location,
        occurredAt: alert.occurredAt,
      };
    });
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/insights/watchlistProjection.contract.test.mjs`
  Expected: PASS — ten tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/insights/
git commit -m "feat(mobile): project people-watchlist matches separately from vehicle activity"
```

---

## Task 3: Vehicle activity projection

**Files:**
- Create: `apps/mobile/src/redesign-v2/insights/vehicleProjection.ts`
- Test: `apps/mobile/src/redesign-v2/insights/vehicleProjection.contract.test.mjs`

**Interfaces:**
- Consumes: `mapNativeLnprMedia` from `../../services/mobileLnprPresentation`; `NameMaps`,
  `resolveCameraName`, `resolveLocation` from `../state/nameResolution` (R1).
- Produces:

```ts
export type VehicleEvidenceState = 'available' | 'restricted' | 'processing' | 'missing';
export type VehicleDisposition = 'restricted' | 'watchlist' | 'logged';

export type VehicleVisit = {
  id: string;                    // also the id triage is recorded against
  plateText: string | null;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  occurredAt: string | null;
  direction: string | null;      // 'Arriving' | 'Leaving' | null — never a raw token
  vehicleLabel: string | null;
  disposition: VehicleDisposition;
  cameraName: string | null;     // resolved; never an identifier
  location: string;              // resolved; '' when nothing resolves
  evidenceState: VehicleEvidenceState;
  evidenceMessage: string;
};

export function projectVehicleVisits(rows: unknown[], maps: NameMaps): VehicleVisit[];
export function vehicleEvidenceCopy(state: VehicleEvidenceState): string;
export function dispositionLabel(disposition: VehicleDisposition): string | null;
```

**Field names come from v1's production readers, not from the type.** `CanonicalLprVisit` is
`CanonicalRecord & { id, cameraId?, plateText?, occurredAt?, relationRefs?, entrySnapshot?,
exitSnapshot? }` (`canonicalModels.ts:97-111`) — an open record that says almost nothing. The hedges
below are exactly `mapLnprVisit` and `lnprDisposition` at `NativeApp.tsx:4962-4995`, which render
this data against real tenants today, and match ground truth §1:

| Value | Fields, in order |
| --- | --- |
| Plate | `plateText`, `plate`, `licensePlate` |
| First seen | `firstSeenAt`, `entryAt`, `startedAt`, `createdAt` |
| Last seen | `lastSeenAt`, `exitAt`, `endedAt`, `updatedAt` |
| Occurred | `occurredAt`, `firstSeenAt` |
| Disposition | `policyStatus`, `watchlistStatus`, `status`, `decision`, `severity`, plus booleans `restrictEntry` and `alertOnDetection` |
| Direction | `direction` |
| Vehicle | `vehicleLabel`, `vehicleType` |
| Location | `cameraId`, `siteId`, `zoneId` — **identifiers**, resolved through `NameMaps` |

The earlier draft read `ts`, `camera`, `siteName`, `zoneName`, `site`, `zone` and
`isWatchlisted`. None of those is in §1 or in v1's reader.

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

// veyvizPorts.contract.test.mjs:347-352 — this is the whole row the list endpoint returns.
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
  assert.equal(visit.vehicleLabel, null);
  assert.equal(visit.disposition, 'logged');
  assert.equal(visit.evidenceState, 'missing');
});

test('a visit without an identifier is dropped, because it could not be opened', () => {
  assert.deepEqual(m.projectVehicleVisits([{ plateText: 'KA01AB1234' }], maps), []);
});

test('a plate masked by the API is shown exactly as masked, not treated as unread', () => {
  // veyvizPorts.contract.test.mjs:328 — the search endpoint returns '****1234'.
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
  assert.equal(named.location, 'Warehouse · Loading Bay');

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
  // NativeApp.tsx:4986-4987 — restriction wins over the watchlist flag.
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

test('a disposition is worded, and an ordinary visit gets no badge at all', () => {
  assert.equal(m.dispositionLabel('watchlist'), 'On the vehicle watchlist');
  assert.match(m.dispositionLabel('restricted'), /entry/i);
  assert.equal(m.dispositionLabel('logged'), null);
  for (const state of ['watchlist', 'restricted']) {
    assert.equal(m.dispositionLabel(state).includes('_'), false, state);
  }
});

test('a vehicle description reads both fields v1 reads and is omitted when neither arrives', () => {
  for (const key of ['vehicleLabel', 'vehicleType']) {
    const [visit] = m.projectVehicleVisits([{ id: 'v', [key]: 'White van' }], maps);
    assert.equal(visit.vehicleLabel, 'White van', key);
  }
  assert.equal(m.projectVehicleVisits([{ id: 'v' }], maps)[0].vehicleLabel, null);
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
  const state = (relationRefs) =>
    m.projectVehicleVisits([{ id: 'v', relationRefs }], maps)[0].evidenceState;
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
import { readBoolean, readString } from '../state/records';

export type VehicleEvidenceState = 'available' | 'restricted' | 'processing' | 'missing';
export type VehicleDisposition = 'restricted' | 'watchlist' | 'logged';

export type VehicleVisit = {
  id: string;
  plateText: string | null;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  occurredAt: string | null;
  direction: string | null;
  vehicleLabel: string | null;
  disposition: VehicleDisposition;
  cameraName: string | null;
  location: string;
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
// which today has the same four members — but a cast would silently pass a fifth
// through to a switch that has no case for it.
function asEvidenceState(value: unknown): VehicleEvidenceState {
  return value === 'available' || value === 'restricted' || value === 'processing'
    ? value
    : 'missing';
}

// v1's lnprDisposition, NativeApp.tsx:4983-4995. Restriction is checked first:
// a vehicle that is both restricted and watchlisted is a refusal, not a sighting.
function readDisposition(row: unknown): VehicleDisposition {
  const policy = readString(row, 'policyStatus', 'status', 'decision', 'severity') ?? '';
  const watchlist = readString(row, 'watchlistStatus') ?? '';
  if (readBoolean(row, 'restrictEntry') === true || /restrict|deny|blocked|critical/i.test(policy)) {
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

// `direction` is a real field (ground truth §1) but its vocabulary is not pinned
// anywhere in this repo. Recognised values are worded; anything else is omitted,
// because rendering `lane_3_ne` as a label is exactly what spec §12 forbids.
function readDirection(row: unknown): string | null {
  const raw = readString(row, 'direction')?.toLowerCase() ?? '';
  if (/\b(in|inbound|entry|enter|entering|arriving|arrival)\b/.test(raw)) return 'Arriving';
  if (/\b(out|outbound|exit|exiting|leaving|departure|departing)\b/.test(raw)) return 'Leaving';
  return null;
}

// `maps` comes from services.names (R6). Rows carry cameraId/siteId/zoneId, never
// names (ground truth §2), and any level that will not resolve is omitted.
export function projectVehicleVisits(rows: unknown[], maps: NameMaps): VehicleVisit[] {
  const visits: VehicleVisit[] = [];
  for (const row of rows) {
    const id = readString(row, 'id', 'visitId');
    if (!id) continue;

    // The row is known to be a record by this point; the cast narrows it for the
    // existing helper's signature. Its *result* is validated rather than cast.
    const { evidence } = mapNativeLnprMedia(row as CanonicalLprVisit);
    const evidenceState = asEvidenceState(evidence.state);

    visits.push({
      // Also the id triage is recorded against — the runtime takes a visit id.
      id,
      // An unread plate is unknown, not blank. NativeApp.tsx:4970.
      plateText: readString(row, 'plateText', 'plate', 'licensePlate'),
      firstSeenAt: readString(row, 'firstSeenAt', 'entryAt', 'startedAt', 'createdAt'),
      lastSeenAt: readString(row, 'lastSeenAt', 'exitAt', 'endedAt', 'updatedAt'),
      occurredAt: readString(row, 'occurredAt', 'firstSeenAt'),
      direction: readDirection(row),
      vehicleLabel: readString(row, 'vehicleLabel', 'vehicleType'),
      disposition: readDisposition(row),
      cameraName: readString(row, 'cameraName') ?? resolveCameraName(maps, readString(row, 'cameraId')),
      location: resolveLocation(maps, row),
      evidenceState,
      evidenceMessage: vehicleEvidenceCopy(evidenceState),
    });
  }
  return visits;
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/insights/vehicleProjection.contract.test.mjs`
  Expected: PASS — seventeen tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/insights/
git commit -m "feat(mobile): project vehicle visits from the fields the API returns"
```

---

## Task 4: Triage options

**Files:**
- Create: `apps/mobile/src/redesign-v2/insights/triageOptions.ts`
- Test: `apps/mobile/src/redesign-v2/insights/triageOptions.contract.test.mjs`

**Interfaces:**
- Produces:

```ts
export type TriageDecision =
  | 'denied_entry' | 'authorized_once' | 'authorized_by_manager'
  | 'false_read' | 'escalated' | 'resolved';

export const TRIAGE_OPTIONS: ReadonlyArray<{ decision: TriageDecision; label: string }>;
export function triageConfirmation(decision: TriageDecision): string;

// Mirrors NativeLnprTriageResult['status'] (mobileLnprTriageRuntime.ts:6-9), declared
// here rather than imported so this module stays a pure, contract-testable .ts file.
export type TriageOutcome =
  | 'recorded' | 'unauthorized' | 'forbidden' | 'retryable-error' | 'rejected' | 'local-error';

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
  assert.deepEqual(
    m.TRIAGE_OPTIONS.map((option) => option.decision).sort(),
    [
      'authorized_by_manager', 'authorized_once', 'denied_entry',
      'escalated', 'false_read', 'resolved',
    ],
  );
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
  'recorded', 'unauthorized', 'forbidden', 'retryable-error', 'rejected', 'local-error',
];

test('every outcome the runtime can return produces user-visible copy', () => {
  // mobileLnprTriageRuntime.ts:6-9 — these six are the whole union.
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
  // be fixed by the user at all. Ground truth §4.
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
  | 'denied_entry' | 'authorized_once' | 'authorized_by_manager'
  | 'false_read' | 'escalated' | 'resolved';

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
  | 'recorded' | 'unauthorized' | 'forbidden' | 'retryable-error' | 'rejected' | 'local-error';

const OUTCOME_COPY: Record<Exclude<TriageOutcome, 'recorded'>, string> = {
  // 401. An authentication problem, not a permission one: the user can fix this.
  unauthorized: 'Your session has expired. Sign in again, then record this decision.',
  // 403. The user cannot fix this, so it is not offered as a retry.
  forbidden: 'You do not have permission to record a decision on this vehicle.',
  // The server declined the decision — already triaged, or the hit has moved on.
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
- Create: `apps/mobile/src/redesign-v2/insights/components/TrendCard.tsx`
- Create: `apps/mobile/src/redesign-v2/insights/components/WatchlistMatchCard.tsx`
- Create: `apps/mobile/src/redesign-v2/insights/components/VehicleVisitCard.tsx`
- Create: `apps/mobile/src/redesign-v2/insights/components/index.ts`
- Test: `apps/mobile/tests/render/v2/insights-cards.render.test.tsx`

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
  TrendCard, VehicleVisitCard, WatchlistMatchCard,
} from '../../../src/redesign-v2/insights/components';

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

const match = {
  alertId: 'alert-1', personName: 'Ravi Menon', riskLabel: 'High risk' as const,
  matchPercent: 91, thresholdPercent: 80, cameraName: 'Main Gate',
  location: 'Warehouse · Loading Bay', occurredAt: null,
};

const visit = {
  id: 'visit-1',
  plateText: 'KA01AB1234',
  firstSeenAt: '2026-07-26T11:00:00.000Z',
  lastSeenAt: '2026-07-26T11:04:00.000Z',
  occurredAt: '2026-07-26T11:00:00.000Z',
  direction: 'Arriving' as const,
  vehicleLabel: 'White van',
  disposition: 'logged' as const,
  cameraName: 'Main Gate',
  location: 'Warehouse · Loading Bay',
  evidenceState: 'available' as const,
  evidenceMessage: 'Picture available',
};

describe('v2 insights cards', () => {
  it('shows a section as a summary, not a table', () => {
    const view = wrap(
      <TrendCard
        section={{
          name: 'cameras', title: 'Camera availability', visible: true, partial: false,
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
          name: 'alerts', title: 'Alerts over time', visible: true, partial: true,
          metrics: [], points: [],
        }}
      />,
    );
    expect(view.getByText('Some information is missing')).toBeTruthy();
  });

  it('shows who was matched, how closely, and against what threshold', () => {
    const view = wrap(<WatchlistMatchCard match={match} onPress={jest.fn()} />);
    expect(view.getByText('Ravi Menon')).toBeTruthy();
    expect(view.getByText('High risk')).toBeTruthy();
    expect(view.getByText('91% match · needs 80%')).toBeTruthy();
  });

  it('omits the score line when the score is unknown', () => {
    const view = wrap(
      <WatchlistMatchCard
        match={{ ...match, matchPercent: null, thresholdPercent: null }}
        onPress={jest.fn()}
      />,
    );
    expect(view.queryByText(/% match/)).toBeNull();
  });

  it('shows a plate in a monospace treatment and its evidence state', () => {
    const view = wrap(<VehicleVisitCard visit={visit} onPress={jest.fn()} />);
    expect(view.getByText('KA01AB1234')).toBeTruthy();
    expect(view.getByText('Picture available')).toBeTruthy();
  });

  it('says a plate was not read rather than showing a blank', () => {
    const view = wrap(
      <VehicleVisitCard visit={{ ...visit, plateText: null }} onPress={jest.fn()} />,
    );
    expect(view.getByText('Plate not read')).toBeTruthy();
  });

  it('says what the vehicle was and which way it went', () => {
    const view = wrap(<VehicleVisitCard visit={visit} onPress={jest.fn()} />);
    expect(view.getByText('White van · Arriving')).toBeTruthy();
  });

  it('omits the vehicle line entirely when neither fact arrived', () => {
    const view = wrap(
      <VehicleVisitCard
        visit={{ ...visit, vehicleLabel: null, direction: null }}
        onPress={jest.fn()}
      />,
    );
    expect(view.queryByText(/White van|Arriving/)).toBeNull();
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
    <View style={{
      gap: theme.spacing.xs,
      padding: theme.spacing.md,
      borderRadius: theme.radius.lg,
      borderWidth: 1,
      borderColor: theme.color.border,
      backgroundColor: theme.color.surface,
    }}>
      <SectionHeader title={section.title} />

      {section.partial ? (
        <Text style={{ color: theme.color.warning, fontSize: theme.fontSize.caption }}>
          Some information is missing
        </Text>
      ) : null}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.md }}>
        {section.metrics.map((metric) => (
          <View key={metric.key}>
            <Text style={{
              color: theme.color.text,
              fontSize: theme.fontSize.title,
              fontWeight: theme.fontWeight.heavy,
              fontVariant: ['tabular-nums'],
            }}>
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
        <View style={{
          flexDirection: 'row',
          alignItems: 'flex-end',
          gap: 2,
          height: 48,
        }}>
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
  match, onPress,
}: {
  match: WatchlistMatch;
  onPress: (match: WatchlistMatch) => void;
}) {
  const theme = useTheme();
  const where = [match.cameraName, match.location].filter(Boolean).join(' · ');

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
      <Text style={{
        color: theme.color.text,
        fontSize: theme.fontSize.section,
        fontWeight: theme.fontWeight.bold,
      }}>
        {match.personName}
      </Text>

      <StatusPill
        icon="person-search"
        label={match.riskLabel}
        tone={match.riskLabel === 'High risk' ? 'danger' : 'intel'}
      />

      {/* Only shown when a real score exists; a threshold without a score says nothing. */}
      {match.matchPercent !== null && match.thresholdPercent !== null ? (
        <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>
          {`${match.matchPercent}% match · needs ${match.thresholdPercent}%`}
        </Text>
      ) : null}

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
  visit, onPress,
}: {
  visit: VehicleVisit;
  onPress: (visit: VehicleVisit) => void;
}) {
  const theme = useTheme();
  // Every part is already a resolved human name or null, so filtering nulls here
  // can never leave an identifier on screen.
  const where = [visit.cameraName, visit.location].filter(Boolean).join(' · ');
  const what = [visit.vehicleLabel, visit.direction].filter(Boolean).join(' · ');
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
      <Text style={{
        color: theme.color.text,
        fontSize: theme.fontSize.section,
        fontWeight: theme.fontWeight.bold,
        // Plates read as identifiers, so they get the monospace treatment.
        fontVariant: ['tabular-nums'],
        letterSpacing: 1,
      }}>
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

      {what ? (
        <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>{what}</Text>
      ) : null}

      {where ? (
        <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>{where}</Text>
      ) : null}

      <Text style={{ color: theme.color.text3, fontSize: theme.fontSize.caption }}>
        {visit.evidenceMessage}
      </Text>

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
  Expected: PASS — twelve tests.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/redesign-v2/insights/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 insights trend, watchlist and vehicle cards"
```

---

## Task 6: Insights home screen

**Files:**
- Create: `apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx`
- Test: `apps/mobile/tests/render/v2/insights-home.render.test.tsx`

**Interfaces:**
- Produces:

```ts
export function InsightsHomeScreen(props: {
  state: ResourceState<PresentableSection[]>;
  window: MobileAnalyticsWindow;
  siteId: string | undefined;      // drives the "choose a site" state
  onChangeWindow: (next: MobileAnalyticsWindow) => void;
  onOpenWatchlist: () => void;
  onOpenVehicles: () => void;
  onRetry: () => void;
}): JSX.Element;
```

No `sites` prop and no `onOpenAccount` prop: `AppShell` reads both from `useServices()` (R6 Step 3).
No `onBack` either — this is a tab root, not a pushed screen.

**The empty-dashboard defect.** `useAnalytics` cannot call `getAnalytics` without a site, so on the
default `all-sites` scope it returns no sections. The earlier draft let that fall through to
`ResourceBoundary`'s empty state, so the first thing a new user saw on this tab was "Nothing to
summarise yet" — the app blaming the data for a question it never asked, with no hint of what to do.
When there is no site, this screen renders `analyticsScopeNotice` instead, which names the control
the user has to touch.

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
    name: 'overview' as const, title: 'Current overview', visible: true, partial: false,
    metrics: [{ key: 'totalVisitors', label: 'Visitors counted', value: '14' }], points: [],
  },
  {
    name: 'cameras' as const, title: 'Camera availability', visible: true, partial: false,
    metrics: [{ key: 'cameras_online', label: 'Cameras online', value: '1' }], points: [],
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
  AppShell, EmptyState, ResourceBoundary, SecondaryButton,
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
  state, window, siteId, onChangeWindow, onOpenWatchlist, onOpenVehicles, onRetry,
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
  const scopeNotice = analyticsScopeNotice(siteId);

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
                <Text style={{
                  color: active ? theme.color.primary : theme.color.text2,
                  fontSize: theme.fontSize.label,
                }}>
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
        {lnprEnabled ? (
          <SecondaryButton label="Vehicle activity" onPress={onOpenVehicles} />
        ) : null}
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
- Create: `apps/mobile/src/redesign-v2/insights/WatchlistActivityScreen.tsx`
- Create: `apps/mobile/src/redesign-v2/insights/VehicleActivityScreen.tsx`
- Test: `apps/mobile/tests/render/v2/insights-activity.render.test.tsx`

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
  alertId: 'alert-1', personName: 'Ravi Menon', riskLabel: 'High risk' as const,
  matchPercent: 91, thresholdPercent: 80, cameraName: 'Main Gate',
  location: 'Warehouse · Loading Bay', occurredAt: null,
};

const visit = {
  id: 'visit-1', plateText: 'KA01AB1234',
  firstSeenAt: null, lastSeenAt: null, occurredAt: null,
  direction: null, vehicleLabel: null, disposition: 'watchlist' as const,
  cameraName: 'Main Gate', location: 'Warehouse · Loading Bay',
  evidenceState: 'available' as const, evidenceMessage: 'Picture available',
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
  state, onOpenMatch, onBack, onRetry,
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

import {
  AppShell, ResourceBoundary, SectionHeader, TextField,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import type { ResourceState } from '../state/resourceState';
import { VehicleVisitCard } from './components';
import type { VehicleVisit } from './vehicleProjection';

// Vehicles and plates only. People matches live on the watchlist activity screen.

// searchVehicleHistoryByPlate throws — synchronously, before any request — for a
// value over 32 characters (requirePlateSearch, veyvizPorts.ts:1141-1147). Capping
// at the input is the only place that cannot be bypassed by a paste.
const PLATE_SEARCH_MAX = 32;

export function VehicleActivityScreen({
  state, search, onChangeSearch, onOpenVisit, onBack, onRetry,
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
- Create: `apps/mobile/src/redesign-v2/insights/VehicleVisitDetailScreen.tsx`
- Test: `apps/mobile/tests/render/v2/vehicle-visit-detail.render.test.tsx`

**Interfaces:**
- Produces:

```ts
export function VehicleVisitDetailScreen(props: {
  visit: VehicleVisit;
  history: ResourceState<VehicleVisit[]>;
  canTriage: boolean;                                       // services.access.canTriage
  triageBusy: boolean;
  triageResult: { message: string; recorded: boolean } | null;
  onTriage: (decision: TriageDecision) => void;
  onBack: () => void;
  onRetry: () => void;
}): JSX.Element;
```

### Why triage did not work at all, and what replaces it

The earlier draft called:

```ts
const result = await api.triageLnprHit(session, visit.id, { decision });
onTriaged(result.ok ? triageConfirmation(decision) : null);
```

Two defects, and together they meant **the operator tapped a decision and nothing happened, ever**:

1. **`idempotencyKey` was omitted.** `requireIdempotencyKey` **throws** for anything shorter than 16
   characters, `undefined` included (`veyvizPorts.ts:734`, `:1149-1155`). It throws *synchronously,
   inside the port*, before any network call — so the `await` rejects, `onTriaged` never runs, and
   there is no `result.ok === false` to observe.
2. **The failure branch rendered `null`.** Even if the call had returned an error, the screen would
   have shown nothing. A silent no-op on an audited security decision is worse than an error: the
   operator believes the record was made.

The fix is to stop calling the port directly and use the runtime the repo already ships:

```ts
services.triageRuntime.triage(session, visit.id, { decision })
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

const visit = {
  id: 'visit-1', plateText: 'KA01AB1234',
  firstSeenAt: '2026-07-26T11:00:00.000Z', lastSeenAt: '2026-07-26T11:04:00.000Z',
  occurredAt: '2026-07-26T11:00:00.000Z',
  direction: 'Arriving' as const, vehicleLabel: 'White van',
  disposition: 'watchlist' as const,
  cameraName: 'Main Gate', location: 'Warehouse',
  evidenceState: 'available' as const, evidenceMessage: 'Picture available',
};

const props = {
  visit,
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
    expect(view.getByText('Main Gate · Warehouse')).toBeTruthy();
  });

  it('shows what the vehicle was and which way it went', () => {
    const view = wrap(<VehicleVisitDetailScreen {...props} />);
    expect(view.getByText('White van · Arriving')).toBeTruthy();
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
    const view = wrap(
      <VehicleVisitDetailScreen {...props} onTriage={onTriage} triageBusy />,
    );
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
  AppShell, FreshnessLabel, ResourceBoundary, SecondaryButton, SectionHeader, StatusPill,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import type { ResourceState } from '../state/resourceState';
import { VehicleVisitCard } from './components';
import { TRIAGE_OPTIONS, type TriageDecision } from './triageOptions';
import { dispositionLabel, type VehicleVisit } from './vehicleProjection';

export function VehicleVisitDetailScreen({
  visit, history, canTriage, triageBusy, triageResult, onTriage, onBack, onRetry,
}: {
  visit: VehicleVisit;
  history: ResourceState<VehicleVisit[]>;
  canTriage: boolean;
  triageBusy: boolean;
  triageResult: { message: string; recorded: boolean } | null;
  onTriage: (decision: TriageDecision) => void;
  onBack: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();

  const where = [visit.cameraName, visit.location].filter(Boolean).join(' · ');
  const what = [visit.vehicleLabel, visit.direction].filter(Boolean).join(' · ');
  const badge = dispositionLabel(visit.disposition);

  return (
    <AppShell title="Vehicle visit" onBack={onBack}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        <Text style={{
          color: theme.color.text,
          fontSize: theme.fontSize.display,
          fontWeight: theme.fontWeight.heavy,
          letterSpacing: 2,
        }}>
          {visit.plateText ?? 'Plate not read'}
        </Text>

        {where ? (
          <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>{where}</Text>
        ) : null}
        {what ? (
          <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>{what}</Text>
        ) : null}
        <FreshnessLabel observedAt={visit.occurredAt} />

        {badge ? (
          <StatusPill
            icon="directions-car"
            label={badge}
            tone={visit.disposition === 'restricted' ? 'danger' : 'warning'}
          />
        ) : null}

        <Text style={{ color: theme.color.text3, fontSize: theme.fontSize.label }}>
          {visit.evidenceMessage}
        </Text>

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
          <Text style={{
            color: triageResult.recorded ? theme.color.healthy : theme.color.warning,
            fontSize: theme.fontSize.label,
          }}>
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
  Expected: PASS — ten tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/insights/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 vehicle visit detail with plain-language triage"
```

---

## Task 9: Insights navigator and wiring

**Files:**
- Create: `apps/mobile/src/redesign-v2/insights/useAnalytics.ts`
- Create: `apps/mobile/src/redesign-v2/insights/useVehicleVisits.ts`
- Create: `apps/mobile/src/redesign-v2/insights/InsightsNavigator.tsx`
- Create: `apps/mobile/src/redesign-v2/navigation/tabs/insightsTab.ts` — the one-line registration
  this plan owns. **`AppTabs.tsx` and `RedesignV2App.tsx` are not modified** (R6 Step 2).
- Test: `apps/mobile/tests/render/v2/insights-navigator.render.test.tsx`

**Interfaces:**
- Produces:

```ts
// useAnalytics.ts
export function useAnalytics(input: {
  api: VeyvizApiPorts; session: AuthSession;
  siteId: string | undefined; window: MobileAnalyticsWindow;
}): ResourceState<PresentableSection[]> & { reload: () => void };

export function useWatchlistMatches(input: {
  api: VeyvizApiPorts; session: AuthSession;
  siteId: string | undefined; names: NameMaps;
}): ResourceState<WatchlistMatch[]> & { reload: () => void };

// useVehicleVisits.ts
export function useVehicleVisits(input: {
  api: VeyvizApiPorts; session: AuthSession;
  siteId: string | undefined; search: string; names: NameMaps;
}): ResourceState<VehicleVisit[]> & { reload: () => void };

// InsightsNavigator.tsx
export function InsightsNavigator(): JSX.Element;      // no props
```

`InsightsNavigator` takes **no props at all** (R6 Step 3). `api`, `session`, `triageRuntime`,
`access` and `names` all come from `useServices()`, and `canTriage` is `services.access.canTriage` —
resolved from the real permission payload by R3, not threaded down from a component this plan does
not touch.

- [ ] **Step 1: Write the hooks**

```ts
// apps/mobile/src/redesign-v2/insights/useAnalytics.ts
import { useCallback } from 'react';

import type {
  AuthSession, MobileAnalyticsWindow, VeyvizApiPorts,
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
      // empty value (veyvizPorts.ts:586, :1173-1177) — so there is no all-sites
      // request to make and calling it anyway would throw inside the loader.
      // InsightsHomeScreen renders analyticsScopeNotice for this case; it must
      // never reach the empty state, which would claim there is no activity.
      if (!siteId) return { ok: true as const, data: [] as PresentableSection[] };
      // getAnalytics is the only port that honours an AbortSignal (ground truth §4).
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
    // No server-side type filter: MobileAlertFilters offers only category/type
    // (veyvizPorts.ts:136-143) while the key arrives as alertTypeKey, so narrowing
    // there can silently return nothing. Selection happens in the projection, which
    // hedges all four key names.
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
      // whole set, and presenting it as complete is what spec §7 forbids.
      truncation: { shown: result.data.length, capped: result.data.length >= PAGE_LIMIT },
    };
  }, [api, session, siteId, trimmed, names]);

  return useResource<VehicleVisit[]>(loader, {
    isEmpty: (visits) => visits.length === 0,
  });
}
```

- [ ] **Step 2: Write `InsightsNavigator.tsx`**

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
import { projectVehicleVisits, type VehicleVisit } from './vehicleProjection';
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

// A binding component so the hooks are never called conditionally inside a screen
// callback. `key={visit.id}` resets its triage state when a different visit opens,
// which is why the parent no longer has to remember to clear it.
function VehicleVisitDetailBinding({
  visit, onBack,
}: {
  visit: VehicleVisit;
  onBack: () => void;
}) {
  const { api, session, access, names, triageRuntime } = useServices();
  const [triageBusy, setTriageBusy] = useState(false);
  const [triageResult, setTriageResult] =
    useState<{ message: string; recorded: boolean } | null>(null);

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
      history={history}
      onBack={onBack}
      onRetry={history.reload}
      onTriage={onTriage}
      triageBusy={triageBusy}
      triageResult={triageResult}
      visit={visit}
    />
  );
}
```

`getLnprVisitDetail` is not called here. The list row already carries every field
`projectVehicleVisits` reads, and the visit id it needs for triage — a second fetch would add a
failure mode and no information.

- [ ] **Step 3: Add a navigator render test**

  The earlier draft's test wrapped the navigator in a bare `ScopeProvider`, which defaults to
  `{ kind: 'all-sites' }`. `useAnalytics` therefore short-circuited, **the mocked `getAnalytics` was
  never called**, and the assertion that occupancy was hidden passed because nothing had rendered.
  That test would have gone green if the projection had returned every section, or none, or thrown
  the fixture away entirely. Two things fix it: select a site so the loader actually runs, and assert
  the API was called.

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

// The analytics payload is copied from veyvizPorts.contract.test.mjs:117-169 — the
// repo's own mock server. It reports occupancy PARTIAL and lpr UNAVAILABLE, which is
// the opposite of what the earlier draft's invented fixture assumed.
const analyticsResponse = {
  generatedAt: '2026-07-18T10:00:00.000Z',
  scope: {
    tenantId: 'tenant-a', siteId: 'site-1', cameraIds: ['camera-1'],
    window: '7d', from: '2026-07-17T10:00:00.000Z', to: '2026-07-18T10:00:00.000Z',
  },
  sections: {
    overview: {
      status: 'available', metrics: [{ key: 'totalVisitors', value: 14 }],
      points: [], buckets: [], cameras: [],
    },
    alerts: {
      status: 'available', metrics: [{ key: 'total', value: 3 }],
      points: [], buckets: [{ key: 'critical', value: 2, category: 'severity' }], cameras: [],
    },
    cameras: {
      status: 'available', metrics: [], points: [], buckets: [],
      cameras: [{ id: 'camera-1', name: 'Gate', status: 'online' }],
    },
    occupancy: {
      status: 'partial', reason: 'owner_unavailable',
      metrics: [{ key: 'currentOccupancy', value: 8 }],
      points: [], buckets: [], cameras: [],
    },
    lpr: {
      status: 'unavailable', reason: 'disabled',
      metrics: [], points: [], buckets: [], cameras: [],
    },
  },
};

function makeServices(getAnalytics: jest.Mock) {
  return {
    api: {
      getAnalytics,
      getAlerts: () => ok([]),
      getLnprVisits: () => ok([]),
      getVehicleHistory: () => ok([]),
      searchVehicleHistoryByPlate: () => ok([]),
    },
    session: { accessToken: 'a', tenantId: 'tenant-a', principalId: 'user-1' },
    triageRuntime: { triage: jest.fn() },
    access: { granted: ['analytics', 'lnpr', 'watchlist'], canAcknowledge: false, canTriage: false },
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

    // …and lpr UNAVAILABLE, so its section is absent from the layout entirely.
    expect(view.queryByText('Vehicles over time')).toBeNull();

    // No diagnostic reason string reaches the screen.
    expect(view.queryByText(/owner_unavailable|disabled/)).toBeNull();
  });

  it('asks the user to choose a site rather than calling an endpoint that would throw', async () => {
    const getAnalytics = jest.fn(() => ok(analyticsResponse));
    const view = mount(makeServices(getAnalytics), <InsightsNavigator />);

    await waitFor(() =>
      expect(view.getByText('Choose a site to see insights')).toBeTruthy(),
    );
    expect(getAnalytics).not.toHaveBeenCalled();
    expect(view.queryByText('Nothing to summarise yet')).toBeNull();
  });
});
```

- [ ] **Step 4: Register the tab**

  `AppTabs` is a registry after R6 Step 2, so this plan does **not** edit it, and does not edit
  `RedesignV2App.tsx` or `package.json` either. Create the one module this plan owns:

```ts
// apps/mobile/src/redesign-v2/navigation/tabs/insightsTab.ts
export { InsightsNavigator as InsightsTab } from '../../insights/InsightsNavigator';
```

  `RedesignV2App` already passes the registry map to `AppTabs`; adding this file is the whole
  integration. Nothing threads props, because the navigator takes none.

- [ ] **Step 5: Run the full suite and verify it passes**

  Run: `cd apps/mobile && pnpm run test:all`
  Expected: PASS, including every pre-existing v1 test.

  New in this plan: 18 + 10 + 17 + 6 = **51 contract tests** across four projections, and
  12 + 8 + 7 + 10 + 2 = **39 render tests** across five suites.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/redesign-v2/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): wire the v2 insights tab to analytics, watchlist and vehicle data"
```

---

## Task 10: Device verification of the Insights tab

- [ ] **Step 1: Verify the first-run state before anything else**

```bash
cd apps/mobile
EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2 pnpm run android
```

  Open Insights **without** choosing a site — the state a first-time user lands in. Confirm the
  screen says "Choose a site to see insights" and names the site selector, and that it does **not**
  say "Nothing to summarise yet". Confirm both Watchlist activity and Vehicle activity are still
  reachable from here.

- [ ] **Step 2: Verify section honesty**

  Pick a site in the scope selector. Confirm only the sections the API reports as available or
  partial appear; a partial section says so; occupancy is absent on a site without it rather than
  showing an empty chart; and no diagnostic reason string appears anywhere.

  Also confirm every metric label is human. If any reads like a key (`totalVisitors`,
  `current_occupancy`), the de-slugger has a gap — fix `humanise`, and add a `METRIC_LABELS` entry
  only for keys you have actually seen in the response.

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

  Open Watchlist activity and confirm it contains only people, with names, risk and match scores,
  and no plates. Open Vehicle activity and confirm it contains only plates, with the vehicle
  watchlist flag, and no person names. This is the single most important check in this plan.

  Confirm the people feed is **not empty on a tenant that has matches** — an empty feed here is the
  symptom of the type-key defect, and it looks exactly like "nothing happened".

- [ ] **Step 5: Verify names, never identifiers**

  On every card in both feeds, confirm no `site-`, `zone-`, `camera-` or `visit-` style string
  appears in any label. A level that cannot be named must be omitted, not substituted.

- [ ] **Step 6: Verify the time window**

  Switch between 24 hours, 7 days and 30 days and confirm the figures change and the selected window
  is visibly marked.

- [ ] **Step 7: Verify plate search**

  Type a long plate quickly. Confirm the input stops at 32 characters, that requests do not fire per
  keystroke, and that the app does not crash — an uncapped value throws inside the port before any
  request is made.

  On a site with more than 50 visits, confirm the list reports "Showing 50 · more not loaded" rather
  than presenting page one as the complete history.

- [ ] **Step 8: Verify triage, including its failures**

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

  Append an `Insights` section to `apps/mobile/src/redesign-v2/README.md`.

```bash
git add apps/mobile/src/redesign-v2/README.md
git commit -m "docs(mobile): record v2 insights tab device verification"
```

---

## Follow-on plans

- More group: recordings, notifications, read-only reports, settings including the fingerprint
  toggle, and help.
- Responsive, accessibility and release readiness.
