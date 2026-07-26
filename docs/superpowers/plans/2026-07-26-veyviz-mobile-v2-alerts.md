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
**Read first:** `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-payload-ground-truth.md`. It is
authoritative for every payload and runtime behaviour used here. Where it and this plan disagree,
it wins.
**Depends on:** the foundation revision (`2026-07-26-veyviz-mobile-v2-foundation-revision.md`,
tasks R0–R8, all complete) and the shell/home plan. The live plan is independent of this one.

## Global Constraints

Every constraint in the foundation plan and the foundation revision applies unchanged. In addition:

- **The main still image must be visible on arrival.** Never put the primary evidence behind a
  "Review evidence" tap. This is an explicit design requirement, and it stays.
- **Never invent a field name.** Every field read below traces to the ground-truth document §1, to
  `veyvizPorts.contract.test.mjs`, or to a v1 reader in `NativeApp.tsx` — with the line cited.
- **Rows carry identifiers, not names.** Alerts carry `cameraId`, `siteId` and `zoneId`. Resolve
  human names through `resolveLocation` / `resolveCameraName` (R1) and **omit** any level that does
  not resolve. Never fall back to an id, which spec §7 and §12 both forbid.
- **401 is not 403.** A 401 means the session expired or was revoked — an authentication event that
  needs re-authentication. Never render it as a permission refusal, and never as "nothing was
  captured".
- Never fabricate an event timeline, a capture sequence, or a delivery confirmation. Render a
  timeline only when real timeline rows exist.
- Never render a signed URL, object reference, or storage path. Evidence is reached only through
  `ExpoAlertEvidenceRuntime`, which writes to a private directory with a TTL.
- Acknowledge is visible only when the user is authorised. An unauthorised user sees no control at
  all, not a disabled one.
- `provider submission ≠ delivery`. A dispatched notification reads as *submitted* until the API
  says delivered.
- Filters live in a bottom sheet in the thumb zone, never a top-right menu.
- A capped list says it is capped. `getAlerts` is bounded server-side at
  `DEFAULT_PAGE_LIMIT = 50` (`veyvizPorts.ts:434`, applied at `:482`), so a full page is a truncated
  page and must report `truncation`.

## Interfaces consumed

| Symbol | Module |
| --- | --- |
| `getAlerts(session, siteId?, page?, filters?): Promise<MobileApiResult<CanonicalAlert[]>>` | `src/services/veyvizPorts` |
| `getAlertAggregate(session, siteId?, filters?): Promise<MobileApiResult<CanonicalAlertAggregate>>` | `src/services/veyvizPorts` |
| `MobileAlertFilters`, `AuthSession`, `VeyvizApiPorts` | `src/services/veyvizPorts` |
| `MobileApiError = { code: string; message: string; requestId?: string; retryable: boolean; status?: number; details?: unknown }` | `src/services/mobileApiClient` |
| `ExpoAlertEvidenceRuntime.loadPreview(input)`, `.handleNavigationAway()` | `src/services/mobileAlertEvidenceRuntime` |
| `NativeMobileAlertAcknowledgementRuntime.acknowledge(session, alertId, input?)` | `src/services/mobileAlertAcknowledgementRuntime` |
| `readNumber`, `readRecord`, `readRows`, `readString` | `redesign-v2/state/records` (R1) |
| `buildNameMaps`, `resolveCameraName`, `resolveLocation`, `NameMaps` | `redesign-v2/state/nameResolution` (R1) |
| `useResource`, `PAGE_LIMIT`, `LoaderResult` | `redesign-v2/state/useResource` (R5) |
| `useServices` | `redesign-v2/state/ServicesContext` (R6) |
| `ResourceState`, `resolveResourceState` | `redesign-v2/state/resourceState` |

`getAlertDetail` is deliberately **not** consumed. It returns
`CanonicalAlertDetail = { alert; evidence: { previewPath: string; clipPath: string; downloadPath: string } }`
(`canonicalModels.ts:54-61`) where all three paths are **required strings** — always truthy. Reading
`clipPath` therefore proves nothing about whether a clip exists, and the earlier draft of this plan
used it to decide whether to show "View video", which put a dead button on every single alert. See
the "No video in this batch" note below.

`NativeAlertAcknowledgementResult` (`mobileAlertAcknowledgementRuntime.ts:14-18`) is a discriminated
union of `acknowledged`, `pending-confirmation`, `unauthorized`, `forbidden`, `retryable-error`,
`rejected`, and `local-error`. Every branch needs a distinct human message — Task 3.

## File Structure

```
apps/mobile/src/redesign-v2/
  state/
    alertTitles.ts                    pure: alert type key -> human title (SHARED with home/)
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

Files this plan touches outside `alerts/`: `state/alertTitles.ts` (created, Task 1) and
`home/attentionRanking.ts` (Task 1 deletes its duplicate title table and imports the shared one),
plus the single `Alerts: AlertsNavigator` registry line in Task 9 Step 5.

No `AlertActionSheet` is built here. The design inventory marks D4 as a later batch, and the actions
it would hold — acknowledge and open live — are already reachable directly on the detail screen.
Putting a sheet in front of them would add a tap between the user and the action, which the design
explicitly forbids. Revisit only once assign and escalate exist to justify the extra layer.

**No video in this batch.** Nothing in any payload this app can read tells us whether an alert has a
clip. `CanonicalAlertDetail.evidence.clipPath` is a required string, so it is always present;
`prepareClipPlayback` only discovers the truth by attempting a transfer and taking a 404. Shipping
"View video" on that basis puts a button on every alert, most of which lead nowhere — exactly the
dead export button the More plan refuses to ship. So the detail screen offers no video action at
all, `useAlertEvidence` returns only the still, and the evidence viewer renders only the still. The
full-screen viewer is reached by tapping the picture, which is the gesture users already try.

Add "View video" in a later batch, once the API exposes a field that genuinely signals a clip's
absence, or once a `HEAD`-style probe exists that does not cost a full transfer.

---

## ⚠ Tab registration — authoritative, overrides anything later in this file

Four incompatible tab-registration designs existed across the plan set. **This is the one that gets
built** (foundation revision R6 Step 2). Any instruction later in this document that says otherwise —
editing `RedesignV2App.tsx`, adding an entry to a `screens` map, or creating a `alertsTab.ts`
re-export — is **void**.

R6 Step 2 creates five placeholder entry files. `AppTabs.tsx` statically imports all five and is
never edited again. To mount this tab, **replace the body of one file you alone own**:

```tsx
// apps/mobile/src/redesign-v2/navigation/tabs/AlertsTab.tsx
export { default } from '../../alerts/AlertsNavigator';
```

Requirements:

- `AlertsNavigator` must be a **default export** and take **no props** — it reads `useServices()`.
- The file is `.tsx`, capitalised exactly `AlertsTab.tsx`. On Windows a `alertsTab.ts` resolves
  differently from `AlertsTab.tsx` and is silently ignored by Metro: no error, no tab, green tests.
- Add `Modify: apps/mobile/src/redesign-v2/navigation/tabs/AlertsTab.tsx` to that task's Files block.
- **Do not edit `AppTabs.tsx` or `RedesignV2App.tsx`.** They are written once, in R6, and are
  off-limits to every feature plan. Three plans previously edited `RedesignV2App.tsx` while asserting
  in the same paragraph that they did not — that is the exact five-way collision R6 exists to remove.

Why this matters more than it looks: navigator render tests mount navigators directly and never go
through `AppTabs`, so a tab that was never wired still passes every test in this plan. The failure is
silent — the app ships with a placeholder where this tab should be.

---

## Task 1: Shared alert titles and alert projection

Two modules land in one task because they are one defect. The category-title table was duplicated
in `home/attentionRanking.ts` and in this plan with **different entries**, so a `line_crossing`
incident read "Someone crossed a boundary" on the Alerts tab and "Something needs review" on Home —
the same event, two names, in one app. One table, two importers, one test that proves both screens
agree.

The projection also stops inventing field names. Titles hedge `title`, `name`, `type`, `typeKey`
**and** `alertTypeKey` — the last is how spec §2.4 delivers the watchlist key, and without it
`isWatchlistMatch` is never true and the Insights Watchlist screen is permanently empty. Severity,
status and occurrence use v1's production hedges (`NativeApp.tsx:4944-4956`). Location is resolved
through the R1 name maps, because rows carry `siteId`/`zoneId`, not names.

**Files:**
- Create: `apps/mobile/src/redesign-v2/state/alertTitles.ts`
- Create: `apps/mobile/src/redesign-v2/alerts/alertProjection.ts`
- Modify: `apps/mobile/src/redesign-v2/home/attentionRanking.ts` — delete its local
  `CATEGORY_TITLES` and `titleForCategory`, import the shared ones instead
- Test: `apps/mobile/src/redesign-v2/state/alertTitles.contract.test.mjs`
- Test: `apps/mobile/src/redesign-v2/alerts/alertProjection.contract.test.mjs`

**Interfaces:**
- Consumes: `readNumber`, `readRecord`, `readRows`, `readString` from `../state/records` (R1), and
  from `../state/nameResolution` (R1):

```ts
export type NameMaps = {
  camera: ReadonlyMap<string, string>;
  site: ReadonlyMap<string, string>;
  zone: ReadonlyMap<string, string>;
};
export function buildNameMaps(input: {
  cameras: unknown[]; sites: unknown[]; zones: unknown[];
}): NameMaps;
export function resolveCameraName(maps: NameMaps, cameraId: string | null): string | null;
export function resolveLocation(maps: NameMaps, row: unknown): string;
```

- Produces (`state/alertTitles.ts`):

```ts
export const WATCHLIST_TYPE_KEY: 'watchlist_match';
export function readAlertTypeKey(row: unknown): string | null;
export function titleForAlert(row: unknown): string;
```

- Produces (`alerts/alertProjection.ts`):

```ts
export type AlertSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info' | 'unknown';
export type AlertStatus = 'open' | 'acknowledged' | 'resolved' | 'closed' | 'unknown';

export type AlertSummary = {
  id: string;
  typeKey: string | null;
  title: string;
  severity: AlertSeverity;
  status: AlertStatus;
  cameraId: string | null;
  cameraName: string | null;
  location: string;
  occurredAt: string | null;
  isWatchlistMatch: boolean;
  watchlistPersonName: string | null;
  matchScore: number | null;
};

export type SeverityCounts = Record<AlertSeverity, number | null>;

export function projectAlerts(rows: unknown[], maps: NameMaps): AlertSummary[];
export function projectSeverityCounts(aggregate: unknown): SeverityCounts;
export function severityRank(severity: AlertSeverity): number;
```

- [ ] **Step 1: Write the failing cross-screen title test**

```js
// apps/mobile/src/redesign-v2/state/alertTitles.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const titles = loadServiceModule('../redesign-v2/state/alertTitles.ts');
const projection = loadServiceModule('../redesign-v2/alerts/alertProjection.ts');
const attention = loadServiceModule('../redesign-v2/home/attentionRanking.ts');
const { buildNameMaps } = loadServiceModule('../redesign-v2/state/nameResolution.ts');

const maps = buildNameMaps({ cameras: [], sites: [], zones: [] });

test('the type key is read from every field name it actually arrives under', () => {
  // NativeApp.tsx:4950 reads title/name/type/typeKey; spec §2.4 sends the
  // watchlist key as alertTypeKey.
  assert.equal(titles.readAlertTypeKey({ alertTypeKey: 'watchlist_match' }), 'watchlist_match');
  assert.equal(titles.readAlertTypeKey({ typeKey: 'perimeter_breach' }), 'perimeter_breach');
  assert.equal(titles.readAlertTypeKey({ type: 'line_crossing' }), 'line_crossing');
  assert.equal(titles.readAlertTypeKey({ category: 'PERIMETER-BREACH' }), 'perimeter_breach');
  // The row the mock server actually serves carries no key at all.
  assert.equal(titles.readAlertTypeKey({ id: 'alert-1', cameraId: 'camera-1' }), null);
});

test('a known key becomes a human title', () => {
  assert.equal(
    titles.titleForAlert({ alertTypeKey: 'line_crossing' }),
    'Someone crossed a boundary',
  );
});

test('an unknown key never leaks into the title', () => {
  const title = titles.titleForAlert({ typeKey: 'weird_internal_code' });
  assert.equal(title, 'Something needs review');
  assert.equal(title.includes('_'), false);
});

test('a title written by the server is preferred over generic copy', () => {
  assert.equal(
    titles.titleForAlert({ typeKey: 'weird_internal_code', title: 'Loading bay door forced' }),
    'Loading bay door forced',
  );
  assert.equal(titles.titleForAlert({ name: 'Fence line tripped' }), 'Fence line tripped');
});

test('a title field that is really an identifier is refused, not rendered', () => {
  assert.equal(titles.titleForAlert({ title: 'weird_internal_code' }), 'Something needs review');
  assert.equal(titles.titleForAlert({ name: 'perimeter-breach-v2' }), 'Something needs review');
});

test('Alerts and Home title the same incident identically', () => {
  // The exact defect this shared module exists to close.
  for (const key of ['perimeter_breach', 'line_crossing', 'watchlist_match', 'weird_code']) {
    const row = { id: 'alert-1', cameraId: 'camera-1', alertTypeKey: key };
    const [fromAlerts] = projection.projectAlerts([row], maps);
    const fromHome = attention.attentionFromAlert(row);
    assert.equal(fromAlerts.title, fromHome.title, key);
  }
});
```

- [ ] **Step 2: Write the failing projection test**

```js
// apps/mobile/src/redesign-v2/alerts/alertProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/alerts/alertProjection.ts');
const { buildNameMaps } = loadServiceModule('../redesign-v2/state/nameResolution.ts');

// Fixtures are the payloads veyvizPorts.contract.test.mjs actually serves, not
// what this projection wishes it received.
//   GET /api/mobile/v1/alerts       -> [{ id: 'alert-1', cameraId: 'camera-1' }, …]  (:300-305)
//   GET /api/mobile/v1/live/cameras -> [{ id, cameraId, agentId, siteId, status }]   (:187-198)
//   GET /api/mobile/v1/sites        -> [{ id: 'site-1', name: 'HQ' }]
// Note the camera row carries NO name field. That is the real world.
const maps = buildNameMaps({
  cameras: [{ id: 'camera-1', cameraId: 'cam-01', agentId: 'agent-1', siteId: 'site-1', status: 'online' }],
  sites: [{ id: 'site-1', name: 'HQ' }],
  zones: [{ id: 'zone-1', name: 'Entrance' }],
});

// A tenant whose cameras have been named. Same shape, one extra field.
const namedMaps = buildNameMaps({
  cameras: [{ id: 'camera-1', cameraId: 'cam-01', siteId: 'site-1', name: 'Main Gate' }],
  sites: [{ id: 'site-1', name: 'HQ' }],
  zones: [{ id: 'zone-1', name: 'Entrance' }],
});

test('an alert without an identifier is dropped rather than shown unopenable', () => {
  assert.deepEqual(m.projectAlerts([{ cameraId: 'camera-1', severity: 'critical' }], maps), []);
});

test('the row the API actually returns projects without inventing anything', () => {
  const [alert] = m.projectAlerts([{ id: 'alert-1', cameraId: 'camera-1' }], maps);
  assert.equal(alert.id, 'alert-1');
  assert.equal(alert.cameraId, 'camera-1');
  assert.equal(alert.typeKey, null);
  assert.equal(alert.title, 'Something needs review');
  assert.equal(alert.severity, 'unknown');
  assert.equal(alert.status, 'unknown');
  assert.equal(alert.occurredAt, null);
  assert.equal(alert.isWatchlistMatch, false);
});

test('a type key becomes a human title and is kept for the watchlist screen', () => {
  const [alert] = m.projectAlerts([{ id: 'alert-1', alertTypeKey: 'perimeter_breach' }], maps);
  assert.equal(alert.title, 'Perimeter breach');
  assert.equal(alert.typeKey, 'perimeter_breach');
  assert.equal(alert.title.includes('_'), false);
});

test('severity, status and occurrence read every field name v1 reads', () => {
  // NativeApp.tsx:4945-4955 — severity/level, status/state, occurredAt/timestamp/createdAt.
  const [hedged] = m.projectAlerts(
    [{ id: 'a1', level: 'CRITICAL', state: 'Open', timestamp: '2026-07-26T10:00:00.000Z' }],
    maps,
  );
  assert.equal(hedged.severity, 'critical');
  assert.equal(hedged.status, 'open');
  assert.equal(hedged.occurredAt, '2026-07-26T10:00:00.000Z');

  const [created] = m.projectAlerts([{ id: 'a2', createdAt: '2026-07-26T09:00:00.000Z' }], maps);
  assert.equal(created.occurredAt, '2026-07-26T09:00:00.000Z');
});

test("the API's 'ack' status reads as acknowledged, not unknown", () => {
  // POST /alerts/alert-1/acknowledge returns { id, status: 'ack' } (:297-299),
  // and v1 treats 'ack' as terminal (NativeApp.tsx:4934-4936).
  const [alert] = m.projectAlerts([{ id: 'alert-1', status: 'ack' }], maps);
  assert.equal(alert.status, 'acknowledged');
});

test('an unrecognised severity or status stays unknown, never low and never open', () => {
  const [alert] = m.projectAlerts([{ id: 'a1', severity: 'sev-3', status: 'triaging' }], maps);
  assert.equal(alert.severity, 'unknown');
  assert.equal(alert.status, 'unknown');
});

test('a watchlist match is detected from alertTypeKey, which is how the key arrives', () => {
  const [alert] = m.projectAlerts([{
    id: 'alert-1',
    cameraId: 'camera-1',
    alertTypeKey: 'watchlist_match',
    payload: { watchlistPersonName: 'Ravi Menon', similarity: 0.91 },
  }], maps);
  assert.equal(alert.isWatchlistMatch, true);
  assert.equal(alert.watchlistPersonName, 'Ravi Menon');
  assert.equal(alert.matchScore, 0.91);
});

test('a watchlist match with no readable person is still a match, just unnamed', () => {
  const [alert] = m.projectAlerts([{ id: 'alert-1', typeKey: 'watchlist_match' }], maps);
  assert.equal(alert.isWatchlistMatch, true);
  assert.equal(alert.watchlistPersonName, null);
  assert.equal(alert.matchScore, null);
});

test('location is resolved from identifiers through the name maps', () => {
  const [alert] = m.projectAlerts(
    [{ id: 'alert-1', cameraId: 'camera-1', siteId: 'site-1', zoneId: 'zone-1' }],
    namedMaps,
  );
  assert.equal(alert.cameraName, 'Main Gate');
  assert.equal(alert.location, 'HQ · Entrance');
});

test('an identifier is never rendered as a name when it cannot be resolved', () => {
  const [alert] = m.projectAlerts(
    [{ id: 'alert-1', cameraId: 'camera-1', siteId: 'site-9', zoneId: 'zone-9' }],
    maps,
  );
  assert.equal(alert.cameraName, null);
  assert.equal(alert.location, '');
  const rendered = `${alert.cameraName ?? ''}${alert.location}`;
  for (const id of ['camera-1', 'cam-01', 'site-9', 'zone-9']) {
    assert.equal(rendered.includes(id), false, id);
  }
});

test('an explicit cameraName on the row is preferred over a lookup', () => {
  const [alert] = m.projectAlerts(
    [{ id: 'alert-1', cameraId: 'camera-1', cameraName: 'Loading Bay' }],
    maps,
  );
  assert.equal(alert.cameraName, 'Loading Bay');
});

test('severity counts come from the aggregate the API actually returns', () => {
  // veyvizPorts.contract.test.mjs:267-283
  const counts = m.projectSeverityCounts({
    total: 101,
    byStatus: [{ status: 'open', count: 90 }, { status: 'ack', count: 11 }],
    bySeverity: [{ severity: 'critical', count: 101 }],
    byCategory: [{ category: 'security', count: 101 }],
    from: 10,
    to: 200,
    generatedAt: '2026-07-17T10:00:00.000Z',
    completeness: 'complete',
  });
  assert.equal(counts.critical, 101);
  assert.equal(counts.high, null);
  assert.equal(counts.medium, null);
});

test('a bucket reported as zero is zero; a bucket the aggregate omits is unknown', () => {
  const counts = m.projectSeverityCounts({ bySeverity: [{ severity: 'low', count: 0 }] });
  assert.equal(counts.low, 0);
  assert.equal(counts.critical, null);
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

- [ ] **Step 3: Run both tests and verify they fail**

  Run: `cd apps/mobile && node --test src/redesign-v2/state/alertTitles.contract.test.mjs src/redesign-v2/alerts/alertProjection.contract.test.mjs`
  Expected: FAIL — neither module exists.

- [ ] **Step 4: Write `state/alertTitles.ts`**

```ts
// apps/mobile/src/redesign-v2/state/alertTitles.ts
import { readString } from './records';

// ONE table, imported by both the Alerts list and the Home attention feed. Two
// copies drifted apart: the same line_crossing incident read "Someone crossed a
// boundary" in Alerts and "Something needs review" on Home.
const TYPE_TITLES: Record<string, string> = {
  perimeter_breach: 'Perimeter breach',
  watchlist_match: 'Watchlist person seen',
  motion: 'Unexpected movement',
  intrusion: 'Possible intrusion',
  loitering: 'Someone waiting nearby',
  tamper: 'Camera tampering',
  line_crossing: 'Someone crossed a boundary',
};

export const WATCHLIST_TYPE_KEY = 'watchlist_match';

const FALLBACK_TITLE = 'Something needs review';

// snake_case, kebab-case or dotted: the shape of a machine key, which spec §7
// and §12 forbid rendering as a label even when it arrives in a `title` field.
const LOOKS_LIKE_AN_IDENTIFIER = /^[a-z0-9]+([._-][a-z0-9]+)+$/;

// The machine key, normalised. NativeApp.tsx:4950 reads type/typeKey; spec §2.4
// states the watchlist key arrives as alertTypeKey. Omitting alertTypeKey leaves
// the Insights Watchlist screen permanently empty.
export function readAlertTypeKey(row: unknown): string | null {
  const raw = readString(row, 'category', 'type', 'typeKey', 'alertTypeKey');
  return raw ? raw.toLowerCase().replace(/[\s-]+/g, '_') : null;
}

export function titleForAlert(row: unknown): string {
  const key = readAlertTypeKey(row);
  if (key && TYPE_TITLES[key]) return TYPE_TITLES[key];
  // A title the server wrote beats generic copy — but only when it is prose.
  const written = readString(row, 'title', 'name');
  return written && !LOOKS_LIKE_AN_IDENTIFIER.test(written.toLowerCase())
    ? written
    : FALLBACK_TITLE;
}
```

- [ ] **Step 5: Delete the duplicate table from `home/attentionRanking.ts`**

  Remove its local `CATEGORY_TITLES` constant and `titleForCategory` function, and replace the two
  uses inside `attentionFromAlert`:

```ts
import { WATCHLIST_TYPE_KEY, readAlertTypeKey, titleForAlert } from '../state/alertTitles';

// …inside attentionFromAlert, replacing `const category = readString(alert, 'category', 'type');`
const typeKey = readAlertTypeKey(alert);
// …and the two fields that used it:
kind: typeKey === WATCHLIST_TYPE_KEY ? 'watchlist-match' : 'urgent-alert',
title: titleForAlert(alert),
```

  Home's existing `attentionRanking.contract.test.mjs` must still pass unchanged. If it asserts a
  title this table does not produce, the table is wrong — fix the shared table, never re-add a
  second one.

- [ ] **Step 6: Write `alerts/alertProjection.ts`**

```ts
// apps/mobile/src/redesign-v2/alerts/alertProjection.ts
import { WATCHLIST_TYPE_KEY, readAlertTypeKey, titleForAlert } from '../state/alertTitles';
import { resolveCameraName, resolveLocation, type NameMaps } from '../state/nameResolution';
import { readNumber, readRecord, readRows, readString } from '../state/records';

export type AlertSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info' | 'unknown';
export type AlertStatus = 'open' | 'acknowledged' | 'resolved' | 'closed' | 'unknown';

export type AlertSummary = {
  id: string;
  typeKey: string | null;
  title: string;
  severity: AlertSeverity;
  status: AlertStatus;
  cameraId: string | null;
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

const SEVERITY_ORDER: Record<AlertSeverity, number> = {
  critical: 0, high: 1, medium: 2, low: 3, info: 4, unknown: 5,
};

export function severityRank(severity: AlertSeverity): number {
  return SEVERITY_ORDER[severity];
}

function normaliseSeverity(value: string | null): AlertSeverity {
  const lowered = value?.toLowerCase().trim() ?? '';
  return (SEVERITIES as string[]).includes(lowered) ? (lowered as AlertSeverity) : 'unknown';
}

function normaliseStatus(value: string | null): AlertStatus {
  const lowered = value?.toLowerCase().trim() ?? '';
  // The acknowledge endpoint answers with 'ack' (veyvizPorts.contract.test.mjs:298)
  // and v1 treats it as terminal (NativeApp.tsx:4934-4936). Without this alias an
  // alert the user just acknowledged reads back as "unknown".
  if (lowered === 'ack') return 'acknowledged';
  return (STATUSES as string[]).includes(lowered) ? (lowered as AlertStatus) : 'unknown';
}

export function projectAlerts(rows: unknown[], maps: NameMaps): AlertSummary[] {
  const alerts: AlertSummary[] = [];
  for (const row of rows) {
    const id = readString(row, 'id', 'alertId');
    // Without an identifier the alert could not be opened, so it is not listed.
    if (!id) continue;

    const typeKey = readAlertTypeKey(row);
    const cameraId = readString(row, 'cameraId');
    const payload = readRecord(row, 'payload') ?? row;

    alerts.push({
      id,
      typeKey,
      title: titleForAlert(row),
      // Hedges from v1's production reader, NativeApp.tsx:4945-4955.
      severity: normaliseSeverity(readString(row, 'severity', 'level')),
      status: normaliseStatus(readString(row, 'status', 'state')),
      cameraId,
      // Rows carry ids, not names. An explicit cameraName wins; otherwise the id
      // is resolved through the maps, and an unresolvable id yields null — never
      // the id itself. v1's `cameraName || zoneId || siteId || cameraId` chain
      // (NativeApp.tsx:4951-4954) is exactly what the spec forbids.
      cameraName: readString(row, 'cameraName') ?? resolveCameraName(maps, cameraId),
      location: resolveLocation(maps, row),
      occurredAt: readString(row, 'occurredAt', 'timestamp', 'createdAt'),
      isWatchlistMatch: typeKey === WATCHLIST_TYPE_KEY,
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
    const severity = normaliseSeverity(readString(bucket, 'severity'));
    const count = readNumber(bucket, 'count');
    if (count !== null) counts[severity] = count;
  }
  return counts;
}
```

- [ ] **Step 7: Run both tests and verify they pass**

  Run: `cd apps/mobile && node --test src/redesign-v2/state/alertTitles.contract.test.mjs src/redesign-v2/alerts/alertProjection.contract.test.mjs`
  Expected: PASS — six tests in `alertTitles`, fifteen in `alertProjection`.

  Also re-run Home's suite, which Step 5 modified:
  Run: `cd apps/mobile && node --test src/redesign-v2/home/attentionRanking.contract.test.mjs`
  Expected: PASS, unchanged.

- [ ] **Step 8: Commit**

  R0 Step 3 made test registration automatic — the `test` script discovers `*.contract.test.mjs` by
  glob, so nothing is appended to `package.json` here or in any later task.

```bash
git add apps/mobile/src/redesign-v2/state/ apps/mobile/src/redesign-v2/alerts/ apps/mobile/src/redesign-v2/home/
git commit -m "feat(mobile): title alerts from one shared table and project real alert fields"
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

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/alerts/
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

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/alerts/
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

// An AlertSummary as Task 1 projects it from { id: 'alert-1', cameraId: 'camera-1', … }.
const alert = {
  id: 'alert-1',
  typeKey: 'perimeter_breach',
  title: 'Perimeter breach',
  severity: 'critical' as const,
  status: 'open' as const,
  cameraId: 'camera-1',
  cameraName: 'Main Gate',
  location: 'HQ · Entrance',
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
    expect(view.getByText('Main Gate · HQ · Entrance')).toBeTruthy();
    expect(view.getByText('Critical')).toBeTruthy();
  });

  it('shows only what resolved when a camera or site cannot be named', () => {
    // The live/cameras payload carries no name field, so this is the common case.
    const view = wrap(
      <AlertCard
        alert={{ ...alert, cameraName: null, location: '' }}
        thumbnailUri={undefined}
        onPress={jest.fn()}
      />,
    );
    expect(view.queryByText(/camera-1/)).toBeNull();
    expect(view.queryByText(/alert-1/)).toBeNull();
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
  Expected: PASS — eight tests.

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
  `AlertCard`, `AlertFilterSheet`, `activeFilterCount`, `SeverityCounts`. After R6 `AppShell` reads
  the site list from the services context, so no screen passes `sites` any more.
- Produces:
  - `AlertsListScreen({ state, counts, filters, onChangeFilters, onOpenAlert, onOpenAccount, onRetry })`
    where

```ts
type ResourceState<T> = {
  status: ResourceStatus;                        // R5 adds 'reauthenticate' to this union
  data: T | null;
  error: { code: string; message: string; retryable: boolean } | null;
  truncated: { shown: number } | null;
};
// state: ResourceState<AlertSummary[]>
```

This screen is the Alerts tab root, so it takes no `onBack`; the pushed screens in Tasks 7 and 8 do.
Search text is passed straight through on every keystroke so typing stays responsive — the 300 ms
debounce lives in `useAlerts` (Task 9), between the text and the request.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/alerts-list.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider, type Services } from '../../../src/redesign-v2/state/ServicesContext';
import { AlertsListScreen } from '../../../src/redesign-v2/alerts/AlertsListScreen';
import { EMPTY_ALERT_FILTERS } from '../../../src/redesign-v2/alerts/alertFilters';

// AppShell reads the site list and the account action from context after R6, so
// every screen render test has to supply them.
const services = {
  sites: [{ id: 'site-1', name: 'HQ' }],
  onOpenAccount: jest.fn(),
} as unknown as Services;

const alerts = [{
  id: 'alert-1', typeKey: 'perimeter_breach', title: 'Perimeter breach',
  severity: 'critical' as const, status: 'open' as const,
  cameraId: 'camera-1', cameraName: 'Main Gate', location: 'HQ', occurredAt: null,
  isWatchlistMatch: false, watchlistPersonName: null, matchScore: null,
}];

const counts = {
  critical: 2, high: null, medium: 0, low: null, info: null, unknown: null,
};

const props = {
  counts,
  filters: EMPTY_ALERT_FILTERS,
  onChangeFilters: jest.fn(),
  onOpenAlert: jest.fn(),
  onOpenAccount: jest.fn(),
  onRetry: jest.fn(),
};

const wrap = (node: React.ReactElement) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services}>
        <CapabilityProvider granted={['live']}>
          <ScopeProvider>{node}</ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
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

  it('does not sound the all-clear when it is the filters that matched nothing', () => {
    // A user who filtered to Critical and saw the green "No alerts right now"
    // panel would conclude the site is fine. It is not; the view is narrowed.
    const view = wrap(
      <AlertsListScreen
        {...props}
        filters={{ ...EMPTY_ALERT_FILTERS, severity: 'critical' }}
        state={{ status: 'empty', data: [], error: null, truncated: null }}
      />,
    );
    expect(view.getByText('No alerts match these filters')).toBeTruthy();
    expect(view.queryByText('No alerts right now')).toBeNull();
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
  state, counts, filters, onChangeFilters, onOpenAlert, onOpenAccount, onRetry,
}: {
  state: ResourceState<AlertSummary[]>;
  counts: SeverityCounts;
  filters: AlertFilterState;
  onChangeFilters: (next: AlertFilterState) => void;
  onOpenAlert: (alert: AlertSummary) => void;
  onOpenAccount: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  const [filterOpen, setFilterOpen] = useState(false);
  const applied = activeFilterCount(filters);

  return (
    <AppShell title="Alerts" onOpenAccount={onOpenAccount}>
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

        {/* An all-clear and a narrowed view are different facts. Saying "No alerts
            right now" to someone who filtered to Critical tells them the site is
            fine when they have simply hidden everything else. */}
        <ResourceBoundary
          state={state}
          emptyTitle={applied > 0 ? 'No alerts match these filters' : 'No alerts right now'}
          emptyBody={
            applied > 0
              ? 'Other alerts may exist outside this filter. Clear it to see them.'
              : 'Nothing needs reviewing for the places you can see.'
          }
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

  Thumbnails stay absent. `ExpoAlertEvidenceRuntime.loadPreview` downloads a real file per alert and
  `clear()` deletes the whole private directory, so fetching a still for every visible row would have
  fifty transfers racing one shared directory. The card already says "Evidence is being prepared"
  rather than showing a blank box, which is honest; the picture appears on the detail screen.

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/alerts-list.render.test.tsx`
  Expected: PASS — seven tests.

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
- Consumes, from `src/services/mobileAlertEvidenceRuntime`:

```ts
type AlertEvidenceProgressStage = 'authorizing' | 'transferring' | 'verifying' | 'ready';
type AlertEvidenceInput = {
  session: AuthSession;
  alertId: string;
  onProgress?: (stage: AlertEvidenceProgressStage) => void;
};
type LocalAlertEvidencePreview = {
  alertId: string; kind: 'preview'; uri: string; expiresAt: string;
};
class ExpoAlertEvidenceRuntime {
  loadPreview(input: AlertEvidenceInput): Promise<MobileApiResult<LocalAlertEvidencePreview>>;
  handleNavigationAway(): Promise<void>;   // -> clear(), which DELETES the whole private directory
}
```

- Produces:

```ts
export type EvidenceState =
  | { kind: 'loading'; stage: AlertEvidenceProgressStage }
  | { kind: 'still'; uri: string }
  | { kind: 'processing' }
  | { kind: 'reauthenticate' }
  | { kind: 'denied' }
  | { kind: 'missing' }
  | { kind: 'unavailable' };

export function useAlertEvidence(input: {
  runtime: ExpoAlertEvidenceRuntime;
  session: AuthSession;
  alertId: string;      // '' while no alert is selected — the hook then does nothing
}): { state: EvidenceState; reload: () => void };
```

- `AlertDetailScreen({ alert, evidence, canAcknowledge, acknowledgeOutcome, onAcknowledge, onBack, onOpenLive, onOpenEvidence, onOpenAccount })`

Three things the earlier draft got wrong, all verified in
`mobileAlertEvidenceRuntime.ts:402-458`, the only place a preview failure is constructed:

1. **There is no `'forbidden'` code, no `'expired'` code and no 410 path.** The real codes are
   `MOBILE_SESSION_EXPIRED` (401), `MOBILE_PERMISSION_DENIED` (403), `MOBILE_MEDIA_UNAVAILABLE`
   (404), `MOBILE_UPSTREAM_UNAVAILABLE`, `MOBILE_OPERATION_TIMEOUT`, `MOBILE_OPERATION_CANCELLED`
   and `MOBILE_VALIDATION_FAILED`. The `expired` branch could never fire, and a 401 fell through to
   "No picture was captured for this alert" — telling an owner nothing was recorded when in fact
   their session had died.
2. **401 is an authentication event, not a permission refusal.** It maps to `reauthenticate`, which
   offers a way back in. Neither `denied` nor `missing` does.
3. **`clipAvailable` is gone.** See "No video in this batch" above.

**Who owns the runtime.** `ExpoAlertEvidenceRuntime.handleNavigationAway()` calls `clear()`, which
deletes the **entire** private evidence directory (`:184-190` → `:298-308`) — not just this alert's
file. `AlertDetailScreen` stays mounted underneath the pushed `EvidenceViewer`, so two
`useAlertEvidence` hooks over the one shared runtime in `services.evidenceRuntime` would wipe each
other: closing the viewer deleted the still the detail screen was still displaying, and it went
blank on Back.

The fix is one consumer, not two instances. Task 9 calls `useAlertEvidence` **once**, in
`AlertsNavigator`, above both screens, and passes the resulting `EvidenceState` down as a prop. Both
screens here are therefore pure — they receive `evidence`, they never load it.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/alert-detail.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider, type Services } from '../../../src/redesign-v2/state/ServicesContext';
import { AlertDetailScreen } from '../../../src/redesign-v2/alerts/AlertDetailScreen';

// AppShell reads the site list and the account action from context after R6.
const services = {
  sites: [{ id: 'site-1', name: 'HQ' }],
  onOpenAccount: jest.fn(),
} as unknown as Services;

const alert = {
  id: 'alert-1', typeKey: 'perimeter_breach', title: 'Perimeter breach',
  severity: 'critical' as const, status: 'open' as const,
  cameraId: 'camera-1', cameraName: 'Main Gate', location: 'HQ · Entrance', occurredAt: null,
  isWatchlistMatch: false, watchlistPersonName: null, matchScore: null,
};

const props = {
  alert,
  canAcknowledge: true,
  acknowledgeOutcome: null,
  onAcknowledge: jest.fn(),
  onBack: jest.fn(),
  onOpenLive: jest.fn(),
  onOpenEvidence: jest.fn(),
  onOpenAccount: jest.fn(),
};

const wrap = (node: React.ReactElement, granted: string[] = ['live']) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services}>
        <CapabilityProvider granted={granted}>
          <ScopeProvider>{node}</ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

const still = { kind: 'still' as const, uri: 'file:///still.jpg' };

describe('AlertDetailScreen', () => {
  it('shows the still image immediately, with no Review evidence gate', () => {
    const view = wrap(<AlertDetailScreen {...props} evidence={still} />);
    expect(view.getByLabelText('Evidence picture for Perimeter breach')).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Review evidence' })).toBeNull();
  });

  it('opens the full-screen viewer when the picture itself is tapped', () => {
    const view = wrap(<AlertDetailScreen {...props} evidence={still} />);
    fireEvent.press(view.getByLabelText('Evidence picture for Perimeter breach'));
    expect(props.onOpenEvidence).toHaveBeenCalledWith(alert);
  });

  it('offers no video action, because no payload says whether a clip exists', () => {
    const view = wrap(<AlertDetailScreen {...props} evidence={still} />);
    expect(view.queryByRole('button', { name: 'View video' })).toBeNull();
  });

  it('says evidence is being prepared rather than showing an error', () => {
    const view = wrap(<AlertDetailScreen {...props} evidence={{ kind: 'processing' }} />);
    expect(view.getByText('Evidence is being prepared')).toBeTruthy();
  });

  it('tells the user their session expired instead of claiming nothing was captured', () => {
    // A 401 from mobileAlertEvidenceRuntime.ts:403-405. Rendering "No picture was
    // captured" here would report a fact about the site that is simply untrue.
    const view = wrap(<AlertDetailScreen {...props} evidence={{ kind: 'reauthenticate' }} />);
    expect(view.getByText('Sign in again to see this evidence')).toBeTruthy();
    expect(view.queryByText('No picture was captured for this alert')).toBeNull();
    expect(view.queryByText('You do not have access to this evidence')).toBeNull();
  });

  it('distinguishes denied, missing and unloadable evidence', () => {
    expect(
      wrap(<AlertDetailScreen {...props} evidence={{ kind: 'denied' }} />)
        .getByText('You do not have access to this evidence'),
    ).toBeTruthy();
    expect(
      wrap(<AlertDetailScreen {...props} evidence={{ kind: 'missing' }} />)
        .getByText('No picture was captured for this alert'),
    ).toBeTruthy();
    expect(
      wrap(<AlertDetailScreen {...props} evidence={{ kind: 'unavailable' }} />)
        .getByText('This evidence could not be loaded'),
    ).toBeTruthy();
  });

  it('hides Open live view when the alert names no camera', () => {
    const withCamera = wrap(<AlertDetailScreen {...props} evidence={still} />);
    expect(withCamera.getByRole('button', { name: 'Open live view' })).toBeTruthy();

    const withoutCamera = wrap(
      <AlertDetailScreen {...props} alert={{ ...alert, cameraId: null }} evidence={still} />,
    );
    expect(withoutCamera.queryByRole('button', { name: 'Open live view' })).toBeNull();
  });

  it('hides acknowledge entirely when the user is not authorised', () => {
    const view = wrap(
      <AlertDetailScreen {...props} canAcknowledge={false} evidence={still} />,
    );
    expect(view.queryByRole('button', { name: 'Acknowledge' })).toBeNull();
  });

  it('acknowledges and reports the outcome without jargon', () => {
    const view = wrap(
      <AlertDetailScreen
        {...props}
        acknowledgeOutcome={{ tone: 'pending', message: 'Saved. Waiting for confirmation from the server.', retryable: false }}
        evidence={still}
      />,
    );
    fireEvent.press(view.getByRole('button', { name: 'Acknowledge' }));
    expect(props.onAcknowledge).toHaveBeenCalled();
    expect(view.getByText('Saved. Waiting for confirmation from the server.')).toBeTruthy();
  });

  it('never renders an event timeline when there is no timeline data', () => {
    const view = wrap(<AlertDetailScreen {...props} evidence={still} />);
    expect(view.queryByText('Event timeline')).toBeNull();
  });

  it('never renders an identifier as a label', () => {
    const view = wrap(<AlertDetailScreen {...props} evidence={still} />);
    expect(view.queryByText(/alert-1/)).toBeNull();
    expect(view.queryByText(/camera-1/)).toBeNull();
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
import { Image, Pressable, ScrollView, Text, View } from 'react-native';

import {
  AppShell, FreshnessLabel, LoadingSkeleton, PrimaryButton, SecondaryButton,
  SectionHeader, StatusPill,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import type { AcknowledgeOutcome } from './acknowledgeMessages';
import type { AlertSummary } from './alertProjection';
import type { EvidenceState } from './useAlertEvidence';

// One line per reachable failure. There is no 'expired' entry because there is
// no 410 path in the runtime; there is a 'reauthenticate' entry because a 401 is
// an authentication event and telling that user "nothing was captured" is false.
const EVIDENCE_COPY: Record<string, string> = {
  processing: 'Evidence is being prepared',
  reauthenticate: 'Sign in again to see this evidence',
  denied: 'You do not have access to this evidence',
  missing: 'No picture was captured for this alert',
  unavailable: 'This evidence could not be loaded',
};

export function AlertDetailScreen({
  alert, evidence, canAcknowledge, acknowledgeOutcome,
  onAcknowledge, onBack, onOpenLive, onOpenEvidence, onOpenAccount,
}: {
  alert: AlertSummary;
  evidence: EvidenceState;
  canAcknowledge: boolean;
  acknowledgeOutcome: AcknowledgeOutcome | null;
  onAcknowledge: () => void;
  onBack: () => void;
  onOpenLive: (alert: AlertSummary) => void;
  onOpenEvidence: (alert: AlertSummary) => void;
  onOpenAccount: () => void;
}) {
  const theme = useTheme();
  const liveEnabled = useCapability('live');

  return (
    <AppShell title={alert.title} onBack={onBack} onOpenAccount={onOpenAccount}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        {/* The picture is the point of this screen, so it is shown on arrival.
            There is deliberately no "Review evidence" step in front of it.
            Tapping it opens the full-screen viewer — the gesture users try first,
            and the only way in now that there is no "View video" button. */}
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
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Evidence picture for ${alert.title}`}
              accessibilityHint="Opens the picture full screen"
              onPress={() => onOpenEvidence(alert)}
              style={{ width: '100%', height: '100%' }}
            >
              <Image
                accessibilityIgnoresInvertColors
                resizeMode="cover"
                source={{ uri: evidence.uri }}
                style={{ width: '100%', height: '100%' }}
              />
            </Pressable>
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
        {/* Only offered when there is a camera to open. An action that cannot
            complete is worse than an action that is absent. */}
        {liveEnabled && alert.cameraId ? (
          <SecondaryButton label="Open live view" onPress={() => onOpenLive(alert)} />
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
import { useCallback, useEffect, useState } from 'react';

import type { MobileApiError } from '../../services/mobileApiClient';
import type {
  AlertEvidenceProgressStage, ExpoAlertEvidenceRuntime,
} from '../../services/mobileAlertEvidenceRuntime';
import type { AuthSession } from '../../services/veyvizPorts';

export type EvidenceState =
  | { kind: 'loading'; stage: AlertEvidenceProgressStage }
  | { kind: 'still'; uri: string }
  | { kind: 'processing' }
  | { kind: 'reauthenticate' }
  | { kind: 'denied' }
  | { kind: 'missing' }
  | { kind: 'unavailable' };

// mobileAlertEvidenceRuntime.ts:402-458 is the ONLY place a preview failure is
// constructed. Every code below is taken from it. There is no 'forbidden' code,
// no 'expired' code and no 410 path anywhere in that file.
function classify(error: MobileApiError): EvidenceState {
  if (
    error.status === 401 ||
    error.code === 'MOBILE_SESSION_EXPIRED' ||
    error.code === 'MOBILE_UNAUTHENTICATED' ||
    error.code === 'MOBILE_UNAUTHORIZED'
  ) {
    // The session died or was revoked. Reporting "no picture was captured" here
    // states a fact about the site that is not true, and leaves no way forward.
    return { kind: 'reauthenticate' };
  }
  if (
    error.status === 403 ||
    error.code === 'MOBILE_PERMISSION_DENIED' ||
    error.code === 'MOBILE_FORBIDDEN'
  ) {
    return { kind: 'denied' };
  }
  if (error.status === 404 || error.code === 'MOBILE_MEDIA_UNAVAILABLE') {
    // The runtime's own 404 message is "No still evidence is available." (:414-420)
    return { kind: 'missing' };
  }
  // MOBILE_UPSTREAM_UNAVAILABLE and MOBILE_OPERATION_TIMEOUT are built with
  // retryable:true (:153, :249, :272, :294, :422). A cancelled transfer is a
  // clear() race, which retrying resolves.
  if (
    error.retryable ||
    error.code === 'MOBILE_OPERATION_CANCELLED' ||
    error.code === 'MOBILE_REQUEST_CANCELLED'
  ) {
    return { kind: 'processing' };
  }
  // MOBILE_VALIDATION_FAILED and anything unrecognised. We do not know that
  // nothing was captured, so we do not say it.
  return { kind: 'unavailable' };
}

export function useAlertEvidence(input: {
  runtime: ExpoAlertEvidenceRuntime;
  session: AuthSession;
  alertId: string;
}): { state: EvidenceState; reload: () => void } {
  const { runtime, session, alertId } = input;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<EvidenceState>({ kind: 'loading', stage: 'authorizing' });
  // Attempt counter, not a ref flag: bumping it re-runs the effect below, which
  // is the whole load. "Try again" in the viewer is wired straight to this.
  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => {
    // No alert selected yet. Do not transfer, and do not clear on unmount.
    if (!alertId) return undefined;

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
        setState(result.ok ? { kind: 'still', uri: result.data.uri } : classify(result.error));
      });

    return () => {
      cancelled = true;
      // handleNavigationAway() -> clear() DELETES THE WHOLE private evidence
      // directory (:184-190, :298-308), not just this alert's file. Exactly one
      // consumer in the app may own this call, which is why AlertsNavigator holds
      // the single instance of this hook (Task 9). clear() bumps the runtime's
      // generation synchronously and the next transfer awaits it, so a reload
      // driven by `attempt` re-downloads cleanly rather than racing the delete.
      void runtime.handleNavigationAway();
    };
  }, [runtime, session, alertId, attempt]);

  return { state, reload };
}
```

  Verified signatures on `ExpoAlertEvidenceRuntime`:

  - `loadPreview(input: AlertEvidenceInput): Promise<MobileApiResult<LocalAlertEvidencePreview>>`
    returning `{ alertId, kind: 'preview', uri, expiresAt }` — the file is a **`.jpg`** (`:226`)
  - `prepareClipPlayback(input: AlertEvidenceInput): Promise<MobileApiResult<LocalAlertEvidenceClip>>`
    returning `{ alertId, kind: 'clip', uri, source: { uri }, expiresAt }` — the file is an
    **`.mp4`** (`:226`). Not used in this batch, and its URI must never reach an `<Image>`.
  - `handleNavigationAway()`, `handleAppStateChange(state)`, `cancelAll()`, `dispose()` — every one
    of these funnels into `clear()`

  where `AlertEvidenceInput = { session, alertId, onProgress? }`.

  The runtime re-authorises on every viewer entry by design — its own comment at `:88` states that
  "a cached still proves only past authority" — so do **not** add a cache in front of `loadPreview`.

- [ ] **Step 5: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/alert-detail.render.test.tsx`
  Expected: PASS — eleven tests.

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
- Consumes: `ErrorState`, `LoadingSkeleton`, `IconButton`, `EvidenceState`.
- Produces: `EvidenceViewerScreen({ alert, evidence, onClose, onRetry })`

There is no `clipUri` prop and no `expo-video` surface. The earlier draft fed
`source={{ uri: clipUri ?? evidence.uri }}` into an `<Image>` — and `clipUri` is an **MP4**
(`mobileAlertEvidenceRuntime.ts:226` picks the extension: `preview` → `jpg`, everything else →
`mp4`). The moment a clip resolved, the working still was replaced by a broken image that TalkBack
still announced as "Evidence picture". The `<Image>` source is now always `evidence.uri`, which is
the `.jpg` and nothing else.

`onRetry` is a real handler now, not `() => undefined`: Task 9 wires it to the `reload()` returned by
`useAlertEvidence`, so the "Try again" button under "Evidence is being prepared" actually tries
again.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/evidence-viewer.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { EvidenceViewerScreen } from '../../../src/redesign-v2/alerts/EvidenceViewerScreen';

const alert = {
  id: 'alert-1', typeKey: 'perimeter_breach', title: 'Perimeter breach',
  severity: 'critical' as const, status: 'open' as const,
  cameraId: 'camera-1', cameraName: 'Main Gate', location: 'HQ', occurredAt: null,
  isWatchlistMatch: false, watchlistPersonName: null, matchScore: null,
};

const still = { kind: 'still' as const, uri: 'file:///still.jpg' };

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

describe('EvidenceViewerScreen', () => {
  it('shows the still, and the still is the only source the image ever gets', () => {
    const view = wrap(
      <EvidenceViewerScreen
        alert={alert}
        evidence={still}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    const image = view.getByLabelText('Evidence picture for Perimeter breach');
    // Guards the exact defect: an .mp4 must never be handed to an <Image>.
    expect(image.props.source).toEqual({ uri: 'file:///still.jpg' });
  });

  it('never shows a fabricated capture sequence', () => {
    const view = wrap(
      <EvidenceViewerScreen
        alert={alert}
        evidence={still}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.queryByText(/capture sequence/i)).toBeNull();
  });

  it('the retry actually retries when evidence is still being prepared', () => {
    const onRetry = jest.fn();
    const view = wrap(
      <EvidenceViewerScreen
        alert={alert}
        evidence={{ kind: 'processing' }}
        onClose={jest.fn()}
        onRetry={onRetry}
      />,
    );
    expect(view.getByText('Evidence is being prepared')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Try again' }));
    // The earlier draft passed onRetry={() => undefined}, so this button did nothing.
    expect(onRetry).toHaveBeenCalled();
  });

  it('offers a way back in after a session expiry rather than stranding the user', () => {
    const view = wrap(
      <EvidenceViewerScreen
        alert={alert}
        evidence={{ kind: 'reauthenticate' }}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Sign in again to see this evidence')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('does not offer a retry for evidence that will never arrive', () => {
    for (const kind of ['denied', 'missing'] as const) {
      const view = wrap(
        <EvidenceViewerScreen
          alert={alert}
          evidence={{ kind }}
          onClose={jest.fn()}
          onRetry={jest.fn()}
        />,
      );
      expect(view.queryByRole('button', { name: 'Try again' })).toBeNull();
    }
  });

  it('is closable', () => {
    const view = wrap(
      <EvidenceViewerScreen
        alert={alert}
        evidence={still}
        onClose={jest.fn()}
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

// A retry is offered only where another attempt can change the answer. Retrying
// a 403 or a 404 just fails again in front of the user.
const RETRYABLE_KINDS = new Set(['processing', 'reauthenticate', 'unavailable']);

const FAILURE_COPY: Record<string, { title: string; body: string }> = {
  processing: {
    title: 'Evidence is being prepared',
    body: 'This usually takes a few moments.',
  },
  reauthenticate: {
    title: 'Sign in again to see this evidence',
    body: 'Your session expired, so the picture could not be fetched. Try again to sign back in.',
  },
  denied: {
    title: 'You do not have access to this evidence',
    body: 'Ask an administrator if you need to review it.',
  },
  missing: {
    title: 'No picture was captured for this alert',
    body: 'Nothing was recorded at the moment this alert was raised.',
  },
  unavailable: {
    title: 'This evidence could not be loaded',
    body: 'Something went wrong fetching the picture. It may still exist.',
  },
};

export function EvidenceViewerScreen({
  alert, evidence, onClose, onRetry,
}: {
  alert: AlertSummary;
  evidence: EvidenceState;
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
            // Always the preview .jpg. The clip is an .mp4 and would render as a
            // broken image still announced to TalkBack as "Evidence picture".
            source={{ uri: evidence.uri }}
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

  Video playback is not wired here, and not in this batch — see "No video in this batch" above.
  When a field genuinely signalling a clip's absence exists, add an `expo-video` surface fed by
  `prepareClipPlayback(...).data.source`, following how `NativeAlertEvidenceVideoSurface` in
  `src/native/media` already does it. Read that file and reuse its approach rather than inventing a
  second one — and give the clip its own runtime instance, because a second consumer of
  `handleNavigationAway()` reintroduces the shared-directory wipe this task exists to remove.

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/evidence-viewer.render.test.tsx`
  Expected: PASS — six tests.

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
- Test: `apps/mobile/tests/render/v2/alerts-navigator.render.test.tsx`

`AppTabs.tsx` and `RedesignV2App.tsx` are **not** modified — R6 turned `AppTabs` into a registry
precisely so five feature plans stop rewriting one file. Registration is Step 5, one line.

**Interfaces:**
- Consumes, from `../state/ServicesContext` (R6). `AlertsNavigator` takes **no props**; every value
  below comes from `useServices()`:

```ts
type Services = {
  api: VeyvizApiPorts;
  session: AuthSession;                                  // non-null; provider only mounts when authenticated
  evidenceRuntime: ExpoAlertEvidenceRuntime;
  acknowledgement: NativeMobileAlertAcknowledgementRuntime;
  access: { granted: CapabilityName[]; canAcknowledge: boolean; canTriage: boolean };
  names: NameMaps;
  sites: Array<{ id: string; name: string }>;
  onOpenAccount: () => void;
  onRequestReauth: () => Promise<boolean>;
  /* …plus the values other tabs use */
};
export function useServices(): Services;
```

- Consumes, from `../state/useResource` (R5). Note `deps` is gone — R5 Step 1 change 3 removed it,
  because every call site already wraps its loader in `useCallback`:

```ts
export const PAGE_LIMIT = 50;   // matches DEFAULT_PAGE_LIMIT in veyvizPorts.ts:434

export type LoaderResult<T> =
  | { ok: true; data: T; truncation?: { shown: number; capped: boolean }; stale?: boolean }
  | { ok: false; error: MobileApiError };

export function useResource<T>(
  loader: (signal: AbortSignal) => Promise<LoaderResult<T>>,
  options?: { isEmpty?: (data: T) => boolean },
): ResourceState<T> & { reload: () => void; refreshing: boolean };
```

- Produces:
  - `useAlerts({ api, session, names, siteId, filters }): { list: ResourceState<AlertSummary[]> & { reload: () => void }; counts: SeverityCounts }`
  - `AlertsNavigator()` — no props
  - `liveCameraAction(cameraId: string): NavigationAction`

- [ ] **Step 1: Write `useAlerts.ts`**

  Three defects are closed here at once, and all three are about telling the truth:

  1. **Truncation.** `getAlerts` is capped server-side at 50 (`veyvizPorts.ts:434`, applied `:482`).
     Fetching page 1 and rendering it as the complete set makes a capped list look finished. The
     loader now reports `truncation`, which is what makes `ResourceBoundary`'s existing
     "Showing N · more not loaded" line reachable.
  2. **Ordering.** The old version called `setCounts` in the middle of the loader with no guard, so a
     slow answer for filter A overwrote the summary for filter B and the headline described a view
     nobody was looking at. Counts now travel inside the resolved payload, alongside the rows they
     describe, so the race cannot be expressed.
  3. **Debounce.** The old version fed `filters.search` straight into the loader key, firing a list
     request *and* an aggregate request per keystroke — eighteen requests to type "warehouse".

```ts
// apps/mobile/src/redesign-v2/alerts/useAlerts.ts
import { useCallback, useEffect, useMemo, useState } from 'react';

import type { AuthSession, VeyvizApiPorts } from '../../services/veyvizPorts';
import type { NameMaps } from '../state/nameResolution';
import type { ResourceState } from '../state/resourceState';
import { PAGE_LIMIT, useResource } from '../state/useResource';
import { toApiFilters, type AlertFilterState } from './alertFilters';
import {
  projectAlerts, projectSeverityCounts, type AlertSummary, type SeverityCounts,
} from './alertProjection';

type AlertsPage = { alerts: AlertSummary[]; counts: SeverityCounts };

const SEARCH_DEBOUNCE_MS = 300;

// Recordings and vehicle search need these same six lines. If a third copy
// appears, lift this into state/useDebouncedValue.ts — not before.
function useDebounced<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}

export function useAlerts(input: {
  api: VeyvizApiPorts;
  session: AuthSession;
  names: NameMaps;
  siteId?: string;
  filters: AlertFilterState;
}): { list: ResourceState<AlertSummary[]> & { reload: () => void }; counts: SeverityCounts } {
  const { api, session, names, siteId, filters } = input;
  const search = useDebounced(filters.search, SEARCH_DEBOUNCE_MS);

  // Key on the filter VALUES. `filters` is a fresh object on every keystroke, so
  // keying on its identity would refetch on every keystroke even with the debounce.
  const filterKey = JSON.stringify(toApiFilters({ ...filters, search }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const apiFilters = useMemo(() => toApiFilters({ ...filters, search }), [filterKey]);

  const loader = useCallback(async () => {
    const [rows, aggregate] = await Promise.all([
      api.getAlerts(session, siteId, 1, apiFilters),
      api.getAlertAggregate(session, siteId, apiFilters),
    ]);

    if (!rows.ok) return { ok: false as const, error: rows.error };

    return {
      ok: true as const,
      data: {
        alerts: projectAlerts(rows.data, names),
        // The aggregate is a bonus: losing it must not blank the list, and the
        // counts then stay unknown rather than falling back to zero. It rides
        // with the rows so it can never describe a different filter than they do.
        counts: projectSeverityCounts(aggregate.ok ? aggregate.data : null),
      },
      // A full page is a truncated page. Server cap is DEFAULT_PAGE_LIMIT = 50.
      truncation: { shown: rows.data.length, capped: rows.data.length >= PAGE_LIMIT },
    };
  }, [api, session, names, siteId, apiFilters]);

  const page = useResource<AlertsPage>(loader, {
    isEmpty: (value) => value.alerts.length === 0,
  });

  return {
    list: { ...page, data: page.data?.alerts ?? null },
    counts: page.data?.counts ?? projectSeverityCounts(null),
  };
}
```

- [ ] **Step 2: Type the cross-tab route and write `AlertsNavigator.tsx`**

  `navigate('Live' as never)` targeted a **tab**, not the alert's camera. The `as never` cast
  silenced an error that was correct: `Live` is not a route in this stack. An alert at 2am leads to
  "Open live view", and it landed on the Live grid — the user then had to find the right camera
  themselves, in the dark, under pressure. That is the journey this product exists for and it missed.

  R7 Step 2 types the root param list. Add the `Alerts` entry and the `cameraId` param that this
  task needs, in `navigation/routes.ts`:

```ts
import type { NavigatorScreenParams } from '@react-navigation/native';

export type AlertsStackParamList = {
  AlertsList: undefined;
  AlertDetail: undefined;
  EvidenceViewer: undefined;
};

// Route names are the Stack.Screen names the live plan registers in LiveNavigator.
export type LiveStackParamList = {
  LiveGrid: undefined;
  FullscreenLive: { cameraId: string };
  CameraDetail: { cameraId: string };
};

export type TabParamList = {
  Home: undefined;
  Live: NavigatorScreenParams<LiveStackParamList> | undefined;
  Alerts: NavigatorScreenParams<AlertsStackParamList> | undefined;
  Insights: undefined;
  More: undefined;
};

export type RootStackParamList = {
  Splash: undefined;
  Auth: undefined;
  Tabs: NavigatorScreenParams<TabParamList>;
};
```

  **`LiveNavigator`'s `CameraDetail` screen must read `route.params.cameraId`.** The live plan
  currently keeps the selected camera in the navigator's local state, so a cross-tab arrival would
  render nothing. Step 4's test asserts the dispatched action carries the id; Task 10 Step 5 confirms
  end to end on a device that the right camera opens. If it does not, fix `LiveNavigator` — do not
  drop the id.

```tsx
// apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx
import React, { useCallback, useState } from 'react';
import { CommonActions } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { useScope } from '../state/ScopeContext';
import { useServices } from '../state/ServicesContext';
import type { AlertsStackParamList } from '../navigation/routes';
import { AlertDetailScreen } from './AlertDetailScreen';
import { AlertsListScreen } from './AlertsListScreen';
import { EvidenceViewerScreen } from './EvidenceViewerScreen';
import { describeAcknowledgeResult, type AcknowledgeOutcome } from './acknowledgeMessages';
import { EMPTY_ALERT_FILTERS, type AlertFilterState } from './alertFilters';
import { useAlertEvidence } from './useAlertEvidence';
import { useAlerts } from './useAlerts';
import type { AlertSummary } from './alertProjection';

const Stack = createNativeStackNavigator<AlertsStackParamList>();

// Exported so it can be asserted directly, without a spy and without standing up
// a four-level navigator in a test just to read one payload.
export function liveCameraAction(cameraId: string) {
  return CommonActions.navigate({
    name: 'Tabs',
    params: { screen: 'Live', params: { screen: 'CameraDetail', params: { cameraId } } },
  });
}

export function AlertsNavigator() {
  // No props. R6 provides everything; five feature plans threading sixteen values
  // through RedesignV2App is the collision the services seam exists to remove.
  const services = useServices();
  const { scope } = useScope();
  const siteId = scope.kind === 'site' ? scope.siteId : undefined;
  const [filters, setFilters] = useState<AlertFilterState>(EMPTY_ALERT_FILTERS);
  const [alert, setAlert] = useState<AlertSummary | null>(null);
  const [outcome, setOutcome] = useState<AcknowledgeOutcome | null>(null);

  const { list, counts } = useAlerts({
    api: services.api,
    session: services.session,
    names: services.names,
    siteId,
    filters,
  });

  // EXACTLY ONE evidence consumer for this whole tab, hoisted above both screens.
  // AlertDetailScreen stays mounted beneath the pushed EvidenceViewer, and
  // handleNavigationAway() -> clear() deletes the entire private directory
  // (mobileAlertEvidenceRuntime.ts:184-190, :298-308) — so two hooks over the one
  // shared runtime wiped each other, and closing the viewer blanked the detail
  // screen underneath it. One hook, one file, one cleanup.
  const { state: evidence, reload: reloadEvidence } = useAlertEvidence({
    runtime: services.evidenceRuntime,
    session: services.session,
    alertId: alert?.id ?? '',
  });

  const retryEvidence = useCallback(async () => {
    // A 401 needs a new session before another byte is worth fetching. R6 supplies
    // onRequestReauth; R5 Step 4 gives the app a 'reauthenticate' state to observe.
    if (evidence.kind === 'reauthenticate' && !(await services.onRequestReauth())) return;
    reloadEvidence();
  }, [evidence.kind, reloadEvidence, services]);

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="AlertsList">
        {({ navigation }) => (
          <AlertsListScreen
            counts={counts}
            filters={filters}
            onChangeFilters={setFilters}
            onOpenAccount={services.onOpenAccount}
            onOpenAlert={(selected) => {
              setAlert(selected);
              setOutcome(null);
              navigation.navigate('AlertDetail');
            }}
            onRetry={list.reload}
            state={list}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="AlertDetail">
        {({ navigation }) =>
          alert ? (
            <AlertDetailScreen
              acknowledgeOutcome={outcome}
              alert={alert}
              canAcknowledge={services.access.canAcknowledge}
              evidence={evidence}
              onAcknowledge={async () => {
                // acknowledge(session, alertId, input?) takes positional arguments
                // and owns idempotency key generation itself.
                const result = await services.acknowledgement.acknowledge(
                  services.session,
                  alert.id,
                );
                setOutcome(describeAcknowledgeResult(result));
                list.reload();
              }}
              onBack={() => navigation.goBack()}
              onOpenAccount={services.onOpenAccount}
              onOpenEvidence={() => navigation.navigate('EvidenceViewer')}
              onOpenLive={(selected) => {
                if (!selected.cameraId) return;
                // Leaves the Alerts stack. The action bubbles up to the root
                // navigator, which owns 'Tabs'.
                navigation.getParent()?.dispatch(liveCameraAction(selected.cameraId));
              }}
            />
          ) : null
        }
      </Stack.Screen>

      <Stack.Screen name="EvidenceViewer">
        {({ navigation }) =>
          alert ? (
            <EvidenceViewerScreen
              alert={alert}
              evidence={evidence}
              onClose={() => navigation.goBack()}
              onRetry={retryEvidence}
            />
          ) : null
        }
      </Stack.Screen>
    </Stack.Navigator>
  );
}
```

  The two `AlertDetailBinding` / `EvidenceViewerBinding` wrappers are gone. They existed only to call
  `useAlertEvidence` twice and to prepare a clip, and both of those were the bugs.

  Verified acknowledgement contract (`mobileAlertAcknowledgementRuntime.ts:75-92`):

  ```ts
  acknowledge(
    session: AuthSession,
    alertId: string,
    input?: Omit<MobileAcknowledgeInput, 'idempotencyKey'>,
  ): Promise<NativeAlertAcknowledgementResult>
  ```

  Arguments are positional, not an options object. The runtime generates the idempotency key and
  de-duplicates concurrent calls for the same alert internally (`:85-91`), so never generate a key
  here and never guard the button against double taps by hand.

  `canAcknowledge` comes from `services.access`, which R3 resolves from the `permissions` and
  `scopedPermissions` arrays in `api.me(session)`. Nothing here assumes every user may acknowledge.

- [ ] **Step 3: Add a navigator render test**

```tsx
// apps/mobile/tests/render/v2/alerts-navigator.render.test.tsx
import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider, type Services } from '../../../src/redesign-v2/state/ServicesContext';
import { buildNameMaps } from '../../../src/redesign-v2/state/nameResolution';
import {
  AlertsNavigator, liveCameraAction,
} from '../../../src/redesign-v2/alerts/AlertsNavigator';

const ok = (data: unknown) => Promise.resolve({ ok: true, data, meta: {} });

// Every fixture is a payload veyvizPorts.contract.test.mjs actually serves.
const alertRows = [
  { id: 'alert-1', cameraId: 'camera-1' },   // :300-305
  { id: 'alert-2', cameraId: 'camera-2' },
];
const aggregate = {                          // :267-283
  total: 101,
  byStatus: [{ status: 'open', count: 90 }, { status: 'ack', count: 11 }],
  bySeverity: [{ severity: 'critical', count: 101 }],
  byCategory: [{ category: 'security', count: 101 }],
  from: 10, to: 200, generatedAt: '2026-07-17T10:00:00.000Z', completeness: 'complete',
};
const preview = {                            // LocalAlertEvidencePreview
  alertId: 'alert-1', kind: 'preview', uri: 'file:///still.jpg',
  expiresAt: '2026-07-26T12:05:00.000Z',
};

function buildServices(overrides: Partial<Services> = {}): Services {
  return {
    api: {
      getAlerts: jest.fn(() => ok(alertRows)),
      getAlertAggregate: jest.fn(() => ok(aggregate)),
    },
    session: { accessToken: 'a', tenantId: 'tenant-a', principalId: 'user-1' },
    evidenceRuntime: {
      loadPreview: jest.fn(() => ok(preview)),
      handleNavigationAway: jest.fn(async () => undefined),
    },
    acknowledgement: { acknowledge: jest.fn() },
    access: { granted: ['live'], canAcknowledge: false, canTriage: false },
    // The live/cameras payload carries no name field (:187-198), so the camera map
    // is legitimately empty and no camera name is expected on screen.
    names: buildNameMaps({ cameras: [], sites: [{ id: 'site-1', name: 'HQ' }], zones: [] }),
    sites: [{ id: 'site-1', name: 'HQ' }],
    onOpenAccount: jest.fn(),
    onRequestReauth: jest.fn(async () => true),
    ...overrides,
  } as unknown as Services;
}

const renderNavigator = (services: Services) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services}>
        <CapabilityProvider granted={services.access.granted}>
          <ScopeProvider>
            <NavigationContainer>
              <AlertsNavigator />
            </NavigationContainer>
          </ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

describe('AlertsNavigator', () => {
  it('renders the rows the API actually returns, with no identifier on screen', async () => {
    const view = renderNavigator(buildServices());
    // These rows carry no type key, so the honest title is the generic one.
    await waitFor(() => expect(view.getAllByText('Something needs review')).toHaveLength(2));
    expect(view.queryByText(/alert-1/)).toBeNull();
    expect(view.queryByText(/camera-1/)).toBeNull();
  });

  it('titles a typed alert in human words', async () => {
    const services = buildServices({
      api: {
        getAlerts: () => ok([{ id: 'alert-1', cameraId: 'camera-1', alertTypeKey: 'perimeter_breach' }]),
        getAlertAggregate: () => ok(aggregate),
      },
    } as unknown as Partial<Services>);
    const view = renderNavigator(services);
    await waitFor(() => expect(view.getByText('Perimeter breach')).toBeTruthy());
  });

  it('says a full page is capped rather than presenting it as complete', async () => {
    const fullPage = Array.from({ length: 50 }, (_, index) => ({
      id: `alert-${index + 1}`, cameraId: 'camera-1',
    }));
    const services = buildServices({
      api: { getAlerts: () => ok(fullPage), getAlertAggregate: () => ok(aggregate) },
    } as unknown as Partial<Services>);
    const view = renderNavigator(services);
    await waitFor(() => expect(view.getByText('Showing 50 · more not loaded')).toBeTruthy());
  });

  it('a slow response never describes a filter that is no longer applied', async () => {
    const pending: Array<() => void> = [];
    let call = 0;
    const services = buildServices({
      api: {
        getAlerts: () => ok(alertRows),
        getAlertAggregate: () => {
          const count = ++call === 1 ? 101 : 2;
          return new Promise((resolve) => {
            pending.push(() => resolve({
              ok: true, meta: {},
              data: { ...aggregate, bySeverity: [{ severity: 'critical', count }] },
            }));
          });
        },
      },
    } as unknown as Partial<Services>);

    const view = renderNavigator(services);
    fireEvent.press(await view.findByRole('button', { name: 'Filter' }));
    fireEvent.press(view.getByRole('button', { name: 'Critical' }));
    fireEvent.press(view.getByRole('button', { name: 'Apply' }));

    // The second filter's answer lands first; the first filter's answer is stale.
    await act(async () => { pending[1](); pending[0](); });

    // 2 belongs to the filter in force. 101 described the unfiltered view.
    await waitFor(() => expect(view.getByText('2')).toBeTruthy());
    expect(view.queryByText('101')).toBeNull();
  });

  it('debounces search so typing does not fire a request per character', async () => {
    jest.useFakeTimers();
    try {
      const getAlerts = jest.fn(() => ok(alertRows));
      const services = buildServices({
        api: { getAlerts, getAlertAggregate: () => ok(aggregate) },
      } as unknown as Partial<Services>);
      const view = renderNavigator(services);
      await waitFor(() => expect(getAlerts).toHaveBeenCalledTimes(1));

      // If getByLabelText cannot find this field, TextField is not naming its
      // input. Fix that in the design system; do not weaken this assertion.
      const field = view.getByLabelText('Search alerts');
      for (const text of ['g', 'ga', 'gat', 'gate']) fireEvent.changeText(field, text);
      expect(getAlerts).toHaveBeenCalledTimes(1);

      await act(async () => { jest.advanceTimersByTime(300); });
      expect(getAlerts).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it("carries the alert's own camera id across to the Live tab", () => {
    // navigate('Live' as never) opened the Live grid. The 2am journey is
    // "show me THAT camera", so the id has to travel with the action.
    expect(liveCameraAction('camera-1').payload).toMatchObject({
      name: 'Tabs',
      params: {
        screen: 'Live',
        params: { screen: 'CameraDetail', params: { cameraId: 'camera-1' } },
      },
    });
  });

  it('a 401 on evidence says the session expired, never that nothing was captured', async () => {
    const services = buildServices({
      evidenceRuntime: {
        // mobileAlertEvidenceRuntime.ts:403-405, the real 401 failure.
        loadPreview: jest.fn(async () => ({
          ok: false,
          error: {
            code: 'MOBILE_SESSION_EXPIRED',
            message: 'Your session expired. Sign in again.',
            retryable: false,
            status: 401,
          },
          meta: {},
        })),
        handleNavigationAway: jest.fn(async () => undefined),
      },
    } as unknown as Partial<Services>);

    const view = renderNavigator(services);
    fireEvent.press((await view.findAllByLabelText(/Something needs review/))[0]);

    await waitFor(() =>
      expect(view.getByText('Sign in again to see this evidence')).toBeTruthy());
    expect(view.queryByText('No picture was captured for this alert')).toBeNull();
  });
});
```

- [ ] **Step 4: Run the navigator test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/alerts-navigator.render.test.tsx`
  Expected: PASS — seven tests.

- [ ] **Step 5: Register the tab**

  R6 made `AppTabs` a registry keyed by tab name, so this is a single entry in the `screens` map
  `RedesignV2App` passes it:

```tsx
screens={{ /* … */ Alerts: AlertsNavigator, /* … */ }}
```

  That one line is the only edit this plan makes outside `alerts/`, `state/alertTitles.ts` and
  `home/attentionRanking.ts`. Do not add props to it, do not thread `api`/`session`/`canAcknowledge`
  through it, and do not otherwise modify `AppTabs.tsx` or `RedesignV2App.tsx`.

- [ ] **Step 6: Run the full suite and verify it passes**

  Run: `cd apps/mobile && pnpm run test:all`
  Expected: PASS, including every pre-existing v1 test.

- [ ] **Step 7: Commit**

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
  titles are human, never raw type keys; **no identifier appears anywhere as a label** — no
  `camera-…`, no `site-…`, no UUID — and a camera or site that cannot be named is simply absent from
  the line; filters open in a bottom sheet and the badge reflects how many are applied; and clearing
  filters restores the full list.

  Then check the same category on Home and on Alerts. Both must read identically.

- [ ] **Step 2: Verify truncation and the two empty states**

  On a site with more than 50 open alerts, confirm the list says "Showing 50 · more not loaded"
  rather than presenting itself as the whole set.

  Filter to a severity that has no alerts and confirm the panel reads "No alerts match these
  filters" — **not** the green all-clear. Clear the filter and confirm the all-clear returns only
  when the unfiltered list is genuinely empty.

  Type into search and watch the network log: one request per pause, not one per character.

- [ ] **Step 3: Verify evidence appears without an extra tap, and survives the viewer**

  Open an alert. Confirm the still image is visible on arrival with no "Review evidence" step.
  Tap the picture to open the full-screen viewer, then press Back. **The still must still be there.**
  This is the shared-runtime wipe: before the fix, closing the viewer deleted the private directory
  and the detail screen went blank.

  Confirm no "View video" button appears on any alert — this batch ships no video.

- [ ] **Step 4: Verify honest media states**

  Find alerts in different evidence conditions and confirm each renders its own message: being
  prepared, no access, nothing captured, and could-not-be-loaded. Press "Try again" under
  "Evidence is being prepared" and confirm it actually re-fetches rather than doing nothing.

  Then force a 401: sign in, have an administrator revoke the session, and open an alert. The screen
  must read "Sign in again to see this evidence" — **never** "No picture was captured for this
  alert", which would tell the owner nothing was recorded when in fact their session died. Press
  "Try again" and confirm it leads back into sign-in and then shows the picture.

  Confirm no fabricated capture sequence or event timeline appears anywhere.

- [ ] **Step 5: Verify acknowledgement and the cross-tab jump**

  As an authorised user, acknowledge an alert and confirm the message distinguishes confirmed from
  queued, and that the row afterwards reads "Acknowledged" rather than an unknown status. As an
  unauthorised user, confirm the Acknowledge control is absent rather than disabled.

  From an alert, press "Open live view" and confirm it opens **that alert's camera**, not the Live
  grid. On an alert with no `cameraId`, confirm the button is absent.

- [ ] **Step 6: Verify accessibility**

  At font scale 2.0 with TalkBack on, confirm no text overlaps or clips, every icon announces a
  name, the evidence picture announces as "Evidence picture for …" and states that it opens full
  screen, and hardware Back moves Evidence → Detail → List.

- [ ] **Step 7: Record results and commit**

  Append an `Alerts` section to `apps/mobile/src/redesign-v2/README.md`.

```bash
git add apps/mobile/src/redesign-v2/README.md
git commit -m "docs(mobile): record v2 alerts tab device verification"
```

---

## Follow-on plans

- Insights and More groups, including the people-watchlist match feed and vehicle activity. The
  watchlist feed reads `AlertSummary.typeKey`, which Task 1 populates from `alertTypeKey`.
- **Alert evidence video.** Blocked on a payload that genuinely signals whether a clip exists —
  `clipPath` is a required string and cannot. When it lands, give the clip its own
  `ExpoAlertEvidenceRuntime` instance rather than a second consumer of the shared one.
- **Pagination past the first 50 alerts.** The list reports truncation honestly today but cannot
  load page 2.
- Responsive, accessibility and release readiness.
