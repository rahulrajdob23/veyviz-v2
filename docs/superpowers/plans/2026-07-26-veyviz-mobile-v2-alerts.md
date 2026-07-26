# Veyviz Mobile v2 — Alerts Group Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development` (recommended)
> or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`)
> syntax for tracking.

**Goal:** Build the v2 Alerts tab — list with severity summary and filters, detail with evidence
visible on arrival, full evidence viewer, and acknowledgement for authorised users.

**Architecture:** Screens read through `useResource` and render through `ResourceBoundary`. Evidence
is fetched by the existing `ExpoAlertEvidenceRuntime`, which downloads to a private directory with a
short TTL rather than exposing signed URLs. Acknowledgement goes through the existing
`NativeMobileAlertAcknowledgementRuntime`, which owns idempotency and offline intent handling.

**Tech Stack:** React Native 0.81.5, Expo 54, `expo-video`, React Navigation 7.
Tests: `node --test` contract tests plus `jest-expo` render tests.

**Source spec:** `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-native-design.md`
**Depends on:** the foundation and shell/home plans. The live plan is independent of this one.

## Global Constraints

Every constraint in the foundation plan applies unchanged. In addition:

- **The main still image must be visible on arrival.** Never put the primary evidence behind a
  "Review evidence" tap. This is an explicit design requirement.
- Never fabricate an event timeline, a capture sequence, or a delivery confirmation. Render a
  timeline only when real timeline rows exist.
- Never render a signed URL, object reference, or storage path. Evidence is reached only through
  `ExpoAlertEvidenceRuntime`, which writes to a private directory with a TTL.
- Acknowledge is visible only when the user is authorised. An unauthorised user sees no control at
  all, not a disabled one.
- `provider submission ≠ delivery`. A dispatched notification reads as *submitted* until the API
  says delivered.
- Filters live in a bottom sheet in the thumb zone, never a top-right menu.

## Interfaces consumed

| Symbol | Module |
| --- | --- |
| `getAlerts(session, siteId?, page?, filters?)` | `VeyvizApiPorts` |
| `getAlertAggregate(session, siteId?, filters?)` | `VeyvizApiPorts` |
| `getAlertDetail(session, alertId)` → `{ alert, evidence: { previewPath, clipPath, downloadPath } }` | `VeyvizApiPorts` |
| `acknowledgeAlert(session, alertId, { idempotencyKey, note? })` | `VeyvizApiPorts` |
| `ExpoAlertEvidenceRuntime`, `createExpoAlertEvidenceRuntimeFromEnv` | `src/services/mobileAlertEvidenceRuntime` |
| `NativeMobileAlertAcknowledgementRuntime` | `src/services/mobileAlertAcknowledgementRuntime` |
| `MobileAlertFilters` | `src/services/veyvizPorts` |
| `CATEGORY_TITLES`-style human naming | `redesign-v2/home/attentionRanking` |

`NativeAlertAcknowledgementResult` is a discriminated union of `acknowledged`,
`pending-confirmation`, `unauthorized`, `forbidden`, `retryable-error`, `rejected`, and
`local-error`. Every branch needs a distinct human message — Task 8.

## File Structure

```
apps/mobile/src/redesign-v2/
  alerts/
    alertProjection.ts                pure: canonical alerts -> list model
    alertFilters.ts                   pure: filter state, active count, reset
    acknowledgeMessages.ts            pure: result union -> human message
    components/
      AlertCard.tsx  AlertFilterSheet.tsx  index.ts
    AlertsListScreen.tsx
    AlertDetailScreen.tsx
    EvidenceViewerScreen.tsx
    AlertsNavigator.tsx
    useAlerts.ts
    useAlertEvidence.ts
```

No `AlertActionSheet` is built here. The design inventory marks D4 as a later batch, and the actions
it would hold — acknowledge, open live, view video — are already reachable directly on the detail
screen. Putting a sheet in front of them would add a tap between the user and the action, which the
design explicitly forbids. Revisit only once assign and escalate exist to justify the extra layer.

---

## Task 1: Alert projection

**Files:**
- Create: `apps/mobile/src/redesign-v2/alerts/alertProjection.ts`
- Test: `apps/mobile/src/redesign-v2/alerts/alertProjection.contract.test.mjs`

**Interfaces:**
- Consumes: `readNumber`, `readString` from `../state/records`.
- Produces:

```ts
export type AlertSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info' | 'unknown';
export type AlertStatus = 'open' | 'acknowledged' | 'resolved' | 'closed' | 'unknown';

export type AlertSummary = {
  id: string;
  title: string;
  severity: AlertSeverity;
  status: AlertStatus;
  cameraName: string | null;
  location: string;
  occurredAt: string | null;
  isWatchlistMatch: boolean;
  watchlistPersonName: string | null;
  matchScore: number | null;
};

export type SeverityCounts = Record<AlertSeverity, number | null>;

export function projectAlerts(rows: unknown[]): AlertSummary[];
export function projectSeverityCounts(aggregate: unknown): SeverityCounts;
export function severityRank(severity: AlertSeverity): number;
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/alerts/alertProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/alerts/alertProjection.ts');

test('an alert without an identifier is dropped rather than shown unopenable', () => {
  assert.deepEqual(m.projectAlerts([{ severity: 'critical' }]), []);
});

test('a category becomes a human title, never a raw key', () => {
  const [alert] = m.projectAlerts([{ id: 'a1', category: 'perimeter_breach' }]);
  assert.equal(alert.title, 'Perimeter breach');
  assert.notEqual(alert.title, 'perimeter_breach');
});

test('an unrecognised category falls back to plain language, not the key', () => {
  const [alert] = m.projectAlerts([{ id: 'a1', category: 'weird_internal_code' }]);
  assert.equal(alert.title, 'Something needs review');
  assert.equal(alert.title.includes('_'), false);
});

test('severity and status are normalised, and unknown stays unknown', () => {
  const [known] = m.projectAlerts([{ id: 'a1', severity: 'CRITICAL', status: 'Open' }]);
  assert.equal(known.severity, 'critical');
  assert.equal(known.status, 'open');

  const [unknown] = m.projectAlerts([{ id: 'a2' }]);
  assert.equal(unknown.severity, 'unknown');
  assert.equal(unknown.status, 'unknown');
});

test('a watchlist match carries the person and score from the alert payload', () => {
  const [alert] = m.projectAlerts([{
    id: 'a1',
    category: 'watchlist_match',
    payload: { watchlistPersonName: 'Ravi Menon', similarity: 0.91 },
  }]);
  assert.equal(alert.isWatchlistMatch, true);
  assert.equal(alert.watchlistPersonName, 'Ravi Menon');
  assert.equal(alert.matchScore, 0.91);
});

test('a watchlist match with no readable person is still a match, just unnamed', () => {
  const [alert] = m.projectAlerts([{ id: 'a1', category: 'watchlist_match' }]);
  assert.equal(alert.isWatchlistMatch, true);
  assert.equal(alert.watchlistPersonName, null);
  assert.equal(alert.matchScore, null);
});

test('location is built from human names only', () => {
  const [alert] = m.projectAlerts([{
    id: 'a1', cameraName: 'Main Gate', siteName: 'Warehouse', zoneName: 'Entrance',
  }]);
  assert.equal(alert.cameraName, 'Main Gate');
  assert.equal(alert.location, 'Warehouse · Entrance');
});

test('severity counts come from the aggregate and absent buckets stay unknown', () => {
  const counts = m.projectSeverityCounts({
    bySeverity: [{ severity: 'critical', count: 2 }, { severity: 'low', count: 0 }],
  });
  assert.equal(counts.critical, 2);
  assert.equal(counts.low, 0);
  assert.equal(counts.high, null);
});

test('a missing aggregate yields all-unknown counts, never zeros', () => {
  const counts = m.projectSeverityCounts(null);
  assert.equal(counts.critical, null);
  assert.equal(counts.medium, null);
});

test('severity ranks order most urgent first', () => {
  assert.ok(m.severityRank('critical') < m.severityRank('high'));
  assert.ok(m.severityRank('high') < m.severityRank('low'));
  assert.ok(m.severityRank('low') < m.severityRank('unknown'));
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/alerts/alertProjection.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/alerts/alertProjection.ts
import { readNumber, readRecord, readRows, readString } from '../state/records';

export type AlertSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info' | 'unknown';
export type AlertStatus = 'open' | 'acknowledged' | 'resolved' | 'closed' | 'unknown';

export type AlertSummary = {
  id: string;
  title: string;
  severity: AlertSeverity;
  status: AlertStatus;
  cameraName: string | null;
  location: string;
  occurredAt: string | null;
  isWatchlistMatch: boolean;
  watchlistPersonName: string | null;
  matchScore: number | null;
};

export type SeverityCounts = Record<AlertSeverity, number | null>;

const SEVERITIES: AlertSeverity[] = ['critical', 'high', 'medium', 'low', 'info', 'unknown'];
const STATUSES: AlertStatus[] = ['open', 'acknowledged', 'resolved', 'closed', 'unknown'];

// Human titles. A raw category key is never shown to a normal user.
const CATEGORY_TITLES: Record<string, string> = {
  perimeter_breach: 'Perimeter breach',
  watchlist_match: 'Watchlist person seen',
  motion: 'Unexpected movement',
  intrusion: 'Possible intrusion',
  loitering: 'Someone waiting nearby',
  tamper: 'Camera tampering',
  line_crossing: 'Someone crossed a boundary',
};

const SEVERITY_ORDER: Record<AlertSeverity, number> = {
  critical: 0, high: 1, medium: 2, low: 3, info: 4, unknown: 5,
};

export function severityRank(severity: AlertSeverity): number {
  return SEVERITY_ORDER[severity];
}

function normalise<T extends string>(value: string | null, allowed: T[], fallback: T): T {
  const lowered = value?.toLowerCase();
  return (allowed as string[]).includes(lowered ?? '') ? (lowered as T) : fallback;
}

export function projectAlerts(rows: unknown[]): AlertSummary[] {
  const alerts: AlertSummary[] = [];
  for (const row of rows) {
    const id = readString(row, 'id', 'alertId');
    // Without an identifier the alert could not be opened, so it is not listed.
    if (!id) continue;

    const category = readString(row, 'category', 'type');
    const payload = readRecord(row, 'payload') ?? row;

    alerts.push({
      id,
      title: (category && CATEGORY_TITLES[category]) || 'Something needs review',
      severity: normalise(readString(row, 'severity'), SEVERITIES, 'unknown'),
      status: normalise(readString(row, 'status'), STATUSES, 'unknown'),
      cameraName: readString(row, 'cameraName', 'camera'),
      location: [readString(row, 'siteName', 'site'), readString(row, 'zoneName', 'zone')]
        .filter(Boolean)
        .join(' · '),
      occurredAt: readString(row, 'occurredAt', 'ts'),
      isWatchlistMatch: category === 'watchlist_match',
      watchlistPersonName: readString(payload, 'watchlistPersonName', 'personName'),
      matchScore: readNumber(payload, 'similarity', 'matchScore'),
    });
  }
  return alerts;
}

export function projectSeverityCounts(aggregate: unknown): SeverityCounts {
  // Every bucket starts unknown. A severity the aggregate did not mention is not zero.
  const counts = Object.fromEntries(
    SEVERITIES.map((severity) => [severity, null]),
  ) as SeverityCounts;

  for (const bucket of readRows(aggregate, 'bySeverity')) {
    const severity = normalise(readString(bucket, 'severity'), SEVERITIES, 'unknown');
    const count = readNumber(bucket, 'count');
    if (count !== null) counts[severity] = count;
  }
  return counts;
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/alerts/alertProjection.contract.test.mjs`
  Expected: PASS — ten tests.

- [ ] **Step 5: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/alerts/ apps/mobile/package.json
git commit -m "feat(mobile): project alerts into human titles and honest severity counts"
```

---

## Task 2: Alert filter state

**Files:**
- Create: `apps/mobile/src/redesign-v2/alerts/alertFilters.ts`
- Test: `apps/mobile/src/redesign-v2/alerts/alertFilters.contract.test.mjs`

**Interfaces:**
- Consumes: `MobileAlertFilters` from `../../services/veyvizPorts`.
- Produces:

```ts
export type AlertFilterState = {
  severity: string | null;
  status: string | null;
  cameraId: string | null;
  search: string;
  order: 'occurredAt_desc' | 'occurredAt_asc';
};

export const EMPTY_ALERT_FILTERS: AlertFilterState;

export function activeFilterCount(state: AlertFilterState): number;
export function toApiFilters(state: AlertFilterState): MobileAlertFilters;
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/alerts/alertFilters.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/alerts/alertFilters.ts');

test('the default view is unfiltered and newest first', () => {
  assert.equal(m.activeFilterCount(m.EMPTY_ALERT_FILTERS), 0);
  assert.equal(m.EMPTY_ALERT_FILTERS.order, 'occurredAt_desc');
});

test('the active count reflects what the user actually narrowed', () => {
  assert.equal(m.activeFilterCount({ ...m.EMPTY_ALERT_FILTERS, severity: 'critical' }), 1);
  assert.equal(
    m.activeFilterCount({ ...m.EMPTY_ALERT_FILTERS, severity: 'critical', status: 'open' }),
    2,
  );
});

test('sort order alone is not a filter, so the badge stays honest', () => {
  assert.equal(m.activeFilterCount({ ...m.EMPTY_ALERT_FILTERS, order: 'occurredAt_asc' }), 0);
});

test('blank search text does not count as a filter', () => {
  assert.equal(m.activeFilterCount({ ...m.EMPTY_ALERT_FILTERS, search: '   ' }), 0);
  assert.equal(m.activeFilterCount({ ...m.EMPTY_ALERT_FILTERS, search: 'gate' }), 1);
});

test('only set values reach the API, so nothing is over-constrained', () => {
  assert.deepEqual(m.toApiFilters(m.EMPTY_ALERT_FILTERS), { order: 'occurredAt_desc' });
});

test('set values are passed through and search is trimmed', () => {
  assert.deepEqual(
    m.toApiFilters({
      severity: 'critical', status: 'open', cameraId: 'cam-1',
      search: '  gate ', order: 'occurredAt_asc',
    }),
    {
      severity: 'critical', status: 'open', cameraId: 'cam-1',
      search: 'gate', order: 'occurredAt_asc',
    },
  );
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/alerts/alertFilters.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/alerts/alertFilters.ts
import type { MobileAlertFilters } from '../../services/veyvizPorts';

export type AlertFilterState = {
  severity: string | null;
  status: string | null;
  cameraId: string | null;
  search: string;
  order: 'occurredAt_desc' | 'occurredAt_asc';
};

export const EMPTY_ALERT_FILTERS: AlertFilterState = {
  severity: null,
  status: null,
  cameraId: null,
  search: '',
  order: 'occurredAt_desc',
};

export function activeFilterCount(state: AlertFilterState): number {
  // Sort order is not a filter. Counting it would overstate how narrow the view is.
  return [
    state.severity,
    state.status,
    state.cameraId,
    state.search.trim() ? state.search : null,
  ].filter(Boolean).length;
}

export function toApiFilters(state: AlertFilterState): MobileAlertFilters {
  const filters: MobileAlertFilters = { order: state.order };
  if (state.severity) filters.severity = state.severity;
  if (state.status) filters.status = state.status;
  if (state.cameraId) filters.cameraId = state.cameraId;
  const search = state.search.trim();
  if (search) filters.search = search;
  return filters;
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/alerts/alertFilters.contract.test.mjs`
  Expected: PASS — six tests.

- [ ] **Step 5: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/alerts/ apps/mobile/package.json
git commit -m "feat(mobile): add v2 alert filter state"
```

---

## Task 3: Acknowledgement messages

Turns the acknowledgement result union into copy an owner understands.

**Files:**
- Create: `apps/mobile/src/redesign-v2/alerts/acknowledgeMessages.ts`
- Test: `apps/mobile/src/redesign-v2/alerts/acknowledgeMessages.contract.test.mjs`

**Interfaces:**
- Produces:

```ts
export type AcknowledgeOutcome = {
  tone: 'success' | 'pending' | 'denied' | 'error';
  message: string;
  retryable: boolean;
};

export function describeAcknowledgeResult(result: {
  status: string;
  code?: string;
  reason?: string;
}): AcknowledgeOutcome;
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/alerts/acknowledgeMessages.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { describeAcknowledgeResult } = loadServiceModule(
  '../redesign-v2/alerts/acknowledgeMessages.ts',
);

test('a confirmed acknowledgement says so plainly', () => {
  const outcome = describeAcknowledgeResult({ status: 'acknowledged' });
  assert.equal(outcome.tone, 'success');
  assert.match(outcome.message, /acknowledged/i);
});

test('a queued acknowledgement is never presented as confirmed', () => {
  const outcome = describeAcknowledgeResult({ status: 'pending-confirmation' });
  assert.equal(outcome.tone, 'pending');
  assert.equal(/acknowledged\./i.test(outcome.message), false);
  assert.match(outcome.message, /waiting|confirm/i);
});

test('permission failures are explained without jargon and are not retryable', () => {
  for (const status of ['unauthorized', 'forbidden']) {
    const outcome = describeAcknowledgeResult({ status, code: 'x' });
    assert.equal(outcome.tone, 'denied');
    assert.equal(outcome.retryable, false);
  }
});

test('a retryable error offers a retry', () => {
  const outcome = describeAcknowledgeResult({ status: 'retryable-error', code: 'timeout' });
  assert.equal(outcome.tone, 'error');
  assert.equal(outcome.retryable, true);
});

test('a rejected acknowledgement is final, not a retry loop', () => {
  const outcome = describeAcknowledgeResult({ status: 'rejected', code: 'already_closed' });
  assert.equal(outcome.tone, 'error');
  assert.equal(outcome.retryable, false);
});

test('no raw error code ever reaches the user', () => {
  const outcome = describeAcknowledgeResult({ status: 'local-error', reason: 'invalid-authority' });
  assert.equal(outcome.message.includes('invalid-authority'), false);
  assert.equal(outcome.message.includes('_'), false);
});

test('an unrecognised status still produces safe human copy', () => {
  const outcome = describeAcknowledgeResult({ status: 'something-new' });
  assert.equal(outcome.tone, 'error');
  assert.ok(outcome.message.length > 0);
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/alerts/acknowledgeMessages.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/alerts/acknowledgeMessages.ts
export type AcknowledgeOutcome = {
  tone: 'success' | 'pending' | 'denied' | 'error';
  message: string;
  retryable: boolean;
};

// Raw codes and reasons are deliberately not interpolated into any message.
export function describeAcknowledgeResult(result: {
  status: string;
  code?: string;
  reason?: string;
}): AcknowledgeOutcome {
  switch (result.status) {
    case 'acknowledged':
      return { tone: 'success', message: 'Alert acknowledged.', retryable: false };
    case 'pending-confirmation':
      // Submitted is not confirmed. Saying "acknowledged" here would be a lie.
      return {
        tone: 'pending',
        message: 'Saved. Waiting for confirmation from the server.',
        retryable: false,
      };
    case 'unauthorized':
      return { tone: 'denied', message: 'Please sign in again to acknowledge.', retryable: false };
    case 'forbidden':
      return {
        tone: 'denied',
        message: 'Your account cannot acknowledge alerts.',
        retryable: false,
      };
    case 'retryable-error':
      return { tone: 'error', message: 'We could not reach the server.', retryable: true };
    case 'rejected':
      return {
        tone: 'error',
        message: 'This alert can no longer be acknowledged.',
        retryable: false,
      };
    default:
      return { tone: 'error', message: 'We could not acknowledge this alert.', retryable: false };
  }
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/alerts/acknowledgeMessages.contract.test.mjs`
  Expected: PASS — seven tests.

- [ ] **Step 5: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/alerts/ apps/mobile/package.json
git commit -m "feat(mobile): explain acknowledgement outcomes in human language"
```

---

## Task 4: AlertCard

**Files:**
- Create: `apps/mobile/src/redesign-v2/alerts/components/AlertCard.tsx`
- Create: `apps/mobile/src/redesign-v2/alerts/components/index.ts`
- Test: `apps/mobile/tests/render/v2/alert-card.render.test.tsx`

**Interfaces:**
- Consumes: `StatusPill`, `FreshnessLabel`, `useTheme`, `AlertSummary`.
- Produces: `AlertCard({ alert, thumbnailUri, onPress })`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/alert-card.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AlertCard } from '../../../src/redesign-v2/alerts/components';

const alert = {
  id: 'a1',
  title: 'Perimeter breach',
  severity: 'critical' as const,
  status: 'open' as const,
  cameraName: 'Main Gate',
  location: 'Warehouse · Entrance',
  occurredAt: null,
  isWatchlistMatch: false,
  watchlistPersonName: null,
  matchScore: null,
};

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

describe('AlertCard', () => {
  it('shows what happened, where, and how urgent', () => {
    const view = wrap(<AlertCard alert={alert} thumbnailUri={undefined} onPress={jest.fn()} />);
    expect(view.getByText('Perimeter breach')).toBeTruthy();
    expect(view.getByText('Main Gate · Warehouse · Entrance')).toBeTruthy();
    expect(view.getByText('Critical')).toBeTruthy();
  });

  it('never invents a time', () => {
    const view = wrap(<AlertCard alert={alert} thumbnailUri={undefined} onPress={jest.fn()} />);
    expect(view.getByText('Last seen — unknown')).toBeTruthy();
  });

  it('says the picture is being prepared rather than showing a blank box', () => {
    const view = wrap(<AlertCard alert={alert} thumbnailUri={undefined} onPress={jest.fn()} />);
    expect(view.getByLabelText('Evidence is being prepared')).toBeTruthy();
  });

  it('names the matched person and score on a watchlist alert', () => {
    const view = wrap(
      <AlertCard
        alert={{
          ...alert,
          title: 'Watchlist person seen',
          isWatchlistMatch: true,
          watchlistPersonName: 'Ravi Menon',
          matchScore: 0.91,
        }}
        thumbnailUri={undefined}
        onPress={jest.fn()}
      />,
    );
    expect(view.getByText('Ravi Menon')).toBeTruthy();
    expect(view.getByText('91% match')).toBeTruthy();
  });

  it('omits the match line when the person is unknown', () => {
    const view = wrap(
      <AlertCard
        alert={{ ...alert, isWatchlistMatch: true }}
        thumbnailUri={undefined}
        onPress={jest.fn()}
      />,
    );
    expect(view.queryByText(/% match/)).toBeNull();
  });

  it('shows unknown severity without claiming it is low', () => {
    const view = wrap(
      <AlertCard
        alert={{ ...alert, severity: 'unknown' }}
        thumbnailUri={undefined}
        onPress={jest.fn()}
      />,
    );
    expect(view.getByText('Severity unknown')).toBeTruthy();
  });

  it('opens the alert on tap', () => {
    const onPress = jest.fn();
    const view = wrap(<AlertCard alert={alert} thumbnailUri={undefined} onPress={onPress} />);
    fireEvent.press(view.getByRole('button'));
    expect(onPress).toHaveBeenCalledWith(alert);
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/alert-card.render.test.tsx`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```tsx
// apps/mobile/src/redesign-v2/alerts/components/AlertCard.tsx
import React from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { FreshnessLabel, StatusPill, type StatusTone } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import type { AlertSeverity, AlertSummary } from '../alertProjection';

const SEVERITY_PRESENTATION: Record<
  AlertSeverity,
  { tone: StatusTone; icon: string; label: string }
> = {
  critical: { tone: 'danger', icon: 'error', label: 'Critical' },
  high: { tone: 'danger', icon: 'priority-high', label: 'High' },
  medium: { tone: 'warning', icon: 'warning', label: 'Medium' },
  low: { tone: 'neutral', icon: 'info', label: 'Low' },
  info: { tone: 'neutral', icon: 'info', label: 'For information' },
  unknown: { tone: 'neutral', icon: 'help-outline', label: 'Severity unknown' },
};

export function AlertCard({
  alert, thumbnailUri, onPress,
}: {
  alert: AlertSummary;
  thumbnailUri: string | undefined;
  onPress: (alert: AlertSummary) => void;
}) {
  const theme = useTheme();
  const severity = SEVERITY_PRESENTATION[alert.severity];
  const where = [alert.cameraName, alert.location].filter(Boolean).join(' · ');

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${alert.title}. ${severity.label}. ${where}`}
      onPress={() => onPress(alert)}
      style={({ pressed }) => ({
        flexDirection: 'row',
        gap: theme.spacing.sm,
        padding: theme.spacing.sm,
        minHeight: theme.touch.minimum,
        borderRadius: theme.radius.lg,
        borderWidth: 1,
        borderColor: theme.color.border,
        backgroundColor: theme.color.surface,
        transform: [{ scale: pressed ? 0.98 : 1 }],
      })}
    >
      <View style={{
        width: 88,
        aspectRatio: 4 / 3,
        overflow: 'hidden',
        borderRadius: theme.radius.sm,
        backgroundColor: theme.color.surface2,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
        {thumbnailUri ? (
          <Image
            accessibilityIgnoresInvertColors
            resizeMode="cover"
            source={{ uri: thumbnailUri }}
            style={{ width: '100%', height: '100%' }}
          />
        ) : (
          // Never a blank box. State that the picture is not ready yet.
          <View accessible accessibilityLabel="Evidence is being prepared">
            <MaterialIcons name={'image' as never} size={20} color={theme.color.text3} />
          </View>
        )}
      </View>

      <View style={{ flex: 1, gap: 2 }}>
        <Text
          numberOfLines={2}
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.body,
            fontWeight: theme.fontWeight.semibold,
          }}
        >
          {alert.title}
        </Text>

        {alert.isWatchlistMatch && alert.watchlistPersonName ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xxs }}>
            <Text style={{ color: theme.color.intel, fontSize: theme.fontSize.label }}>
              {alert.watchlistPersonName}
            </Text>
            {alert.matchScore !== null ? (
              <Text style={{ color: theme.color.text3, fontSize: theme.fontSize.caption }}>
                {`${Math.round(alert.matchScore * 100)}% match`}
              </Text>
            ) : null}
          </View>
        ) : null}

        {where ? (
          <Text numberOfLines={1} style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>
            {where}
          </Text>
        ) : null}

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xxs }}>
          <StatusPill icon={severity.icon} label={severity.label} tone={severity.tone} />
          <FreshnessLabel observedAt={alert.occurredAt} />
        </View>
      </View>
    </Pressable>
  );
}
```

```ts
// apps/mobile/src/redesign-v2/alerts/components/index.ts
export { AlertCard } from './AlertCard';
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/alert-card.render.test.tsx`
  Expected: PASS — seven tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/alerts/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 alert card"
```

---

## Task 5: Alert filter sheet

**Files:**
- Create: `apps/mobile/src/redesign-v2/alerts/components/AlertFilterSheet.tsx`
- Modify: `apps/mobile/src/redesign-v2/alerts/components/index.ts`
- Test: `apps/mobile/tests/render/v2/alert-filter-sheet.render.test.tsx`

**Interfaces:**
- Consumes: `PrimaryButton`, `SecondaryButton`, `useTheme`, `AlertFilterState`,
  `EMPTY_ALERT_FILTERS`.
- Produces: `AlertFilterSheet({ visible, value, onApply, onClose })`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/alert-filter-sheet.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AlertFilterSheet } from '../../../src/redesign-v2/alerts/components';
import { EMPTY_ALERT_FILTERS } from '../../../src/redesign-v2/alerts/alertFilters';

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

describe('AlertFilterSheet', () => {
  it('applies the chosen severity only when Apply is pressed', () => {
    const onApply = jest.fn();
    const view = wrap(
      <AlertFilterSheet
        visible
        value={EMPTY_ALERT_FILTERS}
        onApply={onApply}
        onClose={jest.fn()}
      />,
    );

    fireEvent.press(view.getByRole('button', { name: 'Critical' }));
    expect(onApply).not.toHaveBeenCalled();

    fireEvent.press(view.getByRole('button', { name: 'Apply' }));
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ severity: 'critical' }));
  });

  it('clears every filter back to the default view', () => {
    const onApply = jest.fn();
    const view = wrap(
      <AlertFilterSheet
        visible
        value={{ ...EMPTY_ALERT_FILTERS, severity: 'critical', status: 'open' }}
        onApply={onApply}
        onClose={jest.fn()}
      />,
    );

    fireEvent.press(view.getByRole('button', { name: 'Clear' }));
    fireEvent.press(view.getByRole('button', { name: 'Apply' }));
    expect(onApply).toHaveBeenCalledWith(EMPTY_ALERT_FILTERS);
  });

  it('reflects the filters already in force when it opens', () => {
    const view = wrap(
      <AlertFilterSheet
        visible
        value={{ ...EMPTY_ALERT_FILTERS, severity: 'critical' }}
        onApply={jest.fn()}
        onClose={jest.fn()}
      />,
    );
    expect(view.getByRole('button', { name: 'Critical' }).props.accessibilityState.selected).toBe(true);
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/alert-filter-sheet.render.test.tsx`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```tsx
// apps/mobile/src/redesign-v2/alerts/components/AlertFilterSheet.tsx
import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';

import { PrimaryButton, SecondaryButton } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import { EMPTY_ALERT_FILTERS, type AlertFilterState } from '../alertFilters';

const SEVERITY_CHOICES = [
  { value: 'critical', label: 'Critical' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
];

const STATUS_CHOICES = [
  { value: 'open', label: 'Open' },
  { value: 'acknowledged', label: 'Acknowledged' },
  { value: 'resolved', label: 'Resolved' },
];

function ChoiceRow({
  title, choices, selected, onSelect,
}: {
  title: string;
  choices: Array<{ value: string; label: string }>;
  selected: string | null;
  onSelect: (value: string | null) => void;
}) {
  const theme = useTheme();
  return (
    <View style={{ gap: theme.spacing.xxs }}>
      <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>{title}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.xxs }}>
        {choices.map((choice) => {
          const active = selected === choice.value;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={choice.label}
              accessibilityState={{ selected: active }}
              key={choice.value}
              // Tapping the active choice clears it, so a filter is never a trap.
              onPress={() => onSelect(active ? null : choice.value)}
              style={{
                minHeight: theme.touch.minimum,
                justifyContent: 'center',
                paddingHorizontal: theme.spacing.sm,
                borderRadius: theme.radius.pill,
                borderWidth: 1,
                borderColor: active ? theme.color.primary : theme.color.border,
                backgroundColor: active ? theme.color.primarySoft : 'transparent',
              }}
            >
              <Text style={{
                color: active ? theme.color.primary : theme.color.text,
                fontSize: theme.fontSize.label,
              }}>
                {choice.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function AlertFilterSheet({
  visible, value, onApply, onClose,
}: {
  visible: boolean;
  value: AlertFilterState;
  onApply: (next: AlertFilterState) => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const [draft, setDraft] = useState(value);

  // Reopening always reflects what is actually in force, not a stale draft.
  useEffect(() => {
    if (visible) setDraft(value);
  }, [visible, value]);

  return (
    <Modal animationType="slide" transparent visible={visible} onRequestClose={onClose}>
      <Pressable
        accessibilityLabel="Close filters"
        onPress={onClose}
        style={{ flex: 1, backgroundColor: theme.color.scrim, justifyContent: 'flex-end' }}
      >
        <View style={{
          gap: theme.spacing.sm,
          padding: theme.spacing.md,
          borderTopLeftRadius: theme.radius.xl,
          borderTopRightRadius: theme.radius.xl,
          backgroundColor: theme.color.surface,
        }}>
          <Text style={{
            color: theme.color.text,
            fontSize: theme.fontSize.section,
            fontWeight: theme.fontWeight.bold,
          }}>
            Filter alerts
          </Text>

          <ScrollView contentContainerStyle={{ gap: theme.spacing.sm }}>
            <ChoiceRow
              choices={SEVERITY_CHOICES}
              onSelect={(severity) => setDraft((current) => ({ ...current, severity }))}
              selected={draft.severity}
              title="Urgency"
            />
            <ChoiceRow
              choices={STATUS_CHOICES}
              onSelect={(status) => setDraft((current) => ({ ...current, status }))}
              selected={draft.status}
              title="Status"
            />
          </ScrollView>

          <SecondaryButton label="Clear" onPress={() => setDraft(EMPTY_ALERT_FILTERS)} />
          <PrimaryButton label="Apply" onPress={() => onApply(draft)} />
        </View>
      </Pressable>
    </Modal>
  );
}
```

- [ ] **Step 4: Export, run tests and verify they pass**

  Add `AlertFilterSheet` to `alerts/components/index.ts`.

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/alert-filter-sheet.render.test.tsx`
  Expected: PASS — three tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/alerts/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 alert filter sheet in the thumb zone"
```

---

## Task 6: Alerts list screen

**Files:**
- Create: `apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx`
- Test: `apps/mobile/tests/render/v2/alerts-list.render.test.tsx`

**Interfaces:**
- Consumes: `AppShell`, `TextField`, `SecondaryButton`, `ResourceBoundary`, `MetricCard`,
  `AlertCard`, `AlertFilterSheet`, `activeFilterCount`, `SeverityCounts`.
- Produces:
  - `AlertsListScreen({ state, counts, filters, sites, onChangeFilters, onOpenAlert, onOpenAccount, onRetry })`
    where `state: ResourceState<AlertSummary[]>`.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/alerts-list.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { AlertsListScreen } from '../../../src/redesign-v2/alerts/AlertsListScreen';
import { EMPTY_ALERT_FILTERS } from '../../../src/redesign-v2/alerts/alertFilters';

const alerts = [{
  id: 'a1', title: 'Perimeter breach', severity: 'critical' as const, status: 'open' as const,
  cameraName: 'Main Gate', location: 'Warehouse', occurredAt: null,
  isWatchlistMatch: false, watchlistPersonName: null, matchScore: null,
}];

const counts = {
  critical: 2, high: null, medium: 0, low: null, info: null, unknown: null,
};

const props = {
  counts,
  filters: EMPTY_ALERT_FILTERS,
  sites: [],
  onChangeFilters: jest.fn(),
  onOpenAlert: jest.fn(),
  onOpenAccount: jest.fn(),
  onRetry: jest.fn(),
};

const wrap = (node: React.ReactElement) =>
  render(
    <ThemeProvider scheme="dark">
      <CapabilityProvider granted={['live']}>
        <ScopeProvider>{node}</ScopeProvider>
      </CapabilityProvider>
    </ThemeProvider>,
  );

describe('AlertsListScreen', () => {
  it('leads with a severity summary', () => {
    const view = wrap(
      <AlertsListScreen
        {...props}
        state={{ status: 'ready', data: alerts, error: null, truncated: null }}
      />,
    );
    expect(view.getByText('2')).toBeTruthy();
    expect(view.getByText('Perimeter breach')).toBeTruthy();
  });

  it('shows an unknown severity count as a dash, not zero', () => {
    const view = wrap(
      <AlertsListScreen
        {...props}
        state={{ status: 'ready', data: alerts, error: null, truncated: null }}
      />,
    );
    expect(view.getAllByText('—').length).toBeGreaterThan(0);
  });

  it('reassures when there is nothing to review', () => {
    const view = wrap(
      <AlertsListScreen
        {...props}
        state={{ status: 'empty', data: [], error: null, truncated: null }}
      />,
    );
    expect(view.getByText('No alerts right now')).toBeTruthy();
  });

  it('says a capped list is capped rather than implying it is complete', () => {
    const view = wrap(
      <AlertsListScreen
        {...props}
        state={{ status: 'partial', data: alerts, error: null, truncated: { shown: 1 } }}
      />,
    );
    expect(view.getByText('Showing 1 · more not loaded')).toBeTruthy();
  });

  it('badges how many filters are in force', () => {
    const view = wrap(
      <AlertsListScreen
        {...props}
        filters={{ ...EMPTY_ALERT_FILTERS, severity: 'critical' }}
        state={{ status: 'ready', data: alerts, error: null, truncated: null }}
      />,
    );
    expect(view.getByRole('button', { name: 'Filter · 1 applied' })).toBeTruthy();
  });

  it('opens an alert on tap', () => {
    const view = wrap(
      <AlertsListScreen
        {...props}
        state={{ status: 'ready', data: alerts, error: null, truncated: null }}
      />,
    );
    fireEvent.press(view.getByLabelText(/Perimeter breach/));
    expect(props.onOpenAlert).toHaveBeenCalledWith(alerts[0]);
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/alerts-list.render.test.tsx`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```tsx
// apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx
import React, { useState } from 'react';
import { ScrollView, View } from 'react-native';

import {
  AppShell, MetricCard, ResourceBoundary, SecondaryButton, TextField,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import type { ResourceState } from '../state/resourceState';
import { AlertCard, AlertFilterSheet } from './components';
import { activeFilterCount, type AlertFilterState } from './alertFilters';
import type { AlertSummary, SeverityCounts } from './alertProjection';

export function AlertsListScreen({
  state, counts, filters, sites, onChangeFilters, onOpenAlert, onOpenAccount, onRetry,
}: {
  state: ResourceState<AlertSummary[]>;
  counts: SeverityCounts;
  filters: AlertFilterState;
  sites: Array<{ id: string; name: string }>;
  onChangeFilters: (next: AlertFilterState) => void;
  onOpenAlert: (alert: AlertSummary) => void;
  onOpenAccount: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  const [filterOpen, setFilterOpen] = useState(false);
  const applied = activeFilterCount(filters);

  return (
    <AppShell title="Alerts" sites={sites} onOpenAccount={onOpenAccount}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        <View style={{ flexDirection: 'row', gap: theme.spacing.xs }}>
          <MetricCard label="Critical" value={counts.critical} />
          <MetricCard label="High" value={counts.high} />
          <MetricCard label="Medium" value={counts.medium} />
        </View>

        <TextField
          label="Search alerts"
          onChangeText={(search) => onChangeFilters({ ...filters, search })}
          value={filters.search}
        />

        <SecondaryButton
          label={applied > 0 ? `Filter · ${applied} applied` : 'Filter'}
          onPress={() => setFilterOpen(true)}
        />

        <ResourceBoundary
          state={state}
          emptyTitle="No alerts right now"
          emptyBody="Nothing needs reviewing for the places you can see."
          onRetry={onRetry}
        >
          {(rows) => (
            <View style={{ gap: theme.spacing.xs }}>
              {rows.map((alert) => (
                <AlertCard
                  alert={alert}
                  key={alert.id}
                  onPress={onOpenAlert}
                  thumbnailUri={undefined}
                />
              ))}
            </View>
          )}
        </ResourceBoundary>
      </ScrollView>

      <AlertFilterSheet
        onApply={(next) => {
          setFilterOpen(false);
          onChangeFilters(next);
        }}
        onClose={() => setFilterOpen(false)}
        value={filters}
        visible={filterOpen}
      />
    </AppShell>
  );
}
```

  Thumbnails are absent at this stage; Task 7 introduces the evidence runtime and Task 9 threads
  preview URIs into the list.

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/alerts-list.render.test.tsx`
  Expected: PASS — six tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/alerts/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 alerts list with severity summary and filters"
```

---

## Task 7: Alert detail with evidence visible on arrival

**Files:**
- Create: `apps/mobile/src/redesign-v2/alerts/useAlertEvidence.ts`
- Create: `apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx`
- Test: `apps/mobile/tests/render/v2/alert-detail.render.test.tsx`

**Interfaces:**
- Consumes: `ExpoAlertEvidenceRuntime`, `AlertEvidenceProgressStage`,
  `LocalAlertEvidencePreview`, `LocalAlertEvidenceClip`.
- Produces:

```ts
export type EvidenceState =
  | { kind: 'loading'; stage: AlertEvidenceProgressStage }
  | { kind: 'still'; uri: string; clipAvailable: boolean }
  | { kind: 'processing' }
  | { kind: 'expired' }
  | { kind: 'denied' }
  | { kind: 'missing' };

export function useAlertEvidence(input: {
  runtime: ExpoAlertEvidenceRuntime;
  session: AuthSession;
  alertId: string;
}): EvidenceState;
```

- `AlertDetailScreen({ alert, evidence, canAcknowledge, acknowledgeOutcome, sites, onAcknowledge, onOpenLive, onOpenEvidence, onOpenAccount })`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/alert-detail.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { AlertDetailScreen } from '../../../src/redesign-v2/alerts/AlertDetailScreen';

const alert = {
  id: 'a1', title: 'Perimeter breach', severity: 'critical' as const, status: 'open' as const,
  cameraName: 'Main Gate', location: 'Warehouse · Entrance', occurredAt: null,
  isWatchlistMatch: false, watchlistPersonName: null, matchScore: null,
};

const props = {
  alert,
  canAcknowledge: true,
  acknowledgeOutcome: null,
  sites: [],
  onAcknowledge: jest.fn(),
  onOpenLive: jest.fn(),
  onOpenEvidence: jest.fn(),
  onOpenAccount: jest.fn(),
};

const wrap = (node: React.ReactElement, granted: string[] = ['live']) =>
  render(
    <ThemeProvider scheme="dark">
      <CapabilityProvider granted={granted}>
        <ScopeProvider>{node}</ScopeProvider>
      </CapabilityProvider>
    </ThemeProvider>,
  );

describe('AlertDetailScreen', () => {
  it('shows the still image immediately, with no Review evidence gate', () => {
    const view = wrap(
      <AlertDetailScreen
        {...props}
        evidence={{ kind: 'still', uri: 'file:///still.jpg', clipAvailable: false }}
      />,
    );
    expect(view.getByLabelText('Evidence picture for Perimeter breach')).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Review evidence' })).toBeNull();
  });

  it('offers video only when a clip actually exists', () => {
    const withClip = wrap(
      <AlertDetailScreen
        {...props}
        evidence={{ kind: 'still', uri: 'file:///still.jpg', clipAvailable: true }}
      />,
    );
    expect(withClip.getByRole('button', { name: 'View video' })).toBeTruthy();

    const withoutClip = wrap(
      <AlertDetailScreen
        {...props}
        evidence={{ kind: 'still', uri: 'file:///still.jpg', clipAvailable: false }}
      />,
    );
    expect(withoutClip.queryByRole('button', { name: 'View video' })).toBeNull();
  });

  it('says evidence is being prepared rather than showing an error', () => {
    const view = wrap(<AlertDetailScreen {...props} evidence={{ kind: 'processing' }} />);
    expect(view.getByText('Evidence is being prepared')).toBeTruthy();
  });

  it('distinguishes expired, denied and missing evidence', () => {
    expect(
      wrap(<AlertDetailScreen {...props} evidence={{ kind: 'expired' }} />)
        .getByText('This evidence is no longer available'),
    ).toBeTruthy();
    expect(
      wrap(<AlertDetailScreen {...props} evidence={{ kind: 'denied' }} />)
        .getByText('You do not have access to this evidence'),
    ).toBeTruthy();
    expect(
      wrap(<AlertDetailScreen {...props} evidence={{ kind: 'missing' }} />)
        .getByText('No picture was captured for this alert'),
    ).toBeTruthy();
  });

  it('hides acknowledge entirely when the user is not authorised', () => {
    const view = wrap(
      <AlertDetailScreen
        {...props}
        canAcknowledge={false}
        evidence={{ kind: 'still', uri: 'file:///s.jpg', clipAvailable: false }}
      />,
    );
    expect(view.queryByRole('button', { name: 'Acknowledge' })).toBeNull();
  });

  it('acknowledges and reports the outcome without jargon', () => {
    const view = wrap(
      <AlertDetailScreen
        {...props}
        acknowledgeOutcome={{ tone: 'pending', message: 'Saved. Waiting for confirmation from the server.', retryable: false }}
        evidence={{ kind: 'still', uri: 'file:///s.jpg', clipAvailable: false }}
      />,
    );
    fireEvent.press(view.getByRole('button', { name: 'Acknowledge' }));
    expect(props.onAcknowledge).toHaveBeenCalled();
    expect(view.getByText('Saved. Waiting for confirmation from the server.')).toBeTruthy();
  });

  it('never renders an event timeline when there is no timeline data', () => {
    const view = wrap(
      <AlertDetailScreen
        {...props}
        evidence={{ kind: 'still', uri: 'file:///s.jpg', clipAvailable: false }}
      />,
    );
    expect(view.queryByText('Event timeline')).toBeNull();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/alert-detail.render.test.tsx`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write `AlertDetailScreen.tsx`**

```tsx
// apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx
import React from 'react';
import { Image, ScrollView, Text, View } from 'react-native';

import {
  AppShell, FreshnessLabel, LoadingSkeleton, PrimaryButton, SecondaryButton,
  SectionHeader, StatusPill,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import type { AcknowledgeOutcome } from './acknowledgeMessages';
import type { AlertSummary } from './alertProjection';
import type { EvidenceState } from './useAlertEvidence';

const EVIDENCE_COPY: Record<string, string> = {
  processing: 'Evidence is being prepared',
  expired: 'This evidence is no longer available',
  denied: 'You do not have access to this evidence',
  missing: 'No picture was captured for this alert',
};

export function AlertDetailScreen({
  alert, evidence, canAcknowledge, acknowledgeOutcome, sites,
  onAcknowledge, onOpenLive, onOpenEvidence, onOpenAccount,
}: {
  alert: AlertSummary;
  evidence: EvidenceState;
  canAcknowledge: boolean;
  acknowledgeOutcome: AcknowledgeOutcome | null;
  sites: Array<{ id: string; name: string }>;
  onAcknowledge: () => void;
  onOpenLive: (alert: AlertSummary) => void;
  onOpenEvidence: (alert: AlertSummary) => void;
  onOpenAccount: () => void;
}) {
  const theme = useTheme();
  const liveEnabled = useCapability('live');

  return (
    <AppShell title={alert.title} sites={sites} onOpenAccount={onOpenAccount}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        {/* The picture is the point of this screen, so it is shown on arrival.
            There is deliberately no "Review evidence" step in front of it. */}
        <View style={{
          aspectRatio: 16 / 9,
          overflow: 'hidden',
          borderRadius: theme.radius.lg,
          backgroundColor: theme.color.surface2,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
          {evidence.kind === 'loading' ? (
            <LoadingSkeleton lines={1} />
          ) : evidence.kind === 'still' ? (
            <Image
              accessibilityIgnoresInvertColors
              accessibilityLabel={`Evidence picture for ${alert.title}`}
              resizeMode="cover"
              source={{ uri: evidence.uri }}
              style={{ width: '100%', height: '100%' }}
            />
          ) : (
            <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>
              {EVIDENCE_COPY[evidence.kind]}
            </Text>
          )}
        </View>

        <Text style={{
          color: theme.color.text,
          fontSize: theme.fontSize.title,
          fontWeight: theme.fontWeight.bold,
        }}>
          {alert.title}
        </Text>

        <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>
          {[alert.cameraName, alert.location].filter(Boolean).join(' · ')}
        </Text>
        <FreshnessLabel observedAt={alert.occurredAt} />

        {alert.isWatchlistMatch && alert.watchlistPersonName ? (
          <StatusPill
            icon="person-search"
            label={
              alert.matchScore !== null
                ? `${alert.watchlistPersonName} · ${Math.round(alert.matchScore * 100)}% match`
                : alert.watchlistPersonName
            }
            tone="intel"
          />
        ) : null}

        <SectionHeader title="What you can do" />
        {liveEnabled ? (
          <SecondaryButton label="Open live view" onPress={() => onOpenLive(alert)} />
        ) : null}
        {evidence.kind === 'still' && evidence.clipAvailable ? (
          <SecondaryButton label="View video" onPress={() => onOpenEvidence(alert)} />
        ) : null}

        {/* Removed entirely when the user cannot acknowledge, never shown disabled. */}
        {canAcknowledge ? <PrimaryButton label="Acknowledge" onPress={onAcknowledge} /> : null}

        {acknowledgeOutcome ? (
          <Text style={{
            color:
              acknowledgeOutcome.tone === 'success'
                ? theme.color.healthy
                : acknowledgeOutcome.tone === 'pending'
                  ? theme.color.warning
                  : theme.color.danger,
            fontSize: theme.fontSize.label,
          }}>
            {acknowledgeOutcome.message}
          </Text>
        ) : null}
      </ScrollView>
    </AppShell>
  );
}
```

- [ ] **Step 4: Write `useAlertEvidence.ts`**

```ts
// apps/mobile/src/redesign-v2/alerts/useAlertEvidence.ts
import { useEffect, useState } from 'react';

import type {
  AlertEvidenceProgressStage, ExpoAlertEvidenceRuntime,
} from '../../services/mobileAlertEvidenceRuntime';
import type { AuthSession } from '../../services/veyvizPorts';

export type EvidenceState =
  | { kind: 'loading'; stage: AlertEvidenceProgressStage }
  | { kind: 'still'; uri: string; clipAvailable: boolean }
  | { kind: 'processing' }
  | { kind: 'expired' }
  | { kind: 'denied' }
  | { kind: 'missing' };

export function useAlertEvidence(input: {
  runtime: ExpoAlertEvidenceRuntime;
  session: AuthSession;
  alertId: string;
}): EvidenceState {
  const { runtime, session, alertId } = input;
  const [state, setState] = useState<EvidenceState>({ kind: 'loading', stage: 'authorizing' });

  useEffect(() => {
    let cancelled = false;
    setState({ kind: 'loading', stage: 'authorizing' });

    void runtime
      .loadPreview({
        session,
        alertId,
        onProgress: (stage) => {
          if (!cancelled) setState({ kind: 'loading', stage });
        },
      })
      .then((result) => {
        if (cancelled) return;
        if (result.ok) {
          setState({ kind: 'still', uri: result.data.uri, clipAvailable: false });
          return;
        }
        // Each failure means something different to the user, so they are not merged.
        const code = result.error.code;
        if (code === 'forbidden' || result.error.status === 403) setState({ kind: 'denied' });
        else if (code === 'expired' || result.error.status === 410) setState({ kind: 'expired' });
        else if (result.error.retryable) setState({ kind: 'processing' });
        else setState({ kind: 'missing' });
      });

    return () => {
      cancelled = true;
      // Evidence files are private and short-lived. Tell the runtime we left so it
      // can cancel transfers and clean up rather than holding decrypted media.
      runtime.handleNavigationAway();
    };
  }, [runtime, session, alertId]);

  return state;
}
```

  Verified signatures on `ExpoAlertEvidenceRuntime`:

  - `loadPreview(input: AlertEvidenceInput): Promise<MobileApiResult<LocalAlertEvidencePreview>>`
  - `prepareClipPlayback(input: AlertEvidenceInput): Promise<MobileApiResult<LocalAlertEvidenceClip>>`
    returning `{ alertId, kind: 'clip', uri, source: { uri }, expiresAt }`
  - `handleNavigationAway()`, `handleAppStateChange(state)`, `cancelAll()`, `dispose()`

  where `AlertEvidenceInput = { session, alertId, onProgress? }`.

  The runtime re-authorises on every viewer entry by design — its own comment states that "a cached
  still proves only past authority" — so do **not** add a cache in front of `loadPreview`.

  `clipAvailable` comes from the alert detail's `evidence.clipPath`, threaded in by Task 9. Do not
  infer it from the preview result.

- [ ] **Step 5: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/alert-detail.render.test.tsx`
  Expected: PASS — seven tests.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/redesign-v2/alerts/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): show alert evidence on arrival with honest media states"
```

---

## Task 8: Evidence viewer

**Files:**
- Create: `apps/mobile/src/redesign-v2/alerts/EvidenceViewerScreen.tsx`
- Test: `apps/mobile/tests/render/v2/evidence-viewer.render.test.tsx`

**Interfaces:**
- Consumes: `expo-video` player surface, `ErrorState`, `LoadingSkeleton`, `IconButton`.
- Produces: `EvidenceViewerScreen({ alert, evidence, clipUri, onClose, onRetry })`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/evidence-viewer.render.test.tsx
import React from 'react';
import { render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { EvidenceViewerScreen } from '../../../src/redesign-v2/alerts/EvidenceViewerScreen';

const alert = {
  id: 'a1', title: 'Perimeter breach', severity: 'critical' as const, status: 'open' as const,
  cameraName: 'Main Gate', location: 'Warehouse', occurredAt: null,
  isWatchlistMatch: false, watchlistPersonName: null, matchScore: null,
};

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

describe('EvidenceViewerScreen', () => {
  it('shows the full still when there is no clip', () => {
    const view = wrap(
      <EvidenceViewerScreen
        alert={alert}
        evidence={{ kind: 'still', uri: 'file:///still.jpg', clipAvailable: false }}
        clipUri={undefined}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByLabelText('Evidence picture for Perimeter breach')).toBeTruthy();
  });

  it('never shows a fabricated capture sequence', () => {
    const view = wrap(
      <EvidenceViewerScreen
        alert={alert}
        evidence={{ kind: 'still', uri: 'file:///still.jpg', clipAvailable: false }}
        clipUri={undefined}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.queryByText(/capture sequence/i)).toBeNull();
  });

  it('offers a retry when evidence is still being prepared', () => {
    const view = wrap(
      <EvidenceViewerScreen
        alert={alert}
        evidence={{ kind: 'processing' }}
        clipUri={undefined}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Evidence is being prepared')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('does not offer a retry for evidence that has expired', () => {
    const view = wrap(
      <EvidenceViewerScreen
        alert={alert}
        evidence={{ kind: 'expired' }}
        clipUri={undefined}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('is closable', () => {
    const onClose = jest.fn();
    const view = wrap(
      <EvidenceViewerScreen
        alert={alert}
        evidence={{ kind: 'still', uri: 'file:///still.jpg', clipAvailable: false }}
        clipUri={undefined}
        onClose={onClose}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByLabelText('Close evidence')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/evidence-viewer.render.test.tsx`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```tsx
// apps/mobile/src/redesign-v2/alerts/EvidenceViewerScreen.tsx
import React from 'react';
import { Image, ScrollView, View } from 'react-native';

import { ErrorState, IconButton, LoadingSkeleton } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import type { AlertSummary } from './alertProjection';
import type { EvidenceState } from './useAlertEvidence';

const RETRYABLE_KINDS = new Set(['processing']);

const FAILURE_COPY: Record<string, { title: string; body: string }> = {
  processing: {
    title: 'Evidence is being prepared',
    body: 'This usually takes a few moments.',
  },
  expired: {
    title: 'This evidence is no longer available',
    body: 'Evidence is kept for a limited time after an alert.',
  },
  denied: {
    title: 'You do not have access to this evidence',
    body: 'Ask an administrator if you need to review it.',
  },
  missing: {
    title: 'No picture was captured for this alert',
    body: 'Nothing was recorded at the moment this alert was raised.',
  },
};

export function EvidenceViewerScreen({
  alert, evidence, clipUri, onClose, onRetry,
}: {
  alert: AlertSummary;
  evidence: EvidenceState;
  clipUri: string | undefined;
  onClose: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();

  return (
    <View style={{ flex: 1, backgroundColor: theme.color.bg }}>
      <View style={{ alignItems: 'flex-end', padding: theme.spacing.xs }}>
        <IconButton accessibilityLabel="Close evidence" icon="close" onPress={onClose} />
      </View>

      {evidence.kind === 'loading' ? (
        <LoadingSkeleton lines={2} />
      ) : evidence.kind === 'still' ? (
        // Pinch and pan come from the scroll views; no fabricated capture sequence
        // is ever rendered alongside the real picture.
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}
          maximumZoomScale={4}
          minimumZoomScale={1}
        >
          <Image
            accessibilityIgnoresInvertColors
            accessibilityLabel={`Evidence picture for ${alert.title}`}
            resizeMode="contain"
            source={{ uri: clipUri ?? evidence.uri }}
            style={{ width: '100%', aspectRatio: 16 / 9 }}
          />
        </ScrollView>
      ) : (
        <ErrorState
          body={FAILURE_COPY[evidence.kind].body}
          onRetry={RETRYABLE_KINDS.has(evidence.kind) ? onRetry : undefined}
          title={FAILURE_COPY[evidence.kind].title}
        />
      )}
    </View>
  );
}
```

  Video playback is deliberately not wired here yet. When a clip exists, add an `expo-video` surface
  fed by the runtime's clip URI, following how `NativeAlertEvidenceVideoSurface` in `src/native/media`
  already does it — read that file and reuse its approach rather than inventing a second one.

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/evidence-viewer.render.test.tsx`
  Expected: PASS — five tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/alerts/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 evidence viewer with truthful media states"
```

---

## Task 9: Alerts navigator and wiring

**Files:**
- Create: `apps/mobile/src/redesign-v2/alerts/useAlerts.ts`
- Create: `apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx`
- Modify: `apps/mobile/src/redesign-v2/navigation/AppTabs.tsx`
- Test: `apps/mobile/tests/render/v2/alerts-navigator.render.test.tsx`

**Interfaces:**
- Produces:
  - `useAlerts({ api, session, siteId, filters }): { list: ResourceState<AlertSummary[]> & { reload: () => void }; counts: SeverityCounts }`
  - `AlertsNavigator({ api, session, acknowledgement, evidenceRuntime, onOpenAccount })`

- [ ] **Step 1: Write `useAlerts.ts`**

```ts
// apps/mobile/src/redesign-v2/alerts/useAlerts.ts
import { useCallback, useState } from 'react';

import type { AuthSession, VeyvizApiPorts } from '../../services/veyvizPorts';
import { useResource } from '../state/useResource';
import { toApiFilters, type AlertFilterState } from './alertFilters';
import {
  projectAlerts, projectSeverityCounts, type AlertSummary, type SeverityCounts,
} from './alertProjection';

export function useAlerts(input: {
  api: VeyvizApiPorts;
  session: AuthSession;
  siteId?: string;
  filters: AlertFilterState;
}) {
  const { api, session, siteId, filters } = input;
  const [counts, setCounts] = useState<SeverityCounts>(projectSeverityCounts(null));
  const apiFilters = toApiFilters(filters);
  const filterKey = JSON.stringify(apiFilters);

  const loader = useCallback(async () => {
    const [rows, aggregate] = await Promise.all([
      api.getAlerts(session, siteId, 1, apiFilters),
      api.getAlertAggregate(session, siteId, apiFilters),
    ]);

    // The aggregate is a bonus. Losing it must not blank the list, but the counts
    // then stay unknown rather than falling back to zero.
    setCounts(projectSeverityCounts(aggregate.ok ? aggregate.data : null));

    if (!rows.ok) return { ok: false as const, error: rows.error };
    return { ok: true as const, data: projectAlerts(rows.data) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, session, siteId, filterKey]);

  const list = useResource<AlertSummary[]>(loader, {
    deps: [siteId, filterKey],
    isEmpty: (rows) => rows.length === 0,
  });

  return { list, counts };
}
```

- [ ] **Step 2: Write `AlertsNavigator.tsx`**

```tsx
// apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx
import React, { useState } from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import type { ExpoAlertEvidenceRuntime } from '../../services/mobileAlertEvidenceRuntime';
import type { NativeMobileAlertAcknowledgementRuntime } from '../../services/mobileAlertAcknowledgementRuntime';
import type { AuthSession, VeyvizApiPorts } from '../../services/veyvizPorts';
import { useScope } from '../state/ScopeContext';
import { AlertDetailScreen } from './AlertDetailScreen';
import { AlertsListScreen } from './AlertsListScreen';
import { EvidenceViewerScreen } from './EvidenceViewerScreen';
import { describeAcknowledgeResult, type AcknowledgeOutcome } from './acknowledgeMessages';
import { EMPTY_ALERT_FILTERS, type AlertFilterState } from './alertFilters';
import { useAlertEvidence } from './useAlertEvidence';
import { useAlerts } from './useAlerts';
import type { AlertSummary } from './alertProjection';

const Stack = createNativeStackNavigator();

export function AlertsNavigator({
  api, session, acknowledgement, evidenceRuntime, canAcknowledge, onOpenAccount,
}: {
  api: VeyvizApiPorts;
  session: AuthSession;
  acknowledgement: NativeMobileAlertAcknowledgementRuntime;
  evidenceRuntime: ExpoAlertEvidenceRuntime;
  canAcknowledge: boolean;
  onOpenAccount: () => void;
}) {
  const { scope } = useScope();
  const siteId = scope.kind === 'site' ? scope.siteId : undefined;
  const [filters, setFilters] = useState<AlertFilterState>(EMPTY_ALERT_FILTERS);
  const [alert, setAlert] = useState<AlertSummary | null>(null);
  const [clipAvailable, setClipAvailable] = useState(false);
  const [outcome, setOutcome] = useState<AcknowledgeOutcome | null>(null);
  const { list, counts } = useAlerts({ api, session, siteId, filters });

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="AlertsList">
        {({ navigation }) => (
          <AlertsListScreen
            counts={counts}
            filters={filters}
            onChangeFilters={setFilters}
            onOpenAccount={onOpenAccount}
            onOpenAlert={(selected) => {
              setAlert(selected);
              setOutcome(null);
              setClipAvailable(false);
              // getAlertDetail reports whether a clip genuinely exists. Until it answers,
              // no video action is offered.
              void api.getAlertDetail(session, selected.id).then((detail) => {
                if (detail.ok) setClipAvailable(Boolean(detail.data.evidence?.clipPath));
              });
              navigation.navigate('AlertDetail');
            }}
            onRetry={list.reload}
            sites={[]}
            state={list}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="AlertDetail">
        {({ navigation }) =>
          alert ? (
            <AlertDetailBinding
              alert={alert}
              acknowledgeOutcome={outcome}
              canAcknowledge={canAcknowledge}
              clipAvailable={clipAvailable}
              evidenceRuntime={evidenceRuntime}
              onAcknowledge={async () => {
                // acknowledge(session, alertId, input?) takes positional arguments and
                // owns idempotency key generation itself.
                const result = await acknowledgement.acknowledge(session, alert.id);
                setOutcome(describeAcknowledgeResult(result));
                list.reload();
              }}
              onOpenAccount={onOpenAccount}
              onOpenEvidence={() => navigation.navigate('EvidenceViewer')}
              onOpenLive={() => navigation.navigate('Live' as never)}
              session={session}
            />
          ) : null
        }
      </Stack.Screen>

      <Stack.Screen name="EvidenceViewer">
        {({ navigation }) =>
          alert ? (
            <EvidenceViewerBinding
              alert={alert}
              clipAvailable={clipAvailable}
              evidenceRuntime={evidenceRuntime}
              onClose={() => navigation.goBack()}
              session={session}
            />
          ) : null
        }
      </Stack.Screen>
    </Stack.Navigator>
  );
}

function AlertDetailBinding(props: {
  alert: AlertSummary;
  acknowledgeOutcome: AcknowledgeOutcome | null;
  canAcknowledge: boolean;
  clipAvailable: boolean;
  evidenceRuntime: ExpoAlertEvidenceRuntime;
  session: AuthSession;
  onAcknowledge: () => void;
  onOpenAccount: () => void;
  onOpenEvidence: () => void;
  onOpenLive: () => void;
}) {
  const evidence = useAlertEvidence({
    runtime: props.evidenceRuntime,
    session: props.session,
    alertId: props.alert.id,
  });
  // The clip flag comes from alert detail, not from the preview result.
  const withClip =
    evidence.kind === 'still' ? { ...evidence, clipAvailable: props.clipAvailable } : evidence;
  return (
    <AlertDetailScreen
      acknowledgeOutcome={props.acknowledgeOutcome}
      alert={props.alert}
      canAcknowledge={props.canAcknowledge}
      evidence={withClip}
      onAcknowledge={props.onAcknowledge}
      onOpenAccount={props.onOpenAccount}
      onOpenEvidence={props.onOpenEvidence}
      onOpenLive={props.onOpenLive}
      sites={[]}
    />
  );
}

function EvidenceViewerBinding(props: {
  alert: AlertSummary;
  clipAvailable: boolean;
  evidenceRuntime: ExpoAlertEvidenceRuntime;
  session: AuthSession;
  onClose: () => void;
}) {
  const evidence = useAlertEvidence({
    runtime: props.evidenceRuntime,
    session: props.session,
    alertId: props.alert.id,
  });
  const [clipUri, setClipUri] = React.useState<string | undefined>(undefined);

  React.useEffect(() => {
    if (!props.clipAvailable) return undefined;
    let cancelled = false;
    // A clip is a separate authorisation and a separate private file. It is never
    // satisfied by the preview that is already on screen.
    void props.evidenceRuntime
      .prepareClipPlayback({ session: props.session, alertId: props.alert.id })
      .then((result) => {
        if (!cancelled && result.ok) setClipUri(result.data.source.uri);
      });
    return () => {
      cancelled = true;
    };
  }, [props.evidenceRuntime, props.session, props.alert.id, props.clipAvailable]);

  return (
    <EvidenceViewerScreen
      alert={props.alert}
      clipUri={clipUri}
      evidence={evidence}
      onClose={props.onClose}
      onRetry={() => undefined}
    />
  );
}
```

  Verified acknowledgement contract:

  ```ts
  acknowledge(
    session: AuthSession,
    alertId: string,
    input?: Omit<MobileAcknowledgeInput, 'idempotencyKey'>,
  ): Promise<NativeAlertAcknowledgementResult>
  ```

  Arguments are positional, not an options object. The runtime generates the idempotency key and
  de-duplicates concurrent calls for the same alert internally, so never generate a key here and
  never guard the button against double taps by hand.

  `canAcknowledge` comes from the permission set returned by `api.me(session)`. Thread it from
  `RedesignV2App` rather than assuming every user may acknowledge.

- [ ] **Step 3: Add a navigator render test**

```tsx
// apps/mobile/tests/render/v2/alerts-navigator.render.test.tsx
import React from 'react';
import { render, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { AlertsNavigator } from '../../../src/redesign-v2/alerts/AlertsNavigator';

const ok = (data: unknown) => Promise.resolve({ ok: true, data, meta: {} });

const api = {
  getAlerts: () => ok([{ id: 'a1', category: 'perimeter_breach', severity: 'critical', status: 'open' }]),
  getAlertAggregate: () => ok({ bySeverity: [{ severity: 'critical', count: 1 }] }),
} as never;

describe('AlertsNavigator', () => {
  it('loads real alerts and renders them with human titles', async () => {
    const view = render(
      <ThemeProvider scheme="dark">
        <CapabilityProvider granted={['live']}>
          <ScopeProvider>
            <NavigationContainer>
              <AlertsNavigator
                acknowledgement={{ acknowledge: jest.fn() } as never}
                api={api}
                canAcknowledge={false}
                evidenceRuntime={{} as never}
                onOpenAccount={jest.fn()}
                session={{ accessToken: 'a', tenantId: 't' } as never}
              />
            </NavigationContainer>
          </ScopeProvider>
        </CapabilityProvider>
      </ThemeProvider>,
    );

    await waitFor(() => expect(view.getByText('Perimeter breach')).toBeTruthy());
  });
});
```

- [ ] **Step 4: Mount on the Alerts tab**

  In `AppTabs.tsx`, replace the `Alerts` placeholder with `AlertsNavigator`, threading `api`,
  `session`, `acknowledgement`, `evidenceRuntime`, `canAcknowledge` and `onOpenAccount` from
  `RedesignV2App`.

- [ ] **Step 5: Run the full suite and verify it passes**

  Run: `cd apps/mobile && pnpm run test:all`
  Expected: PASS, including every pre-existing v1 test.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/redesign-v2/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): wire the v2 alerts tab to real alert data"
```

---

## Task 10: Device verification of the Alerts tab

- [ ] **Step 1: Verify the list**

```bash
cd apps/mobile
EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2 pnpm run android
```

  Confirm the severity summary shows real counts with `—` for buckets the aggregate omitted; alert
  titles are human, never raw category keys; filters open in a bottom sheet and the badge reflects
  how many are applied; and clearing filters restores the full list.

- [ ] **Step 2: Verify evidence appears without an extra tap**

  Open an alert. Confirm the still image is visible on arrival with no "Review evidence" step, and
  that a video action appears only when a clip genuinely exists.

- [ ] **Step 3: Verify honest media states**

  Find alerts in different evidence conditions and confirm each renders its own message: being
  prepared, no longer available, no access, and nothing captured. Confirm no fabricated capture
  sequence or event timeline appears anywhere.

- [ ] **Step 4: Verify acknowledgement**

  As an authorised user, acknowledge an alert and confirm the message distinguishes confirmed from
  queued. As an unauthorised user, confirm the Acknowledge control is absent rather than disabled.

- [ ] **Step 5: Verify accessibility**

  At font scale 2.0 with TalkBack on, confirm no text overlaps or clips, every icon announces a
  name, and hardware Back moves Evidence → Detail → List.

- [ ] **Step 6: Record results and commit**

  Append an `Alerts` section to `apps/mobile/src/redesign-v2/README.md`.

```bash
git add apps/mobile/src/redesign-v2/README.md
git commit -m "docs(mobile): record v2 alerts tab device verification"
```

---

## Follow-on plans

- Insights and More groups, including the people-watchlist match feed and vehicle activity.
- Responsive, accessibility and release readiness.
