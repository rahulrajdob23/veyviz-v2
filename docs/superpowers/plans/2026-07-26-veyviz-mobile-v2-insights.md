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
**Depends on:** the foundation and shell/home plans. Independent of the live and alerts plans, except
that it reuses `AlertSummary` and `projectAlerts` from the alerts plan for the watchlist feed.

## The two watchlists are different features

This is the single most important rule in this plan, and the design spec calls it out explicitly
(§2.4).

| | People watchlist | Vehicle / plate watchlist |
| --- | --- | --- |
| What it watches | Registered persons, matched by face | Number plates |
| Source on mobile | `getAlerts` filtered to `watchlist_match`, with person name and score in the alert payload | `getLnprVisits` / `searchVehicleHistoryByPlate`, with `watchlistStatus` on the visit |
| Screen | Watchlist activity | Vehicle activity |

They are never merged into one list, never share a heading, and never share a filter. A person match
and a plate hit answer different questions for the user.

The **person registry** — browsing enrolled people, their faces, per-person history — has no mobile
route and is **not built here**. See spec §9. Watchlist activity is a match feed only.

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
  "for your current role or camera scope" — is internal language the design forbids.

## Interfaces consumed

| Symbol | Module |
| --- | --- |
| `getAnalytics(session, siteId, window, signal?)` → `MobileAnalyticsResponse` | `VeyvizApiPorts` |
| `getLnprVisits(session, siteId?, page?, filters?)` | `VeyvizApiPorts` |
| `getLnprVisitDetail(session, visitId)` | `VeyvizApiPorts` |
| `getVehicleHistory(session, visitId, query?)` | `VeyvizApiPorts` |
| `triageLnprHit(session, hitId, input)` | `VeyvizApiPorts` |
| `mapNativeLnprMedia(visit)` → `{ evidence, captures }` | `src/services/mobileLnprPresentation` |
| `projectAlerts`, `AlertSummary` | `redesign-v2/alerts/alertProjection` |
| `MobileAnalyticsWindow` = `'24h' \| '7d' \| '30d'` | `src/services/veyvizPorts` |

`MobileLnprTriageInput.decision` is one of `denied_entry`, `authorized_once`,
`authorized_by_manager`, `false_read`, `escalated`, `resolved`.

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
```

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
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/insights/analyticsProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/insights/analyticsProjection.ts');

test('an unavailable section is removed from the layout entirely', () => {
  const section = m.projectSection('occupancy', { status: 'unavailable', reason: 'no_sensor' });
  assert.equal(section.visible, false);
});

test('a diagnostic reason is never turned into customer copy', () => {
  const section = m.projectSection('occupancy', {
    status: 'unavailable',
    reason: 'upstream_service_timeout',
  });
  assert.equal(JSON.stringify(section).includes('upstream_service_timeout'), false);
});

test('a partial section is shown but flagged as incomplete', () => {
  const section = m.projectSection('alerts', { status: 'partial', metrics: [] });
  assert.equal(section.visible, true);
  assert.equal(section.partial, true);
});

test('an available section is shown without a partial flag', () => {
  const section = m.projectSection('alerts', { status: 'available', metrics: [] });
  assert.equal(section.visible, true);
  assert.equal(section.partial, false);
});

test('a missing section is treated as unavailable, not as empty data', () => {
  assert.equal(m.projectSection('occupancy', undefined).visible, false);
  assert.equal(m.projectSection('occupancy', null).visible, false);
});

test('metric keys become human labels', () => {
  const section = m.projectSection('cameras', {
    status: 'available',
    metrics: [{ key: 'cameras_online', value: 18 }],
  });
  assert.equal(section.metrics[0].label, 'Cameras online');
  assert.equal(section.metrics[0].label.includes('_'), false);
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

test('the whole response projects only its visible sections', () => {
  const sections = m.projectAnalytics({
    sections: {
      overview: { status: 'available', metrics: [] },
      alerts: { status: 'available', metrics: [] },
      cameras: { status: 'partial', metrics: [] },
      occupancy: { status: 'unavailable' },
      lpr: { status: 'available', metrics: [] },
    },
  });
  assert.deepEqual(sections.map((s) => s.name), ['overview', 'alerts', 'cameras', 'lpr']);
});

test('a missing response yields nothing rather than an empty dashboard', () => {
  assert.deepEqual(m.projectAnalytics(null), []);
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
  lpr: 'Vehicle activity',
};

// Known metric keys get owner-facing names. Anything unknown is de-slugged rather
// than shown raw, so an internal key never reaches the user.
const METRIC_LABELS: Record<string, string> = {
  cameras_online: 'Cameras online',
  cameras_offline: 'Cameras offline',
  alerts_total: 'Alerts raised',
  alerts_critical: 'Critical alerts',
  availability_percent: 'Availability',
  peak_occupancy: 'Busiest count',
  current_occupancy: 'People now',
  visits_total: 'Vehicle visits',
};

function humanise(key: string): string {
  const known = METRIC_LABELS[key];
  if (known) return known;
  const words = key.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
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

  return {
    name,
    title: SECTION_TITLES[name],
    visible,
    partial: status === 'partial',
    metrics,
    points,
  };
}

export function projectAnalytics(response: unknown): PresentableSection[] {
  const sections = readRecord(response, 'sections');
  if (!sections) return [];
  return SECTION_ORDER.map((name) => projectSection(name, sections[name])).filter(
    (section) => section.visible,
  );
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/insights/analyticsProjection.contract.test.mjs`
  Expected: PASS — twelve tests.

- [ ] **Step 5: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/insights/ apps/mobile/package.json
git commit -m "feat(mobile): project analytics sections and hide what is unavailable"
```

---

## Task 2: People-watchlist match projection

**Files:**
- Create: `apps/mobile/src/redesign-v2/insights/watchlistProjection.ts`
- Test: `apps/mobile/src/redesign-v2/insights/watchlistProjection.contract.test.mjs`

**Interfaces:**
- Consumes: `projectAlerts`, `AlertSummary` from `../alerts/alertProjection`.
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

export const WATCHLIST_ALERT_FILTERS: { category: 'watchlist_match' };

export function projectWatchlistMatches(alertRows: unknown[]): WatchlistMatch[];
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/insights/watchlistProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/insights/watchlistProjection.ts');

const match = {
  id: 'a1',
  category: 'watchlist_match',
  severity: 'high',
  occurredAt: '2026-07-26T11:00:00.000Z',
  cameraName: 'Main Gate',
  siteName: 'Warehouse',
  payload: { watchlistPersonName: 'Ravi Menon', similarity: 0.91, similarityThreshold: 0.8 },
};

test('a person match carries who, how close, and where', () => {
  const [row] = m.projectWatchlistMatches([match]);
  assert.equal(row.personName, 'Ravi Menon');
  assert.equal(row.matchPercent, 91);
  assert.equal(row.thresholdPercent, 80);
  assert.equal(row.cameraName, 'Main Gate');
  assert.equal(row.location, 'Warehouse');
});

test('vehicle and plate alerts never appear in the people feed', () => {
  const rows = m.projectWatchlistMatches([
    match,
    { id: 'a2', category: 'lpr_hit', payload: { plateText: 'KL07AB1234' } },
    { id: 'a3', category: 'perimeter_breach' },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].alertId, 'a1');
});

test('risk is worded, not shown as a severity code', () => {
  assert.equal(m.projectWatchlistMatches([{ ...match, severity: 'critical' }])[0].riskLabel, 'High risk');
  assert.equal(m.projectWatchlistMatches([{ ...match, severity: 'medium' }])[0].riskLabel, 'Medium risk');
  assert.equal(m.projectWatchlistMatches([{ ...match, severity: 'low' }])[0].riskLabel, 'Low risk');
  assert.equal(m.projectWatchlistMatches([{ ...match, severity: undefined }])[0].riskLabel, 'Risk unknown');
});

test('an unnamed person is still shown, described rather than identified', () => {
  const [row] = m.projectWatchlistMatches([{ ...match, payload: { similarity: 0.84 } }]);
  assert.equal(row.personName, 'Unnamed person');
  assert.equal(row.matchPercent, 84);
});

test('a missing score stays unknown rather than becoming zero', () => {
  const [row] = m.projectWatchlistMatches([{ ...match, payload: { watchlistPersonName: 'Ravi Menon' } }]);
  assert.equal(row.matchPercent, null);
  assert.equal(row.thresholdPercent, null);
});

test('the feed asks the API only for person matches', () => {
  assert.deepEqual(m.WATCHLIST_ALERT_FILTERS, { category: 'watchlist_match' });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/insights/watchlistProjection.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/insights/watchlistProjection.ts
import { projectAlerts, type AlertSeverity } from '../alerts/alertProjection';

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

// The people watchlist is a distinct feature from the vehicle/plate watchlist.
// Asking the API for this category is what keeps the two feeds from mixing.
export const WATCHLIST_ALERT_FILTERS = { category: 'watchlist_match' } as const;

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

// The threshold is not part of AlertSummary, so it is collected in one pass here
// rather than re-scanning the rows for every match.
function thresholdsById(rows: unknown[]): Map<string, number> {
  const thresholds = new Map<string, number>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const record = row as Record<string, unknown>;
    const id = typeof record.id === 'string' ? record.id : record.alertId;
    if (typeof id !== 'string' || !id) continue;
    const payload = (record.payload ?? record) as Record<string, unknown>;
    const threshold = payload.similarityThreshold;
    if (typeof threshold === 'number' && Number.isFinite(threshold)) {
      thresholds.set(id, threshold);
    }
  }
  return thresholds;
}

export function projectWatchlistMatches(alertRows: unknown[]): WatchlistMatch[] {
  const thresholds = thresholdsById(alertRows);
  return projectAlerts(alertRows)
    .filter((alert) => alert.isWatchlistMatch)
    .map((alert) => ({
      alertId: alert.id,
      // A match with no name is still real and still worth surfacing.
      personName: alert.watchlistPersonName ?? 'Unnamed person',
      riskLabel: RISK_LABELS[alert.severity],
      matchPercent: toPercent(alert.matchScore),
      thresholdPercent: toPercent(thresholds.get(alert.id) ?? null),
      cameraName: alert.cameraName,
      location: alert.location,
      occurredAt: alert.occurredAt,
    }));
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/insights/watchlistProjection.contract.test.mjs`
  Expected: PASS — six tests.

- [ ] **Step 5: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/insights/ apps/mobile/package.json
git commit -m "feat(mobile): project people-watchlist matches separately from vehicle activity"
```

---

## Task 3: Vehicle activity projection

**Files:**
- Create: `apps/mobile/src/redesign-v2/insights/vehicleProjection.ts`
- Test: `apps/mobile/src/redesign-v2/insights/vehicleProjection.contract.test.mjs`

**Interfaces:**
- Consumes: `mapNativeLnprMedia` from `../../services/mobileLnprPresentation`.
- Produces:

```ts
export type VehicleEvidenceState = 'available' | 'restricted' | 'processing' | 'missing';

export type VehicleVisit = {
  id: string;
  plateText: string | null;
  occurredAt: string | null;
  cameraName: string | null;
  location: string;
  isWatchlisted: boolean;
  evidenceState: VehicleEvidenceState;
  evidenceMessage: string;
};

export function projectVehicleVisits(rows: unknown[]): VehicleVisit[];
export function vehicleEvidenceCopy(state: VehicleEvidenceState): string;
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/insights/vehicleProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/insights/vehicleProjection.ts');

test('a visit without an identifier is dropped', () => {
  assert.deepEqual(m.projectVehicleVisits([{ plateText: 'KL07AB1234' }]), []);
});

test('a visit carries its plate, time and place', () => {
  const [visit] = m.projectVehicleVisits([{
    id: 'v1', plateText: 'KL07AB1234', occurredAt: '2026-07-26T11:00:00.000Z',
    cameraName: 'Main Gate', siteName: 'Warehouse',
  }]);
  assert.equal(visit.plateText, 'KL07AB1234');
  assert.equal(visit.cameraName, 'Main Gate');
  assert.equal(visit.location, 'Warehouse');
});

test('an unread plate stays unknown rather than becoming an empty string', () => {
  const [visit] = m.projectVehicleVisits([{ id: 'v1' }]);
  assert.equal(visit.plateText, null);
});

test('a plate-watchlist hit is flagged, and this is the vehicle watchlist not the people one', () => {
  const [flagged] = m.projectVehicleVisits([{ id: 'v1', watchlistStatus: 'watchlist' }]);
  assert.equal(flagged.isWatchlisted, true);
  const [plain] = m.projectVehicleVisits([{ id: 'v2' }]);
  assert.equal(plain.isWatchlisted, false);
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
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/insights/vehicleProjection.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/insights/vehicleProjection.ts
import { mapNativeLnprMedia } from '../../services/mobileLnprPresentation';
import type { CanonicalLprVisit } from '../../services/canonicalModels';
import { readBoolean, readString } from '../state/records';

export type VehicleEvidenceState = 'available' | 'restricted' | 'processing' | 'missing';

export type VehicleVisit = {
  id: string;
  plateText: string | null;
  occurredAt: string | null;
  cameraName: string | null;
  location: string;
  isWatchlisted: boolean;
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

export function projectVehicleVisits(rows: unknown[]): VehicleVisit[] {
  const visits: VehicleVisit[] = [];
  for (const row of rows) {
    const id = readString(row, 'id', 'visitId');
    if (!id) continue;

    const { evidence } = mapNativeLnprMedia(row as CanonicalLprVisit);
    const state = evidence.state as VehicleEvidenceState;
    const watchlistStatus = readString(row, 'watchlistStatus', 'disposition');

    visits.push({
      id,
      // An unread plate is unknown, not blank.
      plateText: readString(row, 'plateText', 'plate'),
      occurredAt: readString(row, 'occurredAt', 'ts'),
      cameraName: readString(row, 'cameraName', 'camera'),
      location: [readString(row, 'siteName', 'site'), readString(row, 'zoneName', 'zone')]
        .filter(Boolean)
        .join(' · '),
      isWatchlisted:
        readBoolean(row, 'isWatchlisted') === true ||
        /watchlist|restricted/i.test(watchlistStatus ?? ''),
      evidenceState: state,
      evidenceMessage: vehicleEvidenceCopy(state),
    });
  }
  return visits;
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/insights/vehicleProjection.contract.test.mjs`
  Expected: PASS — six tests.

- [ ] **Step 5: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/insights/ apps/mobile/package.json
git commit -m "feat(mobile): project vehicle visits with human evidence wording"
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
```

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
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/insights/triageOptions.contract.test.mjs`
  Expected: PASS — three tests.

- [ ] **Step 5: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/insights/ apps/mobile/package.json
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
  alertId: 'a1', personName: 'Ravi Menon', riskLabel: 'High risk' as const,
  matchPercent: 91, thresholdPercent: 80, cameraName: 'Main Gate',
  location: 'Warehouse', occurredAt: null,
};

const visit = {
  id: 'v1', plateText: 'KL07AB1234', occurredAt: null, cameraName: 'Main Gate',
  location: 'Warehouse', isWatchlisted: false,
  evidenceState: 'available' as const, evidenceMessage: 'Picture available',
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
    expect(view.getByText('KL07AB1234')).toBeTruthy();
    expect(view.getByText('Picture available')).toBeTruthy();
  });

  it('says a plate was not read rather than showing a blank', () => {
    const view = wrap(
      <VehicleVisitCard visit={{ ...visit, plateText: null }} onPress={jest.fn()} />,
    );
    expect(view.getByText('Plate not read')).toBeTruthy();
  });

  it('flags a plate-watchlist hit as a vehicle matter', () => {
    const view = wrap(
      <VehicleVisitCard visit={{ ...visit, isWatchlisted: true }} onPress={jest.fn()} />,
    );
    expect(view.getByText('On the vehicle watchlist')).toBeTruthy();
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
import type { VehicleVisit } from '../vehicleProjection';

export function VehicleVisitCard({
  visit, onPress,
}: {
  visit: VehicleVisit;
  onPress: (visit: VehicleVisit) => void;
}) {
  const theme = useTheme();
  const where = [visit.cameraName, visit.location].filter(Boolean).join(' · ');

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

      {/* This is the vehicle watchlist. It is never conflated with the people one. */}
      {visit.isWatchlisted ? (
        <StatusPill icon="directions-car" label="On the vehicle watchlist" tone="warning" />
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
  Expected: PASS — eight tests.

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
  - `InsightsHomeScreen({ state, window, sites, onChangeWindow, onOpenWatchlist, onOpenVehicles, onOpenAccount, onRetry })`
    where `state: ResourceState<PresentableSection[]>`.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/insights-home.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { InsightsHomeScreen } from '../../../src/redesign-v2/insights/InsightsHomeScreen';

const sections = [
  {
    name: 'overview' as const, title: 'Current overview', visible: true, partial: false,
    metrics: [{ key: 'alerts_total', label: 'Alerts raised', value: '12' }], points: [],
  },
  {
    name: 'cameras' as const, title: 'Camera availability', visible: true, partial: false,
    metrics: [], points: [],
  },
];

const props = {
  window: '7d' as const,
  sites: [],
  onChangeWindow: jest.fn(),
  onOpenWatchlist: jest.fn(),
  onOpenVehicles: jest.fn(),
  onOpenAccount: jest.fn(),
  onRetry: jest.fn(),
};

const wrap = (node: React.ReactElement, granted: string[] = ['analytics', 'lnpr', 'watchlist']) =>
  render(
    <ThemeProvider scheme="dark">
      <CapabilityProvider granted={granted}>
        <ScopeProvider>{node}</ScopeProvider>
      </CapabilityProvider>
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
import { AppShell, ResourceBoundary, SecondaryButton } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import type { ResourceState } from '../state/resourceState';
import { TrendCard } from './components';
import type { PresentableSection } from './analyticsProjection';

const WINDOWS: Array<{ value: MobileAnalyticsWindow; label: string }> = [
  { value: '24h', label: 'Last 24 hours' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
];

export function InsightsHomeScreen({
  state, window, sites, onChangeWindow, onOpenWatchlist, onOpenVehicles, onOpenAccount, onRetry,
}: {
  state: ResourceState<PresentableSection[]>;
  window: MobileAnalyticsWindow;
  sites: Array<{ id: string; name: string }>;
  onChangeWindow: (next: MobileAnalyticsWindow) => void;
  onOpenWatchlist: () => void;
  onOpenVehicles: () => void;
  onOpenAccount: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  const watchlistEnabled = useCapability('watchlist');
  const lnprEnabled = useCapability('lnpr');

  return (
    <AppShell title="Insights" sites={sites} onOpenAccount={onOpenAccount}>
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

        <ResourceBoundary
          state={state}
          emptyTitle="Nothing to summarise yet"
          emptyBody="Once there is activity at your sites, trends appear here."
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
  Expected: PASS — six tests.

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
  - `WatchlistActivityScreen({ state, sites, onOpenMatch, onOpenAccount, onRetry })`
  - `VehicleActivityScreen({ state, search, sites, onChangeSearch, onOpenVisit, onOpenAccount, onRetry })`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/insights-activity.render.test.tsx
import React from 'react';
import { render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { WatchlistActivityScreen } from '../../../src/redesign-v2/insights/WatchlistActivityScreen';
import { VehicleActivityScreen } from '../../../src/redesign-v2/insights/VehicleActivityScreen';

const match = {
  alertId: 'a1', personName: 'Ravi Menon', riskLabel: 'High risk' as const,
  matchPercent: 91, thresholdPercent: 80, cameraName: 'Main Gate',
  location: 'Warehouse', occurredAt: null,
};

const visit = {
  id: 'v1', plateText: 'KL07AB1234', occurredAt: null, cameraName: 'Main Gate',
  location: 'Warehouse', isWatchlisted: true,
  evidenceState: 'available' as const, evidenceMessage: 'Picture available',
};

const wrap = (node: React.ReactElement) =>
  render(
    <ThemeProvider scheme="dark">
      <CapabilityProvider granted={['watchlist', 'lnpr']}>
        <ScopeProvider>{node}</ScopeProvider>
      </CapabilityProvider>
    </ThemeProvider>,
  );

describe('v2 insights activity screens', () => {
  it('lists people matches under a people heading', () => {
    const view = wrap(
      <WatchlistActivityScreen
        sites={[]}
        state={{ status: 'ready', data: [match], error: null, truncated: null }}
        onOpenMatch={jest.fn()}
        onOpenAccount={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('People seen')).toBeTruthy();
    expect(view.getByText('Ravi Menon')).toBeTruthy();
  });

  it('never shows a plate in the people feed', () => {
    const view = wrap(
      <WatchlistActivityScreen
        sites={[]}
        state={{ status: 'ready', data: [match], error: null, truncated: null }}
        onOpenMatch={jest.fn()}
        onOpenAccount={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.queryByText(/KL07/)).toBeNull();
  });

  it('reassures when nobody on the watchlist has been seen', () => {
    const view = wrap(
      <WatchlistActivityScreen
        sites={[]}
        state={{ status: 'empty', data: [], error: null, truncated: null }}
        onOpenMatch={jest.fn()}
        onOpenAccount={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Nobody on your watchlist has been seen')).toBeTruthy();
  });

  it('lists vehicle visits under a vehicle heading', () => {
    const view = wrap(
      <VehicleActivityScreen
        search=""
        sites={[]}
        state={{ status: 'ready', data: [visit], error: null, truncated: null }}
        onChangeSearch={jest.fn()}
        onOpenVisit={jest.fn()}
        onOpenAccount={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Vehicles seen')).toBeTruthy();
    expect(view.getByText('KL07AB1234')).toBeTruthy();
  });

  it('never shows a person in the vehicle feed', () => {
    const view = wrap(
      <VehicleActivityScreen
        search=""
        sites={[]}
        state={{ status: 'ready', data: [visit], error: null, truncated: null }}
        onChangeSearch={jest.fn()}
        onOpenVisit={jest.fn()}
        onOpenAccount={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.queryByText('Ravi Menon')).toBeNull();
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
  state, sites, onOpenMatch, onOpenAccount, onRetry,
}: {
  state: ResourceState<WatchlistMatch[]>;
  sites: Array<{ id: string; name: string }>;
  onOpenMatch: (match: WatchlistMatch) => void;
  onOpenAccount: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  return (
    <AppShell title="Watchlist activity" sites={sites} onOpenAccount={onOpenAccount}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.xs }}>
        <SectionHeader title="People seen" />
        <ResourceBoundary
          state={state}
          emptyTitle="Nobody on your watchlist has been seen"
          emptyBody="Matches appear here as soon as they happen."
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
export function VehicleActivityScreen({
  state, search, sites, onChangeSearch, onOpenVisit, onOpenAccount, onRetry,
}: {
  state: ResourceState<VehicleVisit[]>;
  search: string;
  sites: Array<{ id: string; name: string }>;
  onChangeSearch: (next: string) => void;
  onOpenVisit: (visit: VehicleVisit) => void;
  onOpenAccount: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  return (
    <AppShell title="Vehicle activity" sites={sites} onOpenAccount={onOpenAccount}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.xs }}>
        <TextField label="Search plates" onChangeText={onChangeSearch} value={search} />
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
  Expected: PASS — five tests.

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
  - `VehicleVisitDetailScreen({ visit, history, canTriage, triageMessage, sites, onTriage, onOpenAccount, onRetry })`
    where `history: ResourceState<VehicleVisit[]>`.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/vehicle-visit-detail.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { VehicleVisitDetailScreen } from '../../../src/redesign-v2/insights/VehicleVisitDetailScreen';

const visit = {
  id: 'v1', plateText: 'KL07AB1234', occurredAt: null, cameraName: 'Main Gate',
  location: 'Warehouse', isWatchlisted: false,
  evidenceState: 'available' as const, evidenceMessage: 'Picture available',
};

const props = {
  visit,
  history: { status: 'empty' as const, data: [], error: null, truncated: null },
  canTriage: true,
  triageMessage: null,
  sites: [],
  onTriage: jest.fn(),
  onOpenAccount: jest.fn(),
  onRetry: jest.fn(),
};

const wrap = (node: React.ReactElement) =>
  render(
    <ThemeProvider scheme="dark">
      <CapabilityProvider granted={['lnpr']}>
        <ScopeProvider>{node}</ScopeProvider>
      </CapabilityProvider>
    </ThemeProvider>,
  );

describe('VehicleVisitDetailScreen', () => {
  it('shows the plate and where it was seen', () => {
    const view = wrap(<VehicleVisitDetailScreen {...props} />);
    expect(view.getByText('KL07AB1234')).toBeTruthy();
    expect(view.getByText('Main Gate · Warehouse')).toBeTruthy();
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
  });

  it('confirms what was recorded', () => {
    const view = wrap(
      <VehicleVisitDetailScreen {...props} triageMessage="Recorded as refused entry." />,
    );
    expect(view.getByText('Recorded as refused entry.')).toBeTruthy();
  });

  it('says when this plate has not been seen before', () => {
    const view = wrap(<VehicleVisitDetailScreen {...props} />);
    expect(view.getByText('No earlier visits for this plate')).toBeTruthy();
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
import type { VehicleVisit } from './vehicleProjection';

export function VehicleVisitDetailScreen({
  visit, history, canTriage, triageMessage, sites, onTriage, onOpenAccount, onRetry,
}: {
  visit: VehicleVisit;
  history: ResourceState<VehicleVisit[]>;
  canTriage: boolean;
  triageMessage: string | null;
  sites: Array<{ id: string; name: string }>;
  onTriage: (decision: TriageDecision) => void;
  onOpenAccount: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();

  return (
    <AppShell title="Vehicle visit" sites={sites} onOpenAccount={onOpenAccount}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        <Text style={{
          color: theme.color.text,
          fontSize: theme.fontSize.display,
          fontWeight: theme.fontWeight.heavy,
          letterSpacing: 2,
        }}>
          {visit.plateText ?? 'Plate not read'}
        </Text>

        <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>
          {[visit.cameraName, visit.location].filter(Boolean).join(' · ')}
        </Text>
        <FreshnessLabel observedAt={visit.occurredAt} />

        {visit.isWatchlisted ? (
          <StatusPill icon="directions-car" label="On the vehicle watchlist" tone="warning" />
        ) : null}

        <Text style={{ color: theme.color.text3, fontSize: theme.fontSize.label }}>
          {visit.evidenceMessage}
        </Text>

        {/* Removed entirely when the user cannot triage, never shown disabled. */}
        {canTriage ? (
          <View style={{ gap: theme.spacing.xxs }}>
            <SectionHeader title="What happened" />
            {TRIAGE_OPTIONS.map((option) => (
              <SecondaryButton
                key={option.decision}
                label={option.label}
                onPress={() => onTriage(option.decision)}
              />
            ))}
          </View>
        ) : null}

        {triageMessage ? (
          <Text style={{ color: theme.color.healthy, fontSize: theme.fontSize.label }}>
            {triageMessage}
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
  Expected: PASS — six tests.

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
- Modify: `apps/mobile/src/redesign-v2/navigation/AppTabs.tsx`
- Test: `apps/mobile/tests/render/v2/insights-navigator.render.test.tsx`

**Interfaces:**
- Produces:
  - `useAnalytics({ api, session, siteId, window })`
  - `useVehicleVisits({ api, session, siteId, search })`
  - `useWatchlistMatches({ api, session, siteId })` — in `useAnalytics.ts`
  - `InsightsNavigator({ api, session, canTriage, onOpenAccount })`

- [ ] **Step 1: Write the hooks**

```ts
// apps/mobile/src/redesign-v2/insights/useAnalytics.ts
import { useCallback } from 'react';

import type {
  AuthSession, MobileAnalyticsWindow, VeyvizApiPorts,
} from '../../services/veyvizPorts';
import { useResource } from '../state/useResource';
import { projectAnalytics, type PresentableSection } from './analyticsProjection';
import { projectWatchlistMatches, WATCHLIST_ALERT_FILTERS, type WatchlistMatch } from './watchlistProjection';

export function useAnalytics(input: {
  api: VeyvizApiPorts;
  session: AuthSession;
  siteId: string | undefined;
  window: MobileAnalyticsWindow;
}) {
  const { api, session, siteId, window } = input;

  const loader = useCallback(
    async (signal: AbortSignal) => {
      // getAnalytics requires a site. Without one there is nothing honest to show.
      if (!siteId) return { ok: true as const, data: [] as PresentableSection[] };
      const result = await api.getAnalytics(session, siteId, window, signal);
      if (!result.ok) return { ok: false as const, error: result.error };
      return { ok: true as const, data: projectAnalytics(result.data) };
    },
    [api, session, siteId, window],
  );

  return useResource<PresentableSection[]>(loader, {
    deps: [siteId, window],
    isEmpty: (sections) => sections.length === 0,
  });
}

export function useWatchlistMatches(input: {
  api: VeyvizApiPorts;
  session: AuthSession;
  siteId: string | undefined;
}) {
  const { api, session, siteId } = input;

  const loader = useCallback(async () => {
    // Asking for this category is what keeps people matches out of the vehicle feed.
    const result = await api.getAlerts(session, siteId, 1, { ...WATCHLIST_ALERT_FILTERS });
    if (!result.ok) return { ok: false as const, error: result.error };
    return { ok: true as const, data: projectWatchlistMatches(result.data) };
  }, [api, session, siteId]);

  return useResource<WatchlistMatch[]>(loader, {
    deps: [siteId],
    isEmpty: (matches) => matches.length === 0,
  });
}
```

```ts
// apps/mobile/src/redesign-v2/insights/useVehicleVisits.ts
import { useCallback } from 'react';

import type { AuthSession, VeyvizApiPorts } from '../../services/veyvizPorts';
import { useResource } from '../state/useResource';
import { projectVehicleVisits, type VehicleVisit } from './vehicleProjection';

export function useVehicleVisits(input: {
  api: VeyvizApiPorts;
  session: AuthSession;
  siteId: string | undefined;
  search: string;
}) {
  const { api, session, siteId, search } = input;
  const trimmed = search.trim();

  const loader = useCallback(async () => {
    const result = trimmed
      ? await api.searchVehicleHistoryByPlate(session, trimmed, { siteId, page: 1 })
      : await api.getLnprVisits(session, siteId, 1);
    if (!result.ok) return { ok: false as const, error: result.error };
    return { ok: true as const, data: projectVehicleVisits(result.data) };
  }, [api, session, siteId, trimmed]);

  return useResource<VehicleVisit[]>(loader, {
    deps: [siteId, trimmed],
    isEmpty: (visits) => visits.length === 0,
  });
}
```

- [ ] **Step 2: Write `InsightsNavigator.tsx`**

```tsx
// apps/mobile/src/redesign-v2/insights/InsightsNavigator.tsx
import React, { useCallback, useState } from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import type {
  AuthSession, MobileAnalyticsWindow, VeyvizApiPorts,
} from '../../services/veyvizPorts';
import { useResource } from '../state/useResource';
import { useScope } from '../state/ScopeContext';
import { InsightsHomeScreen } from './InsightsHomeScreen';
import { VehicleActivityScreen } from './VehicleActivityScreen';
import { VehicleVisitDetailScreen } from './VehicleVisitDetailScreen';
import { WatchlistActivityScreen } from './WatchlistActivityScreen';
import { triageConfirmation, type TriageDecision } from './triageOptions';
import { projectVehicleVisits, type VehicleVisit } from './vehicleProjection';
import { useAnalytics, useWatchlistMatches } from './useAnalytics';
import { useVehicleVisits } from './useVehicleVisits';

const Stack = createNativeStackNavigator();

export function InsightsNavigator({
  api, session, canTriage, onOpenAccount,
}: {
  api: VeyvizApiPorts;
  session: AuthSession;
  canTriage: boolean;
  onOpenAccount: () => void;
}) {
  const { scope } = useScope();
  const siteId = scope.kind === 'site' ? scope.siteId : undefined;

  const [window, setWindow] = useState<MobileAnalyticsWindow>('7d');
  const [search, setSearch] = useState('');
  const [visit, setVisit] = useState<VehicleVisit | null>(null);
  const [triageMessage, setTriageMessage] = useState<string | null>(null);

  const analytics = useAnalytics({ api, session, siteId, window });
  const matches = useWatchlistMatches({ api, session, siteId });
  const visits = useVehicleVisits({ api, session, siteId, search });

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="InsightsHome">
        {({ navigation }) => (
          <InsightsHomeScreen
            onChangeWindow={setWindow}
            onOpenAccount={onOpenAccount}
            onOpenVehicles={() => navigation.navigate('VehicleActivity')}
            onOpenWatchlist={() => navigation.navigate('WatchlistActivity')}
            onRetry={analytics.reload}
            sites={[]}
            state={analytics}
            window={window}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="WatchlistActivity">
        {({ navigation }) => (
          <WatchlistActivityScreen
            onOpenAccount={onOpenAccount}
            onOpenMatch={(match) =>
              navigation.navigate('AlertDetail' as never, { alertId: match.alertId } as never)
            }
            onRetry={matches.reload}
            sites={[]}
            state={matches}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="VehicleActivity">
        {({ navigation }) => (
          <VehicleActivityScreen
            onChangeSearch={setSearch}
            onOpenAccount={onOpenAccount}
            onOpenVisit={(selected) => {
              setVisit(selected);
              setTriageMessage(null);
              navigation.navigate('VehicleVisitDetail');
            }}
            onRetry={visits.reload}
            search={search}
            sites={[]}
            state={visits}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="VehicleVisitDetail">
        {() =>
          visit ? (
            <VehicleVisitDetailBinding
              api={api}
              canTriage={canTriage}
              onOpenAccount={onOpenAccount}
              onTriaged={setTriageMessage}
              session={session}
              triageMessage={triageMessage}
              visit={visit}
            />
          ) : null
        }
      </Stack.Screen>
    </Stack.Navigator>
  );
}

// A binding component so the history hook is never called conditionally inside a
// screen callback.
function VehicleVisitDetailBinding({
  api, session, visit, canTriage, triageMessage, onTriaged, onOpenAccount,
}: {
  api: VeyvizApiPorts;
  session: AuthSession;
  visit: VehicleVisit;
  canTriage: boolean;
  triageMessage: string | null;
  onTriaged: (message: string | null) => void;
  onOpenAccount: () => void;
}) {
  const loader = useCallback(async () => {
    const result = await api.getVehicleHistory(session, visit.id);
    if (!result.ok) return { ok: false as const, error: result.error };
    // The visit being viewed is not an "earlier visit" of itself.
    return {
      ok: true as const,
      data: projectVehicleVisits(result.data).filter((row) => row.id !== visit.id),
    };
  }, [api, session, visit.id]);

  const history = useResource<VehicleVisit[]>(loader, {
    deps: [visit.id],
    isEmpty: (rows) => rows.length === 0,
  });

  return (
    <VehicleVisitDetailScreen
      canTriage={canTriage}
      history={history}
      onOpenAccount={onOpenAccount}
      onRetry={history.reload}
      onTriage={async (decision: TriageDecision) => {
        const result = await api.triageLnprHit(session, visit.id, { decision });
        // Only claim the decision was recorded when the server agreed.
        onTriaged(result.ok ? triageConfirmation(decision) : null);
      }}
      sites={[]}
      triageMessage={triageMessage}
      visit={visit}
    />
  );
}
```

  `canTriage` is threaded from `RedesignV2App` based on the permission set returned by
  `api.me(session)`. Never assume every user may triage.

- [ ] **Step 3: Add a navigator render test**

```tsx
// apps/mobile/tests/render/v2/insights-navigator.render.test.tsx
import React from 'react';
import { render, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { InsightsNavigator } from '../../../src/redesign-v2/insights/InsightsNavigator';

const ok = (data: unknown) => Promise.resolve({ ok: true, data, meta: {} });

const api = {
  getAnalytics: () =>
    ok({
      sections: {
        overview: { status: 'available', metrics: [{ key: 'alerts_total', value: 12 }] },
        alerts: { status: 'available', metrics: [] },
        cameras: { status: 'available', metrics: [] },
        occupancy: { status: 'unavailable' },
        lpr: { status: 'available', metrics: [] },
      },
    }),
  getAlerts: () => ok([]),
  getLnprVisits: () => ok([]),
} as never;

describe('InsightsNavigator', () => {
  it('renders available sections and omits the unavailable one', async () => {
    const view = render(
      <ThemeProvider scheme="dark">
        <CapabilityProvider granted={['analytics', 'lnpr', 'watchlist']}>
          <ScopeProvider>
            <NavigationContainer>
              <InsightsNavigator
                api={api}
                canTriage={false}
                onOpenAccount={jest.fn()}
                session={{ accessToken: 'a', tenantId: 't' } as never}
              />
            </NavigationContainer>
          </ScopeProvider>
        </CapabilityProvider>
      </ThemeProvider>,
    );

    // AppShell renders the scope selector, not the title prop, so assert on the
    // window control that the screen genuinely renders.
    await waitFor(() => expect(view.getByRole('button', { name: 'Last 7 days' })).toBeTruthy());
    expect(view.queryByText('How busy it has been')).toBeNull();
  });
});
```

- [ ] **Step 4: Mount on the Insights tab**

  In `AppTabs.tsx`, replace the `Insights` placeholder with `InsightsNavigator`, threading `api`,
  `session`, `canTriage` and `onOpenAccount` from `RedesignV2App`.

- [ ] **Step 5: Run the full suite and verify it passes**

  Run: `cd apps/mobile && pnpm run test:all`
  Expected: PASS, including every pre-existing v1 test.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/redesign-v2/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): wire the v2 insights tab to analytics, watchlist and vehicle data"
```

---

## Task 10: Device verification of the Insights tab

- [ ] **Step 1: Verify section honesty**

```bash
cd apps/mobile
EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2 pnpm run android
```

  Pick a site in the scope selector. Confirm only the sections the API reports as available or
  partial appear; a partial section says so; occupancy is absent on a site without it rather than
  showing an empty chart; and no diagnostic reason string appears anywhere.

- [ ] **Step 2: Verify the two watchlists are not conflated**

  Open Watchlist activity and confirm it contains only people, with names, risk and match scores,
  and no plates. Open Vehicle activity and confirm it contains only plates, with the vehicle
  watchlist flag, and no person names. This is the single most important check in this plan.

- [ ] **Step 3: Verify the time window**

  Switch between 24 hours, 7 days and 30 days and confirm the figures change and the selected window
  is visibly marked.

- [ ] **Step 4: Verify triage**

  As an authorised user, record a decision on a vehicle visit and confirm the confirmation names what
  was recorded. As an unauthorised user, confirm no triage controls appear at all.

- [ ] **Step 5: Verify accessibility**

  At font scale 2.0 with TalkBack on, confirm no text overlaps or clips, every icon and bar
  announces a name, and hardware Back walks the stack back correctly.

- [ ] **Step 6: Record results and commit**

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
