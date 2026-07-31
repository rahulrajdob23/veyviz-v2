# Veyviz Mobile v2 — Shell and Home Group Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development` (recommended)
> or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`)
> syntax for tracking.

**Goal:** Build the v2 application chrome (shell, top bar, scope selector, account switcher) and the
complete Home tab — Portfolio Home, Site overview, and Attention centre — driven by real mobile API
data.

**Architecture:** Screens read through the `useResource` hook from the foundation plan and render
through `ResourceBoundary`, so every truthfulness rule is enforced in one place. Every canonical
payload is an open record, so all payload access goes through `state/records.ts` (built by the
foundation revision, Task R1) which returns `null` for anything absent — never a zero, never a
fabricated default. Camera health goes through `readCameraHealth` (R2) and every human name goes
through `resolveLocation` / `resolveCameraName` (R1); this plan never reads a field it invented.

**Tech Stack:** React Native 0.81.5, Expo 54, TypeScript 5.6, React Navigation 7. Sheets are plain
React Native `Modal`s — `@gorhom/bottom-sheet` is removed by foundation revision Task R8 and is not
used anywhere here. Tests: `node --test` contract tests plus `jest-expo` render tests.

**Source spec:** `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-native-design.md`

**Read first — authoritative for every payload:**
`docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-payload-ground-truth.md`. Where this plan and
that document disagree, that document is right. Two rules from it bind every task below:

- **Unknown is never zero and never false.** A camera whose `status` string does not parse is not an
  offline camera, and a source that failed to load is not a source that returned nothing.
- **Never render an identifier as a name.** Omit the level instead.

**Depends on:** `docs/superpowers/plans/2026-07-26-veyviz-mobile-v2-foundation-revision.md` (which
supersedes `…-v2-foundation.md`) — every task below consumes interfaces R1–R8 produce. Do not start
until R8 is complete and its tests pass.

---

## ⚠ Status and corrections, 2026-07-27 — read before any task below

This plan was written from an extracted list of copy strings, never from the design's own
markup. That is how it shipped an Insights tab the design never had. Corrected here against
`docs/design/mobile-v2/Veyviz Mobile v2.dc.html` (tab-home 207–316, overlay-business 732–768,
overlay-site 769–816), `screenshots/01-batch1.png`, `screenshots/03-batch1.png`, and
`docs/design/mobile-v2/CONFORMANCE-GAPS.md`.

### Established facts this plan must not reverse

- The bottom navigation is **Home · Live · Alerts · Plates · More**, defined once at prototype
  line 1315. **There is no Insights tab and there never was.** Insights is a 42×42 top-bar
  button (prototype line 217 on Home) that opens an app-wide overlay.
- In the shipped code that is `apps/mobile/src/redesign-v2/insights/InsightsOverlay.tsx`,
  reached from `<InsightsButton />` passed to `AppShell`'s `trailing` prop. `InsightsTab.tsx`
  is deleted. `navigation/routes.ts:19-24` and `:37-43` pin the five tabs;
  `navigation/linking.ts:22` routes vehicle-plate notifications to the **Plates** tab.
- Every `onOpenInsights` prop, every `actionLabel="Insights"` section header and every
  `openInTab(navigation, 'Insights')` has been **removed** from the task bodies below; verified
  2026-07-27, zero occurrences remain. If one reappears in an edit, it is a regression.

### Where the code actually is

Foundation revision R1/R2 were never built as separate modules. `state/records.ts`,
`state/nameResolution.ts` and `state/cameraHealth.ts` **do not exist**. Every symbol they were
to export (`readString`, `readCameraHealth`, `NameMaps`, `buildNameMaps`, `resolveCameraName`,
`resolveLocation`) ships in `apps/mobile/src/redesign-v2/home/records.ts`. Read every
`../state/records`, `../state/nameResolution` and `../state/cameraHealth` import path below as
`./records`. `state/` really holds `CapabilityContext.tsx`, `ScopeContext.tsx`,
`ServicesContext.tsx`, `accessResolution.ts`, `capability.ts`, `freshness.ts`,
`resourceState.ts`, `useConnectivity.ts`, `useResource.ts` and nothing else.

`useHomeModel.ts` was never created as its own file — `useHomeModel()` lives inside
`home/HomeNavigator.tsx`. `more/AccountSwitcherSheet.tsx` was never created either; see Task 7.

### Task state

| Task                                   | State                                 | Where it landed                                                                                                                                                                                                                                                                                       |
| -------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 Attention ranking                    | **Done**                              | `home/attentionRanking.ts` + `.contract.test.mjs`                                                                                                                                                                                                                                                     |
| 2 Home projection                      | **Done**                              | `home/homeProjection.ts` + `.contract.test.mjs`                                                                                                                                                                                                                                                       |
| 3 Shell chrome                         | **Done, but departs from the design** | `design-system/components/AppShell.tsx` (28 lines), `TopBar.tsx` (71), `ScopeSelector.tsx` (118). See Design conformance backlog.                                                                                                                                                                     |
| 4 AttentionCard / SiteCard             | **Done, but departs from the design** | `home/components/` + `tests/render/v2/home-cards.render.test.tsx`                                                                                                                                                                                                                                     |
| 5 Portfolio Home                       | **Done, partly conformed**            | `home/PortfolioHomeScreen.tsx` (178 lines) + `portfolio-home.render.test.tsx`. No `onOpenInsights`. **It no longer uses `AppShell` at all** — Home has its own header, `home/components/HomeHeader.tsx` (untracked), which holds the workspace badge, `<InsightsButton />` and the notification bell. |
| 6 Attention centre / Site overview     | **Done, but departs from the design** | `home/AttentionCentreScreen.tsx` (62), `home/SiteOverviewScreen.tsx` (74) + `home-detail-screens.render.test.tsx`                                                                                                                                                                                     |
| 7 Account switcher sheet               | **Built and now mounted**             | `auth/WorkspaceSwitcherSheet.tsx` + `workspace-switcher-sheet.render.test.tsx`, uncommitted. Mounted by `more/MoreHubScreen.tsx:185`; `HomeHeader` opens it via `useServices().onOpenAccount` when the account has more than one business.                                                            |
| 8 Home navigator and wiring            | **Done**                              | `home/HomeNavigator.tsx`, mounted by `navigation/tabs/HomeTab.tsx`                                                                                                                                                                                                                                    |
| 9 Device verification                  | **Partly done**                       | Home verified on the Galaxy F22 against live `app.veyviz.com`. Font scale 2.0 and TalkBack **not verified** — do not claim them.                                                                                                                                                                      |
| — Business overview (overlay-business) | **Built and now mounted**             | `home/BusinessOverviewScreen.tsx` + `business-overview.render.test.tsx`, uncommitted. Registered by `home/HomeNavigator.tsx:15`; `HomeHeader` opens it when the account has exactly one business. No task in this plan created it.                                                                    |

The remaining work in this plan is not "build the screens". It is the **Design conformance
backlog** and the **Backend wiring / Missing contracts** sections at the end of this document.

## Global Constraints

Every constraint in the foundation plan applies unchanged. In addition:

- `CanonicalDashboard`, `CanonicalSite`, `CanonicalCamera` and `CanonicalAlert` are open records
  (`CanonicalRecord & {...}`). Never assume a field exists. Read every value through
  `redesign-v2/state/records.ts`, produced by foundation revision Task R1.
- A count that could not be read renders through `formatCountLabel`, which yields `—`, never `0`.
- A source that failed to load is carried into the view model as unavailable. Home never turns a
  failed fetch into a reassuring statement — no "All 4 sites look normal." on top of an alerts
  request that errored.
- Scope labels use human names only. A site identifier is never rendered as a label.
- Home covers the sites of the active tenant. There is no Region layer and no cross-business
  rollup — see spec §2.2.
- Home renders no live video. Previews belong to the Live group plan, which owns
  `CameraPreviewCard`; a placeholder list of camera names here would never be replaced.
- Camera health is read via `readCameraHealth` (R2), never `readBoolean(camera, 'online')` and never
  a boolean of any kind. The API sends a `status` **string** enum — `contracts.ts:303` is
  `z.enum(['online','offline','degraded'])` — and there is no boolean `online` field on any camera
  row. **`degraded` is a known fault, not an unknown state**: `projection.ts:65-74` funnels every
  value the server did not recognise into `degraded`, so a degraded camera is not online, does raise
  the site tone, and does appear in the attention list.
- An alert row carries exactly these fields and no others. `projectedAlertSchema`
  (`contracts.ts:307-323`) is `.strict()`, so a field absent from it cannot reach the device:
  `id`, `title`, `severity`, `status`, `cameraId`, `cameraName`, `siteId`, `floorId`, `zoneId`,
  `occurredAt`, `acknowledgedAt`, `hasPreview`, `hasClip`, `typeKey`, `watchlistPersonName`.
  There is no `category`, no `type`, no `alertTypeKey` and no `payload`. Reading a name that is not
  on that list is dead code that makes every alert fall back to a placeholder.

## Interfaces consumed from the foundation plan

| Symbol                                                                              | Module                     | Built by    |
| ----------------------------------------------------------------------------------- | -------------------------- | ----------- |
| `useTheme`, `ThemeProvider`, `Theme`                                                | `design-system/theme`      | foundation  |
| `StatusPill`, `MetricCard`, `SectionHeader`, `FreshnessLabel`, `HumanLocationLabel` | `design-system/components` | foundation  |
| `PrimaryButton`, `SecondaryButton`, `IconButton`, `TextField`                       | `design-system/components` | foundation  |
| `EmptyState`, `ErrorState`, `LoadingSkeleton`, `ResourceBoundary`                   | `design-system/components` | foundation  |
| `useResource`, `PAGE_LIMIT`                                                         | `state/useResource`        | revision R5 |
| `resolveResourceState`, `formatCountLabel`, `ResourceState`                         | `state/resourceState`      | foundation  |
| `formatFreshness`                                                                   | `state/freshness`          | foundation  |
| `useScope`, `scopeLabel`, `ScopeProvider`, `Scope`, `ALL_SITES`                     | `state/ScopeContext`       | foundation  |
| `useCapability`                                                                     | `state/CapabilityContext`  | foundation  |
| `readString`, `readNumber`, `readBoolean`, `readRows`, `readRecord`                 | `state/records`            | revision R1 |
| `NameMaps`, `resolveLocation`, `resolveCameraName`                                  | `state/nameResolution`     | revision R1 |
| `readCameraHealth`, `CameraHealth`                                                  | `state/cameraHealth`       | revision R2 |
| `useServices`, `Services`, `ServicesProvider`                                       | `state/ServicesContext`    | revision R6 |

Restated inline so no task has to look them up:

```ts
// state/records.ts (R1)
export function readString(record: unknown, ...keys: string[]): string | null;
export function readNumber(record: unknown, ...keys: string[]): number | null;
export function readBoolean(record: unknown, ...keys: string[]): boolean | null;
export function readRows(record: unknown, ...keys: string[]): unknown[];
export function readRecord(record: unknown, ...keys: string[]): Record<string, unknown> | null;

// state/nameResolution.ts (R1)
export type NameMaps = {
  camera: ReadonlyMap<string, string>;
  site: ReadonlyMap<string, string>;
  zone: ReadonlyMap<string, string>;
};
export function buildNameMaps(input: {
  cameras: unknown[];
  sites: unknown[];
  zones: unknown[];
}): NameMaps;
export function resolveCameraName(maps: NameMaps, cameraId: string | null): string | null;
export function resolveLocation(maps: NameMaps, row: unknown): string; // '' when nothing resolves

// state/cameraHealth.ts (R2)
// Exactly one reader. readCameraOnline and isCameraOnline do not exist: a boolean cannot
// carry 'degraded', and collapsing it always turns a known fault into "unknown".
export type CameraHealth = 'online' | 'offline' | 'degraded';
export function readCameraHealth(row: unknown): CameraHealth | null; // null = unknown, never a fault

// state/useResource.ts (R5)
export const PAGE_LIMIT = 50;
export function useResource<T>(
  loader: (
    signal: AbortSignal,
  ) => Promise<
    | { ok: true; data: T; truncation?: { shown: number; capped: boolean }; stale?: boolean }
    | { ok: false; error: MobileApiError }
  >,
  options?: { isEmpty?: (data: T) => boolean },
): ResourceState<T> & { reload: () => void };
```

`resolveResourceState` turns `truncation.capped` into `status: 'partial'` with
`truncated: { shown }`, which `ResourceBoundary` renders as "Showing N · more not loaded" **above**
the children. That is the mechanism this plan uses to show a partially-loaded Home.

## File Structure

```
apps/mobile/src/redesign-v2/
  design-system/components/
    AppShell.tsx  TopBar.tsx  ScopeSelector.tsx
  home/
    records.ts                              readString / readCameraHealth / name maps
    homeProjection.ts                       pure: canonical records -> Home view model
    attentionRanking.ts                     pure: ranks what needs attention first
    components/
      AttentionCard.tsx  SiteCard.tsx  index.ts
    PortfolioHomeScreen.tsx
    SiteOverviewScreen.tsx
    AttentionCentreScreen.tsx
    BusinessOverviewScreen.tsx              overlay-business (built, not yet mounted)
    HomeNavigator.tsx                       also holds useHomeModel()
  auth/
    WorkspaceSwitcherSheet.tsx              Task 7, built here (built, not yet mounted)
```

**Corrected 2026-07-27 against the tree on disk.** `useHomeModel.ts` was never a separate file —
`useHomeModel()` is defined inside `HomeNavigator.tsx`. `more/AccountSwitcherSheet.tsx` does not
exist. `home/records.ts` exists because foundation revision R1/R2 never produced
`state/records.ts`, `state/nameResolution.ts` or `state/cameraHealth.ts`.

`AttentionCard` and `SiteCard` live under `home/components/`, not in the design system. They consume
`AttentionItem` and `SiteSummary`, which are Home types; putting them in `design-system/` would make
the design system depend on a feature module. The shell components in `design-system/` depend on
nothing above them.

---

## ⚠ Tab registration — authoritative, overrides anything later in this file

Four incompatible tab-registration designs existed across the plan set. **This is the one that gets
built** (foundation revision R6 Step 2). Any instruction later in this document that says otherwise —
editing `RedesignV2App.tsx`, adding an entry to a `screens` map, or creating a `homeTab.ts`
re-export — is **void**.

R6 Step 2 creates five placeholder entry files, one per tab. The five tabs are fixed by the
design at prototype line 1315 and are **Home, Live, Alerts, Plates, More** — so the five files
are `HomeTab.tsx`, `LiveTab.tsx`, `AlertsTab.tsx`, `PlatesTab.tsx`, `MoreTab.tsx`. There is no
`InsightsTab.tsx`; it existed, it was wrong, and it is deleted. `AppTabs.tsx` statically imports
all five and is never edited again. To mount this tab, **replace the body of one file you alone
own**:

```tsx
// apps/mobile/src/redesign-v2/navigation/tabs/HomeTab.tsx
export { default } from '../../home/HomeNavigator';
```

Requirements:

- `HomeNavigator` must be a **default export** and take **no props** — it reads `useServices()`.
- The file is `.tsx`, capitalised exactly `HomeTab.tsx`. On Windows a `homeTab.ts` resolves
  differently from `HomeTab.tsx` and is silently ignored by Metro: no error, no tab, green tests.
- Add `Modify: apps/mobile/src/redesign-v2/navigation/tabs/HomeTab.tsx` to that task's Files block.
- **Do not edit `AppTabs.tsx` or `RedesignV2App.tsx`.** They are written once, in R6, and are
  off-limits to every feature plan. Three plans previously edited `RedesignV2App.tsx` while asserting
  in the same paragraph that they did not — that is the exact five-way collision R6 exists to remove.

Why this matters more than it looks: navigator render tests mount navigators directly and never go
through `AppTabs`, so a tab that was never wired still passes every test in this plan. The failure is
silent — the app ships with a placeholder where this tab should be.

---

## Task 1: Attention ranking

Decides what the owner is shown first. Pure logic, contract-tested.

**Files:**

- Create: `apps/mobile/src/redesign-v2/home/attentionRanking.ts`
- Test: `apps/mobile/src/redesign-v2/home/attentionRanking.contract.test.mjs`

**Interfaces:**

- Consumes: `readString` from `../state/records` (R1); `readCameraHealth` from
  `../state/cameraHealth` (R2); `NameMaps`, `resolveLocation`, `resolveCameraName` from
  `../state/nameResolution` (R1).
- Produces:

```ts
export type AttentionKind =
  | 'urgent-alert'
  | 'watchlist-match'
  | 'camera-fault'
  | 'vehicle-activity';

export type AttentionItem = {
  id: string;
  kind: AttentionKind;
  title: string;
  detail: string;
  occurredAt: string | null;
  severityRank: number;
  target:
    | { screen: 'AlertDetail'; alertId: string }
    | { screen: 'CameraDetail'; cameraId: string }
    | null;
};

export function rankAttention(items: readonly AttentionItem[]): AttentionItem[];
export function attentionFromAlert(names: NameMaps, alert: unknown): AttentionItem | null;
/** Offline AND degraded are faults. Only an unreadable status produces null. */
export function attentionFromCameraFault(names: NameMaps, camera: unknown): AttentionItem | null;
export function summariseAttention(
  items: readonly AttentionItem[],
  siteCount: number | null,
  unavailable: readonly string[],
): string;
```

Three things the reviews caught, all encoded here:

1. **Camera health is a three-state string, not a boolean.**
   `veyvizPorts.contract.test.mjs:187-198` returns `{ id, cameraId, agentId, siteId, status:
'online' }`, and `contracts.ts:303` types that status as `z.enum(['online','offline','degraded'])`.
   `readBoolean(camera, 'online')` reads a field that does not exist, so it returns `null` for every
   real camera and no camera fault is ever raised. Use `readCameraHealth`, and treat `degraded` as
   the fault it is — the server has already mapped everything it could not classify into it.
2. **Rows carry ids, not names.** A camera row has no name at all; alerts carry `siteId`/`zoneId`.
   Names come from `NameMaps`, and an unresolvable level is omitted — never replaced by an id.
3. **An alert has no category.** `projectedAlertSchema` is `.strict()` and has no `category`, `type`
   or `alertTypeKey`. The display title is the row's own `title`; the only classification that
   arrives is `typeKey`, and the only value this plan branches on is `watchlist_match`. A lookup
   table keyed on an invented field is dead code that renders a placeholder for every alert.

`summariseAttention` takes `unavailable` because a source that failed to load is not a source that
found nothing. Reassurance is only honest when every source answered.

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/home/attentionRanking.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/home/attentionRanking.ts');
const { buildNameMaps } = loadServiceModule('../redesign-v2/state/nameResolution.ts');

// Fixtures below are the shapes the API really returns, not the shapes a projection
// would like to receive. Sites: veyvizPorts.contract.test.mjs sites route.
// Cameras: :187-198 - { id, cameraId, agentId, siteId, status } and no name field.
// Alerts: projectedAlertSchema (contracts.ts:307-323) is .strict(), so the only fields
// that can arrive are id, title, severity, status, cameraId, cameraName, siteId,
// floorId, zoneId, occurredAt, acknowledgedAt, hasPreview, hasClip, typeKey and
// watchlistPersonName. No category, no type, no alertTypeKey, no payload.
const names = buildNameMaps({
  cameras: [{ cameraId: 'cam-01', id: 'camera-1', name: 'Main Gate' }],
  sites: [{ id: 'site-1', name: 'HQ' }],
  zones: [{ id: 'zone-1', name: 'Loading Bay' }],
});

test('an alert becomes an attention item with a destination that shows evidence', () => {
  const item = m.attentionFromAlert(names, {
    id: 'alert-1',
    cameraId: 'camera-1',
    siteId: 'site-1',
    severity: 'critical',
    status: 'open',
    title: 'Perimeter breach',
    typeKey: 'perimeter_breach',
    occurredAt: '2026-07-26T11:00:00.000Z',
    hasPreview: true,
    hasClip: false,
  });
  assert.equal(item.kind, 'urgent-alert');
  // The title is the row's own title. There is no category to look one up from.
  assert.equal(item.title, 'Perimeter breach');
  assert.deepEqual(item.target, { screen: 'AlertDetail', alertId: 'alert-1' });
  assert.equal(item.occurredAt, '2026-07-26T11:00:00.000Z');
});

test('an alert with no title falls back rather than printing a key', () => {
  // title is optional on projectedAlertSchema, and typeKey is a machine key that is
  // never shown to the user.
  const item = m.attentionFromAlert(names, {
    id: 'alert-3',
    severity: 'high',
    status: 'open',
    typeKey: 'perimeter_breach',
    hasPreview: false,
    hasClip: false,
  });
  assert.equal(item.title, 'Something needs review');
  assert.ok(!item.title.includes('_'));
});

test('an alert is located by resolved names, never by the ids it actually carries', () => {
  const item = m.attentionFromAlert(names, {
    id: 'alert-1',
    cameraId: 'camera-1',
    siteId: 'site-1',
    zoneId: 'zone-1',
    severity: 'critical',
    occurredAt: '2026-07-26T11:00:00.000Z',
  });
  assert.equal(item.detail, 'Main Gate \u00B7 HQ \u00B7 Loading Bay');
  assert.ok(!item.detail.includes('site-1'));
  assert.ok(!item.detail.includes('camera-1'));
});

test('an unresolvable location is omitted rather than shown as an identifier', () => {
  const item = m.attentionFromAlert(names, {
    id: 'alert-9',
    cameraId: 'camera-unknown',
    siteId: 'site-unknown',
    severity: 'high',
  });
  assert.equal(item.detail, '');
});

test('a watchlist match is recognised as a person match, not a vehicle one', () => {
  const item = m.attentionFromAlert(names, {
    id: 'alert-2',
    severity: 'high',
    status: 'open',
    title: 'Watchlist person seen',
    // typeKey is the ONLY classification field on the row, and watchlist_match is the
    // only value this plan branches on.
    typeKey: 'watchlist_match',
    watchlistPersonName: 'A. Person',
    occurredAt: '2026-07-26T11:00:00.000Z',
    hasPreview: true,
    hasClip: true,
  });
  assert.equal(item.kind, 'watchlist-match');
  assert.equal(item.title, 'Watchlist person seen');
});

test('an alert without an identifier is dropped rather than shown unopenable', () => {
  assert.equal(m.attentionFromAlert(names, { severity: 'critical' }), null);
  assert.equal(m.attentionFromAlert(names, null), null);
});

test('an offline camera becomes an attention item, read from the status string', () => {
  const item = m.attentionFromCameraFault(names, {
    id: 'camera-1',
    cameraId: 'cam-01',
    agentId: 'agent-1',
    siteId: 'site-1',
    status: 'offline',
  });
  assert.equal(item.kind, 'camera-fault');
  assert.equal(item.title, 'Camera unavailable');
  assert.deepEqual(item.target, { screen: 'CameraDetail', cameraId: 'camera-1' });
  assert.equal(item.detail, 'Main Gate \u00B7 HQ');
});

test('a degraded camera is a fault, not an unknown state', () => {
  // contracts.ts:303 is z.enum(['online','offline','degraded']) and projection.ts:65-74
  // funnels every value the server did not recognise into 'degraded'. Dropping it here
  // is how a genuinely broken camera disappeared behind "Status unknown".
  const item = m.attentionFromCameraFault(names, { id: 'camera-1', status: 'degraded' });
  assert.equal(item.kind, 'camera-fault');
  assert.equal(item.title, 'Camera not working properly');
  assert.deepEqual(item.target, { screen: 'CameraDetail', cameraId: 'camera-1' });
});

test('a healthy or unreadable camera raises nothing', () => {
  // A missing status is unknown, and unknown is never a fault.
  assert.equal(m.attentionFromCameraFault(names, { id: 'camera-1', siteId: 'site-1' }), null);
  assert.equal(m.attentionFromCameraFault(names, { id: 'camera-1', status: 'online' }), null);
});

test('a boolean online field is not how this API reports health', () => {
  // Guards the exact defect four reviews found: readBoolean(camera, 'online') reads a
  // field the API never sends, so every real camera looked healthy.
  assert.equal(m.attentionFromCameraFault(names, { id: 'camera-1', online: false }), null);
});

test('a camera with no resolvable name is still reported, without a name', () => {
  const item = m.attentionFromCameraFault(names, { id: 'camera-77', status: 'offline' });
  assert.equal(item.title, 'Camera unavailable');
  assert.equal(item.detail, '');
});

test('severity outranks recency, and recency breaks ties', () => {
  const older = {
    id: 'a',
    kind: 'urgent-alert',
    title: 'a',
    detail: '',
    severityRank: 0,
    occurredAt: '2026-07-26T10:00:00.000Z',
    target: null,
  };
  const newer = { ...older, id: 'b', occurredAt: '2026-07-26T11:00:00.000Z' };
  const lesser = { ...older, id: 'c', severityRank: 3, occurredAt: '2026-07-26T12:00:00.000Z' };

  assert.deepEqual(
    m.rankAttention([lesser, older, newer]).map((i) => i.id),
    ['b', 'a', 'c'],
  );
});

test('an item with no time sorts last within its severity, never first', () => {
  const timed = {
    id: 'timed',
    kind: 'urgent-alert',
    title: 't',
    detail: '',
    severityRank: 0,
    occurredAt: '2026-07-26T10:00:00.000Z',
    target: null,
  };
  const untimed = { ...timed, id: 'untimed', occurredAt: null };
  assert.deepEqual(
    m.rankAttention([untimed, timed]).map((i) => i.id),
    ['timed', 'untimed'],
  );
});

test('the summary reassures only when every source answered', () => {
  assert.equal(m.summariseAttention([], 4, []), 'All 4 sites look normal.');
  assert.equal(m.summariseAttention([], 1, []), 'Your site looks normal.');
});

test('a failed source suppresses reassurance and says so', () => {
  // The defect this test exists to prevent: an alerts request that errored rendered
  // "All 4 sites look normal." with a green tick. The app told a worried owner that
  // nothing was wrong at the exact moment it did not know.
  assert.equal(
    m.summariseAttention([], 4, ['alerts']),
    'Some information could not be loaded, so this is not the full picture.',
  );
  assert.ok(!m.summariseAttention([], 4, ['alerts']).includes('normal'));
  assert.ok(!m.summariseAttention([], 1, ['cameras']).includes('normal'));
});

test('the summary counts what needs attention', () => {
  const item = {
    id: 'a',
    kind: 'urgent-alert',
    title: 't',
    detail: '',
    severityRank: 0,
    occurredAt: null,
    target: null,
  };
  assert.equal(m.summariseAttention([item], 4, []), '1 thing needs your attention.');
  assert.equal(
    m.summariseAttention([item, { ...item, id: 'b' }], 4, []),
    '2 things need your attention.',
  );
});

test('a count that is known to be incomplete says so alongside the count', () => {
  const item = {
    id: 'a',
    kind: 'urgent-alert',
    title: 't',
    detail: '',
    severityRank: 0,
    occurredAt: null,
    target: null,
  };
  assert.equal(
    m.summariseAttention([item], 4, ['cameras']),
    '1 thing needs your attention. Some information could not be loaded, so this is not the full picture.',
  );
});

test('an unknown site count is never rendered as a number', () => {
  assert.equal(m.summariseAttention([], null, []), 'Nothing needs your attention.');
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/home/attentionRanking.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/home/attentionRanking.ts
import { readCameraHealth } from '../state/cameraHealth';
import { resolveCameraName, resolveLocation, type NameMaps } from '../state/nameResolution';
import { readString } from '../state/records';

export type AttentionKind =
  | 'urgent-alert'
  | 'watchlist-match'
  | 'camera-fault'
  | 'vehicle-activity';

export type AttentionTarget =
  | { screen: 'AlertDetail'; alertId: string }
  | { screen: 'CameraDetail'; cameraId: string };

export type AttentionItem = {
  id: string;
  kind: AttentionKind;
  title: string;
  detail: string;
  occurredAt: string | null;
  severityRank: number;
  target: AttentionTarget | null;
};

const SEVERITY_RANK: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

// There is no category lookup table here on purpose. projectedAlertSchema is .strict()
// and carries no category/type/alertTypeKey, so a table keyed on one would never hit and
// every alert would render its fallback string.

// Builds the human location line for a row. Every level that cannot be named is
// dropped; an identifier is never substituted for a name.
function locate(names: NameMaps, cameraName: string | null, row: unknown): string {
  return [cameraName, resolveLocation(names, row)].filter(Boolean).join(' \u00B7 ');
}

export function attentionFromAlert(names: NameMaps, alert: unknown): AttentionItem | null {
  // Single names only. projectedAlertSchema is .strict(), so alertId, type, category,
  // alertTypeKey, timestamp and createdAt cannot arrive; listing them would be dead code.
  const id = readString(alert, 'id');
  // Without an identifier the card could not be opened, so it is not shown at all.
  if (!id) return null;

  // typeKey is the only classification the row carries, and watchlist_match is the only
  // value this plan branches on.
  const watchlist = readString(alert, 'typeKey') === 'watchlist_match';
  const severity = readString(alert, 'severity');
  // An alert may carry cameraName; a camera row never does, so fall back to the map.
  const camera =
    readString(alert, 'cameraName') ?? resolveCameraName(names, readString(alert, 'cameraId'));

  return {
    id,
    kind: watchlist ? 'watchlist-match' : 'urgent-alert',
    // The row's own title is the only human headline that exists. typeKey is a machine
    // key and is never rendered.
    title: readString(alert, 'title') ?? 'Something needs review',
    detail: locate(names, camera, alert),
    occurredAt: readString(alert, 'occurredAt'),
    severityRank: severity ? (SEVERITY_RANK[severity] ?? 5) : 5,
    target: { screen: 'AlertDetail', alertId: id },
  };
}

export function attentionFromCameraFault(names: NameMaps, camera: unknown): AttentionItem | null {
  const id = readString(camera, 'id', 'cameraId');
  // Health is a three-state STRING enum, not a boolean (contracts.ts:303). 'offline' and
  // 'degraded' are both faults; only a status that could not be read is unknown, and
  // readCameraHealth returns null for that rather than inventing a fault.
  const health = readCameraHealth(camera);
  if (!id || health === null || health === 'online') return null;

  return {
    id: `camera-fault:${id}`,
    kind: 'camera-fault',
    title: health === 'offline' ? 'Camera unavailable' : 'Camera not working properly',
    detail: locate(names, resolveCameraName(names, id), camera),
    occurredAt: readString(camera, 'lastSeenAt', 'observedAt'),
    severityRank: 2,
    target: { screen: 'CameraDetail', cameraId: id },
  };
}

export function rankAttention(items: readonly AttentionItem[]): AttentionItem[] {
  return [...items].sort((left, right) => {
    if (left.severityRank !== right.severityRank) return left.severityRank - right.severityRank;
    const leftTime = left.occurredAt ? Date.parse(left.occurredAt) : Number.NaN;
    const rightTime = right.occurredAt ? Date.parse(right.occurredAt) : Number.NaN;
    // An unknown time cannot claim to be the most recent, so it sorts last.
    if (Number.isNaN(leftTime) && Number.isNaN(rightTime)) return 0;
    if (Number.isNaN(leftTime)) return 1;
    if (Number.isNaN(rightTime)) return -1;
    return rightTime - leftTime;
  });
}

const INCOMPLETE = 'Some information could not be loaded, so this is not the full picture.';

export function summariseAttention(
  items: readonly AttentionItem[],
  siteCount: number | null,
  unavailable: readonly string[],
): string {
  const found =
    items.length === 1
      ? '1 thing needs your attention.'
      : items.length > 1
        ? `${items.length} things need your attention.`
        : null;

  // Reassurance is a claim about everything, so it may only be made when everything
  // answered. A failed fetch is not an absence of trouble, and a portfolio the app
  // could not fully read is not a portfolio it can call normal.
  if (unavailable.length > 0) return found ? `${found} ${INCOMPLETE}` : INCOMPLETE;

  if (found) return found;
  if (siteCount === null) return 'Nothing needs your attention.';
  if (siteCount === 1) return 'Your site looks normal.';
  return `All ${siteCount} sites look normal.`;
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/home/attentionRanking.contract.test.mjs`
  Expected: PASS — eighteen tests.

- [ ] **Step 5: Commit**

  No `package.json` edit: foundation revision R0 replaced the enumerated `test` script with a glob,
  so contract tests are discovered automatically.

```bash
git add apps/mobile/src/redesign-v2/home/
git commit -m "feat(mobile): rank what needs the owner's attention first"
```

---

## Task 2: Home projection

Turns the loaded API payloads into one view model without inventing anything, and carries forward
which sources could not be read.

**Files:**

- Create: `apps/mobile/src/redesign-v2/home/homeProjection.ts`
- Test: `apps/mobile/src/redesign-v2/home/homeProjection.contract.test.mjs`

**Interfaces:**

- Consumes: `readString` from `../state/records` (R1); `readCameraHealth` from
  `../state/cameraHealth` (R2); the `NameMaps` type from `../state/nameResolution` (R1), passed
  straight through to the attention builders; `attentionFromAlert`,
  `attentionFromCameraFault`, `rankAttention`, `summariseAttention`, `AttentionItem` from
  `./attentionRanking`.
- Produces:

```ts
export type SiteSummary = {
  id: string;
  name: string;
  camerasOnline: number | null;
  camerasTotal: number | null;
  openAlerts: number | null;
  tone: 'healthy' | 'warning' | 'danger' | 'unknown';
};

export type HomeModel = {
  summary: string;
  attention: AttentionItem[];
  camerasOnline: number | null;
  camerasTotal: number | null;
  /** The camera page was capped, so camerasTotal is a floor. Render it as `21+`. */
  camerasPartial: boolean;
  openAlerts: number | null;
  /** null when no site's health could be established. Unknown is never zero. */
  sitesNeedingAttention: number | null;
  sites: SiteSummary[];
  /** Human labels of everything Home could not read this load. Empty means complete. */
  unavailable: string[];
};

export function projectHome(input: {
  names: NameMaps;
  sites: unknown[];
  cameras: unknown[];
  alerts: unknown[];
  /** Server-computed rollup from getAlertAggregate; null when it could not be read. */
  alertAggregate: { byStatus: Array<{ status: string; count: number }> } | null;
  /** Human labels of sources whose fetch failed, e.g. ['alerts']. */
  failed: readonly string[];
  /** Which lists came back at the server page cap, so their counts are floors. */
  capped: { sites: boolean; cameras: boolean };
}): HomeModel;
```

Four decisions worth stating, because each closes a review defect:

- **There is no `favourites` / `CameraPreview` here.** The previous version projected favourite
  cameras that Portfolio Home rendered as plain non-tappable `<Text>` names, with a note saying the
  Live plan would replace them — and the Live plan does not touch this file. Live previews on Home
  belong to the Live group plan, which owns `CameraPreviewCard`. Dead weight, cut.
- **`alertAggregate` is the headline open-alert count.** `getAlertAggregate` returns a typed,
  server-computed `byStatus` (`veyvizPorts.contract.test.mjs:267-282`,
  `CanonicalAlertAggregate` in `canonicalModels.ts:43`). Counting the alerts _page_ instead caps the
  headline at 50 and calls it the total.
- **`getDashboard` is not consumed.** It is `CanonicalDashboard = CanonicalRecord`, a wholly
  untyped record; v1 reads it as `dashboard.cameras.online` (`NativeApp.tsx:5046`) while the repo's
  own mock returns a bare `{ online: 2 }` (`veyvizPorts.contract.test.mjs`, `/dashboard`). The shape
  is not pinned, so this plan does not read it and does not fetch it. Camera counts come from
  `getCameras` rows.
- **A count taken off a capped page is a floor, not a total.** `getCameras` and `listSites` are
  paged at `DEFAULT_PAGE_LIMIT = 50` exactly as `getAlerts` is. The previous version argued this
  correctly for alerts and then rendered `cameras.length` and `sites.length` as confident totals, so
  a 200-camera tenant read "18 of 21 cameras online" off page one with no banner. `capped` says
  which lists hit the cap: the portfolio total gains a `+`, per-site camera counts are withheld
  (attributing 50 rows across sites understates every site), and the summary stops naming a site
  count.

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/home/homeProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { projectHome } = loadServiceModule('../redesign-v2/home/homeProjection.ts');
const { buildNameMaps } = loadServiceModule('../redesign-v2/state/nameResolution.ts');

// Every fixture below is the shape the API really returns:
//   sites    { id: 'site-1', name: 'HQ' }                            (sites route)
//   cameras  { id, cameraId, agentId, siteId, status: 'online' }     (:187-198)
//   alerts   projectedAlertSchema, .strict()                         (contracts.ts:307-323)
// Cameras carry a STRING status enum ('online' | 'offline' | 'degraded') and no name;
// there is no boolean `online` field. Alerts carry no category, type or alertTypeKey.
const names = buildNameMaps({
  cameras: [
    { id: 'camera-1', name: 'Main Gate' },
    { id: 'camera-2', name: 'Rear Door' },
  ],
  sites: [{ id: 'site-1', name: 'Warehouse' }],
  zones: [],
});

const empty = {
  names,
  sites: [],
  cameras: [],
  alerts: [],
  alertAggregate: null,
  failed: [],
  capped: { sites: false, cameras: false },
};

test('an empty portfolio reports unknown counts, never zeros', () => {
  const model = projectHome(empty);
  assert.equal(model.camerasTotal, null);
  assert.equal(model.camerasOnline, null);
  assert.equal(model.openAlerts, null);
});

test('camera health is read from the status string, and unknown is not zero', () => {
  const model = projectHome({
    ...empty,
    cameras: [
      { id: 'camera-1', status: 'online' },
      { id: 'camera-2', status: 'offline' },
      { id: 'camera-3', status: 'degraded' },
    ],
  });
  assert.equal(model.camerasTotal, 3);
  assert.equal(model.camerasOnline, 1);
});

test('cameras of wholly unknown health report unknown online, never zero online', () => {
  // The defect: readBoolean(camera, 'online') read a field the API never sends, so
  // 21 healthy cameras rendered as "0 of 21 cameras online".
  const model = projectHome({
    ...empty,
    cameras: [{ id: 'camera-1' }, { id: 'camera-2', online: true }],
  });
  assert.equal(model.camerasTotal, 2);
  assert.equal(model.camerasOnline, null);
});

test('open alerts come from the server rollup, not from the capped first page', () => {
  const model = projectHome({
    ...empty,
    alerts: [{ id: 'alert-1', status: 'open' }],
    alertAggregate: {
      byStatus: [
        { status: 'open', count: 90 },
        { status: 'ack', count: 11 },
      ],
    },
  });
  assert.equal(model.openAlerts, 90);
});

test('without the rollup the open-alert count is unknown rather than a page count', () => {
  const model = projectHome({
    ...empty,
    alerts: [{ id: 'alert-1', status: 'open' }],
    failed: ['alert totals'],
  });
  assert.equal(model.openAlerts, null);
});

test('sites are listed by human name and never by identifier', () => {
  const model = projectHome({ ...empty, sites: [{ id: 'site-1', name: 'Warehouse' }] });
  assert.equal(model.sites.length, 1);
  assert.equal(model.sites[0].name, 'Warehouse');
  assert.notEqual(model.sites[0].name, 'site-1');
});

test('a site with no readable name is dropped, and the portfolio admits it is short', () => {
  // A 6-site tenant with 2 unnamed sites must not report "All 4 sites look normal."
  const model = projectHome({
    ...empty,
    sites: [
      { id: 'site-1', name: 'Warehouse' },
      { id: 'site-2', name: 'Showroom' },
      { id: 'site-3', name: 'Depot' },
      { id: 'site-4', name: 'Yard' },
      { id: 'site-5' },
      { id: 'site-6' },
    ],
  });
  assert.equal(model.sites.length, 4);
  assert.ok(model.unavailable.includes('sites'));
  assert.ok(!model.summary.includes('All 4 sites'));
});

test('a site tone is unknown when nothing about it could be read', () => {
  const model = projectHome({ ...empty, sites: [{ id: 'site-1', name: 'Warehouse' }] });
  assert.equal(model.sites[0].tone, 'unknown');
});

test('a degraded camera raises the site tone and is never folded into all clear', () => {
  // contracts.ts:303 admits exactly online | offline | degraded, and projection.ts:65-74
  // funnels everything else into 'degraded'. It is a known fault, so it can be neither
  // "Status unknown" nor "All clear".
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    cameras: [
      { id: 'camera-1', siteId: 'site-1', status: 'online' },
      { id: 'camera-2', siteId: 'site-1', status: 'degraded' },
    ],
  });
  assert.equal(model.sites[0].tone, 'warning');
  assert.equal(model.sites[0].camerasOnline, 1);
  assert.equal(model.sites[0].camerasTotal, 2);
  assert.equal(model.sitesNeedingAttention, 1);
  assert.equal(model.attention.length, 1);
  assert.equal(model.attention[0].kind, 'camera-fault');
});

test('a status the client does not recognise is still a fault, not unknown', () => {
  // The server has already mapped anything it could not classify to 'degraded', so a
  // value like this arriving at all is a fault rather than an absence of information.
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    cameras: [{ id: 'camera-1', siteId: 'site-1', status: 'provisioning' }],
  });
  assert.equal(model.sites[0].tone, 'warning');
  assert.notEqual(model.sites[0].tone, 'unknown');
});

test('a site with every camera offline is never reported as all clear', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    cameras: [
      { id: 'camera-1', siteId: 'site-1', status: 'offline' },
      { id: 'camera-2', siteId: 'site-1', status: 'offline' },
    ],
  });
  assert.equal(model.sites[0].tone, 'warning');
  assert.equal(model.sites[0].camerasOnline, 0);
});

test('a site with an open critical alert reads as danger', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    alerts: [{ id: 'alert-1', siteId: 'site-1', status: 'open', severity: 'critical' }],
  });
  assert.equal(model.sites[0].tone, 'danger');
  assert.equal(model.sites[0].openAlerts, 1);
});

test('a site with every camera online and no alerts reads as healthy', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    cameras: [{ id: 'camera-1', siteId: 'site-1', status: 'online' }],
  });
  assert.equal(model.sites[0].tone, 'healthy');
});

test('no site claims health while a source is missing', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    cameras: [{ id: 'camera-1', siteId: 'site-1', status: 'online' }],
    failed: ['alerts'],
  });
  assert.equal(model.sites[0].tone, 'unknown');
});

test('sites needing attention is unknown, not zero, when no site health is known', () => {
  // Every source failing makes every tone 'unknown', which used to count zero sites
  // needing attention and render a confident "0" over a portfolio nobody could see.
  const model = projectHome({
    ...empty,
    sites: [
      { id: 'site-1', name: 'Warehouse' },
      { id: 'site-2', name: 'Showroom' },
    ],
    failed: ['cameras', 'alerts'],
  });
  assert.equal(model.sites[0].tone, 'unknown');
  assert.equal(model.sitesNeedingAttention, null);
  assert.notEqual(model.sitesNeedingAttention, 0);
});

test('a capped camera page reports a floor, never a confident total', () => {
  const cameras = Array.from({ length: 50 }, (_, index) => ({
    id: `camera-${index}`,
    siteId: 'site-1',
    status: 'online',
  }));
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    cameras,
    capped: { sites: false, cameras: true },
  });
  assert.equal(model.camerasPartial, true);
  assert.equal(model.camerasTotal, 50);
  // Per-site counts are withheld: 50 rows spread across a portfolio understate every
  // site, and "12 of 14" would be a total the payload does not support.
  assert.equal(model.sites[0].camerasTotal, null);
  assert.equal(model.sites[0].camerasOnline, null);
  assert.equal(model.sites[0].tone, 'unknown');
});

test('a capped site page never claims how many sites the tenant has', () => {
  const sites = Array.from({ length: 50 }, (_, index) => ({
    id: `site-${index}`,
    name: `Site ${index}`,
  }));
  const model = projectHome({ ...empty, sites, capped: { sites: true, cameras: false } });
  assert.ok(!model.summary.includes('50'));
  assert.ok(!model.summary.includes('look normal'));
});

test('attention merges alerts and camera faults, most severe first', () => {
  const model = projectHome({
    ...empty,
    alerts: [
      {
        id: 'alert-1',
        status: 'open',
        severity: 'critical',
        title: 'Perimeter breach',
        typeKey: 'perimeter_breach',
        hasPreview: false,
        hasClip: false,
      },
    ],
    cameras: [{ id: 'camera-2', status: 'offline' }],
  });
  assert.equal(model.attention.length, 2);
  assert.equal(model.attention[0].kind, 'urgent-alert');
  assert.equal(model.attention[1].kind, 'camera-fault');
  assert.equal(model.attention[1].detail, 'Rear Door');
});

test('a failed alerts fetch never produces a reassuring summary', () => {
  // The defect four reviews found: useHomeModel did `alerts.ok ? alerts.data : []`,
  // so an errored alerts request rendered "All 4 sites look normal." with a tick.
  const model = projectHome({
    ...empty,
    sites: [
      { id: 'site-1', name: 'Warehouse' },
      { id: 'site-2', name: 'Showroom' },
      { id: 'site-3', name: 'Depot' },
      { id: 'site-4', name: 'Yard' },
    ],
    failed: ['alerts'],
  });
  assert.deepEqual(model.unavailable, ['alerts']);
  assert.ok(!model.summary.includes('normal'));
  assert.equal(
    model.summary,
    'Some information could not be loaded, so this is not the full picture.',
  );
});

test('the summary reflects what was actually found when every source answered', () => {
  assert.equal(
    projectHome({ ...empty, sites: [{ id: 'site-1', name: 'Warehouse' }] }).summary,
    'Your site looks normal.',
  );
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/home/homeProjection.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/home/homeProjection.ts
import { readCameraHealth } from '../state/cameraHealth';
import { type NameMaps } from '../state/nameResolution';
import { readString } from '../state/records';
import {
  attentionFromAlert,
  attentionFromCameraFault,
  rankAttention,
  summariseAttention,
  type AttentionItem,
} from './attentionRanking';

export type SiteTone = 'healthy' | 'warning' | 'danger' | 'unknown';

export type SiteSummary = {
  id: string;
  name: string;
  camerasOnline: number | null;
  camerasTotal: number | null;
  openAlerts: number | null;
  tone: SiteTone;
};

export type HomeModel = {
  summary: string;
  attention: AttentionItem[];
  camerasOnline: number | null;
  camerasTotal: number | null;
  camerasPartial: boolean;
  openAlerts: number | null;
  sitesNeedingAttention: number | null;
  sites: SiteSummary[];
  unavailable: string[];
};

function isOpen(alert: unknown): boolean {
  // 'status' only: projectedAlertSchema is .strict() and has no 'state'.
  return readString(alert, 'status') === 'open';
}

// Online is counted only where the status string actually parsed. When nothing parsed
// the count is unknown, because "0 of 21 cameras online" is a fault report the payload
// does not support - "\u2014 of 21" is the truth.
function countOnline(rows: unknown[]): number | null {
  const states = rows.map(readCameraHealth);
  return states.some((state) => state !== null)
    ? states.filter((state) => state === 'online').length
    : null;
}

function toneForSite(openAlerts: number, faultyCameras: number, known: boolean): SiteTone {
  // A fault outranks ignorance: a camera the server reports as offline or degraded is a
  // fact even when the rest of the picture is not. But "healthy" is a claim, so it
  // needs `known`.
  if (openAlerts > 0) return 'danger';
  if (faultyCameras > 0) return 'warning';
  if (!known) return 'unknown';
  return 'healthy';
}

export function projectHome(input: {
  names: NameMaps;
  sites: unknown[];
  cameras: unknown[];
  alerts: unknown[];
  alertAggregate: { byStatus: Array<{ status: string; count: number }> } | null;
  failed: readonly string[];
  capped: { sites: boolean; cameras: boolean };
}): HomeModel {
  const { names, sites, cameras, alerts, alertAggregate, failed, capped } = input;

  // A count is only claimed when there was something to count. Otherwise it stays unknown.
  // When the page was capped the number is a floor, which `camerasPartial` says out loud
  // so the screen can render "50+" instead of a total the payload does not support.
  const camerasTotal = cameras.length > 0 ? cameras.length : null;
  const camerasOnline = countOnline(cameras);

  // The headline open-alert count is the server's rollup. Counting the alerts list
  // instead would silently cap the headline at one page of 50 and call it the total.
  const openAlerts =
    alertAggregate?.byStatus.find((entry) => entry.status === 'open')?.count ?? null;

  const siteSummaries: SiteSummary[] = [];
  for (const site of sites) {
    const id = readString(site, 'id', 'siteId');
    // listSites is the one endpoint that genuinely carries a human name (ground truth section 1).
    const name = readString(site, 'name', 'label', 'displayName');
    // A site we cannot name would have to be shown as an identifier, so it is omitted.
    if (!id || !name) continue;

    const siteCameras = cameras.filter((camera) => readString(camera, 'siteId') === id);
    const siteAlerts = alerts.filter(
      (alert) => readString(alert, 'siteId') === id && isOpen(alert),
    );
    // Offline and degraded are both faults. Only a status that could not be read at all
    // is unknown, and unknown is never counted as a fault.
    const faulty = siteCameras.filter((camera) => {
      const health = readCameraHealth(camera);
      return health === 'offline' || health === 'degraded';
    }).length;
    // Health may only be claimed when every source answered in full and at least one of
    // them said something readable about this site. Otherwise the card reads "unknown"
    // rather than "All clear" - which is what it printed over a site with every
    // camera down, because a boolean `online` field the API never sends read as null.
    // A capped camera page has not answered in full: this site may own cameras that
    // never arrived, so it cannot be called clear either.
    const known =
      failed.length === 0 &&
      !capped.cameras &&
      (siteCameras.some((camera) => readCameraHealth(camera) !== null) || siteAlerts.length > 0);

    siteSummaries.push({
      id,
      name,
      // A capped camera page cannot be attributed per site: whatever share of the 50
      // rows landed here understates the site, so the counts are withheld rather than
      // stated as totals. The fault count above still stands, because a camera that did
      // arrive and is down is a fact.
      camerasTotal: !capped.cameras && siteCameras.length > 0 ? siteCameras.length : null,
      camerasOnline: capped.cameras ? null : countOnline(siteCameras),
      openAlerts: siteAlerts.length > 0 ? siteAlerts.length : null,
      tone: toneForSite(siteAlerts.length, faulty, known),
    });
  }

  const attention = rankAttention(
    [
      ...alerts.filter(isOpen).map((alert) => attentionFromAlert(names, alert)),
      ...cameras.map((camera) => attentionFromCameraFault(names, camera)),
    ].filter((item): item is AttentionItem => item !== null),
  );

  // A site dropped for having no name is a site the app cannot see, which makes any
  // portfolio-wide statement incomplete in exactly the way a failed fetch does.
  const unavailable = Array.from(
    new Set(sites.length > siteSummaries.length ? [...failed, 'sites'] : failed),
  );

  // A site whose health is unknown is not a site with nothing wrong. When no site's
  // health could be established the answer is "we do not know", which is null, and the
  // screen renders that as a dash. Returning 0 put a confident "0 sites need attention"
  // on top of a Home that had read nothing at all.
  const knownSites = siteSummaries.filter((site) => site.tone !== 'unknown');
  const needingAttention =
    knownSites.length > 0
      ? knownSites.filter((site) => site.tone === 'danger' || site.tone === 'warning').length
      : null;

  return {
    // The site count is every site the tenant has, not just the ones that survived the
    // name filter. Counting the survivors let a 6-site tenant read "All 4 sites look
    // normal." - a confident claim about a portfolio the app could not fully see.
    // A capped site page is not a count either, so it goes in as null rather than as
    // the size of page one.
    summary: summariseAttention(
      attention,
      !capped.sites && sites.length > 0 ? sites.length : null,
      unavailable,
    ),
    attention,
    camerasOnline,
    camerasTotal,
    camerasPartial: capped.cameras,
    openAlerts,
    sitesNeedingAttention: needingAttention,
    sites: siteSummaries,
    unavailable,
  };
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/home/homeProjection.contract.test.mjs`
  Expected: PASS — twenty tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/home/
git commit -m "feat(mobile): project portfolio home from real mobile API payloads"
```

---

## Task 3: Shell chrome — AppShell, TopBar, ScopeSelector

This task creates `TopBar.tsx`, `AppShell.tsx` and `ScopeSelector.tsx`, and it creates them
**already in the end state foundation revision R7 Step 1 describes**: the title is
rendered, `onBack` renders a 44×44 labelled back control, and the site list comes from
`useServices()` rather than from a prop every screen has to thread. R7's Files block lists only
`routes.ts` and `linking.ts`, and its ordering note already says Step 1 is the end state the
shell/home plan must produce — these three files are where that end state is written.

**Files:**

- Create: `apps/mobile/src/redesign-v2/design-system/components/TopBar.tsx`
- Create: `apps/mobile/src/redesign-v2/design-system/components/ScopeSelector.tsx`
- Create: `apps/mobile/src/redesign-v2/design-system/components/AppShell.tsx`
- Modify: `apps/mobile/src/redesign-v2/design-system/components/index.ts`
- Test: `apps/mobile/tests/render/v2/shell.render.test.tsx`

**Interfaces:**

- Consumes: `useTheme`, `IconButton`, `useScope`, `scopeLabel`, `Scope`, `ALL_SITES`;
  `useServices` from `state/ServicesContext` (R6), which supplies
  `sites: Array<{ id: string; name: string }>` and `onOpenAccount: () => void`.
- Produces:

```ts
export function ScopeSelector(): JSX.Element; // reads sites from context
export function TopBar(props: {
  title: string;
  onBack?: () => void;
  trailing?: React.ReactNode;
}): JSX.Element;
export function AppShell(props: {
  title: string;
  onBack?: () => void;
  trailing?: React.ReactNode;
  children: React.ReactNode;
}): JSX.Element;
```

No `sites` prop and no `onOpenAccount` prop: both come from `useServices()`. The previous version
made every screen take `sites` and pushed `sites={[]}` through the pushed screens, which silently
disabled the scope selector on every screen but one.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/shell.render.test.tsx
import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AppShell } from '../../../src/redesign-v2/design-system/components';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

// listSites is the one endpoint that carries a real name: veyvizPorts.contract.test.mjs
// returns [{ id: 'site-1', name: 'HQ' }]. Ids here are shaped like the real ones so the
// "never render an identifier" assertion is meaningful.
const sites = [
  { id: 'site-1', name: 'Warehouse' },
  { id: 'site-2', name: 'Showroom' },
];

const onOpenAccount = jest.fn();

const wrap = (node: React.ReactElement) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={{ sites, onOpenAccount } as never}>
        <ScopeProvider>{node}</ScopeProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

describe('v2 shell', () => {
  beforeEach(() => onOpenAccount.mockClear());

  it('renders the title it is given', () => {
    const view = wrap(
      <AppShell title="Home">
        <Text>content</Text>
      </AppShell>,
    );
    expect(view.getByText('Home')).toBeTruthy();
    expect(view.getByText('content')).toBeTruthy();
  });

  it('starts scoped to all sites and shows the scope as a human label', () => {
    const view = wrap(
      <AppShell title="Home">
        <Text>content</Text>
      </AppShell>,
    );
    expect(view.getByText('All sites')).toBeTruthy();
    expect(view.queryByText('site-1')).toBeNull();
  });

  it('narrows the scope to a named site taken from context, not from a prop', () => {
    const view = wrap(
      <AppShell title="Home">
        <Text>content</Text>
      </AppShell>,
    );
    fireEvent.press(view.getByLabelText('Change scope. Currently All sites'));
    fireEvent.press(view.getByText('Showroom'));
    expect(view.getByText('Showroom')).toBeTruthy();
  });

  it('offers the account switcher from the top bar', () => {
    const view = wrap(
      <AppShell title="Home">
        <Text>content</Text>
      </AppShell>,
    );
    fireEvent.press(view.getByLabelText('Account and workspace'));
    expect(onOpenAccount).toHaveBeenCalled();
  });

  it('gives a pushed screen a visible way back, and shows none without one', () => {
    const onBack = jest.fn();
    const pushed = wrap(
      <AppShell title="Warehouse" onBack={onBack}>
        <Text>content</Text>
      </AppShell>,
    );
    fireEvent.press(pushed.getByLabelText('Go back'));
    expect(onBack).toHaveBeenCalled();

    const root = wrap(
      <AppShell title="Home">
        <Text>content</Text>
      </AppShell>,
    );
    expect(root.queryByLabelText('Go back')).toBeNull();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/shell.render.test.tsx`
  Expected: FAIL — modules do not exist.

- [ ] **Step 3: Write `ScopeSelector.tsx`**

```tsx
// apps/mobile/src/redesign-v2/design-system/components/ScopeSelector.tsx
import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { ALL_SITES, scopeLabel, useScope, type Scope } from '../../state/ScopeContext';
import { useServices } from '../../state/ServicesContext';
import { useTheme } from '../theme';

export function ScopeSelector() {
  const theme = useTheme();
  // Sites come from the services seam, so every screen scopes correctly without
  // threading a prop - and no screen can quietly pass an empty list.
  const { sites } = useServices();
  const { scope, setScope } = useScope();
  const [open, setOpen] = useState(false);
  const label = scopeLabel(scope);

  function choose(next: Scope) {
    setScope(next);
    setOpen(false);
  }

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Change scope. Currently ${label}`}
        onPress={() => setOpen(true)}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          minHeight: theme.touch.minimum,
        }}
      >
        <Text
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.body,
            fontWeight: theme.fontWeight.semibold,
          }}
        >
          {label}
        </Text>
        <MaterialIcons name={'expand-more' as never} size={20} color={theme.color.text2} />
      </Pressable>

      {/* Selection lives in a bottom sheet, in the thumb zone rather than a top-right menu. */}
      <Modal animationType="slide" transparent visible={open} onRequestClose={() => setOpen(false)}>
        <Pressable
          accessibilityLabel="Close scope selection"
          onPress={() => setOpen(false)}
          style={{ flex: 1, backgroundColor: theme.color.scrim, justifyContent: 'flex-end' }}
        >
          <View
            style={{
              backgroundColor: theme.color.surface,
              borderTopLeftRadius: theme.radius.xl,
              borderTopRightRadius: theme.radius.xl,
              padding: theme.spacing.md,
              gap: theme.spacing.xs,
            }}
          >
            <Text
              style={{
                color: theme.color.text,
                fontSize: theme.fontSize.section,
                fontWeight: theme.fontWeight.bold,
              }}
            >
              Show
            </Text>
            <ScrollView>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="All sites"
                onPress={() => choose(ALL_SITES)}
                style={{ minHeight: theme.touch.minimum, justifyContent: 'center' }}
              >
                <Text style={{ color: theme.color.text, fontSize: theme.fontSize.body }}>
                  All sites
                </Text>
              </Pressable>
              {sites.map((site) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={site.name}
                  key={site.id}
                  onPress={() => choose({ kind: 'site', siteId: site.id, siteName: site.name })}
                  style={{ minHeight: theme.touch.minimum, justifyContent: 'center' }}
                >
                  <Text style={{ color: theme.color.text, fontSize: theme.fontSize.body }}>
                    {site.name}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>
    </>
  );
}
```

- [ ] **Step 4: Write `TopBar.tsx` and `AppShell.tsx`**

```tsx
// apps/mobile/src/redesign-v2/design-system/components/TopBar.tsx
import React from 'react';
import { Text, View } from 'react-native';

import { useServices } from '../../state/ServicesContext';
import { useTheme } from '../theme';
import { IconButton } from './IconButton';
import { ScopeSelector } from './ScopeSelector';

export function TopBar({
  title,
  onBack,
  trailing,
}: {
  title: string;
  onBack?: () => void;
  trailing?: React.ReactNode;
}) {
  const theme = useTheme();
  const { onOpenAccount } = useServices();
  return (
    <View
      style={{
        paddingHorizontal: theme.spacing.md,
        paddingVertical: theme.spacing.xs,
        backgroundColor: theme.color.bg,
        borderBottomWidth: 1,
        borderBottomColor: theme.color.border,
        gap: theme.spacing.xxs,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <ScopeSelector />
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          {trailing}
          <IconButton
            accessibilityLabel="Account and workspace"
            icon="account-circle"
            onPress={onOpenAccount}
          />
        </View>
      </View>

      {/* A pushed screen must have a visible way back; a root tab must not pretend to. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xxs }}>
        {onBack ? (
          <IconButton accessibilityLabel="Go back" icon="arrow-back" onPress={onBack} />
        ) : null}
        <Text
          accessibilityRole="header"
          numberOfLines={2}
          style={{
            color: theme.color.text,
            flexShrink: 1,
            fontSize: theme.fontSize.section,
            fontWeight: theme.fontWeight.bold,
          }}
        >
          {title}
        </Text>
      </View>
    </View>
  );
}
```

`IconButton` already enforces the 44×44 minimum target and takes `accessibilityLabel`, so the back
control needs no special sizing here.

```tsx
// apps/mobile/src/redesign-v2/design-system/components/AppShell.tsx
import React from 'react';
import { View } from 'react-native';

import { useTheme } from '../theme';
import { TopBar } from './TopBar';

export function AppShell({
  title,
  onBack,
  children,
  trailing,
}: {
  title: string;
  onBack?: () => void;
  children: React.ReactNode;
  trailing?: React.ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: theme.color.bg }}>
      {/* `title` is rendered, not accepted and discarded. Fifteen screens passed a
          title into the previous version and none of them ever appeared on screen. */}
      <TopBar title={title} onBack={onBack} trailing={trailing} />
      <View style={{ flex: 1 }}>{children}</View>
    </View>
  );
}
```

- [ ] **Step 5: Export, run tests and verify they pass**

  Add `TopBar`, `ScopeSelector` and `AppShell` to `components/index.ts`.

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/shell.render.test.tsx`
  Expected: PASS — five tests.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/redesign-v2/design-system/components/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 app shell, top bar and scope selector"
```

---

## Task 4: AttentionCard and SiteCard

**Files:**

- Create: `apps/mobile/src/redesign-v2/home/components/AttentionCard.tsx`
- Create: `apps/mobile/src/redesign-v2/home/components/SiteCard.tsx`
- Create: `apps/mobile/src/redesign-v2/home/components/index.ts`
- Test: `apps/mobile/tests/render/v2/home-cards.render.test.tsx`

**Interfaces:**

- Consumes: `useTheme`, `StatusPill`, `FreshnessLabel` and `formatCountLabel` from the design
  system; `AttentionItem` and `SiteSummary` from sibling Home modules.
- Produces:
  - `AttentionCard({ item, onPress })`
  - `SiteCard({ site, onPress })`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/home-cards.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AttentionCard, SiteCard } from '../../../src/redesign-v2/home/components';

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

const item = {
  id: 'alert-1',
  kind: 'urgent-alert' as const,
  title: 'Perimeter breach',
  detail: 'Main Gate \u00B7 Warehouse',
  occurredAt: null,
  severityRank: 0,
  target: { screen: 'AlertDetail' as const, alertId: 'alert-1' },
};

describe('v2 home cards', () => {
  it('states the incident, where it happened, and opens it in one tap', () => {
    const onPress = jest.fn();
    const view = wrap(<AttentionCard item={item} onPress={onPress} />);
    expect(view.getByText('Perimeter breach')).toBeTruthy();
    expect(view.getByText('Main Gate \u00B7 Warehouse')).toBeTruthy();
    fireEvent.press(view.getByRole('button'));
    expect(onPress).toHaveBeenCalledWith(item);
  });

  it('never invents a time for an incident with none', () => {
    const view = wrap(<AttentionCard item={item} onPress={jest.fn()} />);
    expect(view.getByText('Last seen \u2014 unknown')).toBeTruthy();
  });

  it('labels a camera fault in human words', () => {
    const view = wrap(
      <AttentionCard
        item={{ ...item, kind: 'camera-fault', title: 'Camera unavailable' }}
        onPress={jest.fn()}
      />,
    );
    expect(view.getByText('Camera unavailable')).toBeTruthy();

    // A degraded camera is the same kind of card with its own words. It must never be
    // dropped or shown as "unknown": the server only sends 'degraded' for a real fault.
    const degraded = wrap(
      <AttentionCard
        item={{ ...item, kind: 'camera-fault', title: 'Camera not working properly' }}
        onPress={jest.fn()}
      />,
    );
    expect(degraded.getByText('Camera not working properly')).toBeTruthy();
  });

  it('shows a site with unknown health as a dash, not zero', () => {
    const view = wrap(
      <SiteCard
        site={{
          id: 's1',
          name: 'Warehouse',
          camerasOnline: null,
          camerasTotal: null,
          openAlerts: null,
          tone: 'unknown',
        }}
        onPress={jest.fn()}
      />,
    );
    expect(view.getByText('Warehouse')).toBeTruthy();
    expect(view.getByText('\u2014 of \u2014 cameras online')).toBeTruthy();
    expect(view.queryByText('0 of 0 cameras online')).toBeNull();
  });

  it('shows a healthy site with real counts', () => {
    const view = wrap(
      <SiteCard
        site={{
          id: 's1',
          name: 'Warehouse',
          camerasOnline: 12,
          camerasTotal: 14,
          openAlerts: null,
          tone: 'healthy',
        }}
        onPress={jest.fn()}
      />,
    );
    expect(view.getByText('12 of 14 cameras online')).toBeTruthy();
    expect(view.getByText('All clear')).toBeTruthy();
  });

  it('shows a site needing attention with its open alert count', () => {
    const view = wrap(
      <SiteCard
        site={{
          id: 's1',
          name: 'Warehouse',
          camerasOnline: 12,
          camerasTotal: 14,
          openAlerts: 2,
          tone: 'danger',
        }}
        onPress={jest.fn()}
      />,
    );
    expect(view.getByText('2 need attention')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/home-cards.render.test.tsx`
  Expected: FAIL — modules do not exist.

- [ ] **Step 3: Write `AttentionCard.tsx`**

```tsx
// apps/mobile/src/redesign-v2/home/components/AttentionCard.tsx
import React from 'react';
import { Pressable, Text, View } from 'react-native';

import { FreshnessLabel, StatusPill, type StatusTone } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import type { AttentionItem, AttentionKind } from '../attentionRanking';

const KIND_PRESENTATION: Record<AttentionKind, { tone: StatusTone; icon: string; label: string }> =
  {
    'urgent-alert': { tone: 'danger', icon: 'error', label: 'Urgent' },
    'watchlist-match': { tone: 'intel', icon: 'person-search', label: 'Watchlist' },
    'camera-fault': { tone: 'warning', icon: 'videocam-off', label: 'Needs attention' },
    'vehicle-activity': { tone: 'intel', icon: 'directions-car', label: 'Vehicle' },
  };

export function AttentionCard({
  item,
  onPress,
}: {
  item: AttentionItem;
  onPress: (item: AttentionItem) => void;
}) {
  const theme = useTheme();
  const presentation = KIND_PRESENTATION[item.kind];

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.title}. ${item.detail}`}
      onPress={() => onPress(item)}
      style={({ pressed }) => ({
        gap: theme.spacing.xs,
        padding: theme.spacing.md,
        minHeight: theme.touch.minimum,
        borderRadius: theme.radius.lg,
        borderWidth: 1,
        borderColor: theme.color.border,
        backgroundColor: theme.color.surface,
        transform: [{ scale: pressed ? 0.98 : 1 }],
      })}
    >
      <StatusPill icon={presentation.icon} label={presentation.label} tone={presentation.tone} />
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.section,
          fontWeight: theme.fontWeight.bold,
        }}
      >
        {item.title}
      </Text>
      {item.detail ? (
        <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>
          {item.detail}
        </Text>
      ) : null}
      <View>
        <FreshnessLabel observedAt={item.occurredAt} />
      </View>
    </Pressable>
  );
}
```

- [ ] **Step 4: Write `SiteCard.tsx`**

```tsx
// apps/mobile/src/redesign-v2/home/components/SiteCard.tsx
import React from 'react';
import { Pressable, Text } from 'react-native';

import { StatusPill, type StatusTone } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import { formatCountLabel } from '../../state/resourceState';
import type { SiteSummary } from '../homeProjection';

const TONE_PRESENTATION: Record<
  SiteSummary['tone'],
  { tone: StatusTone; icon: string; label: string }
> = {
  healthy: { tone: 'healthy', icon: 'check-circle', label: 'All clear' },
  warning: { tone: 'warning', icon: 'warning', label: 'Needs attention' },
  danger: { tone: 'danger', icon: 'error', label: 'Needs attention' },
  unknown: { tone: 'neutral', icon: 'help-outline', label: 'Status unknown' },
};

export function SiteCard({
  site,
  onPress,
}: {
  site: SiteSummary;
  onPress: (site: SiteSummary) => void;
}) {
  const theme = useTheme();
  const presentation = TONE_PRESENTATION[site.tone];
  // An unknown count renders as a dash, so "we do not know" never reads as "none".
  const cameras = `${formatCountLabel(site.camerasOnline)} of ${formatCountLabel(site.camerasTotal)} cameras online`;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${site.name}. ${presentation.label}. ${cameras}`}
      onPress={() => onPress(site)}
      style={({ pressed }) => ({
        gap: theme.spacing.xs,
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
        {site.name}
      </Text>
      <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>{cameras}</Text>
      <StatusPill
        icon={presentation.icon}
        label={
          site.openAlerts !== null && site.openAlerts > 0
            ? `${site.openAlerts} need attention`
            : presentation.label
        }
        tone={presentation.tone}
      />
    </Pressable>
  );
}
```

- [ ] **Step 5: Export, run tests and verify they pass**

  Create `home/components/index.ts` exporting `AttentionCard` and `SiteCard`.

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/home-cards.render.test.tsx`
  Expected: PASS — six tests.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/redesign-v2/home/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 attention and site cards"
```

---

## Task 5: Portfolio Home screen

**Files:**

- Create: `apps/mobile/src/redesign-v2/home/PortfolioHomeScreen.tsx`
- Test: `apps/mobile/tests/render/v2/portfolio-home.render.test.tsx`

**Interfaces:**

- Consumes: `AppShell`, `AttentionCard`, `SiteCard`, `MetricCard`, `SectionHeader`,
  `ResourceBoundary`, `EmptyState`, `HomeModel`.
- Produces:

```ts
export function PortfolioHomeScreen(props: {
  state: ResourceState<HomeModel>;
  greeting: string;
  onOpenAttention: (item: AttentionItem) => void;
  onOpenAttentionCentre: () => void;
  onOpenSite: (site: SiteSummary) => void;
  onRetry: () => void;
}): JSX.Element;
```

No `sites` and no `onOpenAccount`: `AppShell` reads both from `useServices()`.

**Corrected 2026-07-27:** this signature originally carried `onOpenInsights`. It does not, and
must not. Insights is a top-bar button in the design (prototype line 217), not a tab and not a
section action.

**Re-verified 2026-07-28 against the tree — the 2026-07-27 wording was already out of date.**
Home does **not** pass `trailing={<InsightsButton />}` to `AppShell`, and does not render
`AppShell` at all. The design gives Home no title bar (the greeting is the title, backlog row
H15), so Home has its own header: `home/components/HomeHeader.tsx`, which holds the workspace
badge on the left and `<InsightsButton />` plus the notification bell on the right, and which
imports `InsightsButton` from `../../insights/InsightsOverlay` at `:15`. The screen's props are
therefore `greeting`, `hasUnreadNotifications`, `onOpenAttention`, `onOpenBusiness`,
`onOpenNotifications`, `onOpenSite`, `onRetry`, `state`. `AppShell trailing` remains the correct
pattern on Alerts, Live and Plates — just not here.

The screen is presentational: it receives an already-resolved `ResourceState`. The container that
calls `useResource` is Task 8, which keeps this screen render-testable without mocking the network.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/portfolio-home.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { PortfolioHomeScreen } from '../../../src/redesign-v2/home/PortfolioHomeScreen';

const model = {
  summary: '1 thing needs your attention.',
  attention: [
    {
      id: 'alert-1',
      kind: 'urgent-alert' as const,
      title: 'Perimeter breach',
      detail: 'Main Gate \u00B7 Warehouse',
      occurredAt: null,
      severityRank: 0,
      target: { screen: 'AlertDetail' as const, alertId: 'alert-1' },
    },
  ],
  camerasOnline: 18,
  camerasTotal: 21,
  camerasPartial: false,
  openAlerts: 2,
  sitesNeedingAttention: 1,
  sites: [
    {
      id: 'site-1',
      name: 'Warehouse',
      camerasOnline: 12,
      camerasTotal: 14,
      openAlerts: 2,
      tone: 'danger' as const,
    },
  ],
  unavailable: [],
};

const props = {
  greeting: 'Good evening',
  onOpenAttention: jest.fn(),
  onOpenAttentionCentre: jest.fn(),
  onOpenSite: jest.fn(),
  onRetry: jest.fn(),
};

const services = { sites: [{ id: 'site-1', name: 'Warehouse' }], onOpenAccount: jest.fn() };

const wrap = (node: React.ReactElement, granted: string[] = ['live']) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={granted}>
          <ScopeProvider>{node}</ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

describe('PortfolioHomeScreen', () => {
  it('leads with what needs attention, not with a grid of statistics', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
      />,
    );
    expect(view.getByText('1 thing needs your attention.')).toBeTruthy();
    expect(view.getByText('Needs your attention')).toBeTruthy();
    expect(view.getByText('Perimeter breach')).toBeTruthy();
  });

  it('shows portfolio health with real values', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
      />,
    );
    expect(view.getByText('18')).toBeTruthy();
    expect(view.getByText('2')).toBeTruthy();
    // The total lives in the caption so it can be qualified when it is only a floor.
    expect(view.getByText('of 21')).toBeTruthy();
  });

  it('marks a camera total taken off a capped page as a floor', () => {
    // getCameras is paged at DEFAULT_PAGE_LIMIT = 50 exactly as getAlerts is. A
    // 200-camera tenant must never read "18 of 50" as though 50 were the total.
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{
          status: 'partial',
          data: { ...model, camerasOnline: 18, camerasTotal: 50, camerasPartial: true },
          error: null,
          truncated: { shown: 50 },
        }}
      />,
    );
    expect(view.getByText('of 50+')).toBeTruthy();
  });

  it('shows sites needing attention as unknown, not zero, when no site health is known', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{
          status: 'ready',
          data: { ...model, sitesNeedingAttention: null },
          error: null,
          truncated: null,
        }}
      />,
    );
    expect(view.getByText('Sites needing attention')).toBeTruthy();
    // A portfolio nobody could read is not a portfolio with nothing wrong in it.
    expect(view.queryByText('0')).toBeNull();
  });

  it('reassures rather than alarms when nothing needs attention', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{
          status: 'ready',
          data: { ...model, attention: [], summary: 'All 4 sites look normal.' },
          error: null,
          truncated: null,
        }}
      />,
    );
    expect(view.getByText('All 4 sites look normal.')).toBeTruthy();
    expect(view.getByText('Nothing needs your attention right now.')).toBeTruthy();
  });

  it('never shows a green all-clear on top of a source that failed', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{
          status: 'partial',
          data: {
            ...model,
            attention: [],
            summary: 'Some information could not be loaded, so this is not the full picture.',
            openAlerts: null,
            unavailable: ['alerts'],
          },
          error: null,
          truncated: { shown: 1 },
        }}
      />,
    );
    expect(view.queryByText(/look normal/)).toBeNull();
    expect(view.queryByText('Nothing needs your attention right now.')).toBeNull();
    expect(view.getByText('Alerts could not be loaded.')).toBeTruthy();
    // An unknown count is a dash, never a zero.
    expect(view.getByText('\u2014')).toBeTruthy();
  });

  it('opens the attention centre from the section header', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
      />,
    );
    fireEvent.press(view.getByText('See all'));
    expect(props.onOpenAttentionCentre).toHaveBeenCalled();
  });

  it('tells the user it is offline rather than showing an empty portfolio', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{ status: 'offline', data: null, error: null, truncated: null }}
      />,
    );
    expect(view.getByText("You're offline")).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/portfolio-home.render.test.tsx`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```tsx
// apps/mobile/src/redesign-v2/home/PortfolioHomeScreen.tsx
import React from 'react';
import { ScrollView, Text, View } from 'react-native';

import {
  AppShell,
  EmptyState,
  MetricCard,
  ResourceBoundary,
  SectionHeader,
} from '../design-system/components';
import { AttentionCard, SiteCard } from './components';
import { useTheme } from '../design-system/theme';
import type { ResourceState } from '../state/resourceState';
import type { AttentionItem } from './attentionRanking';
import type { HomeModel, SiteSummary } from './homeProjection';

export function PortfolioHomeScreen({
  state,
  greeting,
  onOpenAttention,
  onOpenAttentionCentre,
  onOpenSite,
  onRetry,
}: {
  state: ResourceState<HomeModel>;
  greeting: string;
  onOpenAttention: (item: AttentionItem) => void;
  onOpenAttentionCentre: () => void;
  onOpenSite: (site: SiteSummary) => void;
  onRetry: () => void;
}) {
  const theme = useTheme();

  return (
    // Insights is the top-bar button of prototype line 217, not a tab and not a
    // section action. `InsightsButton` comes from `../insights/InsightsOverlay`.
    <AppShell title="Home" trailing={<InsightsButton />}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        <ResourceBoundary
          state={state}
          emptyTitle="Nothing to show yet"
          emptyBody="Once your sites report in, their status appears here."
          onRetry={onRetry}
        >
          {(model) => (
            <View style={{ gap: theme.spacing.md }}>
              <View>
                <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>
                  {greeting}
                </Text>
                <Text
                  style={{
                    color: theme.color.text,
                    fontSize: theme.fontSize.title,
                    fontWeight: theme.fontWeight.bold,
                  }}
                >
                  {model.summary}
                </Text>
              </View>

              {/* Naming what is missing is the difference between "nothing is wrong" and
                  "we could not check". Only one of those is true here. */}
              {model.unavailable.length > 0 ? (
                <View style={{ gap: theme.spacing.xxs }}>
                  {model.unavailable.map((source) => (
                    <Text
                      key={source}
                      style={{ color: theme.color.warning, fontSize: theme.fontSize.label }}
                    >
                      {`${source[0].toUpperCase()}${source.slice(1)} could not be loaded.`}
                    </Text>
                  ))}
                </View>
              ) : null}

              <SectionHeader
                title="Needs your attention"
                actionLabel="See all"
                onAction={onOpenAttentionCentre}
              />
              {model.attention.length === 0 && model.unavailable.length === 0 ? (
                <EmptyState
                  icon="check-circle"
                  title="Nothing needs your attention right now."
                  body="We will surface anything urgent here as soon as it happens."
                />
              ) : (
                <View style={{ gap: theme.spacing.xs }}>
                  {model.attention.map((item) => (
                    <AttentionCard item={item} key={item.id} onPress={onOpenAttention} />
                  ))}
                </View>
              )}

              {/* No action beside this header. The design's "Portfolio status"
                  header is bare (prototype line 254); the only "See all" on Home
                  belongs to Live favorites (header 266, action 267 -> tabLive). */}
              <SectionHeader title="Portfolio status" />
              <View style={{ flexDirection: 'row', gap: theme.spacing.xs }}>
                {/* The caption carries the total. When the camera page came back at the
                    server cap it reads "of 50+", because one page of 50 is a floor and
                    not a count of the tenant's cameras. */}
                <MetricCard
                  caption={
                    model.camerasTotal === null
                      ? undefined
                      : `of ${model.camerasTotal}${model.camerasPartial ? '+' : ''}`
                  }
                  label="Cameras online"
                  value={model.camerasOnline}
                />
                <MetricCard label="Open alerts" value={model.openAlerts} />
                {/* null renders as a dash: no site's health being known is not the same
                    as zero sites needing attention. */}
                <MetricCard label="Sites needing attention" value={model.sitesNeedingAttention} />
              </View>

              <SectionHeader title="Your sites" />
              <View style={{ gap: theme.spacing.xs }}>
                {model.sites.map((site) => (
                  <SiteCard key={site.id} onPress={onOpenSite} site={site} />
                ))}
              </View>
            </View>
          )}
        </ResourceBoundary>
      </ScrollView>
    </AppShell>
  );
}
```

There is no "Live cameras" section. The previous version rendered a list of non-tappable camera
names under a note saying the Live plan would replace it — and the Live plan never edits this
file, so it would have shipped as a dead list forever. Live previews on Home are a Live-group
feature, added there with a working `CameraPreviewCard`, or not at all.

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/portfolio-home.render.test.tsx`
  Expected: PASS — eight tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/home/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 portfolio home screen"
```

---

## Task 6: Attention centre and Site overview screens

Both are pushed screens, so both take `onBack` and neither takes `sites` — `AppShell` reads the
site list from `useServices()`. Task 8 mounts both; a screen this plan writes and never mounts is a
screen that does not exist.

**Files:**

- Create: `apps/mobile/src/redesign-v2/home/AttentionCentreScreen.tsx`
- Create: `apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx`
- Test: `apps/mobile/tests/render/v2/home-detail-screens.render.test.tsx`

**Interfaces:**

- Consumes: `AppShell`, `AttentionCard`, `MetricCard`, `SectionHeader`, `ResourceBoundary`,
  `EmptyState`, `SecondaryButton`, `useCapability`, `HomeModel`, `SiteSummary`, `AttentionItem`.
- Produces:

```ts
export function AttentionCentreScreen(props: {
  state: ResourceState<HomeModel>;
  onOpenAttention: (item: AttentionItem) => void;
  onBack: () => void;
  onRetry: () => void;
}): JSX.Element;

export function SiteOverviewScreen(props: {
  site: SiteSummary;
  state: ResourceState<HomeModel>;
  onOpenAttention: (item: AttentionItem) => void;
  onOpenLive: (site: SiteSummary) => void;
  onOpenRecordings: (site: SiteSummary) => void;
  onBack: () => void;
  onRetry: () => void;
}): JSX.Element;
```

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/home-detail-screens.render.test.tsx
import React from 'react';
import { render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { AttentionCentreScreen } from '../../../src/redesign-v2/home/AttentionCentreScreen';
import { SiteOverviewScreen } from '../../../src/redesign-v2/home/SiteOverviewScreen';

const item = {
  id: 'alert-1',
  kind: 'urgent-alert' as const,
  title: 'Perimeter breach',
  detail: 'Main Gate \u00B7 Warehouse',
  occurredAt: null,
  severityRank: 0,
  target: { screen: 'AlertDetail' as const, alertId: 'alert-1' },
};

const model = {
  summary: '1 thing needs your attention.',
  attention: [item],
  camerasOnline: 12,
  camerasTotal: 14,
  camerasPartial: false,
  openAlerts: 2,
  sitesNeedingAttention: 1,
  sites: [],
  unavailable: [],
};

// Sites reach AppShell through the services seam, so no screen takes a `sites` prop.
const services = { sites: [{ id: 'site-1', name: 'Warehouse' }], onOpenAccount: jest.fn() };

const wrap = (node: React.ReactElement, granted: string[] = ['live', 'recordings']) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={granted}>
          <ScopeProvider>{node}</ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

describe('v2 home detail screens', () => {
  it('lists everything needing attention', () => {
    const view = wrap(
      <AttentionCentreScreen
        state={{ status: 'ready', data: model, error: null, truncated: null }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Perimeter breach')).toBeTruthy();
  });

  it('reassures when the attention list is clear', () => {
    const view = wrap(
      <AttentionCentreScreen
        state={{
          status: 'ready',
          data: { ...model, attention: [] },
          error: null,
          truncated: null,
        }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Everything looks normal.')).toBeTruthy();
  });

  it('names the site and shows its health', () => {
    const view = wrap(
      <SiteOverviewScreen
        site={{
          id: 's1',
          name: 'Warehouse',
          camerasOnline: 12,
          camerasTotal: 14,
          openAlerts: 2,
          tone: 'danger',
        }}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecordings={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Warehouse')).toBeTruthy();
    expect(view.getByText('12')).toBeTruthy();
  });

  it('hides recordings when the tenant cannot use them', () => {
    const view = wrap(
      <SiteOverviewScreen
        site={{
          id: 's1',
          name: 'Warehouse',
          camerasOnline: 12,
          camerasTotal: 14,
          openAlerts: null,
          tone: 'healthy',
        }}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecordings={jest.fn()}
        onRetry={jest.fn()}
      />,
      ['live'],
    );
    expect(view.queryByRole('button', { name: 'View recordings' })).toBeNull();
    expect(view.getByRole('button', { name: 'Open live view' })).toBeTruthy();
  });

  it('gives both pushed screens a way back', () => {
    const centre = wrap(
      <AttentionCentreScreen
        state={{ status: 'ready', data: model, error: null, truncated: null }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(centre.getByLabelText('Go back')).toBeTruthy();

    const overview = wrap(
      <SiteOverviewScreen
        site={{
          id: 'site-1',
          name: 'Warehouse',
          camerasOnline: 12,
          camerasTotal: 14,
          openAlerts: 2,
          tone: 'danger',
        }}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecordings={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(overview.getByLabelText('Go back')).toBeTruthy();
  });

  it('does not claim a site is clear while a source is missing', () => {
    const view = wrap(
      <AttentionCentreScreen
        state={{
          status: 'partial',
          data: { ...model, attention: [], unavailable: ['alerts'] },
          error: null,
          truncated: { shown: 0 },
        }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.queryByText('Everything looks normal.')).toBeNull();
    expect(view.getByText('Alerts could not be loaded.')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/home-detail-screens.render.test.tsx`
  Expected: FAIL — modules do not exist.

- [ ] **Step 3: Write `AttentionCentreScreen.tsx`**

```tsx
// apps/mobile/src/redesign-v2/home/AttentionCentreScreen.tsx
import React from 'react';
import { ScrollView, Text, View } from 'react-native';

import { AppShell, EmptyState, ResourceBoundary } from '../design-system/components';
import { AttentionCard } from './components';
import { useTheme } from '../design-system/theme';
import type { ResourceState } from '../state/resourceState';
import type { AttentionItem } from './attentionRanking';
import type { HomeModel } from './homeProjection';

export function AttentionCentreScreen({
  state,
  onOpenAttention,
  onBack,
  onRetry,
}: {
  state: ResourceState<HomeModel>;
  onOpenAttention: (item: AttentionItem) => void;
  onBack: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  return (
    <AppShell title="Needs your attention" onBack={onBack}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        <ResourceBoundary
          state={state}
          emptyTitle="Everything looks normal."
          emptyBody="Nothing needs your attention right now."
          onRetry={onRetry}
        >
          {(model) => (
            <View style={{ gap: theme.spacing.xs }}>
              {/* Same rule as Portfolio Home: an all-clear is a claim about everything,
                  so it is only made when everything answered. */}
              {model.unavailable.map((source) => (
                <Text
                  key={source}
                  style={{ color: theme.color.warning, fontSize: theme.fontSize.label }}
                >
                  {`${source[0].toUpperCase()}${source.slice(1)} could not be loaded.`}
                </Text>
              ))}
              {model.attention.length === 0 && model.unavailable.length === 0 ? (
                <EmptyState
                  icon="check-circle"
                  title="Everything looks normal."
                  body="Nothing needs your attention right now."
                />
              ) : (
                model.attention.map((item) => (
                  <AttentionCard item={item} key={item.id} onPress={onOpenAttention} />
                ))
              )}
            </View>
          )}
        </ResourceBoundary>
      </ScrollView>
    </AppShell>
  );
}
```

- [ ] **Step 4: Write `SiteOverviewScreen.tsx`**

```tsx
// apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx
import React from 'react';
import { ScrollView, View } from 'react-native';

import {
  AppShell,
  MetricCard,
  ResourceBoundary,
  SecondaryButton,
  SectionHeader,
} from '../design-system/components';
import { AttentionCard } from './components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import type { ResourceState } from '../state/resourceState';
import type { AttentionItem } from './attentionRanking';
import type { HomeModel, SiteSummary } from './homeProjection';

export function SiteOverviewScreen({
  site,
  state,
  onOpenAttention,
  onBack,
  onOpenLive,
  onOpenRecordings,
  onRetry,
}: {
  site: SiteSummary;
  state: ResourceState<HomeModel>;
  onOpenAttention: (item: AttentionItem) => void;
  onBack: () => void;
  onOpenLive: (site: SiteSummary) => void;
  onOpenRecordings: (site: SiteSummary) => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  const liveEnabled = useCapability('live');
  const recordingsEnabled = useCapability('recordings');

  return (
    <AppShell title={site.name} onBack={onBack}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        <View style={{ flexDirection: 'row', gap: theme.spacing.xs }}>
          <MetricCard label="Cameras online" value={site.camerasOnline} />
          <MetricCard label="Open alerts" value={site.openAlerts} />
        </View>

        {/* Actions appear only when the capability really exists for this site. */}
        {liveEnabled ? (
          <SecondaryButton label="Open live view" onPress={() => onOpenLive(site)} />
        ) : null}
        {recordingsEnabled ? (
          <SecondaryButton label="View recordings" onPress={() => onOpenRecordings(site)} />
        ) : null}

        <ResourceBoundary
          state={state}
          emptyTitle="No recent incidents"
          emptyBody="Nothing has happened at this site recently."
          onRetry={onRetry}
        >
          {(model) => (
            <View style={{ gap: theme.spacing.xs }}>
              <SectionHeader title="Recent incidents" />
              {model.attention.map((item) => (
                <AttentionCard item={item} key={item.id} onPress={onOpenAttention} />
              ))}
            </View>
          )}
        </ResourceBoundary>
      </ScrollView>
    </AppShell>
  );
}
```

- [ ] **Step 5: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/home-detail-screens.render.test.tsx`
  Expected: PASS — six tests.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/redesign-v2/home/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 attention centre and site overview screens"
```

---

## Task 7: Account switcher sheet

> **Corrected 2026-07-27 — built, but not where this task says.**
> The sheet exists as `apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx` with
> `apps/mobile/tests/render/v2/workspace-switcher-sheet.render.test.tsx`, both uncommitted.
> There is no `more/AccountSwitcherSheet.tsx` and no `account-switcher.render.test.tsx`.
>
> **Re-verified 2026-07-28: it is now reachable.** `more/MoreHubScreen.tsx:185` mounts it, and
> Home's own header reaches it through `useServices().onOpenAccount` when the account has more
> than one business. The 2026-07-27 line that "no file imports either" is no longer true.
> Home no longer uses `TopBar` at all, so the `TopBar.tsx:42-46` wiring note below applies to
> Alerts, Live and Plates, not to Home.
>
> Remaining work is wiring, not building: `TopBar.tsx:42-46` still renders a generic
> `account-circle` `IconButton` calling `services.onOpenAccount`. The design's element is a
> 34×34 initials avatar plus the business name plus the line `Business · switch` and a chevron
> (prototype lines 212–215, handler `openSwitcher`), and it is the **top-left** of the bar, not
> a trailing icon.
> `useServices()` already supplies everything it needs — `workspaces`, `activeWorkspaceId`,
> `accountLabel` (`state/ServicesContext.tsx:32-35`).

**Files:**

- Built at: `apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx`
- Test: `apps/mobile/tests/render/v2/workspace-switcher-sheet.render.test.tsx`

**Interfaces:**

- Consumes: `useTheme`, `SecondaryButton`, `MobileTenantDiscovery` shape.
- Produces:
  - `AccountSwitcherSheet({ visible, accountName, workspaces, activeWorkspaceId, onSelect, onSignOut, onClose })`
    where `workspaces: Array<{ tenantId: string; displayLabel: string }>`.

  `accountName` is a person's name or email. It is **never** `session.principalId` or
  `session.sessionId` — those are opaque identifiers, and `principalId` is optional
  (`veyvizPorts.ts:36`), so an absent one previously rendered an empty string where a name belongs.
  Task 8 supplies `services.accountLabel`, the email captured at sign-in.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/account-switcher.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AccountSwitcherSheet } from '../../../src/redesign-v2/more/AccountSwitcherSheet';

const workspaces = [
  { tenantId: 'tenant-uuid-1', displayLabel: 'KGF Studio' },
  { tenantId: 'tenant-uuid-2', displayLabel: 'Pukalakkatt Builders' },
];

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

describe('AccountSwitcherSheet', () => {
  it('lists workspaces by human name only', () => {
    const view = wrap(
      <AccountSwitcherSheet
        visible
        accountName="owner@example.com"
        workspaces={workspaces}
        activeWorkspaceId="tenant-uuid-1"
        onSelect={jest.fn()}
        onSignOut={jest.fn()}
        onClose={jest.fn()}
      />,
    );
    expect(view.getByText('KGF Studio')).toBeTruthy();
    expect(view.getByText('Pukalakkatt Builders')).toBeTruthy();
    expect(view.queryByText('tenant-uuid-1')).toBeNull();
  });

  it('switches to another workspace', () => {
    const onSelect = jest.fn();
    const view = wrap(
      <AccountSwitcherSheet
        visible
        accountName="owner@example.com"
        workspaces={workspaces}
        activeWorkspaceId="tenant-uuid-1"
        onSelect={onSelect}
        onSignOut={jest.fn()}
        onClose={jest.fn()}
      />,
    );
    fireEvent.press(view.getByLabelText('Pukalakkatt Builders'));
    expect(onSelect).toHaveBeenCalledWith(workspaces[1]);
  });

  it('offers sign out', () => {
    const onSignOut = jest.fn();
    const view = wrap(
      <AccountSwitcherSheet
        visible
        accountName="owner@example.com"
        workspaces={workspaces}
        activeWorkspaceId="tenant-uuid-1"
        onSelect={jest.fn()}
        onSignOut={onSignOut}
        onClose={jest.fn()}
      />,
    );
    fireEvent.press(view.getByRole('button', { name: 'Sign out' }));
    expect(onSignOut).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/account-switcher.render.test.tsx`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```tsx
// apps/mobile/src/redesign-v2/more/AccountSwitcherSheet.tsx
import React from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { SecondaryButton } from '../design-system/components';
import { useTheme } from '../design-system/theme';

export type Workspace = { tenantId: string; displayLabel: string };

export function AccountSwitcherSheet({
  visible,
  accountName,
  workspaces,
  activeWorkspaceId,
  onSelect,
  onSignOut,
  onClose,
}: {
  visible: boolean;
  accountName: string;
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  onSelect: (workspace: Workspace) => void;
  onSignOut: () => void;
  onClose: () => void;
}) {
  const theme = useTheme();

  return (
    <Modal animationType="slide" transparent visible={visible} onRequestClose={onClose}>
      <Pressable
        accessibilityLabel="Close account switcher"
        onPress={onClose}
        style={{ flex: 1, backgroundColor: theme.color.scrim, justifyContent: 'flex-end' }}
      >
        <View
          style={{
            backgroundColor: theme.color.surface,
            borderTopLeftRadius: theme.radius.xl,
            borderTopRightRadius: theme.radius.xl,
            padding: theme.spacing.md,
            gap: theme.spacing.sm,
          }}
        >
          <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>
            {accountName}
          </Text>

          <ScrollView>
            {workspaces.map((workspace) => {
              const active = workspace.tenantId === activeWorkspaceId;
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={workspace.displayLabel}
                  accessibilityState={{ selected: active }}
                  key={workspace.tenantId}
                  onPress={() => onSelect(workspace)}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    minHeight: theme.touch.minimum,
                  }}
                >
                  {/* Human workspace name only; the tenant identifier is never displayed. */}
                  <Text style={{ color: theme.color.text, fontSize: theme.fontSize.body }}>
                    {workspace.displayLabel}
                  </Text>
                  {active ? (
                    <MaterialIcons name={'check' as never} size={20} color={theme.color.primary} />
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>

          <SecondaryButton label="Sign out" onPress={onSignOut} />
        </View>
      </Pressable>
    </Modal>
  );
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/account-switcher.render.test.tsx`
  Expected: PASS — three tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/more/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 account and workspace switcher"
```

---

## Task 8: Home navigator and live data wiring

Connects the presentational screens to the real API and registers the Home tab.

**Files:**

- Create: `apps/mobile/src/redesign-v2/home/useHomeModel.ts`
- Create: `apps/mobile/src/redesign-v2/home/HomeNavigator.tsx`
- Modify: `apps/mobile/src/redesign-v2/navigation/tabs/HomeTab.tsx` (Step 5 only — replace R6's
  placeholder body with a one-line re-export)
- Test: `apps/mobile/tests/render/v2/home-navigator.render.test.tsx`

`AppTabs.tsx` and `RedesignV2App.tsx` are **not** modified — not here and nowhere else in this
plan. R6 writes both once and they are off-limits to every feature plan; `HomeTab.tsx` is the one
file this plan owns for registration, exactly as the tab-registration block at the top of this
document states.

**Interfaces:**

- Consumes: `useResource`, `PAGE_LIMIT` from `../state/useResource` (R5); `useServices` from
  `../state/ServicesContext` (R6); `projectHome`; `useScope`.
- Produces:

```ts
export function useHomeModel(input: {
  api: VeyvizApiPorts;
  session: AuthSession;
  names: NameMaps;
  siteId?: string;
}): ResourceState<HomeModel> & { reload: () => void };

// DEFAULT export, and no props. HomeTab.tsx registers the tab with
// `export { default } from '../../home/HomeNavigator';`, which resolves to `undefined`
// if this is a named export only - and an undefined tab component fails at mount time
// while every test in this plan stays green, because navigator tests mount this file
// directly and never go through AppTabs.
export default function HomeNavigator(): JSX.Element;
```

`HomeNavigator` takes no props. Everything it needs — `api`, `session`, `names` — comes from
`useServices()`. The account switcher's values (`accountLabel`, `workspaces`, `activeWorkspaceId`,
`onSelectWorkspace`, `onSignOut`) are consumed by `RedesignV2App`, which mounts the sheet itself;
see Step 6.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/home-navigator.render.test.tsx
import React from 'react';
import { render, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
// Default import. HomeTab.tsx registers the tab by re-exporting the default, so a
// named-only export would leave the tab as R6's placeholder with this test still green.
import HomeNavigator from '../../../src/redesign-v2/home/HomeNavigator';

const ok = (data: unknown) => Promise.resolve({ ok: true, data, meta: {} });
const fail = () =>
  Promise.resolve({
    ok: false,
    error: {
      code: 'MOBILE_UPSTREAM_UNAVAILABLE',
      message: 'Upstream unavailable',
      retryable: true,
    },
  });

// Every payload below is exactly what veyvizPorts.contract.test.mjs returns:
//   /sites            [{ id: 'site-1', name: 'HQ' }]
//   /cameras          [{ id: 'camera-1', siteId: 'site-1' }]        - no name, no status
//   /live/cameras     [{ id, cameraId, agentId, siteId, status }]   - :187-198
//   /alerts           [{ id: 'alert-1', cameraId: 'camera-1' }]
//   /alerts/aggregate { total, byStatus: [{ status, count }], ... }   - :267-282
// Note what is NOT here: no boolean `online`, and no `name` on a camera. Camera status
// is the closed enum online | offline | degraded, and degraded is a fault.
// Alert rows follow projectedAlertSchema (contracts.ts:307-323), which is .strict():
// no category, no type, no alertTypeKey, no payload. typeKey is the only classification
// and title is the only human headline.
const baseApi = {
  getCameras: () =>
    ok([
      {
        id: 'camera-1',
        cameraId: 'cam-01',
        agentId: 'agent-1',
        siteId: 'site-1',
        status: 'online',
      },
      {
        id: 'camera-2',
        cameraId: 'cam-02',
        agentId: 'agent-1',
        siteId: 'site-1',
        status: 'offline',
      },
      {
        id: 'camera-3',
        cameraId: 'cam-03',
        agentId: 'agent-1',
        siteId: 'site-1',
        status: 'degraded',
      },
    ]),
  getAlerts: () =>
    ok([
      {
        id: 'alert-1',
        cameraId: 'camera-1',
        siteId: 'site-1',
        status: 'open',
        severity: 'critical',
        title: 'Perimeter breach',
        typeKey: 'perimeter_breach',
        hasPreview: true,
        hasClip: false,
        occurredAt: '2026-07-17T10:00:00.000Z',
      },
    ]),
  getAlertAggregate: () =>
    ok({
      total: 101,
      byStatus: [
        { status: 'open', count: 90 },
        { status: 'ack', count: 11 },
      ],
      bySeverity: [{ severity: 'critical', count: 101 }],
      byCategory: [{ category: 'security', count: 101 }],
      from: 10,
      to: 200,
      generatedAt: '2026-07-17T10:00:00.000Z',
      completeness: 'complete',
    }),
};

const session = { accessToken: 'a', tenantId: 'tenant-a', sessionId: 's', deviceId: 'd' } as never;

const servicesFor = (api: unknown) =>
  ({
    api,
    session,
    // buildNameMaps output, exactly as R6 supplies it: cameras carry no name of their
    // own, so the map is what makes "Main Gate" renderable at all.
    names: {
      camera: new Map([
        ['camera-1', 'Main Gate'],
        ['camera-2', 'Rear Door'],
      ]),
      site: new Map([['site-1', 'Warehouse']]),
      zone: new Map(),
    },
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    accountLabel: 'owner@kgf.example',
    workspaces: [{ tenantId: 'tenant-a', displayLabel: 'KGF Studio' }],
    activeWorkspaceId: 'tenant-a',
    onOpenAccount: jest.fn(),
    onSelectWorkspace: jest.fn(),
    onSignOut: jest.fn(),
  }) as never;

const mount = (api: unknown) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={servicesFor(api)}>
        <CapabilityProvider granted={['live']}>
          <ScopeProvider>
            <NavigationContainer>
              <HomeNavigator />
            </NavigationContainer>
          </ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

describe('HomeNavigator', () => {
  it('loads real portfolio data and renders it by human name', async () => {
    const view = mount({ ...baseApi, listSites: () => ok([{ id: 'site-1', name: 'Warehouse' }]) });

    await waitFor(() => expect(view.getByText('Perimeter breach')).toBeTruthy());
    expect(view.getByText('Warehouse')).toBeTruthy();
    // The offline camera is found through its status string, and named through the map.
    expect(view.getByText('Camera unavailable')).toBeTruthy();
    // The degraded one is a fault too, and reaches the list rather than being folded
    // into "unknown" and dropped.
    expect(view.getByText('Camera not working properly')).toBeTruthy();
    // 90 is the server rollup, not the one alert on page 1.
    expect(view.getByText('90')).toBeTruthy();
    // No identifier is ever rendered as a label.
    expect(view.queryByText('site-1')).toBeNull();
    expect(view.queryByText('camera-1')).toBeNull();
  });

  it('does not reassure the user when the alerts fetch failed', async () => {
    const view = mount({
      ...baseApi,
      listSites: () => ok([{ id: 'site-1', name: 'Warehouse' }]),
      getAlerts: fail,
      getAlertAggregate: fail,
    });

    await waitFor(() => expect(view.getByText('Alerts could not be loaded.')).toBeTruthy());
    expect(view.queryByText(/look normal/)).toBeNull();
    expect(view.queryByText('Nothing needs your attention right now.')).toBeNull();
    // A failed source is not a truncated list. ORing the two together reported "more
    // not loaded" for a request that returned nothing at all.
    expect(view.queryByText(/more not loaded/)).toBeNull();
  });

  it('shows the rest of Home when only the site list failed', async () => {
    const view = mount({ ...baseApi, listSites: fail });

    // A single failed request must not blank the whole tab.
    await waitFor(() => expect(view.getByText('Perimeter breach')).toBeTruthy());
    expect(view.getByText('Sites could not be loaded.')).toBeTruthy();
    expect(view.queryByText('Could not load')).toBeNull();
  });

  it('reports a capped alert list rather than presenting it as complete', async () => {
    const capped = Array.from({ length: 50 }, (_, index) => ({
      id: `alert-${index}`,
      cameraId: 'camera-1',
      siteId: 'site-1',
      status: 'open',
      severity: 'critical',
      title: 'Perimeter breach',
      typeKey: 'perimeter_breach',
      hasPreview: false,
      hasClip: false,
    }));
    const view = mount({
      ...baseApi,
      listSites: () => ok([{ id: 'site-1', name: 'Warehouse' }]),
      getAlerts: () => ok(capped),
    });

    await waitFor(() => expect(view.getByText('Showing 50 \u00B7 more not loaded')).toBeTruthy());
  });

  it('reports a capped camera page too, not only a capped alert page', async () => {
    // getCameras and listSites share the alerts page cap. Reading a total off one page
    // of 50 and printing it bare is how a 200-camera tenant read "18 of 21 online".
    const cameras = Array.from({ length: 50 }, (_, index) => ({
      id: `camera-${index}`,
      cameraId: `cam-${index}`,
      agentId: 'agent-1',
      siteId: 'site-1',
      status: 'online',
    }));
    const view = mount({
      ...baseApi,
      listSites: () => ok([{ id: 'site-1', name: 'Warehouse' }]),
      getCameras: () => ok(cameras),
    });

    await waitFor(() => expect(view.getByText(/more not loaded/)).toBeTruthy());
    // The total is a floor, and says so.
    expect(view.getByText('of 50+')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/home-navigator.render.test.tsx`
  Expected: FAIL — modules do not exist.

- [ ] **Step 3: Write `useHomeModel.ts`**

```ts
// apps/mobile/src/redesign-v2/home/useHomeModel.ts
import { useCallback } from 'react';

import type { AuthSession, VeyvizApiPorts } from '../../services/veyvizPorts';
import type { NameMaps } from '../state/nameResolution';
import { PAGE_LIMIT, useResource } from '../state/useResource';
import { projectHome, type HomeModel } from './homeProjection';

export function useHomeModel(input: {
  api: VeyvizApiPorts;
  session: AuthSession;
  names: NameMaps;
  siteId?: string;
}) {
  const { api, session, names, siteId } = input;

  const loader = useCallback(async () => {
    const [sites, cameras, alerts, aggregate] = await Promise.all([
      api.listSites(session),
      // getCameras, not getLiveGroups: live groups are the live-eligible subset, so
      // counting them reports "18 of 21 online" while silently omitting cameras that
      // cannot be streamed. Home is a portfolio view, not a live view.
      api.getCameras(session, siteId),
      api.getAlerts(session, siteId),
      api.getAlertAggregate(session, siteId),
    ]);

    // Nothing loaded at all is a genuine failure. Anything less is a partial view,
    // and blanking the whole tab because one request failed hides four that worked.
    if (!sites.ok && !cameras.ok && !alerts.ok) {
      return { ok: false as const, error: sites.error };
    }

    // Human labels, because they are rendered to the user verbatim.
    const failed = [
      !sites.ok ? 'sites' : null,
      !cameras.ok ? 'cameras' : null,
      !alerts.ok || !aggregate.ok ? 'alerts' : null,
    ].filter((label): label is string => label !== null);

    const siteRows = sites.ok ? sites.data : [];
    const cameraRows = cameras.ok ? cameras.data : [];
    const alertRows = alerts.ok ? alerts.data : [];

    // listSites and getCameras are capped server-side at DEFAULT_PAGE_LIMIT = 50 exactly
    // as getAlerts is, so a full page from ANY of them means Home is showing part of the
    // picture. Reporting truncation for alerts alone let a 200-camera tenant read a
    // confident "18 of 21 cameras online" off page one with no banner at all.
    const cappedPages = [siteRows, cameraRows, alertRows].filter(
      (rows) => rows.length >= PAGE_LIMIT,
    );

    return {
      ok: true as const,
      data: projectHome({
        names,
        sites: siteRows,
        cameras: cameraRows,
        alerts: alertRows,
        alertAggregate: aggregate.ok ? aggregate.data : null,
        failed,
        capped: {
          sites: siteRows.length >= PAGE_LIMIT,
          cameras: cameraRows.length >= PAGE_LIMIT,
        },
      }),
      // `capped` means one thing: the list was cut short. A source that FAILED is
      // reported through `failed`, which reaches the user as model.unavailable and is
      // rendered by name. ORing the two together said "more not loaded" about a request
      // that returned nothing at all, and hid a real cap behind a failure.
      truncation: {
        shown:
          cappedPages.length > 0
            ? Math.max(...cappedPages.map((rows) => rows.length))
            : alertRows.length,
        capped: cappedPages.length > 0,
      },
    };
  }, [api, session, names, siteId]);

  return useResource<HomeModel>(loader);
}
```

`useResource` no longer takes a `deps` option (R5 Step 1): `loader` is already memoised on
everything it reads, and the hook depends on `[loader, attempt]`.

- [ ] **Step 4: Write `HomeNavigator.tsx`**

```tsx
// apps/mobile/src/redesign-v2/home/HomeNavigator.tsx
import React, { useState } from 'react';
import { CommonActions } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { useScope } from '../state/ScopeContext';
import { useServices } from '../state/ServicesContext';
import { AttentionCentreScreen } from './AttentionCentreScreen';
import { PortfolioHomeScreen } from './PortfolioHomeScreen';
import { SiteOverviewScreen } from './SiteOverviewScreen';
import { useHomeModel } from './useHomeModel';
import type { AttentionItem } from './attentionRanking';
import type { SiteSummary } from './homeProjection';

const Stack = createNativeStackNavigator();

function greetingFor(now: Date): string {
  const hour = now.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

// Default export, no props. `navigation/tabs/HomeTab.tsx` mounts the tab with
// `export { default } from '../../home/HomeNavigator';`, so a named export alone would
// register `undefined` and leave R6's placeholder in the tab bar.
export default function HomeNavigator() {
  const services = useServices();
  const { scope } = useScope();
  const siteId = scope.kind === 'site' ? scope.siteId : undefined;
  const state = useHomeModel({
    api: services.api,
    session: services.session,
    names: services.names,
    siteId,
  });
  const [site, setSite] = useState<SiteSummary | null>(null);

  // Cross-tab targets live in the root navigator, not in this stack. R7 typed the root
  // param list and deleted the `as never` casts that were silencing a correct error;
  // "Open live view" must open that camera, not merely the Live tab.
  const openInTab = (
    navigation: { getParent: () => { dispatch: (action: unknown) => void } | undefined },
    screen: string,
    params?: Record<string, unknown>,
  ) => {
    navigation
      .getParent()
      ?.dispatch(CommonActions.navigate({ name: 'Tabs', params: { screen, params } }));
  };

  const openAttention = (navigation: Parameters<typeof openInTab>[0], item: AttentionItem) => {
    if (item.target?.screen === 'AlertDetail') {
      openInTab(navigation, 'Alerts', { screen: 'AlertDetail', alertId: item.target.alertId });
    } else if (item.target?.screen === 'CameraDetail') {
      openInTab(navigation, 'Live', { screen: 'CameraDetail', cameraId: item.target.cameraId });
    }
  };

  return (
    <>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="PortfolioHome">
          {({ navigation }) => (
            <PortfolioHomeScreen
              greeting={greetingFor(new Date())}
              onOpenAttention={(item) => openAttention(navigation, item)}
              onOpenAttentionCentre={() => navigation.navigate('AttentionCentre')}
              onOpenSite={(selected) => {
                setSite(selected);
                navigation.navigate('SiteOverview');
              }}
              onRetry={state.reload}
              state={state}
            />
          )}
        </Stack.Screen>

        {/* The "See all" destination from the attention section header. A screen that
            is written, tested and never mounted is a screen the user cannot reach. */}
        <Stack.Screen name="AttentionCentre">
          {({ navigation }) => (
            <AttentionCentreScreen
              onBack={navigation.goBack}
              onOpenAttention={(item) => openAttention(navigation, item)}
              onRetry={state.reload}
              state={state}
            />
          )}
        </Stack.Screen>

        <Stack.Screen name="SiteOverview">
          {({ navigation }) =>
            site ? (
              <SiteOverviewScreen
                onBack={navigation.goBack}
                onOpenAttention={(item) => openAttention(navigation, item)}
                onOpenLive={(selected) => openInTab(navigation, 'Live', { siteId: selected.id })}
                onOpenRecordings={(selected) =>
                  openInTab(navigation, 'Recordings', { siteId: selected.id })
                }
                onRetry={state.reload}
                site={site}
                state={state}
              />
            ) : null
          }
        </Stack.Screen>
      </Stack.Navigator>
    </>
  );
}
```

- [ ] **Step 5: Register the Home tab**

  Replace the body of the one file this plan owns. This is the whole of tab registration:

```tsx
// apps/mobile/src/redesign-v2/navigation/tabs/HomeTab.tsx
export { default } from '../../home/HomeNavigator';
```

Three conditions this depends on, each of which fails silently if it is wrong:

- `HomeNavigator` is a **default** export (`export default function HomeNavigator()`) and takes
  **no props** — it reads `useServices()`. A named export alone makes the re-export `undefined`,
  and the tab stays R6's placeholder while every test in this plan passes, because navigator
  tests mount `HomeNavigator` directly and never go through `AppTabs`.
- The file is `.tsx`, capitalised exactly `HomeTab.tsx`. On Windows a lowercase `homeTab.ts`
  resolves differently in Metro and is silently ignored: no error, no tab, green tests.
- `AppTabs.tsx` and `RedesignV2App.tsx` are not touched. There is no `screens` map to add an
  entry to: R6 wired all five tabs statically, once, precisely so that five plans never converge
  on one file. The other four tabs keep R6's honest placeholder until their own plans land.

- [ ] **Step 6: Confirm the account switcher is already mounted — no edit here**

  `AccountSwitcherSheet` is mounted once, above the tabs, by `RedesignV2App` — foundation revision
  R6 Step 2c, which owns that file and already holds the `onOpenAccount` callback that opens it
  plus every value it needs (`accountLabel`, `workspaces`, `activeWorkspaceId`, `onSelectWorkspace`,
  `onSignOut`). **This plan does not edit `RedesignV2App.tsx`.** Its contribution is the component
  itself, created in Task 7 at `apps/mobile/src/redesign-v2/more/AccountSwitcherSheet.tsx`, which is
  the path R6's mount imports.

  Mounting it inside `HomeNavigator` instead would give five tabs five sheets and five copies of
  `visible`, while `onOpenAccount` opened none of them. If R6's mount turns out to be missing when
  this task runs, fix it in R6 rather than mounting a second sheet here.

  Verify by hand: press the account control in the top bar on Home and confirm the sheet opens with
  the signed-in email above the workspace list.

- [ ] **Step 7: Run the render test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/home-navigator.render.test.tsx`
  Expected: PASS — five tests.

- [ ] **Step 8: Run the full suite and verify it passes**

  Run: `cd apps/mobile && pnpm run test:all`
  Expected: PASS, including every pre-existing v1 test.

- [ ] **Step 9: Commit**

```bash
git add apps/mobile/src/redesign-v2/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): wire the v2 home tab to real portfolio data"
```

---

## Task 9: Device verification of the Home tab

> **Partly done, 2026-07-27.** Step 1 passed on a Galaxy F22 signed in against live
> `app.veyviz.com` as `kgf-studio`: real portfolio, human location chains, `Last seen — unknown`
> rather than a fabricated zero, and hardware Back returning to Home without leaving the app.
> **Step 3 is NOT done and must not be claimed** — font scale 2.0 was never reached (Samsung
> ignores `settings put system font_scale`; set it in Settings > Display) and TalkBack was never
> run. Never claim a device result from a screenshot; read the screen text back with
> `uiautomator dump`.

- [ ] **Step 1: Run against a real tenant**

```bash
cd apps/mobile
EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2 pnpm run android
```

Sign in, then confirm on the Home tab: the scope selector opens and narrows to a named site;
portfolio metrics show real counts; unknown values render as `—` rather than `0`; the attention
list is ordered most severe first; tapping an attention card opens the alert; "See all" opens the
attention centre and Back returns; site cards show human names with no identifiers; and the
account switcher lists workspaces by name with the signed-in email above them, not an id.

Specifically check the camera count against the tenant's real camera list. "0 of 21 cameras
online" on a healthy tenant is the signature of the health-field defect; the correct reading is
either a true count or `—`.

Check a degraded camera too: it must appear in the attention list and push its site off "All
clear", and it must never read as "Status unknown". On a tenant with more than 50 cameras or
sites, confirm the truncation banner appears and the camera total reads `50+` rather than a bare
number.

- [ ] **Step 2: Verify honest states**

  With the device in aeroplane mode, confirm Home shows the offline surface and not an empty
  portfolio. Restore connectivity and confirm `Try again` recovers.

  Then, with a proxy or a temporary local edit, fail **only** the alerts request and confirm three
  things: the rest of Home still renders, the header says alerts could not be loaded, and nowhere
  does the screen say a site or the portfolio looks normal. Repeat with only `listSites` failing —
  Home must still show attention and metrics rather than blanking.

- [ ] **Step 3: Verify accessibility**

  At font scale 2.0 with TalkBack on, confirm no text overlaps or clips on any of the three screens,
  every icon announces a name, and hardware Back moves Site overview → Portfolio Home.

- [ ] **Step 4: Record results and commit**

  Append a Home section to `apps/mobile/src/redesign-v2/README.md` recording what was verified.

```bash
git add apps/mobile/src/redesign-v2/README.md
git commit -m "docs(mobile): record v2 home tab device verification"
```

---

## Design conformance backlog — what this plan still owes the design

Added 2026-07-27 from the prototype markup and `screenshots/01-batch1.png` / `03-batch1.png`.
Every row names the owner question the element answers; an element whose question cannot be
stated does not get built.

**Where the two sources disagree, the markup wins.** The screenshots are labelled "batch 1
prototype" and predate the markup on Home's top bar in three ways: they show the workspace
subtitle as `All businesses ⌄` (markup line 213 says `Business · switch`), they show **only**
the bell — no bar-chart Insights button (markup line 217 adds it), and they show **no
"Viewing site" card** at all (markup lines 225–229 add it, greeting follows it). Build H1, H2
and H3 from the markup. Use the screenshots for what they are authoritative on: type
hierarchy, colour, the accent bar and tone tag on attention cards, and `2 urgent` sitting
right-aligned in `--danger` as inert text.

### Portfolio Home (prototype 207–316)

Design order is: workspace → Insights/bell → Viewing site → greeting → summary sentence →
**Needs your attention** → **Portfolio status** → **Live favorites** → **Recent activity** →
**Sites in {business}**. The build renders attention → metrics → sites. Two of five content
blocks are missing, so the altitude progression from alarming to routine collapses.

> **Re-verified against the tree, 2026-07-28.** Eight rows below have since landed and are
> **no longer open**: **H1** (workspace badge — `home/components/HomeHeader.tsx`, untracked),
> **H2** (bell + presence-only `--danger` dot, same file), **H4** (greeting is now the largest
> type), **H6** (the `· everything else is running normally` clause —
> `homeProjection.ts:165`), **H7** (`2 urgent` is inert `--danger` text, not a `See all`
> button — `PortfolioHomeScreen.tsx:105-120`), **H8** (4px accent bar, tinted kind tile and
> evidence footer — `AttentionCard.tsx:63-64,127-139`; `AttentionItem` now carries
> `evidence`), **H9** (`Urgent` / `Attention` / `Watchlist` — `AttentionCard.tsx:23`), and
> **H15** (Home dropped `AppShell` and its title).
>
> **Still open, and this is the live worklist:** **H3** (no "Viewing site" card), **H5**
> (greeting still has no name to use on-device — but see the correction to M1, the contract
> gap is closed), **H10** (all three `MetricCard`s still take no press handler —
> `PortfolioHomeScreen.tsx:152-164`), **H11**, **H12**, **H13**, and **H14** (the header still
> reads `Your sites`, not `Sites in {business}` — `PortfolioHomeScreen.tsx:166`).
>
> Do not re-do the eight. Re-check them against the file before assuming either list is
> current: this section has now been overtaken by the build twice.

| #   | Missing / wrong                                                                                                                                                                                          | Owner question it answers                                                                                                                                                                                                                                       | Fix                                                                                                                                                                                                        |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H1  | Workspace switcher: 34×34 initials avatar, business name, `Business · switch`, chevron — top-**left** (proto 212–215, `openSwitcher`)                                                                    | "Whose cameras am I about to be told about?" On a multi-business account, reading a clean Home for the wrong company is the worst failure this screen can produce.                                                                                              | Replace `TopBar.tsx:42-46`'s generic `account-circle` trailing icon. Data already in `useServices()`. Mount `auth/WorkspaceSwitcherSheet.tsx` behind it.                                                   |
| H2  | Notifications bell + 8px `--danger` unread dot (proto 218, `openNotifications`)                                                                                                                          | "Has anything arrived that I have not looked at?" Presence only, deliberately not a number, so a busy night does not read as a crisis.                                                                                                                          | `GET /api/mobile/v1/notifications`, any row with `read === false`. See Backend wiring.                                                                                                                     |
| H3  | "Viewing site" scope card — uppercase caption, value, chevron (proto 227, `openSitePick`)                                                                                                                | "Is this the whole portfolio or one place?" Business is _who_, site is _where_; every count below is filtered by it, so it sits above them as their premise.                                                                                                    | Currently merged into `ScopeSelector` inside `TopBar`. Split it out as its own full-width card under the bar.                                                                                              |
| H4  | Greeting/summary hierarchy is **inverted**                                                                                                                                                               | The greeting is the design's largest, heaviest type (700/24) and the summary is secondary (500/15 `--text2`). The human frame outranks the metrics.                                                                                                             | `PortfolioHomeScreen.tsx:48-59` does the opposite. Swap.                                                                                                                                                   |
| H5  | Greeting renders the raw email                                                                                                                                                                           | Same question, wrong answer: `Good evening, kgf-studio-admin@veyviz.com` breaks the design system's own "human, owner-first" language rule.                                                                                                                     | **The contract gap is closed** — `CanonicalAccess.displayName` now exists and the gateway fills it from the token (M1). Read it, and when it is absent greet with **no** name rather than with an address. |
| H6  | Summary's second clause `· everything else is running normally.`                                                                                                                                         | Converts silence into an explicit all-clear so the owner can put the phone down. Without it, absence of alarm is indistinguishable from absence of data.                                                                                                        | `homeProjection.ts` truncates to the first clause.                                                                                                                                                         |
| H7  | `2 urgent` in `--danger`, right of the attention header (proto 238; header at 237)                                                                                                                       | "How many of these can't wait until morning?" It triages the list before it is read. It is a `<span>`, **not a button**.                                                                                                                                        | The build put `See all` → `AttentionCentreScreen` there. The design has no such action on Home. Keep the screen if wanted, but the header slot is a count.                                                 |
| H8  | Attention card: 4px left accent bar, 44×44 tone-tinted category tile, uppercase tone tag beside the relative time, evidence footer                                                                       | Accent bar = severity scannable down the stack without reading. Tile = kind of problem recognisable before reading. Evidence footer = "can I verify this myself, and how", stated **before** the tap so a dead link is never a surprise.                        | `hasPreview` / `hasClip` already reach the device (`contracts.ts:318-319`); `AttentionItem` drops them.                                                                                                    |
| H9  | Tone labels: design is `Urgent` / `Attention` / `Watchlist`; build says `Needs attention` / `Vehicle`                                                                                                    | One word, paired with colour, so colour never carries state alone.                                                                                                                                                                                              | `home/components/AttentionCard.tsx` `KIND_PRESENTATION`.                                                                                                                                                   |
| H10 | Metrics: baseline pair `198` + `/210`; copy `Active alerts`, `Sites need attention`; 30×30 tinted icon tiles; **all three tappable**                                                                     | The denominator is mandatory — `198` alone is meaningless, `3` alone is alarming where `3 /23` is reassuring. "Every number on this screen is a door."                                                                                                          | `PortfolioHomeScreen.tsx:103-115` passes no press handler: all three metrics are dead. Route #1 → Live, #2 → Alerts with filters reset, #3 → Alerts.                                                       |
| H11 | **Live favorites** section (proto 266–267): header, `See all` → `tabLive` (the only `See all` on this screen), horizontal carousel of 220×132 tiles with state pill, scrim, camera name + human location | "Show me the handful of views I always check." Favorites, not all cameras — Home is not a camera wall.                                                                                                                                                          | `live/components/CameraPreviewCard.tsx` exists uncommitted and is not wired here. Needs M4/M5/M6.                                                                                                          |
| H12 | **Recent activity** section (proto 285): 3 rows, one card, tone dot, title, location, absolute clock time                                                                                                | "What has been going on while I wasn't watching?" A **diary, not a task list** — the third design row reports a _non-event_ (`Shutter opened on schedule`), which is what makes it a diary. Clock times, not "2h ago", because a diary is read chronologically. | Entirely absent. Needs M7 — there is no non-alert event feed today.                                                                                                                                        |
| H13 | Site card: kind icon tile, kind/locality line (`Bhiwandi · Logistics`), divider + signal icon above the count, status one word (`Urgent` / `Attention` / `All clear`)                                    | Locality + type is what tells two same-named stores apart. Status stays one word; the count lives elsewhere.                                                                                                                                                    | `SiteSummary` (`homeProjection.ts:21-28`) has no location or kind field. Needs M2.                                                                                                                         |
| H14 | Section header `Sites in {business}` (proto 296, `Sites in Mehta Group`); build says `Your sites`                                                                                                        | Re-confirms which business is in scope at the bottom of a long scroll. **If a tenant slug is substituted here, "Sites in kgf-studio" breaks the whole screen's register in one string.**                                                                        | `services.workspaces` / `activeWorkspaceId` already carry the display label.                                                                                                                               |
| H15 | `AppShell title="Home"`                                                                                                                                                                                  | The design's Home has no title bar — the greeting is the title.                                                                                                                                                                                                 | Drop the title on this screen only.                                                                                                                                                                        |

### Site overview (prototype 769–816)

Build is `home/SiteOverviewScreen.tsx`, 74 lines, a list of two metrics and an incident list.
The design is a visual site console answering four questions in a fixed order: **can I see it**
(180px live hero) → **how bad is it** (three tiles) → **which camera** (square grid, every camera
with its live state) → **what just happened** (event log). Two doors out: `Open live` (filled
primary) and `Recordings` (outlined).

Missing: the hero and its `N cameras live` trust pill; the site's human location
(`Bhiwandi · Maharashtra`); the `Site` header eyebrow; the whole camera grid and its four state
labels; the zones tile; the denominator (`26` renders without `of 27` although
`SiteSummary.camerasTotal` already exists); a primary button; and site-scoped recordings —
`HomeNavigator.tsx:158` opens all recordings everywhere with empty params.

**The defect that matters more than any missing element.** `SiteOverviewScreen.tsx:65` renders
`model.attention` — the **portfolio-wide** attention list — under a header that says
`Recent incidents` on a page titled with one site's name. Open _MG Road Store_ and you are shown
_Apex Warehouse_'s intruder. A missing element leaves a question unanswered; this one answers it
**wrongly and confidently**, which is the worse failure and the reason a business owner stops
trusting the screen. It cannot be filtered today: `AttentionItem`
(`home/attentionRanking.ts:27-35`) carries `id`, `kind`, `title`, `detail`, `occurredAt`,
`severityRank`, `target` and **no `siteId`** — even though the alert row already arrives with one
(`projectedAlertSchema.siteId`, `contracts.ts:313`). This is a **projection gap, not a contract
gap**: add `siteId` to `AttentionItem` in the ranking step and filter here. Same applies to the
two metric cards, which read from the route param and are correctly site-scoped — so the page
currently mixes site-scoped numbers with portfolio-scoped rows, which is worse than either alone.

Two further copy/scope departures on this screen: the design's tiles are `Open incident`,
`of 27 online` and `Zones`, the build's are `Cameras online` and `Open alerts`; and the design's
event log header is `Recent events`, not `Recent incidents` — a diary, matching Home's H12.

Three things the build does **better** than the prototype and must keep: back is
`navigation.goBack()` (the design hardcodes a return to Business overview regardless of entry
path); event rows are tappable (the design's are dead); `—` for unknown counts.

Two design bugs **not** to reproduce: the hero is inert in the prototype (the largest, most
inviting target on the screen doing nothing), and `4 cameras live` is a hardcoded literal that
contradicts the grid beneath it — 2 of its 4 cameras are `Live`. Bind it honestly or leave it out.

### Business overview (prototype 732–768)

`home/BusinessOverviewScreen.tsx` is built and tested. No task in this plan created it.
**Re-verified 2026-07-28: it is now mounted** — `home/HomeNavigator.tsx:15` registers it, and the
entry point chosen was Home's workspace badge, which opens Business overview when the account has
exactly one business and the workspace switcher when it has more than one
(`home/components/HomeHeader.tsx`). That answers the open question this paragraph used to raise;
the paragraph is kept because the reasoning still applies if the entry point is revisited.
In the prototype the only inbound path is Site overview's back button (proto 772), whose handler is
`backSite:()=>this.setState({overlay:'business'})` (proto 1418). That hardcoded return is itself
a design bug: it lands on Business overview no matter which of the three paths opened the site.
The build's `navigation.goBack()` is better and should stay.

Design elements: status pill (uppercase, tinted) → business name 700/24 → kind line → three tiles
(`2 Sites`, `1 Open urgent`, `40 / 42 online`) → `Sites` list of tappable rows, each with a
44×44 kind tile, name, location, and `{state} · {cams}` in the tone colour → **`Responsible
contact`** card: 44×44 initials circle, person name, `Regional Manager · Logistics`, and a
filled `--primary` call button.

The tiles are derivable from `HomeModel` today. The responsible contact is not — see M9. Do not
build a contact card with placeholder data; an empty card that says nothing is worse than no card.

---

## Backend wiring

Verified 2026-07-27 against `services/api-gateway/src/api/mobile/` and
`apps/mobile/src/services/veyvizPorts.ts`. Every mobile route hangs off
`@Controller('api/mobile/v1')` (`mobile-read.controller.ts:67`) and every one below also carries
`@Roles('admin', 'viewer')`.

### Portfolio Home

One `Promise.all` in `useHomeModel()` (`home/HomeNavigator.tsx:44-53`) makes five calls:

| Port call                                              | Port decl            | HTTP request                                                                       | Controller                                                  | Permission                      |
| ------------------------------------------------------ | -------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------- |
| `listSites(session)`                                   | `veyvizPorts.ts:299` | `GET /api/mobile/v1/sites` (`veyvizPorts.ts:564-565`)                              | `mobile-read.controller.ts:135`                             | `topology.sites.read` (`:137`)  |
| `getCameras(session)`                                  | `veyvizPorts.ts:329` | `GET /api/mobile/v1/cameras?page=1&limit=50` (`veyvizPorts.ts:461-470`)            | `mobile-read.controller.ts:341`                             | `camera.registry.read` (`:343`) |
| `listZones(session)`                                   | `veyvizPorts.ts:300` | `GET /api/zones` (`veyvizPorts.ts:566-567`)                                        | `services/api-gateway/src/api/zones/zones.controller.ts:26` | `topology.zones.read` (`:28`)   |
| `getAlerts(session, undefined, 1, { status: 'open' })` | `veyvizPorts.ts:309` | `GET /api/mobile/v1/alerts?page=1&limit=50&status=open` (`veyvizPorts.ts:472-486`) | `mobile-read.controller.ts:361`                             | `alerts.alerts.read` (`:363`)   |
| `getAlertAggregate(session)`                           | `veyvizPorts.ts:315` | `GET /api/mobile/v1/alerts/aggregate?page=1&limit=1` (`veyvizPorts.ts:593-600`)    | `mobile-read.controller.ts:381`                             | `alerts.alerts.read` (`:383`)   |

**Fields consumed.** All three row schemas are `.strict()` Zod objects in
`services/mobile-experience/src/contracts.ts`, so a field absent from them cannot reach the phone:

- Site (`contracts.ts:281-287`): `id`, `name`, `groupId`. **That is the entire site payload.**
- Camera (`contracts.ts:288-298`): `id`, `name`, `siteId`, `floorId`, `zoneId`,
  `status: z.enum(['online','offline','degraded'])` (`:295`), `updatedAt`.
- Alert (`contracts.ts:299-321`): `id`, `title`, `typeKey`, `watchlistPersonName`, `severity`,
  `status`, `cameraId`, `cameraName`, `siteId`, `floorId`, `zoneId`, `occurredAt`,
  `acknowledgedAt`, `hasPreview`, `hasClip`.
- Aggregate (`canonicalModels.ts:43-52`): `total`, `byStatus[]`, `bySeverity[]`, `byCategory[]`.

**Projection.** `buildNameMaps({cameras, sites, zones})` (`home/records.ts:47`) builds the
id→human-name maps; `projectHome(...)` (`home/homeProjection.ts`) turns the four payloads into
`HomeModel` — `summary`, `attention[]`, `camerasOnline`/`camerasTotal`/`camerasPartial`,
`openAlerts`, `sitesNeedingAttention`, `sites[]`, `unavailable[]`. Open-alert count comes from
the server's `byStatus` entry where `status === 'open'`, never from `alerts.length`.

**Known defect in this wiring:** camera counts are computed client-side from a page capped at 50
(`MAX_PAGE_LIMIT = 50`, `veyvizPorts.ts:434`), which is why the metric renders `of 50+`. The
design's `198 /210` is unreachable this way. `GET /api/mobile/v1/dashboard` returns
server-computed `cameras: { total, online, offline, needsAttention }`
(`mobile-experience.service.ts:631-636`), counted over the resolved camera scope at `:582`. Home
should read totals from there — but it is **not the unconditionally-uncapped number** an earlier
draft of this section claimed, and both caveats change what the screen must do:

- **Hard ceiling at 2,000 cameras.** `resolveCameraScope` is called with `requireRows = true`
  (`:500`), which pulls the whole topology camera registry and then
  `if (registryRows.length > MAX_AUTHORIZED_CAMERAS) throw cameraScopeTooLarge()`
  (`MAX_AUTHORIZED_CAMERAS = 2_000`, `:60`, thrown at `:959`). Past that a tenant gets an
  **error, not a number**. Same degrade-don't-fail rule as the permission case below.
- **The denominator's source can flip.** `cameraRows = liveCameraRows.length ? liveCameraRows :
topologyCameraRows` (`:582`) — whenever the analytics live-cameras call answers with any rows
  at all, `total` becomes _that_ set rather than the registry. So `total` is a count of what the
  live layer currently knows, not a stable count of the tenant's installed cameras. For the
  design's `/210` that is the wrong denominator: `210` is what the owner **paid for**, and it
  must not shrink because a service was slow. Read `total` from the registry side, or state
  plainly that the number is "cameras reporting" and drop the ownership framing.

Note its `activeAlerts` (`:608`) is counted over a 20-row alert page (`:552`) and is a floor, not
a total — keep using the aggregate for that.

### Site overview and Attention centre

**Neither makes an API call.** Both re-render the same `HomeModel`
(`home/HomeNavigator.tsx:150-164` and `:165-174`); the site arrives as the route param
`{ site: SiteSummary }`.

Of what the design's site console needs beyond that, sort the two kinds apart — they have
different owners:

- **Already fetched, not projected.** Zone count: `listZones` is the third call in Home's
  `Promise.all` (`HomeNavigator.tsx:48`), rows carry `siteId`, and `buildNameMaps` consumes them
  for names only. Group by `siteId` and keep the count on `SiteSummary`. **No backend work** —
  M3 says the same; the sentence that once claimed zones had "no request behind it" was wrong.
  The site-scoped incident list is the same class of problem: the rows are on the device, the
  projection throws away the `siteId` that would let the screen filter them.
- **No request exists.** Hero frame (M5), per-camera live state (M4), the camera grid itself
  (needs cameras filtered to the site — the rows are already on the device from `getCameras`,
  but only the first 50), and site-scoped recordings (`HomeNavigator.tsx:158` opens the whole
  recordings list with `{}`).

### Business overview

Also no API call: `HomeModel` plus `useServices().workspaces` / `activeWorkspaceId`
(`BusinessOverviewScreen.tsx:67-69`), whose display label originates in tenant discovery
(`MobileTenantDiscovery.tenants[].displayLabel`, `veyvizPorts.ts:64-66`).

### Endpoints Home should call and does not

| Need                             | Port call                                                   | HTTP                                             | Permission                                                   | Note                                                                                                                                                                                                                                                                                                                          |
| -------------------------------- | ----------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H2 unread bell                   | `listNotifications` (`veyvizPorts.ts:402`, impl `:789-798`) | `GET /api/mobile/v1/notifications`               | `alerts.alerts.read` (`mobile-read.controller.ts:148`)       | Row carries `read: boolean` (`more/notificationProjection.ts:16`). Nothing else needed.                                                                                                                                                                                                                                       |
| H10 honest camera totals         | `getDashboard` (`veyvizPorts.ts:302`, impl `:578-581`)      | `GET /api/mobile/v1/dashboard`                   | `dashboard.snapshots.read` (`mobile-read.controller.ts:301`) | Also returns `sections{...}` and `warnings[]`, which name _why_ a source is missing — better than the client's `unavailable[]` guesswork. Must degrade, not fail, on **three** paths: missing permission, `camera_scope_empty`, and the 2,000-camera `cameraScopeTooLarge()` throw. See the two caveats under Portfolio Home. |
| Insights overlay (not this plan) | `getAnalytics` (`veyvizPorts.ts:303`, impl `:582-590`)      | `GET /api/mobile/v1/analytics?siteId=…&window=…` | `analytics.kpis.read` (`mobile-read.controller.ts:321`)      | **Requires a siteId** (`requireIdentifier(siteId)`), so an "All sites" Insights view has no request today.                                                                                                                                                                                                                    |

---

## Missing contracts

Values the design displays that no endpoint sends today. "Already available" entries are
projection gaps, not contract gaps — do not open a backend ticket for them.

**Paths, so nobody hunts for the wrong file.** `contracts.ts` in this table is
`services/mobile-experience/src/contracts.ts` — a **server** file. There is no `contracts.ts`
anywhere under `apps/mobile/`. `canonicalModels.ts` is `apps/mobile/src/services/canonicalModels.ts`
and `veyvizPorts.ts` is `apps/mobile/src/services/veyvizPorts.ts` — both **client** files.
`mobile-read.controller.ts` is `services/api-gateway/src/api/mobile/mobile-read.controller.ts`.
Line numbers in this table and in Backend wiring were re-checked against those files on
2026-07-28 and are correct.

| #   | Design value                                                                                                   | Status                                                | What would have to be added                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1  | Owner's first name (`Good evening, Rajan`)                                                                     | **No longer missing — landed 2026-07-28, wire it up** | `CanonicalAccess` now carries an optional `displayName` (`apps/mobile/src/services/canonicalModels.ts:11`, "Human name from the caller's own token. Absent on older gateways. Never an email."), and the gateway populates it from the token at `services/api-gateway/src/api/mobile/mobile-experience.client.ts:186-187`. `GET /api/mobile/v1/me` (`mobile-read.controller.ts:75`) is still the source. Nothing on the device reads it yet — that is what H5 now owes. It is optional, so Home must still fall back to a greeting with **no** name (never the email) when an older gateway omits it. |
| M2  | Site locality + kind (`Bhiwandi · Logistics`), and the site's place for the Site overview hero                 | **Missing**                                           | `projectedSiteSchema` (`contracts.ts:281-287`) is `.strict()` with `id`, `name`, `groupId`. Add optional `locality`, `region`, `kind`. Additive-safe **on the wire**; the field must first exist on the topology site record the website also reads.                                                                                                                                                                                                                                                                                                                                                  |
| M3  | Zone count per site (Site overview tile)                                                                       | **Already available and already fetched**             | `GET /api/zones` rows carry `siteId` (`canonicalModels.ts:17-21`) and `listZones` is already the third call in Home's `Promise.all` (`HomeNavigator.tsx:48`) — `buildNameMaps` uses the rows for names and discards the rest. Group by `siteId` client-side. No contract change, no new request.                                                                                                                                                                                                                                                                                                      |
| M3b | Site-scoped attention rows (Site overview incident list)                                                       | **Already available, thrown away in projection**      | `projectedAlertSchema.siteId` (`contracts.ts:313`) reaches the device; `AttentionItem` (`attentionRanking.ts:27-35`) does not carry it, so `SiteOverviewScreen.tsx:65` shows the whole portfolio's incidents under one site's name. Add `siteId` to `AttentionItem`. No contract change.                                                                                                                                                                                                                                                                                                              |
| M4  | Live vs online — `4 cameras live`, and the four states `Live` / `Recovering` / `Paused` / `Camera unavailable` | **Missing**                                           | `projectedCameraSchema.status` is only `online \| offline \| degraded` (`contracts.ts:295`). _Online_ means registered and reachable; _live_ means streaming to you now — the design treats them as different facts and the hero pill is the screen's main trust signal. The value must come from the live layer (`mobile-live.service.ts`), not the registry. Adding an optional field to the strict schema is additive-safe; sourcing it is the real work.                                                                                                                                          |
| M5  | A preview frame for favourites tiles, the site hero, and site camera grid tiles                                | **Missing**                                           | No camera field carries an image. The existing path is a live preview ticket (`mobile-live-preview-ticket.contract.ts`), mobile-only. Until it exists, the design system's "no blank black cards" rule is satisfied by the state-coloured gradients, not by a placeholder image.                                                                                                                                                                                                                                                                                                                      |
| M6  | Which cameras the owner favourited                                                                             | **Device-local only**                                 | `listPins` / `upsertPin` (`veyvizPorts.ts:293-298`) resolve to `local(session, …)` → device storage (`veyvizPorts.ts:552-563`). Favourites do not follow the owner to a second phone. Either accept that and say so, or add server-side pins — which touches preferences, shared with the web.                                                                                                                                                                                                                                                                                                        |
| M7  | Recent activity that is **not** an alert (`Shutter opened on schedule`)                                        | **Missing, and needs a product decision**             | Every feed the API exposes is alerts: `GET /api/mobile/v1/alerts` and the dashboard's `recentIncidents` (`mobile-experience.service.ts:639`). There is no "site day" event stream. This is the largest gap on Home: without it, "Recent activity" is just a second alert list and the block loses its whole point.                                                                                                                                                                                                                                                                                    |
| M8  | Evidence line on attention cards                                                                               | **Already available**                                 | `hasPreview` and `hasClip` (`contracts.ts:318-319`) reach the device and `AttentionItem` drops them. Map both booleans to `Video + still evidence` / `Still image available` / `No live feed available`.                                                                                                                                                                                                                                                                                                                                                                                              |
| M9  | Responsible contact on Business overview (name, role, call button)                                             | **Missing entirely**                                  | No endpoint returns a contact for a business or a site. Needs a new field or route **and** a decision on whether the app may place a call. Do not ship the card with placeholder data.                                                                                                                                                                                                                                                                                                                                                                                                                |
| M10 | Business display name and initials                                                                             | **Already available**                                 | `MobileTenantDiscovery.tenants[].displayLabel` (`veyvizPorts.ts:64-66`) → `services.workspaces` / `activeWorkspaceId` (`state/ServicesContext.tsx:32-34`).                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| M11 | Notification unread boolean                                                                                    | **Already available**                                 | See Backend wiring.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| M12 | `2 urgent`, `3 /23`, business-level tiles                                                                      | **Already available**                                 | Derivable from `HomeModel.attention` and `HomeModel.sites`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

---

## Web application impact

The api-gateway serves both this phone app and the website at `app.veyviz.com`. For each change
proposed above:

- **`/api/zones` is a shared web route, not a mobile one.** `listZones` calls it directly
  (`veyvizPorts.ts:566-567`) and it is `@Controller('api/zones')`
  (`zones.controller.ts:22`) with `topology.zones.read` (`:28`). Changing its shape or its
  permission changes the website. **Do not touch it.** Derive the zone count (M3) client-side
  from the response as it stands.
- **`/api/mobile/v1/*` is mobile-only** (`mobile-read.controller.ts:67`). Fields added to those
  responses cannot break the website. M1 and the dashboard read are in this class.
- **Adding an optional field to a `.strict()` Zod object in
  `services/mobile-experience/src/contracts.ts` is additive-safe.** What is _not_ safe: making
  an existing field required, or narrowing `camera.status`. `projection.ts` funnels every value
  the server did not recognise into `degraded`, and `degraded` is treated as a known fault by
  the phone — a narrower enum would silently reclassify real faults.
- **M2 is the one that reaches past the gateway.** Site locality and kind have to exist on the
  topology record before the mobile projection can pass them through, and that record is the
  website's too. Confirm the fields exist (or are added as nullable) before changing the mobile
  schema, or the phone will ship a field that is always empty.
- **M6, if it becomes server-side, touches preferences.** `preferences` is mobile-scoped
  (`mobile-read.controller.ts:84`, `:93`), but `preferences/site` enforces
  `topology.sites.read` (`:115`) and writes selected-site state. Check nothing on the website
  reads the same preference document before adding favourites to it.
- **Permissions are the real coupling, not the payloads.** `dashboard.snapshots.read` and
  `analytics.kpis.read` are shared role permissions the website's dashboard and analytics pages
  also use. Home must **not require** them: a viewer without `dashboard.snapshots.read` still
  has to get sites, cameras and alerts. Gate the dashboard call and degrade the metric, do not
  fail the screen.

**Deployment stance — already decided.** Everything above is built and proven **locally only**:
focused tests for the changed area, then `pnpm run release:docker:verify`. **Nothing is
deployed.** Production changes go through Cloud Build, Terraform and Helm, against
`veyviz-product` only, and only on a separate explicit instruction.

---

## Follow-on plans

- Live and Alerts groups, including `CameraPreviewCard`, `AlertCard`, `EvidenceViewer`,
  `FilterSheet` and `ActionSheet`. Live previews on Portfolio Home, if wanted, are added there
  with a working preview card — this plan ships no placeholder for them.
- The **Plates** tab (fourth in the bar) and the More group, including the people-watchlist match
  feed and vehicle activity. **Insights is not a group and not a tab** — it is one overlay,
  `insights/InsightsOverlay.tsx`, opened from the top-bar button on Home, Alerts, Live and Plates.
- Responsive, accessibility and release readiness.
