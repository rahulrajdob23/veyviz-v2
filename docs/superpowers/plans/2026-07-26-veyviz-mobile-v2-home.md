# Veyviz Mobile v2 — Shell and Home Group Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development` (recommended)
> or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`)
> syntax for tracking.

**Goal:** Build the v2 application chrome (shell, top bar, scope selector, account switcher) and the
complete Home tab — Portfolio Home, Site overview, and Attention centre — driven by real mobile API
data.

**Architecture:** Screens read through the `useResource` hook from the foundation plan and render
through `ResourceBoundary`, so every truthfulness rule is enforced in one place. Because
`CanonicalDashboard` is an untyped open record, all payload access goes through a defensive reader
module that returns `null` for anything absent — never a zero, never a fabricated default.

**Tech Stack:** React Native 0.81.5, Expo 54, TypeScript 5.6, React Navigation 7,
`@gorhom/bottom-sheet`. Tests: `node --test` contract tests plus `jest-expo` render tests.

**Source spec:** `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-native-design.md`
**Depends on:** `docs/superpowers/plans/2026-07-26-veyviz-mobile-v2-foundation.md` — every task below
consumes interfaces that plan produces. Do not start until it is complete and its tests pass.

## Global Constraints

Every constraint in the foundation plan applies unchanged. In addition:

- `CanonicalDashboard`, `CanonicalSite`, `CanonicalCamera` and `CanonicalAlert` are open records
  (`CanonicalRecord & {...}`). Never assume a field exists. Read every value through the reader
  module from Task 1.
- A count that could not be read renders through `formatCountLabel`, which yields `—`, never `0`.
- Scope labels use human names only. A site identifier is never rendered as a label.
- Home covers the sites of the active tenant. There is no Region layer and no cross-business
  rollup — see spec §2.2.
- Live previews on Home are paused when offscreen, never labelled offline.

## Interfaces consumed from the foundation plan

| Symbol | Module |
| --- | --- |
| `useTheme`, `ThemeProvider`, `Theme` | `design-system/theme` |
| `StatusPill`, `MetricCard`, `SectionHeader`, `FreshnessLabel`, `HumanLocationLabel` | `design-system/components` |
| `PrimaryButton`, `SecondaryButton`, `IconButton`, `TextField` | `design-system/components` |
| `EmptyState`, `ErrorState`, `LoadingSkeleton`, `ResourceBoundary` | `design-system/components` |
| `useResource` | `state/useResource` |
| `resolveResourceState`, `formatCountLabel`, `ResourceState` | `state/resourceState` |
| `formatFreshness` | `state/freshness` |
| `useScope`, `scopeLabel`, `ScopeProvider`, `Scope`, `ALL_SITES` | `state/ScopeContext` |
| `useCapability` | `state/CapabilityContext` |

## File Structure

```
apps/mobile/src/redesign-v2/
  state/
    records.ts                              defensive readers for open canonical records
  design-system/components/
    AppShell.tsx  TopBar.tsx  ScopeSelector.tsx
  home/
    homeProjection.ts                       pure: canonical records -> Home view model
    attentionRanking.ts                     pure: ranks what needs attention first
    components/
      AttentionCard.tsx  SiteCard.tsx  index.ts
    PortfolioHomeScreen.tsx
    SiteOverviewScreen.tsx
    AttentionCentreScreen.tsx
    HomeNavigator.tsx
    useHomeModel.ts
  more/
    AccountSwitcherSheet.tsx
```

`AttentionCard` and `SiteCard` live under `home/components/`, not in the design system. They consume
`AttentionItem` and `SiteSummary`, which are Home types; putting them in `design-system/` would make
the design system depend on a feature module. The shell components in `design-system/` depend on
nothing above them.

---

## Task 1: Defensive readers for open canonical records

Nothing else in this plan may touch a canonical payload directly.

**Files:**
- Create: `apps/mobile/src/redesign-v2/state/records.ts`
- Test: `apps/mobile/src/redesign-v2/state/records.contract.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces:

```ts
export function readString(record: unknown, ...keys: string[]): string | null;
export function readNumber(record: unknown, ...keys: string[]): number | null;
export function readBoolean(record: unknown, ...keys: string[]): boolean | null;
export function readRows(record: unknown, ...keys: string[]): unknown[];
export function readRecord(record: unknown, ...keys: string[]): Record<string, unknown> | null;
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/state/records.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const r = loadServiceModule('../redesign-v2/state/records.ts');

test('a missing value is null, never a substituted default', () => {
  assert.equal(r.readString({}, 'name'), null);
  assert.equal(r.readNumber({}, 'total'), null);
  assert.equal(r.readBoolean({}, 'online'), null);
  assert.equal(r.readRecord({}, 'nested'), null);
});

test('a non-record input never throws and yields nothing', () => {
  assert.equal(r.readString(null, 'name'), null);
  assert.equal(r.readString('text', 'name'), null);
  assert.deepEqual(r.readRows(undefined, 'rows'), []);
});

test('the first key that carries a usable value wins', () => {
  assert.equal(r.readString({ label: 'Warehouse' }, 'name', 'label'), 'Warehouse');
  assert.equal(r.readString({ name: '  ', label: 'Warehouse' }, 'name', 'label'), 'Warehouse');
});

test('strings are trimmed and blank is treated as absent', () => {
  assert.equal(r.readString({ name: '  Main Gate  ' }, 'name'), 'Main Gate');
  assert.equal(r.readString({ name: '   ' }, 'name'), null);
});

test('zero is a real number and is preserved', () => {
  assert.equal(r.readNumber({ total: 0 }, 'total'), 0);
});

test('a non-finite or non-numeric value is unknown, not zero', () => {
  assert.equal(r.readNumber({ total: NaN }, 'total'), null);
  assert.equal(r.readNumber({ total: Infinity }, 'total'), null);
  assert.equal(r.readNumber({ total: '12' }, 'total'), null);
});

test('only real booleans count', () => {
  assert.equal(r.readBoolean({ online: false }, 'online'), false);
  assert.equal(r.readBoolean({ online: 'true' }, 'online'), null);
});

test('rows are always an array and non-arrays are empty', () => {
  assert.deepEqual(r.readRows({ items: [1, 2] }, 'rows', 'items'), [1, 2]);
  assert.deepEqual(r.readRows({ rows: 'nope' }, 'rows'), []);
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/state/records.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/state/records.ts

// Canonical payloads are open records, so every read is defensive and every
// absent value is null. Returning a zero or an empty string here would turn
// "we do not know" into "it is none", which the design forbids.
function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function readString(record: unknown, ...keys: string[]): string | null {
  const source = asRecord(record);
  if (!source) return null;
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

export function readNumber(record: unknown, ...keys: string[]): number | null {
  const source = asRecord(record);
  if (!source) return null;
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

export function readBoolean(record: unknown, ...keys: string[]): boolean | null {
  const source = asRecord(record);
  if (!source) return null;
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'boolean') return value;
  }
  return null;
}

export function readRows(record: unknown, ...keys: string[]): unknown[] {
  const source = asRecord(record);
  if (!source) return [];
  for (const key of keys) {
    const value = source[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

export function readRecord(record: unknown, ...keys: string[]): Record<string, unknown> | null {
  const source = asRecord(record);
  if (!source) return null;
  for (const key of keys) {
    const nested = asRecord(source[key]);
    if (nested) return nested;
  }
  return null;
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/state/records.contract.test.mjs`
  Expected: PASS — eight tests.

- [ ] **Step 5: Register the test and commit**

  Append the test path to the `test` script in `apps/mobile/package.json`, then:

```bash
git add apps/mobile/src/redesign-v2/state/ apps/mobile/package.json
git commit -m "feat(mobile): add defensive readers for open canonical records"
```

---

## Task 2: Attention ranking

Decides what the owner is shown first. Pure logic, contract-tested.

**Files:**
- Create: `apps/mobile/src/redesign-v2/home/attentionRanking.ts`
- Test: `apps/mobile/src/redesign-v2/home/attentionRanking.contract.test.mjs`

**Interfaces:**
- Consumes: `readString`, `readNumber` from `../state/records`.
- Produces:

```ts
export type AttentionKind = 'urgent-alert' | 'watchlist-match' | 'camera-offline' | 'vehicle-activity';

export type AttentionItem = {
  id: string;
  kind: AttentionKind;
  title: string;
  detail: string;
  occurredAt: string | null;
  severityRank: number;
  target: { screen: 'AlertDetail'; alertId: string } | { screen: 'CameraDetail'; cameraId: string } | null;
};

export function rankAttention(items: readonly AttentionItem[]): AttentionItem[];
export function attentionFromAlert(alert: unknown): AttentionItem | null;
export function attentionFromOfflineCamera(camera: unknown): AttentionItem | null;
export function summariseAttention(items: readonly AttentionItem[], siteCount: number | null): string;
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/home/attentionRanking.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/home/attentionRanking.ts');

test('an alert becomes an attention item with a destination that shows evidence', () => {
  const item = m.attentionFromAlert({
    id: 'alert-1',
    severity: 'critical',
    status: 'open',
    category: 'perimeter_breach',
    occurredAt: '2026-07-26T11:00:00.000Z',
    cameraName: 'Main Gate',
  });
  assert.equal(item.kind, 'urgent-alert');
  assert.deepEqual(item.target, { screen: 'AlertDetail', alertId: 'alert-1' });
  assert.equal(item.occurredAt, '2026-07-26T11:00:00.000Z');
});

test('a watchlist match is recognised as a person match, not a vehicle one', () => {
  const item = m.attentionFromAlert({
    id: 'alert-2',
    severity: 'high',
    category: 'watchlist_match',
    occurredAt: '2026-07-26T11:00:00.000Z',
  });
  assert.equal(item.kind, 'watchlist-match');
});

test('an alert without an identifier is dropped rather than shown unopenable', () => {
  assert.equal(m.attentionFromAlert({ severity: 'critical' }), null);
  assert.equal(m.attentionFromAlert(null), null);
});

test('an offline camera becomes an attention item', () => {
  const item = m.attentionFromOfflineCamera({ id: 'cam-1', name: 'Loading Bay', online: false });
  assert.equal(item.kind, 'camera-offline');
  assert.deepEqual(item.target, { screen: 'CameraDetail', cameraId: 'cam-1' });
});

test('a camera of unknown state is not reported as offline', () => {
  assert.equal(m.attentionFromOfflineCamera({ id: 'cam-2', name: 'Rear Door' }), null);
  assert.equal(m.attentionFromOfflineCamera({ id: 'cam-3', online: true }), null);
});

test('severity outranks recency, and recency breaks ties', () => {
  const older = {
    id: 'a', kind: 'urgent-alert', title: 'a', detail: '', severityRank: 0,
    occurredAt: '2026-07-26T10:00:00.000Z', target: null,
  };
  const newer = { ...older, id: 'b', occurredAt: '2026-07-26T11:00:00.000Z' };
  const lesser = { ...older, id: 'c', severityRank: 3, occurredAt: '2026-07-26T12:00:00.000Z' };

  assert.deepEqual(m.rankAttention([lesser, older, newer]).map((i) => i.id), ['b', 'a', 'c']);
});

test('an item with no time sorts last within its severity, never first', () => {
  const timed = {
    id: 'timed', kind: 'urgent-alert', title: 't', detail: '', severityRank: 0,
    occurredAt: '2026-07-26T10:00:00.000Z', target: null,
  };
  const untimed = { ...timed, id: 'untimed', occurredAt: null };
  assert.deepEqual(m.rankAttention([untimed, timed]).map((i) => i.id), ['timed', 'untimed']);
});

test('the summary reassures when there is nothing to act on', () => {
  assert.equal(m.summariseAttention([], 4), 'All 4 sites look normal.');
  assert.equal(m.summariseAttention([], 1), 'Your site looks normal.');
});

test('the summary counts what needs attention', () => {
  const item = {
    id: 'a', kind: 'urgent-alert', title: 't', detail: '', severityRank: 0,
    occurredAt: null, target: null,
  };
  assert.equal(m.summariseAttention([item], 4), '1 thing needs your attention.');
  assert.equal(m.summariseAttention([item, { ...item, id: 'b' }], 4), '2 things need your attention.');
});

test('an unknown site count is never rendered as a number', () => {
  assert.equal(m.summariseAttention([], null), 'Nothing needs your attention.');
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/home/attentionRanking.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/home/attentionRanking.ts
import { readBoolean, readString } from '../state/records';

export type AttentionKind =
  | 'urgent-alert' | 'watchlist-match' | 'camera-offline' | 'vehicle-activity';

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
  critical: 0, high: 1, medium: 2, low: 3, info: 4,
};

// Human titles. The raw category key is never shown to the user.
const CATEGORY_TITLES: Record<string, string> = {
  perimeter_breach: 'Perimeter breach',
  watchlist_match: 'Watchlist person seen',
  motion: 'Unexpected movement',
  intrusion: 'Possible intrusion',
  loitering: 'Someone waiting nearby',
  tamper: 'Camera tampering',
};

function titleForCategory(category: string | null): string {
  if (!category) return 'Something needs review';
  return CATEGORY_TITLES[category] ?? 'Something needs review';
}

export function attentionFromAlert(alert: unknown): AttentionItem | null {
  const id = readString(alert, 'id', 'alertId');
  // Without an identifier the card could not be opened, so it is not shown at all.
  if (!id) return null;

  const category = readString(alert, 'category', 'type');
  const severity = readString(alert, 'severity');
  const camera = readString(alert, 'cameraName', 'camera');
  const site = readString(alert, 'siteName', 'site');

  return {
    id,
    kind: category === 'watchlist_match' ? 'watchlist-match' : 'urgent-alert',
    title: titleForCategory(category),
    detail: [camera, site].filter(Boolean).join(' · '),
    occurredAt: readString(alert, 'occurredAt', 'ts'),
    severityRank: severity ? SEVERITY_RANK[severity] ?? 5 : 5,
    target: { screen: 'AlertDetail', alertId: id },
  };
}

export function attentionFromOfflineCamera(camera: unknown): AttentionItem | null {
  const id = readString(camera, 'id', 'cameraId');
  // Only a camera proven offline is reported. Unknown state is not a fault.
  if (!id || readBoolean(camera, 'online') !== false) return null;

  const name = readString(camera, 'name', 'label');
  return {
    id: `camera-offline:${id}`,
    kind: 'camera-offline',
    title: 'Camera unavailable',
    detail: [name, readString(camera, 'siteName', 'site')].filter(Boolean).join(' · '),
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

export function summariseAttention(
  items: readonly AttentionItem[],
  siteCount: number | null,
): string {
  if (items.length === 1) return '1 thing needs your attention.';
  if (items.length > 1) return `${items.length} things need your attention.`;
  if (siteCount === null) return 'Nothing needs your attention.';
  if (siteCount === 1) return 'Your site looks normal.';
  return `All ${siteCount} sites look normal.`;
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/home/attentionRanking.contract.test.mjs`
  Expected: PASS — ten tests.

- [ ] **Step 5: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/home/ apps/mobile/package.json
git commit -m "feat(mobile): rank what needs the owner's attention first"
```

---

## Task 3: Home projection

Turns four independent API payloads into one view model without inventing anything.

**Files:**
- Create: `apps/mobile/src/redesign-v2/home/homeProjection.ts`
- Test: `apps/mobile/src/redesign-v2/home/homeProjection.contract.test.mjs`

**Interfaces:**
- Consumes: readers from `../state/records`; `attentionFromAlert`, `attentionFromOfflineCamera`,
  `rankAttention`, `summariseAttention`, `AttentionItem` from `./attentionRanking`.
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

export type CameraPreview = {
  id: string;
  name: string;
  location: string;
  agentId: string | null;
  online: boolean | null;
};

export type HomeModel = {
  summary: string;
  attention: AttentionItem[];
  camerasOnline: number | null;
  camerasTotal: number | null;
  openAlerts: number | null;
  sitesNeedingAttention: number | null;
  sites: SiteSummary[];
  favourites: CameraPreview[];
};

export function projectHome(input: {
  sites: unknown[];
  cameras: unknown[];
  alerts: unknown[];
  dashboard: unknown;
}): HomeModel;
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/home/homeProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { projectHome } = loadServiceModule('../redesign-v2/home/homeProjection.ts');

const empty = { sites: [], cameras: [], alerts: [], dashboard: null };

test('an empty portfolio reports unknown counts, never zeros', () => {
  const model = projectHome(empty);
  assert.equal(model.camerasTotal, null);
  assert.equal(model.camerasOnline, null);
  assert.equal(model.openAlerts, null);
});

test('camera health is counted only from cameras whose state is known', () => {
  const model = projectHome({
    ...empty,
    cameras: [
      { id: 'c1', online: true },
      { id: 'c2', online: false },
      { id: 'c3' },
    ],
  });
  assert.equal(model.camerasTotal, 3);
  assert.equal(model.camerasOnline, 1);
});

test('open alerts count only alerts that are actually open', () => {
  const model = projectHome({
    ...empty,
    alerts: [
      { id: 'a1', status: 'open', severity: 'critical' },
      { id: 'a2', status: 'acknowledged', severity: 'high' },
      { id: 'a3', status: 'open', severity: 'low' },
    ],
  });
  assert.equal(model.openAlerts, 2);
});

test('sites are listed by human name and never by identifier', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-uuid-1', name: 'Warehouse' }],
  });
  assert.equal(model.sites.length, 1);
  assert.equal(model.sites[0].name, 'Warehouse');
  assert.notEqual(model.sites[0].name, 'site-uuid-1');
});

test('a site with no readable name is dropped rather than shown as an identifier', () => {
  const model = projectHome({ ...empty, sites: [{ id: 'site-uuid-2' }] });
  assert.deepEqual(model.sites, []);
});

test('a site tone is unknown when nothing about it could be read', () => {
  const model = projectHome({ ...empty, sites: [{ id: 's1', name: 'Warehouse' }] });
  assert.equal(model.sites[0].tone, 'unknown');
});

test('a site with an open critical alert reads as danger', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 's1', name: 'Warehouse' }],
    alerts: [{ id: 'a1', siteId: 's1', status: 'open', severity: 'critical' }],
  });
  assert.equal(model.sites[0].tone, 'danger');
  assert.equal(model.sites[0].openAlerts, 1);
});

test('a site with every camera online and no alerts reads as healthy', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 's1', name: 'Warehouse' }],
    cameras: [{ id: 'c1', siteId: 's1', online: true }],
  });
  assert.equal(model.sites[0].tone, 'healthy');
});

test('attention merges alerts and offline cameras, most severe first', () => {
  const model = projectHome({
    ...empty,
    alerts: [{ id: 'a1', status: 'open', severity: 'critical', category: 'perimeter_breach' }],
    cameras: [{ id: 'c1', name: 'Rear Door', online: false }],
  });
  assert.equal(model.attention.length, 2);
  assert.equal(model.attention[0].kind, 'urgent-alert');
  assert.equal(model.attention[1].kind, 'camera-offline');
});

test('favourites carry the data needed to start a live preview', () => {
  const model = projectHome({
    ...empty,
    cameras: [{ id: 'c1', name: 'Main Gate', siteName: 'Warehouse', agentId: 'agent-1', online: true }],
  });
  assert.equal(model.favourites[0].name, 'Main Gate');
  assert.equal(model.favourites[0].agentId, 'agent-1');
  assert.equal(model.favourites[0].location, 'Warehouse');
});

test('the summary reflects what was actually found', () => {
  assert.equal(
    projectHome({ ...empty, sites: [{ id: 's1', name: 'Warehouse' }] }).summary,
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
import { readBoolean, readString } from '../state/records';
import {
  attentionFromAlert, attentionFromOfflineCamera, rankAttention, summariseAttention,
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

export type CameraPreview = {
  id: string;
  name: string;
  location: string;
  agentId: string | null;
  online: boolean | null;
};

export type HomeModel = {
  summary: string;
  attention: AttentionItem[];
  camerasOnline: number | null;
  camerasTotal: number | null;
  openAlerts: number | null;
  sitesNeedingAttention: number | null;
  sites: SiteSummary[];
  favourites: CameraPreview[];
};

const FAVOURITE_LIMIT = 6;

function isOpen(alert: unknown): boolean {
  return readString(alert, 'status') === 'open';
}

function toneForSite(openAlerts: number, offlineCameras: number, known: boolean): SiteTone {
  if (!known) return 'unknown';
  if (openAlerts > 0) return 'danger';
  if (offlineCameras > 0) return 'warning';
  return 'healthy';
}

export function projectHome(input: {
  sites: unknown[];
  cameras: unknown[];
  alerts: unknown[];
  dashboard: unknown;
}): HomeModel {
  const { sites, cameras, alerts } = input;

  // A count is only claimed when there was something to count. Otherwise it stays unknown.
  const camerasTotal = cameras.length > 0 ? cameras.length : null;
  const camerasOnline =
    cameras.length > 0
      ? cameras.filter((camera) => readBoolean(camera, 'online') === true).length
      : null;
  const openAlerts = alerts.length > 0 ? alerts.filter(isOpen).length : null;

  const siteSummaries: SiteSummary[] = [];
  for (const site of sites) {
    const id = readString(site, 'id', 'siteId');
    const name = readString(site, 'name', 'label', 'displayName');
    // A site we cannot name would have to be shown as an identifier, so it is omitted.
    if (!id || !name) continue;

    const siteCameras = cameras.filter((camera) => readString(camera, 'siteId') === id);
    const siteAlerts = alerts.filter(
      (alert) => readString(alert, 'siteId') === id && isOpen(alert),
    );
    const offline = siteCameras.filter((camera) => readBoolean(camera, 'online') === false).length;
    const known = siteCameras.length > 0 || siteAlerts.length > 0;

    siteSummaries.push({
      id,
      name,
      camerasTotal: siteCameras.length > 0 ? siteCameras.length : null,
      camerasOnline:
        siteCameras.length > 0
          ? siteCameras.filter((camera) => readBoolean(camera, 'online') === true).length
          : null,
      openAlerts: siteAlerts.length > 0 ? siteAlerts.length : null,
      tone: toneForSite(siteAlerts.length, offline, known),
    });
  }

  const attention = rankAttention([
    ...alerts.filter(isOpen).map(attentionFromAlert),
    ...cameras.map(attentionFromOfflineCamera),
  ].filter((item): item is AttentionItem => item !== null));

  const favourites: CameraPreview[] = [];
  for (const camera of cameras) {
    if (favourites.length >= FAVOURITE_LIMIT) break;
    const id = readString(camera, 'id', 'cameraId');
    const name = readString(camera, 'name', 'label');
    if (!id || !name) continue;
    favourites.push({
      id,
      name,
      location: [readString(camera, 'siteName', 'site'), readString(camera, 'zoneName', 'zone')]
        .filter(Boolean)
        .join(' · '),
      agentId: readString(camera, 'agentId'),
      online: readBoolean(camera, 'online'),
    });
  }

  const needingAttention =
    siteSummaries.length > 0
      ? siteSummaries.filter((site) => site.tone === 'danger' || site.tone === 'warning').length
      : null;

  return {
    summary: summariseAttention(attention, siteSummaries.length > 0 ? siteSummaries.length : null),
    attention,
    camerasOnline,
    camerasTotal,
    openAlerts,
    sitesNeedingAttention: needingAttention,
    sites: siteSummaries,
    favourites,
  };
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/home/homeProjection.contract.test.mjs`
  Expected: PASS — eleven tests.

- [ ] **Step 5: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/home/ apps/mobile/package.json
git commit -m "feat(mobile): project portfolio home from real mobile API payloads"
```

---

## Task 4: Shell chrome — AppShell, TopBar, ScopeSelector

**Files:**
- Create: `apps/mobile/src/redesign-v2/design-system/components/TopBar.tsx`
- Create: `apps/mobile/src/redesign-v2/design-system/components/ScopeSelector.tsx`
- Create: `apps/mobile/src/redesign-v2/design-system/components/AppShell.tsx`
- Modify: `apps/mobile/src/redesign-v2/design-system/components/index.ts`
- Test: `apps/mobile/tests/render/v2/shell.render.test.tsx`

**Interfaces:**
- Consumes: `useTheme`, `IconButton`, `useScope`, `scopeLabel`, `Scope`, `ALL_SITES`.
- Produces:
  - `ScopeSelector({ sites, onOpenAccount })` where `sites: Array<{ id: string; name: string }>`
  - `TopBar({ title, sites, onOpenAccount, trailing? })`
  - `AppShell({ title, sites, onOpenAccount, children, trailing? })`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/shell.render.test.tsx
import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AppShell } from '../../../src/redesign-v2/design-system/components';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';

const sites = [{ id: 'site-uuid-1', name: 'Warehouse' }, { id: 'site-uuid-2', name: 'Showroom' }];

const wrap = (node: React.ReactElement) =>
  render(
    <ThemeProvider scheme="dark">
      <ScopeProvider>{node}</ScopeProvider>
    </ThemeProvider>,
  );

describe('v2 shell', () => {
  it('starts scoped to all sites and shows the scope as a human label', () => {
    const view = wrap(
      <AppShell title="Home" sites={sites} onOpenAccount={jest.fn()}>
        <Text>content</Text>
      </AppShell>,
    );
    expect(view.getByText('All sites')).toBeTruthy();
    expect(view.getByText('content')).toBeTruthy();
    expect(view.queryByText('site-uuid-1')).toBeNull();
  });

  it('narrows the scope to a named site', () => {
    const view = wrap(
      <AppShell title="Home" sites={sites} onOpenAccount={jest.fn()}>
        <Text>content</Text>
      </AppShell>,
    );
    fireEvent.press(view.getByLabelText('Change scope. Currently All sites'));
    fireEvent.press(view.getByText('Showroom'));
    expect(view.getByText('Showroom')).toBeTruthy();
  });

  it('offers the account switcher from the top bar', () => {
    const onOpenAccount = jest.fn();
    const view = wrap(
      <AppShell title="Home" sites={sites} onOpenAccount={onOpenAccount}>
        <Text>content</Text>
      </AppShell>,
    );
    fireEvent.press(view.getByLabelText('Account and workspace'));
    expect(onOpenAccount).toHaveBeenCalled();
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
import { useTheme } from '../theme';

export function ScopeSelector({ sites }: { sites: Array<{ id: string; name: string }> }) {
  const theme = useTheme();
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
        <Text style={{
          color: theme.color.text,
          fontSize: theme.fontSize.body,
          fontWeight: theme.fontWeight.semibold,
        }}>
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
          <View style={{
            backgroundColor: theme.color.surface,
            borderTopLeftRadius: theme.radius.xl,
            borderTopRightRadius: theme.radius.xl,
            padding: theme.spacing.md,
            gap: theme.spacing.xs,
          }}>
            <Text style={{
              color: theme.color.text,
              fontSize: theme.fontSize.section,
              fontWeight: theme.fontWeight.bold,
            }}>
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
import { View } from 'react-native';

import { useTheme } from '../theme';
import { IconButton } from './IconButton';
import { ScopeSelector } from './ScopeSelector';

export function TopBar({
  sites, onOpenAccount, trailing,
}: {
  sites: Array<{ id: string; name: string }>;
  onOpenAccount: () => void;
  trailing?: React.ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={{
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: theme.spacing.md,
      paddingVertical: theme.spacing.xs,
      backgroundColor: theme.color.bg,
      borderBottomWidth: 1,
      borderBottomColor: theme.color.border,
    }}>
      <ScopeSelector sites={sites} />
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        {trailing}
        <IconButton
          accessibilityLabel="Account and workspace"
          icon="account-circle"
          onPress={onOpenAccount}
        />
      </View>
    </View>
  );
}
```

```tsx
// apps/mobile/src/redesign-v2/design-system/components/AppShell.tsx
import React from 'react';
import { View } from 'react-native';

import { useTheme } from '../theme';
import { TopBar } from './TopBar';

export function AppShell({
  sites, onOpenAccount, children, trailing,
}: {
  title: string;
  sites: Array<{ id: string; name: string }>;
  onOpenAccount: () => void;
  children: React.ReactNode;
  trailing?: React.ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: theme.color.bg }}>
      <TopBar sites={sites} onOpenAccount={onOpenAccount} trailing={trailing} />
      <View style={{ flex: 1 }}>{children}</View>
    </View>
  );
}
```

- [ ] **Step 5: Export, run tests and verify they pass**

  Add `TopBar`, `ScopeSelector` and `AppShell` to `components/index.ts`.

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/shell.render.test.tsx`
  Expected: PASS — three tests.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/redesign-v2/design-system/components/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 app shell, top bar and scope selector"
```

---

## Task 5: AttentionCard and SiteCard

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
  detail: 'Main Gate · Warehouse',
  occurredAt: null,
  severityRank: 0,
  target: { screen: 'AlertDetail' as const, alertId: 'alert-1' },
};

describe('v2 home cards', () => {
  it('states the incident, where it happened, and opens it in one tap', () => {
    const onPress = jest.fn();
    const view = wrap(<AttentionCard item={item} onPress={onPress} />);
    expect(view.getByText('Perimeter breach')).toBeTruthy();
    expect(view.getByText('Main Gate · Warehouse')).toBeTruthy();
    fireEvent.press(view.getByRole('button'));
    expect(onPress).toHaveBeenCalledWith(item);
  });

  it('never invents a time for an incident with none', () => {
    const view = wrap(<AttentionCard item={item} onPress={jest.fn()} />);
    expect(view.getByText('Last seen — unknown')).toBeTruthy();
  });

  it('labels a camera fault in human words', () => {
    const view = wrap(
      <AttentionCard
        item={{ ...item, kind: 'camera-offline', title: 'Camera unavailable' }}
        onPress={jest.fn()}
      />,
    );
    expect(view.getByText('Camera unavailable')).toBeTruthy();
  });

  it('shows a site with unknown health as a dash, not zero', () => {
    const view = wrap(
      <SiteCard
        site={{
          id: 's1', name: 'Warehouse', camerasOnline: null,
          camerasTotal: null, openAlerts: null, tone: 'unknown',
        }}
        onPress={jest.fn()}
      />,
    );
    expect(view.getByText('Warehouse')).toBeTruthy();
    expect(view.getByText('— of — cameras online')).toBeTruthy();
    expect(view.queryByText('0 of 0 cameras online')).toBeNull();
  });

  it('shows a healthy site with real counts', () => {
    const view = wrap(
      <SiteCard
        site={{
          id: 's1', name: 'Warehouse', camerasOnline: 12,
          camerasTotal: 14, openAlerts: null, tone: 'healthy',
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
          id: 's1', name: 'Warehouse', camerasOnline: 12,
          camerasTotal: 14, openAlerts: 2, tone: 'danger',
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

const KIND_PRESENTATION: Record<AttentionKind, { tone: StatusTone; icon: string; label: string }> = {
  'urgent-alert': { tone: 'danger', icon: 'error', label: 'Urgent' },
  'watchlist-match': { tone: 'intel', icon: 'person-search', label: 'Watchlist' },
  'camera-offline': { tone: 'warning', icon: 'videocam-off', label: 'Needs attention' },
  'vehicle-activity': { tone: 'intel', icon: 'directions-car', label: 'Vehicle' },
};

export function AttentionCard({
  item, onPress,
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
      <StatusPill
        icon={presentation.icon}
        label={presentation.label}
        tone={presentation.tone}
      />
      <Text style={{
        color: theme.color.text,
        fontSize: theme.fontSize.section,
        fontWeight: theme.fontWeight.bold,
      }}>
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
  site, onPress,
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
      <Text style={{
        color: theme.color.text,
        fontSize: theme.fontSize.section,
        fontWeight: theme.fontWeight.bold,
      }}>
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

## Task 6: Portfolio Home screen

**Files:**
- Create: `apps/mobile/src/redesign-v2/home/PortfolioHomeScreen.tsx`
- Test: `apps/mobile/tests/render/v2/portfolio-home.render.test.tsx`

**Interfaces:**
- Consumes: `AppShell`, `AttentionCard`, `SiteCard`, `MetricCard`, `SectionHeader`,
  `ResourceBoundary`, `HomeModel`, `useCapability`.
- Produces:
  - `PortfolioHomeScreen({ state, greeting, onOpenAttention, onOpenSite, onOpenAccount, onOpenInsights, onRetry, sites })`
    where `state: ResourceState<HomeModel>`.

  The screen is presentational: it receives an already-resolved `ResourceState`. The container that
  calls `useResource` is Task 8, which keeps this screen render-testable without mocking the network.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/portfolio-home.render.test.tsx
import React from 'react';
import { render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { PortfolioHomeScreen } from '../../../src/redesign-v2/home/PortfolioHomeScreen';

const model = {
  summary: '1 thing needs your attention.',
  attention: [{
    id: 'alert-1', kind: 'urgent-alert' as const, title: 'Perimeter breach',
    detail: 'Main Gate · Warehouse', occurredAt: null, severityRank: 0,
    target: { screen: 'AlertDetail' as const, alertId: 'alert-1' },
  }],
  camerasOnline: 18,
  camerasTotal: 21,
  openAlerts: 2,
  sitesNeedingAttention: 1,
  sites: [{
    id: 's1', name: 'Warehouse', camerasOnline: 12,
    camerasTotal: 14, openAlerts: 2, tone: 'danger' as const,
  }],
  favourites: [],
};

const props = {
  greeting: 'Good evening',
  sites: [{ id: 's1', name: 'Warehouse' }],
  onOpenAttention: jest.fn(),
  onOpenSite: jest.fn(),
  onOpenAccount: jest.fn(),
  onOpenInsights: jest.fn(),
  onRetry: jest.fn(),
};

const wrap = (node: React.ReactElement, granted: string[] = ['live']) =>
  render(
    <ThemeProvider scheme="dark">
      <CapabilityProvider granted={granted}>
        <ScopeProvider>{node}</ScopeProvider>
      </CapabilityProvider>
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

  it('removes live favourites entirely when the tenant has no live capability', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{
          status: 'ready',
          data: {
            ...model,
            favourites: [{
              id: 'c1', name: 'Main Gate', location: 'Warehouse', agentId: 'a1', online: true,
            }],
          },
          error: null,
          truncated: null,
        }}
      />,
      [],
    );
    expect(view.queryByText('Live cameras')).toBeNull();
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
  AppShell, EmptyState, MetricCard, ResourceBoundary, SectionHeader,
} from '../design-system/components';
import { AttentionCard, SiteCard } from './components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import type { ResourceState } from '../state/resourceState';
import type { AttentionItem } from './attentionRanking';
import type { HomeModel, SiteSummary } from './homeProjection';

export function PortfolioHomeScreen({
  state, greeting, sites, onOpenAttention, onOpenSite, onOpenAccount, onOpenInsights, onRetry,
}: {
  state: ResourceState<HomeModel>;
  greeting: string;
  sites: Array<{ id: string; name: string }>;
  onOpenAttention: (item: AttentionItem) => void;
  onOpenSite: (site: SiteSummary) => void;
  onOpenAccount: () => void;
  onOpenInsights: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  const liveEnabled = useCapability('live');

  return (
    <AppShell title="Home" sites={sites} onOpenAccount={onOpenAccount}>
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
                <Text style={{
                  color: theme.color.text,
                  fontSize: theme.fontSize.title,
                  fontWeight: theme.fontWeight.bold,
                }}>
                  {model.summary}
                </Text>
              </View>

              <SectionHeader title="Needs your attention" />
              {model.attention.length === 0 ? (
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

              <SectionHeader title="Portfolio status" actionLabel="Insights" onAction={onOpenInsights} />
              <View style={{ flexDirection: 'row', gap: theme.spacing.xs }}>
                <MetricCard label="Cameras online" value={model.camerasOnline} />
                <MetricCard label="Open alerts" value={model.openAlerts} />
                <MetricCard label="Sites needing attention" value={model.sitesNeedingAttention} />
              </View>

              {/* Removed from the layout entirely when live is not available to this tenant. */}
              {liveEnabled && model.favourites.length > 0 ? (
                <>
                  <SectionHeader title="Live cameras" />
                  <View style={{ gap: theme.spacing.xs }}>
                    {model.favourites.map((camera) => (
                      <Text
                        key={camera.id}
                        style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}
                      >
                        {camera.name}
                      </Text>
                    ))}
                  </View>
                </>
              ) : null}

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

  The `Live cameras` section renders names only for now. `CameraPreviewCard`, with real preview
  playback, arrives in the Live group plan and replaces this block.

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/portfolio-home.render.test.tsx`
  Expected: PASS — five tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/home/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 portfolio home screen"
```

---

## Task 7: Attention centre and Site overview screens

**Files:**
- Create: `apps/mobile/src/redesign-v2/home/AttentionCentreScreen.tsx`
- Create: `apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx`
- Test: `apps/mobile/tests/render/v2/home-detail-screens.render.test.tsx`

**Interfaces:**
- Consumes: `AppShell`, `AttentionCard`, `MetricCard`, `SectionHeader`, `ResourceBoundary`,
  `EmptyState`, `SecondaryButton`, `HomeModel`, `SiteSummary`, `AttentionItem`.
- Produces:
  - `AttentionCentreScreen({ state, sites, onOpenAttention, onOpenAccount, onRetry })`
  - `SiteOverviewScreen({ site, state, sites, onOpenAttention, onOpenAccount, onOpenLive, onOpenRecordings, onRetry })`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/home-detail-screens.render.test.tsx
import React from 'react';
import { render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { AttentionCentreScreen } from '../../../src/redesign-v2/home/AttentionCentreScreen';
import { SiteOverviewScreen } from '../../../src/redesign-v2/home/SiteOverviewScreen';

const item = {
  id: 'alert-1', kind: 'urgent-alert' as const, title: 'Perimeter breach',
  detail: 'Main Gate · Warehouse', occurredAt: null, severityRank: 0,
  target: { screen: 'AlertDetail' as const, alertId: 'alert-1' },
};

const model = {
  summary: '1 thing needs your attention.',
  attention: [item],
  camerasOnline: 12, camerasTotal: 14, openAlerts: 2, sitesNeedingAttention: 1,
  sites: [], favourites: [],
};

const wrap = (node: React.ReactElement, granted: string[] = ['live', 'recordings']) =>
  render(
    <ThemeProvider scheme="dark">
      <CapabilityProvider granted={granted}>
        <ScopeProvider>{node}</ScopeProvider>
      </CapabilityProvider>
    </ThemeProvider>,
  );

describe('v2 home detail screens', () => {
  it('lists everything needing attention', () => {
    const view = wrap(
      <AttentionCentreScreen
        sites={[]}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
        onOpenAttention={jest.fn()}
        onOpenAccount={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Perimeter breach')).toBeTruthy();
  });

  it('reassures when the attention list is clear', () => {
    const view = wrap(
      <AttentionCentreScreen
        sites={[]}
        state={{
          status: 'ready',
          data: { ...model, attention: [] },
          error: null,
          truncated: null,
        }}
        onOpenAttention={jest.fn()}
        onOpenAccount={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Everything looks normal.')).toBeTruthy();
  });

  it('names the site and shows its health', () => {
    const view = wrap(
      <SiteOverviewScreen
        site={{
          id: 's1', name: 'Warehouse', camerasOnline: 12,
          camerasTotal: 14, openAlerts: 2, tone: 'danger',
        }}
        sites={[]}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
        onOpenAttention={jest.fn()}
        onOpenAccount={jest.fn()}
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
          id: 's1', name: 'Warehouse', camerasOnline: 12,
          camerasTotal: 14, openAlerts: null, tone: 'healthy',
        }}
        sites={[]}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
        onOpenAttention={jest.fn()}
        onOpenAccount={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecordings={jest.fn()}
        onRetry={jest.fn()}
      />,
      ['live'],
    );
    expect(view.queryByRole('button', { name: 'View recordings' })).toBeNull();
    expect(view.getByRole('button', { name: 'Open live view' })).toBeTruthy();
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
import { ScrollView, View } from 'react-native';

import {
  AppShell, EmptyState, ResourceBoundary, SectionHeader,
} from '../design-system/components';
import { AttentionCard } from './components';
import { useTheme } from '../design-system/theme';
import type { ResourceState } from '../state/resourceState';
import type { AttentionItem } from './attentionRanking';
import type { HomeModel } from './homeProjection';

export function AttentionCentreScreen({
  state, sites, onOpenAttention, onOpenAccount, onRetry,
}: {
  state: ResourceState<HomeModel>;
  sites: Array<{ id: string; name: string }>;
  onOpenAttention: (item: AttentionItem) => void;
  onOpenAccount: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  return (
    <AppShell title="Alerts" sites={sites} onOpenAccount={onOpenAccount}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        <ResourceBoundary
          state={state}
          emptyTitle="Everything looks normal."
          emptyBody="Nothing needs your attention right now."
          onRetry={onRetry}
        >
          {(model) => (
            <View style={{ gap: theme.spacing.xs }}>
              <SectionHeader title="Needs your attention" />
              {model.attention.length === 0 ? (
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
import { ScrollView, Text, View } from 'react-native';

import {
  AppShell, MetricCard, ResourceBoundary, SecondaryButton, SectionHeader,
} from '../design-system/components';
import { AttentionCard } from './components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import type { ResourceState } from '../state/resourceState';
import type { AttentionItem } from './attentionRanking';
import type { HomeModel, SiteSummary } from './homeProjection';

export function SiteOverviewScreen({
  site, state, sites, onOpenAttention, onOpenAccount, onOpenLive, onOpenRecordings, onRetry,
}: {
  site: SiteSummary;
  state: ResourceState<HomeModel>;
  sites: Array<{ id: string; name: string }>;
  onOpenAttention: (item: AttentionItem) => void;
  onOpenAccount: () => void;
  onOpenLive: (site: SiteSummary) => void;
  onOpenRecordings: (site: SiteSummary) => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  const liveEnabled = useCapability('live');
  const recordingsEnabled = useCapability('recordings');

  return (
    <AppShell title={site.name} sites={sites} onOpenAccount={onOpenAccount}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        <Text style={{
          color: theme.color.text,
          fontSize: theme.fontSize.title,
          fontWeight: theme.fontWeight.bold,
        }}>
          {site.name}
        </Text>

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
  Expected: PASS — four tests.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/redesign-v2/home/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 attention centre and site overview screens"
```

---

## Task 8: Account switcher sheet

**Files:**
- Create: `apps/mobile/src/redesign-v2/more/AccountSwitcherSheet.tsx`
- Test: `apps/mobile/tests/render/v2/account-switcher.render.test.tsx`

**Interfaces:**
- Consumes: `useTheme`, `SecondaryButton`, `MobileTenantDiscovery` shape.
- Produces:
  - `AccountSwitcherSheet({ visible, accountName, workspaces, activeWorkspaceId, onSelect, onSignOut, onClose })`
    where `workspaces: Array<{ tenantId: string; displayLabel: string }>`.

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
  visible, accountName, workspaces, activeWorkspaceId, onSelect, onSignOut, onClose,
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
        <View style={{
          backgroundColor: theme.color.surface,
          borderTopLeftRadius: theme.radius.xl,
          borderTopRightRadius: theme.radius.xl,
          padding: theme.spacing.md,
          gap: theme.spacing.sm,
        }}>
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

## Task 9: Home navigator and live data wiring

Connects the presentational screens to the real API and mounts them on the Home tab.

**Files:**
- Create: `apps/mobile/src/redesign-v2/home/useHomeModel.ts`
- Create: `apps/mobile/src/redesign-v2/home/HomeNavigator.tsx`
- Modify: `apps/mobile/src/redesign-v2/navigation/AppTabs.tsx`
- Test: `apps/mobile/tests/render/v2/home-navigator.render.test.tsx`

**Interfaces:**
- Consumes: `useResource`, `projectHome`, `useScope`, `VeyvizApiPorts`, `AuthSession`.
- Produces:
  - `useHomeModel(input: { api: VeyvizApiPorts; session: AuthSession; siteId?: string }): ResourceState<HomeModel> & { reload: () => void }`
  - `HomeNavigator({ api, session, workspaces, activeWorkspaceId, onSelectWorkspace, onSignOut })`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/home-navigator.render.test.tsx
import React from 'react';
import { render, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { HomeNavigator } from '../../../src/redesign-v2/home/HomeNavigator';

const ok = (data: unknown) => Promise.resolve({ ok: true, data, meta: {} });

const api = {
  listSites: () => ok([{ id: 's1', name: 'Warehouse' }]),
  getLiveGroups: () => ok([{ id: 'c1', siteId: 's1', name: 'Main Gate', online: true }]),
  getAlerts: () => ok([{ id: 'a1', siteId: 's1', status: 'open', severity: 'critical', category: 'perimeter_breach' }]),
  getDashboard: () => ok({}),
} as never;

const session = { accessToken: 'a', tenantId: 't', sessionId: 's', deviceId: 'd' } as never;

describe('HomeNavigator', () => {
  it('loads real portfolio data and renders it', async () => {
    const view = render(
      <ThemeProvider scheme="dark">
        <CapabilityProvider granted={['live']}>
          <ScopeProvider>
            <NavigationContainer>
              <HomeNavigator
                api={api}
                session={session}
                workspaces={[{ tenantId: 't', displayLabel: 'KGF Studio' }]}
                activeWorkspaceId="t"
                onSelectWorkspace={jest.fn()}
                onSignOut={jest.fn()}
              />
            </NavigationContainer>
          </ScopeProvider>
        </CapabilityProvider>
      </ThemeProvider>,
    );

    await waitFor(() => expect(view.getByText('Perimeter breach')).toBeTruthy());
    expect(view.getByText('Warehouse')).toBeTruthy();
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
import { useResource } from '../state/useResource';
import { projectHome, type HomeModel } from './homeProjection';

export function useHomeModel(input: {
  api: VeyvizApiPorts;
  session: AuthSession;
  siteId?: string;
}) {
  const { api, session, siteId } = input;

  const loader = useCallback(async () => {
    const [sites, cameras, alerts, dashboard] = await Promise.all([
      api.listSites(session),
      api.getLiveGroups(session, siteId ? { siteId } : undefined),
      api.getAlerts(session, siteId),
      api.getDashboard(session, siteId),
    ]);

    // Sites are the spine of this screen. Without them there is no honest portfolio view.
    if (!sites.ok) return { ok: false as const, error: sites.error };

    return {
      ok: true as const,
      data: projectHome({
        sites: sites.data,
        cameras: cameras.ok ? cameras.data : [],
        alerts: alerts.ok ? alerts.data : [],
        dashboard: dashboard.ok ? dashboard.data : null,
      }),
    };
  }, [api, session, siteId]);

  return useResource<HomeModel>(loader, { deps: [siteId] });
}
```

- [ ] **Step 4: Write `HomeNavigator.tsx`**

```tsx
// apps/mobile/src/redesign-v2/home/HomeNavigator.tsx
import React, { useState } from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import type { AuthSession, VeyvizApiPorts } from '../../services/veyvizPorts';
import { AccountSwitcherSheet, type Workspace } from '../more/AccountSwitcherSheet';
import { useScope } from '../state/ScopeContext';
import { PortfolioHomeScreen } from './PortfolioHomeScreen';
import { SiteOverviewScreen } from './SiteOverviewScreen';
import { useHomeModel } from './useHomeModel';
import type { SiteSummary } from './homeProjection';

const Stack = createNativeStackNavigator();

function greetingFor(now: Date): string {
  const hour = now.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export function HomeNavigator({
  api, session, workspaces, activeWorkspaceId, onSelectWorkspace, onSignOut,
}: {
  api: VeyvizApiPorts;
  session: AuthSession;
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  onSelectWorkspace: (workspace: Workspace) => void;
  onSignOut: () => void;
}) {
  const { scope } = useScope();
  const siteId = scope.kind === 'site' ? scope.siteId : undefined;
  const state = useHomeModel({ api, session, siteId });
  const [accountOpen, setAccountOpen] = useState(false);
  const [site, setSite] = useState<SiteSummary | null>(null);

  const sites = (state.data?.sites ?? []).map((entry) => ({ id: entry.id, name: entry.name }));

  return (
    <>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="PortfolioHome">
          {({ navigation }) => (
            <PortfolioHomeScreen
              greeting={greetingFor(new Date())}
              onOpenAccount={() => setAccountOpen(true)}
              onOpenAttention={(item) => {
                if (item.target?.screen === 'AlertDetail') {
                  navigation.navigate('AlertDetail' as never, { alertId: item.target.alertId } as never);
                }
              }}
              onOpenInsights={() => navigation.navigate('Insights' as never)}
              onOpenSite={(selected) => {
                setSite(selected);
                navigation.navigate('SiteOverview');
              }}
              onRetry={state.reload}
              sites={sites}
              state={state}
            />
          )}
        </Stack.Screen>

        <Stack.Screen name="SiteOverview">
          {({ navigation }) =>
            site ? (
              <SiteOverviewScreen
                onOpenAccount={() => setAccountOpen(true)}
                onOpenAttention={(item) => {
                  if (item.target?.screen === 'AlertDetail') {
                    navigation.navigate('AlertDetail' as never, { alertId: item.target.alertId } as never);
                  }
                }}
                onOpenLive={() => navigation.navigate('Live' as never)}
                onOpenRecordings={() => navigation.navigate('Recordings' as never)}
                onRetry={state.reload}
                site={site}
                sites={sites}
                state={state}
              />
            ) : null
          }
        </Stack.Screen>
      </Stack.Navigator>

      <AccountSwitcherSheet
        accountName={session.principalId ?? ''}
        activeWorkspaceId={activeWorkspaceId}
        onClose={() => setAccountOpen(false)}
        onSelect={(workspace) => {
          setAccountOpen(false);
          onSelectWorkspace(workspace);
        }}
        onSignOut={onSignOut}
        visible={accountOpen}
        workspaces={workspaces}
      />
    </>
  );
}
```

- [ ] **Step 5: Mount on the Home tab**

  In `AppTabs.tsx`, replace the `Home` placeholder with `HomeNavigator`, threading `api`, `session`,
  `workspaces`, `activeWorkspaceId`, `onSelectWorkspace` and `onSignOut` down from `RedesignV2App`
  as tab-navigator props. Leave the other four tabs as placeholders; they are built in later plans.

- [ ] **Step 6: Run the full suite and verify it passes**

  Run: `cd apps/mobile && pnpm run test:all`
  Expected: PASS, including every pre-existing v1 test.

- [ ] **Step 7: Commit**

```bash
git add apps/mobile/src/redesign-v2/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): wire the v2 home tab to real portfolio data"
```

---

## Task 10: Device verification of the Home tab

- [ ] **Step 1: Run against a real tenant**

```bash
cd apps/mobile
EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2 pnpm run android
```

  Sign in, then confirm on the Home tab: the scope selector opens and narrows to a named site;
  portfolio metrics show real counts; unknown values render as `—` rather than `0`; the attention
  list is ordered most severe first; tapping an attention card opens the alert; site cards show
  human names with no identifiers; and the account switcher lists workspaces by name.

- [ ] **Step 2: Verify honest states**

  With the device in aeroplane mode, confirm Home shows the offline surface and not an empty
  portfolio. Restore connectivity and confirm `Try again` recovers.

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

## Follow-on plans

- Live and Alerts groups, including `CameraPreviewCard`, `AlertCard`, `EvidenceViewer`,
  `FilterSheet` and `ActionSheet`.
- Insights and More groups, including the people-watchlist match feed and vehicle activity.
- Responsive, accessibility and release readiness.
