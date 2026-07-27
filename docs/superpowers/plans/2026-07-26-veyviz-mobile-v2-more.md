# Veyviz Mobile v2 — More Group Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development` (recommended)
> or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`)
> syntax for tracking.

**Goal:** Build the v2 More tab — hub, recordings with playback, notifications, read-only reports,
settings including the fingerprint controls, and help.

**Architecture:** Screens read through `useResource` and render through `ResourceBoundary`.
Recording playback reuses `ExpoRecordingPlaybackRuntime`, which authorises per playback and never
exposes a signed URL. Its `startPlayback` returns only `{ recordingId, status: 'ready' }`; the
playable `PrivateRecordingVideoSource` arrives **out of band** through the constructor's
`onSource(source)` callback, so the runtime is constructed with `setSource` as that callback. Reports
are derived from `report-delivery` notifications, because no reports route exists on the mobile API.

**Tech Stack:** React Native 0.81.5, Expo 54, `expo-video`, React Navigation 7.
Tests: `node --test` contract tests plus `jest-expo` render tests.

**Source spec:** `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-native-design.md`
**Payload ground truth:** `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-payload-ground-truth.md`
— authoritative on every field name and runtime behaviour used below.
**Depends on:** the foundation plan, the **foundation revision** plan (R1 name resolution, R4 the
real biometric gate, R5 the reachable resource layer, R6 the services seam, R7 chrome and cross-tab
navigation), and the shell/home plan.

## Two deliberate omissions

**Recording export is not built here.** The API does expose it — `startExport`, `getExportStatus`,
`requestRecordingExportDownloadToken` — and `mobileRecordingExportDownloadRuntime` implements the
client side. It is omitted anyway because the design brief says to hide export until the complete
secure export flow exists, and because those ports are typed `MobileApiResult<unknown>`, so a v2
surface would be guessing at the payload. v1 keeps its export flow; port it once v2 reaches parity
and the payloads are typed. Do not add an export button that does nothing.

**"Send a report" is not built.** There is no reports route on the mobile API at all; `report-delivery`
exists only as a notification type. Reports is therefore a read-only delivery history. See spec §9.

## Global Constraints

Every constraint in the foundation plan applies unchanged. In addition:

- **Provider submission is not delivery.** A report accepted by the mail provider reads as accepted,
  never as delivered. `reportDeliveryPresentation` already encodes this; keep its lifecycle logic and
  soften its wording.
- Never render a signed URL, a bearer token or a storage path for a recording. Playback goes through
  `ExpoRecordingPlaybackRuntime`, which authorises per playback. The source it emits is a **remote
  HTTPS** proxy URL carrying an `authorization` header — not a local file — so the whole
  `PrivateRecordingVideoSource` object must reach `NativeRecordingVideoSurface` intact. Dropping the
  headers produces a 401.
- **Never render an identifier as a label.** Rows carry `siteId` / `zoneId` / `cameraId`, not names
  (payload ground truth §1, §2). Resolve through R1's `resolveLocation` / `resolveCameraName` and
  omit any level that does not resolve. Never fall back to an id, a `principalId` or a `sessionId`.
  A **recording** row is the exception in the other direction: `projectedRecordingSchema` is
  `.strict()` and carries no `siteId` and no `zoneId` at all, so a recording has no location chain
  to resolve and `resolveLocation` is not used on it. See Task 1.
- The support reference shown to a user is `MobileApiError.requestId` — the value an on-call engineer
  traces a failure by. It is not a session identifier.
- Every list is capped server-side: recordings at `DEFAULT_PAGE_LIMIT = 50`, notifications at
  `boundedInteger(limit, 25, 1, 50)`. A capped list must say so via R5's `truncation`.
- A recording whose availability cannot be read is _unknown_, not _ready_. Never offer playback for
  a recording that has not been confirmed playable.
- Turning fingerprint unlock **off** requires biometric confirmation or password re-authentication.
  Turning it **on** does not. The asymmetry is deliberate: removing a protection is the dangerous
  direction. This is a security requirement from spec §8, not a nicety.
- **The biometric store is built on `createProtectedStorage()`, never on
  `createExpoSecureSessionStorage()`.** That factory builds a closure-level options object with
  `requireAuthentication: false` and its methods take no options parameter
  (`mobileSessionRuntime.ts:383-390`, `:437`, `:459`, `:504`), so passing
  `{ requireAuthentication: true }` has no effect and the gate the UI promises does not exist.
- Four Android facts this screen must be written around:
  1. The capability probe is `SecureStore.canUseBiometricAuthentication()`, surfaced as
     `createProtectedStorage().canUseBiometrics()`. It reports whether a _sufficiently secure_ method
     is enrolled, so it answers both "is there hardware" and "is it strong enough" in one call.
  2. **Every** protected operation prompts, writes included. Enabling fingerprint unlock therefore
     raises a system prompt as part of turning it on, and the enrolment flow must expect that rather
     than treat it as a failure.
  3. On an enrolment change the key is invalidated and `getItemAsync` **resolves to `null`** — it
     does not throw. Code that infers invalidation from a caught error never fires.
  4. Emulators do not enforce the gate. Only a real device proves it works.
- Settings shows only settings that work. No placeholder rows for future functionality, and no
  visible setting key for a row the screen does not render.

## Interfaces consumed

| Symbol                                                                                                                         | Module                                          |
| ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| `getRecordings(session, siteId?, page?)` → `MobileApiResult<CanonicalRecording[]>`                                             | `VeyvizApiPorts`                                |
| `listNotifications(session, query?)` → `MobileApiResult<MobileNotification[]>`, cursor in `result.meta.nextCursor`             | `VeyvizApiPorts`                                |
| `markNotificationsRead(session, ids)`, `markAllNotificationsRead(session)`                                                     | `VeyvizApiPorts`                                |
| `ExpoRecordingPlaybackRuntime`, `createExpoRecordingPlaybackRuntimeFromEnv(onSource, options?)`, `PrivateRecordingVideoSource` | `src/services/mobileRecordingPlaybackRuntime`   |
| `NativeRecordingVideoSurface({ source, onClose, onPlaybackError })`                                                            | `src/native/media`                              |
| `MobileApiError` — `{ code, message, requestId?, retryable, status?, details? }`                                               | `src/services/mobileApiClient`                  |
| `reportDeliveryPresentation(notification)` → `{ lifecycle, title, message }`                                                   | `src/services/mobileReportDeliveryPresentation` |
| `MobileNotification`                                                                                                           | `src/services/veyvizPorts`                      |
| `resolveCameraName(names, cameraId)`, `NameMaps` (R1). **Not** `resolveLocation`, see Task 1                                   | `redesign-v2/state/nameResolution`              |
| `useResource`, `NOTIFICATION_LIMIT`, `ResourceState` (R5)                                                                      | `redesign-v2/state`                             |
| `useServices()` (R6)                                                                                                           | `redesign-v2/state/ServicesContext`             |
| `BiometricSessionStore`, `resolveAvailability`, `shouldRequireUnlock`, `GRACE_PERIODS`                                         | `redesign-v2/auth`                              |
| `createProtectedStorage()` (R4)                                                                                                | `redesign-v2/auth/protectedStorage`             |

`MobileNotification` carries `{ id, type, tenantId?, title, message, source, resource:
{ resourceType, resourceId }, scope: { cameraId, siteId?, floorId?, zoneId? }, category, occurredAt?,
expiresAt?, severity, read, readAt? }` — confirmed at `veyvizPorts.ts:249-262` and
`veyvizPorts.contract.test.mjs:215-238`.

**Not consumed, deliberately.** `getPreferences` / `updatePreferences` exist, but
`CanonicalPreferences.notificationPrefs` is typed `Record<string, unknown>`
(`canonicalModels.ts:115-119`) — an untyped bag. A preferences screen built over it would be guessing
at the payload, which is the same reason recording export is omitted below. Settings therefore has no
"Notification preferences" row. Type the payload first, then add the screen.

## File Structure

```
apps/mobile/src/redesign-v2/
  more/
    recordingProjection.ts            pure: canonical recordings -> list model
    notificationProjection.ts         pure: notifications -> rows, incl. report lifecycle
    settingsModel.ts                  pure: unlock delay options, toggle guard rules
    components/
      RecordingCard.tsx  NotificationRow.tsx  SettingRow.tsx  index.ts
    MoreHubScreen.tsx
    RecordingsScreen.tsx
    RecordingPlayerScreen.tsx
    NotificationsScreen.tsx
    ReportsScreen.tsx
    SettingsScreen.tsx
    HelpScreen.tsx
    MoreNavigator.tsx
    useRecordings.ts
    useNotifications.ts
  auth/
    relock.ts                         persists the unlock delay; locks on foreground
```

`AccountSwitcherSheet.tsx` already lives in `more/` from the shell and home plan.

---

## ⚠ Tab registration — authoritative, overrides anything later in this file

Four incompatible tab-registration designs existed across the plan set. **This is the one that gets
built** (foundation revision R6 Step 2). Any instruction later in this document that says otherwise —
editing `RedesignV2App.tsx`, adding an entry to a `screens` map, or creating a `moreTab.ts`
re-export — is **void**.

R6 Step 2 creates five placeholder entry files. `AppTabs.tsx` statically imports all five and is
never edited again. To mount this tab, **replace the body of one file you alone own**:

```tsx
// apps/mobile/src/redesign-v2/navigation/tabs/MoreTab.tsx
export { default } from '../../more/MoreNavigator';
```

Requirements:

- `MoreNavigator` must be a **default export** and take **no props** — it reads `useServices()`.
- The file is `.tsx`, capitalised exactly `MoreTab.tsx`. On Windows a `moreTab.ts` resolves
  differently from `MoreTab.tsx` and is silently ignored by Metro: no error, no tab, green tests.
- Add `Modify: apps/mobile/src/redesign-v2/navigation/tabs/MoreTab.tsx` to that task's Files block.
- **Do not edit `AppTabs.tsx` or `RedesignV2App.tsx`.** They are written once, in R6, and are
  off-limits to every feature plan. Three plans previously edited `RedesignV2App.tsx` while asserting
  in the same paragraph that they did not — that is the exact five-way collision R6 exists to remove.

Why this matters more than it looks: navigator render tests mount navigators directly and never go
through `AppTabs`, so a tab that was never wired still passes every test in this plan. The failure is
silent — the app ships with a placeholder where this tab should be.

---

## Task 1: Recording projection

**Files:**

- Create: `apps/mobile/src/redesign-v2/more/recordingProjection.ts`
- Test: `apps/mobile/src/redesign-v2/more/recordingProjection.contract.test.mjs`

**Interfaces:**

- Consumes: `readBoolean`, `readNumber`, `readString` from `../state/records`; `resolveCameraName`
  and the `NameMaps` type from `../state/nameResolution` (R1). **Not** `resolveLocation`; see below.
- Produces:

```ts
export type RecordingAvailability = 'ready' | 'preparing' | 'expired' | 'unknown';

export type RecordingSummary = {
  id: string;
  cameraName: string | null;
  startedAt: string | null;
  durationLabel: string;
  availability: RecordingAvailability;
  availabilityLabel: string;
  playable: boolean;
};

export function projectRecordings(names: NameMaps, rows: unknown[]): RecordingSummary[];
export function formatDuration(seconds: number | null): string;
```

**The row shape is fixed and short.** `projectedRecordingSchema`
(`services/mobile-experience/src/contracts.ts:324-335`) is `.strict()` with exactly eight fields:
`id?`, `cameraId?`, `cameraName?`, `startedAt?`, `endedAt?`, `durationSeconds?`, `status?`,
`hasClip`. Because the schema is strict, a field it does not list cannot reach the device: there is
no `recordingId`, no `startTime`, no `createdAt`, no `duration`, and **no `siteId` and no `zoneId`**.
Two consequences this projection is built around:

- **There is no location.** `resolveLocation(names, row)` would return `''` for every real recording,
  so a `location` field would be permanently empty and the line would never render. The only naming
  information a recording carries is its camera, through `cameraName` or `resolveCameraName(names,
cameraId)`, and an unresolvable camera is `null` rather than an id. `RecordingSummary` therefore
  has no `location` field at all.
- **`hasClip` is the availability field that is always present.** `status` is optional. A row with
  `hasClip: true` and no `status` is playable, and labelling it "Availability unknown" makes a
  perfectly good recording unplayable. `status` is only consulted when there is no clip.

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/more/recordingProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/more/recordingProjection.ts');
const { buildNameMaps } = loadServiceModule('../redesign-v2/state/nameResolution.ts');

// Built from the list endpoints exactly as ServicesContext builds them (R1/R6).
// Only the camera map matters here: a recording row has no siteId and no zoneId.
const names = buildNameMaps({
  cameras: [{ id: 'camera-1', cameraId: 'camera-1', name: 'Main Gate' }],
  sites: [],
  zones: [],
});

test('a recording without an identifier is dropped', () => {
  assert.deepEqual(m.projectRecordings(names, [{ cameraName: 'Main Gate' }]), []);
});

test('duration is written for people, not in raw seconds', () => {
  assert.equal(m.formatDuration(45), '45 sec');
  assert.equal(m.formatDuration(90), '1 min 30 sec');
  assert.equal(m.formatDuration(3600), '1 hr');
  assert.equal(m.formatDuration(3725), '1 hr 2 min');
});

test('an unknown duration is a dash, never zero seconds', () => {
  assert.equal(m.formatDuration(null), '\u2014');
  assert.equal(m.formatDuration(Number.NaN), '\u2014');
});

test('a row that has a clip is playable, with or without a status', () => {
  // hasClip is the one availability field the strict schema always sends.
  const [row] = m.projectRecordings(names, [{ id: 'r1', hasClip: true }]);
  assert.equal(row.availability, 'ready');
  assert.equal(row.playable, true);
  assert.equal(row.availabilityLabel, 'Ready to watch');
});

test('a preparing recording is not offered for playback yet', () => {
  const [row] = m.projectRecordings(names, [{ id: 'r1', hasClip: false, status: 'preparing' }]);
  assert.equal(row.playable, false);
  assert.equal(row.availabilityLabel, 'Still being prepared');
});

test('an expired recording is not playable and says why', () => {
  const [row] = m.projectRecordings(names, [{ id: 'r1', hasClip: false, status: 'expired' }]);
  assert.equal(row.playable, false);
  assert.equal(row.availabilityLabel, 'No longer available');
});

test('no clip and no status is unknown, and is never assumed playable', () => {
  const [row] = m.projectRecordings(names, [{ id: 'r1', hasClip: false }]);
  assert.equal(row.availability, 'unknown');
  assert.equal(row.playable, false);
  assert.equal(row.availabilityLabel, 'Availability unknown');
});

test('the whole real payload is read, and nothing outside it', () => {
  // projectedRecordingSchema is .strict() (contracts.ts:324-335). These eight fields
  // are all a recording can carry: no recordingId, no startTime, no createdAt, no
  // duration, no siteId, no zoneId.
  const [row] = m.projectRecordings(names, [
    {
      id: 'recording-1',
      cameraId: 'camera-1',
      startedAt: '2026-07-26T11:00:00.000Z',
      endedAt: '2026-07-26T11:02:30.000Z',
      durationSeconds: 150,
      status: 'ready',
      hasClip: true,
    },
  ]);
  assert.equal(row.id, 'recording-1');
  assert.equal(row.cameraName, 'Main Gate');
  assert.equal(row.startedAt, '2026-07-26T11:00:00.000Z');
  assert.equal(row.durationLabel, '2 min 30 sec');
  assert.equal(row.availability, 'ready');
  assert.equal(row.playable, true);
  // There is no location on a recording, so there is no location field to render.
  assert.equal('location' in row, false);
});

test('a camera name on the row is used, and an unresolvable one never leaks its id', () => {
  const [named] = m.projectRecordings(names, [
    { id: 'r1', cameraId: 'camera-1', cameraName: 'North Dock', hasClip: true },
  ]);
  assert.equal(named.cameraName, 'North Dock');

  const [unresolved] = m.projectRecordings(names, [
    { id: 'r2', cameraId: 'cam-unknown', hasClip: true },
  ]);
  assert.equal(unresolved.cameraName, null);
  assert.equal(JSON.stringify(unresolved).includes('cam-unknown'), false);
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/more/recordingProjection.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/more/recordingProjection.ts
import { type NameMaps, resolveCameraName } from '../state/nameResolution';
import { readBoolean, readNumber, readString } from '../state/records';

export type RecordingAvailability = 'ready' | 'preparing' | 'expired' | 'unknown';

export type RecordingSummary = {
  id: string;
  cameraName: string | null;
  startedAt: string | null;
  durationLabel: string;
  availability: RecordingAvailability;
  availabilityLabel: string;
  playable: boolean;
};

const AVAILABILITY_LABELS: Record<RecordingAvailability, string> = {
  ready: 'Ready to watch',
  preparing: 'Still being prepared',
  expired: 'No longer available',
  unknown: 'Availability unknown',
};

export function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '\u2014';
  if (seconds < 60) return `${Math.round(seconds)} sec`;

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = Math.round(seconds % 60);

  if (hours > 0) return minutes > 0 ? `${hours} hr ${minutes} min` : `${hours} hr`;
  return rest > 0 ? `${minutes} min ${rest} sec` : `${minutes} min`;
}

// hasClip is the only availability field projectedRecordingSchema always sends, and
// it is authoritative: a row with a clip plays. status is optional, so it is the
// fallback, not the primary. Reading status first is what made a perfectly playable
// recording read as "Availability unknown".
function readAvailability(row: unknown): RecordingAvailability {
  if (readBoolean(row, 'hasClip') === true) return 'ready';
  const raw = readString(row, 'status')?.toLowerCase();
  if (raw === 'ready' || raw === 'available') return 'ready';
  if (raw === 'preparing' || raw === 'processing') return 'preparing';
  if (raw === 'expired') return 'expired';
  // No clip and no readable status. Assuming "ready" would offer playback for
  // something that may not play.
  return 'unknown';
}

export function projectRecordings(names: NameMaps, rows: unknown[]): RecordingSummary[] {
  const recordings: RecordingSummary[] = [];
  for (const row of rows) {
    // The schema is .strict(): the identifier is `id`. There is no `recordingId`.
    const id = readString(row, 'id');
    if (!id) continue;

    const availability = readAvailability(row);
    recordings.push({
      id,
      // A row may carry cameraName; when it does not, the name is resolved from
      // cameraId through the maps. An unresolvable camera is null, never its id.
      // A recording carries no siteId and no zoneId, so there is no location chain
      // to resolve and resolveLocation is deliberately not called here.
      cameraName:
        readString(row, 'cameraName') ?? resolveCameraName(names, readString(row, 'cameraId')),
      startedAt: readString(row, 'startedAt'),
      durationLabel: formatDuration(readNumber(row, 'durationSeconds')),
      availability,
      availabilityLabel: AVAILABILITY_LABELS[availability],
      // Only a confirmed-playable recording is offered for playback.
      playable: availability === 'ready',
    });
  }
  return recordings;
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/more/recordingProjection.contract.test.mjs`
  Expected: PASS — nine tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/more/
git commit -m "feat(mobile): project recordings with honest availability"
```

---

## Task 2: Notification and report projection

**Files:**

- Create: `apps/mobile/src/redesign-v2/more/notificationProjection.ts`
- Modify: `apps/mobile/src/redesign-v2/navigation/linking.ts`
- Modify: `apps/mobile/src/redesign-v2/navigation/routes.ts`
- Test: `apps/mobile/src/redesign-v2/more/notificationProjection.contract.test.mjs`
- Test: `apps/mobile/src/redesign-v2/navigation/linking.contract.test.mjs` (extend)

**Interfaces:**

- Consumes: `reportDeliveryPresentation` from `../../services/mobileReportDeliveryPresentation`;
  `resolveNotificationRoute` from `../navigation/linking`.
- Produces:

```ts
export type NotificationRowModel = {
  id: string;
  title: string;
  message: string;
  occurredAt: string | null;
  read: boolean;
  destination: NotificationDestination | null;
};

export type ReportRowModel = {
  id: string;
  title: string;
  message: string;
  lifecycle: 'accepted' | 'retrying' | 'failed';
  occurredAt: string | null;
};

export function projectNotifications(rows: MobileNotification[]): NotificationRowModel[];
export function projectReports(rows: MobileNotification[]): ReportRowModel[];
```

- Also produces, in `navigation/linking.ts` and `navigation/routes.ts`:

```ts
// routes.ts - the single source of truth for what is actually registered.
export const REGISTERED_ROUTES = {
  Alerts: ['AlertsList', 'AlertDetail'],
  Live: ['LiveGrid', 'CameraDetail'],
  Insights: ['InsightsHub', 'VehicleActivity', 'VehicleVisitDetail'],
  More: [
    'MoreHub',
    'Recordings',
    'RecordingPlayer',
    'Notifications',
    'Reports',
    'Settings',
    'Help',
  ],
} as const;

// linking.ts
export type NotificationDestination = {
  tab: keyof typeof REGISTERED_ROUTES;
  screen: string;
  params: Record<string, string>;
};

export function resolveNotificationRoute(target: {
  type: string;
  id?: string;
}): NotificationDestination | null;
```

**Why this changes.** The original table mapped `recording → 'RecordingDetail'`, a screen no navigator
registers — the registered route is `RecordingPlayer` (Task 8). The `as never` cast at the call site
silenced the type error that was correct, so tapping a recording notification silently did nothing.
`lnpr → VehicleVisitDetail` failed for a second reason: that screen lives in the **Insights** stack,
not in the More stack doing the navigating. Every destination therefore names its owning tab, and a
contract test asserts every destination is a route `REGISTERED_ROUTES` actually lists.

**A route name alone is not a destination; the params are load-bearing.** This plan depends on the
alerts plan declaring `AlertDetail: { alertId: string }` in `AlertsStackParamList`, with
`AlertDetailScreen` loading from `route.params.alertId`. `RecordingPlayer`, `CameraDetail` and
`VehicleVisitDetail` are the same: each loads from the single id in `params`. A destination that
names the right screen and carries no id lands the user on a blank screen, and a test that asserts
only the route name passes anyway. Every assertion below therefore checks the params payload too.

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/more/notificationProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/more/notificationProjection.ts');
const { resolveNotificationRoute } = loadServiceModule('../redesign-v2/navigation/linking.ts');
const { REGISTERED_ROUTES } = loadServiceModule('../redesign-v2/navigation/routes.ts');

// The full row shape the mock server returns - veyvizPorts.contract.test.mjs:215-238.
const alertNotification = {
  id: 'notification-opaque-1',
  type: 'alert',
  title: 'Security alert requires review',
  message: 'Open the alert to review current authorized details.',
  source: 'camera-1',
  resource: { resourceType: 'alert', resourceId: 'alert-1' },
  scope: { cameraId: 'camera-1', siteId: 'site-1', floorId: null, zoneId: null },
  category: 'alert',
  occurredAt: '2026-07-17T10:00:00.000Z',
  expiresAt: '2026-08-16T10:00:00.000Z',
  severity: 'high',
  read: false,
  readAt: null,
};

const reportNotification = {
  ...alertNotification,
  id: 'notification-opaque-2',
  type: 'report-delivery',
  title: 'Weekly report',
  message: 'Sent',
  resource: { resourceType: 'report-delivery', resourceId: 'report-1' },
  category: 'report-delivery',
  severity: 'info',
  read: true,
  occurredAt: '2026-07-17T09:00:00.000Z',
};

test('a notification resolves to the screen that shows the thing, with the id it needs', () => {
  const [row] = m.projectNotifications([alertNotification]);
  // AlertDetail is declared `AlertDetail: { alertId: string }` by the alerts plan and
  // loads from route.params.alertId. Without the param the tap opens a blank screen.
  assert.deepEqual(row.destination, {
    tab: 'Alerts',
    screen: 'AlertDetail',
    params: { alertId: 'alert-1' },
  });
});

test('a recording notification targets the route this app really registers', () => {
  // The old table said 'RecordingDetail', which nothing registers, so the tap did nothing.
  assert.deepEqual(resolveNotificationRoute({ type: 'recording', id: 'recording-1' }), {
    tab: 'More',
    screen: 'RecordingPlayer',
    params: { recordingId: 'recording-1' },
  });
});

test('a vehicle notification carries the tab that owns the screen', () => {
  // VehicleVisitDetail lives in the Insights stack, not in the stack doing the navigating.
  assert.deepEqual(resolveNotificationRoute({ type: 'lnpr', id: 'visit-1' }), {
    tab: 'Insights',
    screen: 'VehicleVisitDetail',
    params: { visitId: 'visit-1' },
  });
});

test('every destination is a registered route and carries the id that screen loads by', () => {
  // Asserting the route name alone passes even when the tap lands on a blank screen,
  // because every one of these screens reads a single id out of route.params.
  const paramNames = {
    alert: 'alertId',
    recording: 'recordingId',
    camera: 'cameraId',
    lnpr: 'visitId',
  };
  for (const [type, paramName] of Object.entries(paramNames)) {
    const destination = resolveNotificationRoute({ type, id: 'target-1' });
    assert.ok(destination, type);
    assert.ok(
      REGISTERED_ROUTES[destination.tab].includes(destination.screen),
      `${type} -> ${destination.tab}/${destination.screen}`,
    );
    assert.deepEqual(destination.params, { [paramName]: 'target-1' }, type);
  }
});

test('a notification with no routable target has no destination rather than a guess', () => {
  const [row] = m.projectNotifications([
    { ...alertNotification, resource: { resourceType: 'report-delivery', resourceId: 'x' } },
  ]);
  assert.equal(row.destination, null);
});

test('a notification with no target identifier lands nowhere', () => {
  assert.equal(resolveNotificationRoute({ type: 'alert' }), null);
  assert.equal(resolveNotificationRoute({ type: 'unknown', id: 'x' }), null);
});

test('read state is carried through', () => {
  const [unread] = m.projectNotifications([alertNotification]);
  const [read] = m.projectNotifications([{ ...alertNotification, read: true }]);
  assert.equal(unread.read, false);
  assert.equal(read.read, true);
});

test('reports are drawn only from report-delivery notifications', () => {
  const reports = m.projectReports([alertNotification, reportNotification]);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].id, 'notification-opaque-2');
});

test('an accepted report never claims it was delivered', () => {
  const [report] = m.projectReports([reportNotification]);
  assert.equal(report.lifecycle, 'accepted');
  assert.equal(/delivered/i.test(report.message), false);
});

test('a failed delivery is reported as failed', () => {
  const [report] = m.projectReports([{ ...reportNotification, severity: 'critical' }]);
  assert.equal(report.lifecycle, 'failed');
});

test('a delayed delivery is reported as retrying', () => {
  const [report] = m.projectReports([{ ...reportNotification, severity: 'warning' }]);
  assert.equal(report.lifecycle, 'retrying');
});

test('report wording is human, with no internal vocabulary', () => {
  for (const severity of ['info', 'warning', 'critical']) {
    const [report] = m.projectReports([{ ...reportNotification, severity }]);
    for (const banned of ['provider handoff', 'requester-scoped', 'upstream']) {
      assert.equal(report.message.toLowerCase().includes(banned), false, `${severity}/${banned}`);
    }
  }
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/more/notificationProjection.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

First correct the route table, so a destination names a route that exists and the tab that owns it.

```ts
// apps/mobile/src/redesign-v2/navigation/routes.ts  (add)

// The routes each tab stack really registers. The notification table is checked
// against this, so a destination can never name a screen nothing mounts.
export const REGISTERED_ROUTES = {
  Alerts: ['AlertsList', 'AlertDetail'],
  Live: ['LiveGrid', 'CameraDetail'],
  Insights: ['InsightsHub', 'VehicleActivity', 'VehicleVisitDetail'],
  More: [
    'MoreHub',
    'Recordings',
    'RecordingPlayer',
    'Notifications',
    'Reports',
    'Settings',
    'Help',
  ],
} as const;
```

```ts
// apps/mobile/src/redesign-v2/navigation/linking.ts  (replace the table)
import { REGISTERED_ROUTES } from './routes';

export type NotificationDestination = {
  tab: keyof typeof REGISTERED_ROUTES;
  screen: string;
  params: Record<string, string>;
};

// Each entry names the tab that owns the screen, because a notification tap
// almost always crosses tabs: a recording opens in More, a vehicle visit in
// Insights. 'RecordingDetail' was previously listed here and registered nowhere.
const NOTIFICATION_ROUTES: Record<
  string,
  { tab: keyof typeof REGISTERED_ROUTES; screen: string; paramName: string }
> = {
  alert: { tab: 'Alerts', screen: 'AlertDetail', paramName: 'alertId' },
  recording: { tab: 'More', screen: 'RecordingPlayer', paramName: 'recordingId' },
  camera: { tab: 'Live', screen: 'CameraDetail', paramName: 'cameraId' },
  lnpr: { tab: 'Insights', screen: 'VehicleVisitDetail', paramName: 'visitId' },
};

export function resolveNotificationRoute(target: {
  type: string;
  id?: string;
}): NotificationDestination | null {
  const route = NOTIFICATION_ROUTES[target.type];
  // Without a target identifier there is no honest destination, so route nowhere.
  if (!route || !target.id) return null;
  return { tab: route.tab, screen: route.screen, params: { [route.paramName]: target.id } };
}
```

Also update `buildLinkingConfig`'s `More` sub-config from `RecordingDetail: 'recordings/:recordingId'`
to `RecordingPlayer: 'recordings/:recordingId'`, so the deep-link path and the registered route agree.

```ts
// apps/mobile/src/redesign-v2/more/notificationProjection.ts
import { reportDeliveryPresentation } from '../../services/mobileReportDeliveryPresentation';
import type { MobileNotification } from '../../services/veyvizPorts';
import { type NotificationDestination, resolveNotificationRoute } from '../navigation/linking';

export type NotificationRowModel = {
  id: string;
  title: string;
  message: string;
  occurredAt: string | null;
  read: boolean;
  destination: NotificationDestination | null;
};

export type ReportLifecycle = 'accepted' | 'retrying' | 'failed';

export type ReportRowModel = {
  id: string;
  title: string;
  message: string;
  lifecycle: ReportLifecycle;
  occurredAt: string | null;
};

// The lifecycle logic is reused from the existing runtime; only the wording changes.
// "Accepted by the mail provider" is deliberately not "delivered".
const REPORT_COPY: Record<ReportLifecycle, { title: string; message: string }> = {
  accepted: {
    title: 'Report sent to your mail provider',
    message: 'Your mail provider accepted it. We cannot yet confirm it reached the inbox.',
  },
  retrying: {
    title: 'Report is delayed',
    message: 'Sending is taking longer than usual. We will keep trying.',
  },
  failed: {
    title: 'Report could not be sent',
    message: 'It is still in your report history, so you can try again later.',
  },
};

export function projectNotifications(rows: MobileNotification[]): NotificationRowModel[] {
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    message: row.message,
    occurredAt: row.occurredAt ?? null,
    read: row.read,
    destination: resolveNotificationRoute({
      type: row.resource?.resourceType ?? row.type,
      id: row.resource?.resourceId,
    }),
  }));
}

export function projectReports(rows: MobileNotification[]): ReportRowModel[] {
  const reports: ReportRowModel[] = [];
  for (const row of rows) {
    const presentation = reportDeliveryPresentation(row);
    // Returns undefined for anything that is not a report delivery.
    if (!presentation) continue;
    const copy = REPORT_COPY[presentation.lifecycle];
    reports.push({
      id: row.id,
      title: copy.title,
      message: copy.message,
      lifecycle: presentation.lifecycle,
      occurredAt: row.occurredAt ?? null,
    });
  }
  return reports;
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/more/notificationProjection.contract.test.mjs`
  Expected: PASS — 12 tests.

  Then re-run the foundation's own linking test, which the table change touches:
  Run: `cd apps/mobile && node --test src/redesign-v2/navigation/linking.contract.test.mjs`
  Expected: PASS — its `recording` assertion is updated to `{ tab: 'More', screen: 'RecordingPlayer' }`.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/more/ apps/mobile/src/redesign-v2/navigation/
git commit -m "feat(mobile): project notifications and route their taps at registered screens"
```

---

## Task 3: Settings model

Encodes the fingerprint rules so they are provable without a device.

**Files:**

- Create: `apps/mobile/src/redesign-v2/more/settingsModel.ts`
- Test: `apps/mobile/src/redesign-v2/more/settingsModel.contract.test.mjs`

**Interfaces:**

- Consumes: `GRACE_PERIODS` from `../auth/biometricState`.
- Produces:

```ts
export type UnlockDelayOption = { ms: number; label: string };

export const UNLOCK_DELAY_OPTIONS: readonly UnlockDelayOption[];
export const UNLOCK_DELAY_KEY = 'veyviz.mobile.v2.unlock-delay';

export function requiresReauthToChange(input: {
  currentlyEnabled: boolean;
  nextEnabled: boolean;
}): boolean;

export function visibleSettingKeys(input: { biometricAvailable: boolean }): string[];

/** Parses the persisted delay. Anything unrecognised falls back to `Immediately`. */
export function readUnlockDelayMs(raw: string | null): number;
```

`visibleSettingKeys` lists **only** rows `SettingsScreen` renders. `account`, `workspace` and
`appearance` were previously listed and had a test certifying they were listed, while the screen
rendered none of them — account and workspace live on the More hub, and there is no appearance
control anywhere in v2. They are removed rather than left as a passing test for an absent feature.
`notifications` is removed for the reason given under **Interfaces consumed**.

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/more/settingsModel.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/more/settingsModel.ts');

test('the unlock delays match the designed set', () => {
  assert.deepEqual(
    m.UNLOCK_DELAY_OPTIONS.map((option) => option.label),
    ['Immediately', 'After 1 minute', 'After 5 minutes', 'After 15 minutes'],
  );
  assert.deepEqual(
    m.UNLOCK_DELAY_OPTIONS.map((option) => option.ms),
    [0, 60000, 300000, 900000],
  );
});

test('turning fingerprint off requires proving who you are', () => {
  assert.equal(m.requiresReauthToChange({ currentlyEnabled: true, nextEnabled: false }), true);
});

test('turning fingerprint on does not require re-authentication', () => {
  assert.equal(m.requiresReauthToChange({ currentlyEnabled: false, nextEnabled: true }), false);
});

test('a no-op change requires nothing', () => {
  assert.equal(m.requiresReauthToChange({ currentlyEnabled: true, nextEnabled: true }), false);
  assert.equal(m.requiresReauthToChange({ currentlyEnabled: false, nextEnabled: false }), false);
});

test('fingerprint settings are absent when the device cannot do it', () => {
  const keys = m.visibleSettingKeys({ biometricAvailable: false });
  assert.equal(keys.includes('fingerprint'), false);
  assert.equal(keys.includes('unlockDelay'), false);
});

test('the listed keys are exactly the rows the screen renders', () => {
  // A key listed here that Settings does not render is a test certifying an absent
  // feature, which is what account/workspace/appearance/notifications used to be.
  assert.deepEqual(m.visibleSettingKeys({ biometricAvailable: false }), [
    'clearCache',
    'privacy',
    'support',
    'version',
    'signOut',
  ]);
  assert.deepEqual(m.visibleSettingKeys({ biometricAvailable: true }), [
    'fingerprint',
    'unlockDelay',
    'clearCache',
    'privacy',
    'support',
    'version',
    'signOut',
  ]);
});

test('a persisted unlock delay is read back, and anything else locks immediately', () => {
  assert.equal(m.readUnlockDelayMs('300000'), 300_000);
  assert.equal(m.readUnlockDelayMs(null), 0);
  assert.equal(m.readUnlockDelayMs('not-a-number'), 0);
  // A value that is not one of the offered options is not honoured.
  assert.equal(m.readUnlockDelayMs('86400000'), 0);
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/more/settingsModel.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/more/settingsModel.ts
import { GRACE_PERIODS } from '../auth/biometricState';

export type UnlockDelayOption = { ms: number; label: string };

export const UNLOCK_DELAY_OPTIONS: readonly UnlockDelayOption[] = [
  { ms: GRACE_PERIODS.immediately, label: 'Immediately' },
  { ms: GRACE_PERIODS.oneMinute, label: 'After 1 minute' },
  { ms: GRACE_PERIODS.fiveMinutes, label: 'After 5 minutes' },
  { ms: GRACE_PERIODS.fifteenMinutes, label: 'After 15 minutes' },
];

export const UNLOCK_DELAY_KEY = 'veyviz.mobile.v2.unlock-delay';

// The chosen delay survives a relaunch, otherwise the setting is decorative.
// An unrecognised stored value locks immediately rather than trusting it.
export function readUnlockDelayMs(raw: string | null): number {
  const ms = Number(raw);
  return UNLOCK_DELAY_OPTIONS.some((option) => option.ms === ms) ? ms : 0;
}

// Switching the protection off is the dangerous direction, so it is the one that
// demands proof of identity. Switching it on is not.
export function requiresReauthToChange(input: {
  currentlyEnabled: boolean;
  nextEnabled: boolean;
}): boolean {
  return input.currentlyEnabled && !input.nextEnabled;
}

// Only settings that genuinely work are listed, and every listed key has a row on
// the screen. There are no placeholder rows and no keys for absent features.
export function visibleSettingKeys(input: { biometricAvailable: boolean }): string[] {
  const keys: string[] = [];
  if (input.biometricAvailable) keys.push('fingerprint', 'unlockDelay');
  keys.push('clearCache', 'privacy', 'support', 'version', 'signOut');
  return keys;
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/more/settingsModel.contract.test.mjs`
  Expected: PASS — seven tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/more/
git commit -m "feat(mobile): model v2 settings visibility and fingerprint change rules"
```

---

## Task 4: More components

**Files:**

- Create: `apps/mobile/src/redesign-v2/more/components/RecordingCard.tsx`
- Create: `apps/mobile/src/redesign-v2/more/components/NotificationRow.tsx`
- Create: `apps/mobile/src/redesign-v2/more/components/SettingRow.tsx`
- Create: `apps/mobile/src/redesign-v2/more/components/index.ts`
- Test: `apps/mobile/tests/render/v2/more-components.render.test.tsx`

**Interfaces:**

- Produces:
  - `RecordingCard({ recording, onPress })` — disabled press when not playable.
  - `NotificationRow({ notification, onPress })`
  - `SettingRow({ label, value, onPress, accessory })` — a row that navigates (has `onPress` but
    no `value` and no `accessory`) renders a trailing chevron, so a destination does not look
    identical to a read-only value.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/more-components.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import {
  NotificationRow,
  RecordingCard,
  SettingRow,
} from '../../../src/redesign-v2/more/components';

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

// A recording carries no location: projectedRecordingSchema is .strict() and has no
// siteId and no zoneId. The camera name is the only place it can be shown (Task 1).
const recording = {
  id: 'r1',
  cameraName: 'Main Gate',
  startedAt: null,
  durationLabel: '2 min 30 sec',
  availability: 'ready' as const,
  availabilityLabel: 'Ready to watch',
  playable: true,
};

describe('v2 more components', () => {
  it('shows a recording with its camera, duration and availability', () => {
    const view = wrap(<RecordingCard recording={recording} onPress={jest.fn()} />);
    expect(view.getByText('Main Gate')).toBeTruthy();
    expect(view.getByText('2 min 30 sec')).toBeTruthy();
    expect(view.getByText('Ready to watch')).toBeTruthy();
  });

  it('opens a playable recording', () => {
    const onPress = jest.fn();
    const view = wrap(<RecordingCard recording={recording} onPress={onPress} />);
    fireEvent.press(view.getByRole('button'));
    expect(onPress).toHaveBeenCalledWith(recording);
  });

  it('does not open a recording that is not playable', () => {
    const onPress = jest.fn();
    const view = wrap(
      <RecordingCard
        recording={{
          ...recording,
          availability: 'expired',
          availabilityLabel: 'No longer available',
          playable: false,
        }}
        onPress={onPress}
      />,
    );
    fireEvent.press(view.getByRole('button'));
    expect(onPress).not.toHaveBeenCalled();
    expect(view.getByText('No longer available')).toBeTruthy();
  });

  it('marks an unread notification as unread for screen readers too', () => {
    const view = wrap(
      <NotificationRow
        notification={{
          id: 'n1',
          title: 'Perimeter breach',
          message: 'At Main Gate',
          occurredAt: null,
          read: false,
          destination: null,
        }}
        onPress={jest.fn()}
      />,
    );
    expect(view.getByLabelText('Unread. Perimeter breach. At Main Gate')).toBeTruthy();
  });

  it('shows a setting with its current value', () => {
    const view = wrap(
      <SettingRow label="Require unlock" value="After 5 minutes" onPress={jest.fn()} />,
    );
    expect(view.getByText('Require unlock')).toBeTruthy();
    expect(view.getByText('After 5 minutes')).toBeTruthy();
    // A row that shows a value is not a destination, so it gets no chevron.
    expect(view.queryByLabelText('Opens Require unlock')).toBeNull();
  });

  it('marks a row that navigates so it does not look like a read-only value', () => {
    const view = wrap(<SettingRow label="Recordings" onPress={jest.fn()} />);
    expect(view.getByLabelText('Opens Recordings')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/more-components.render.test.tsx`
  Expected: FAIL — modules do not exist.

- [ ] **Step 3: Write the components**

```tsx
// apps/mobile/src/redesign-v2/more/components/RecordingCard.tsx
import React from 'react';
import { Pressable, Text, View } from 'react-native';

import { FreshnessLabel, StatusPill, type StatusTone } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import type { RecordingAvailability, RecordingSummary } from '../recordingProjection';

const TONES: Record<RecordingAvailability, StatusTone> = {
  ready: 'healthy',
  preparing: 'warning',
  expired: 'neutral',
  unknown: 'neutral',
};

const ICONS: Record<RecordingAvailability, string> = {
  ready: 'play-circle-outline',
  preparing: 'hourglass-empty',
  expired: 'history-toggle-off',
  unknown: 'help-outline',
};

export function RecordingCard({
  recording,
  onPress,
}: {
  recording: RecordingSummary;
  onPress: (recording: RecordingSummary) => void;
}) {
  const theme = useTheme();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${recording.cameraName ?? 'Recording'}. ${recording.availabilityLabel}`}
      accessibilityState={{ disabled: !recording.playable }}
      // A recording that is not confirmed playable is never opened.
      onPress={() => {
        if (recording.playable) onPress(recording);
      }}
      style={({ pressed }) => ({
        gap: 2,
        padding: theme.spacing.md,
        minHeight: theme.touch.minimum,
        borderRadius: theme.radius.lg,
        borderWidth: 1,
        borderColor: theme.color.border,
        backgroundColor: theme.color.surface,
        opacity: recording.playable ? 1 : 0.6,
        transform: [{ scale: pressed && recording.playable ? 0.98 : 1 }],
      })}
    >
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.section,
          fontWeight: theme.fontWeight.bold,
        }}
      >
        {recording.cameraName ?? 'Recording'}
      </Text>
      {/* No location line: a recording row has no siteId and no zoneId to resolve. */}
      <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>
        {recording.durationLabel}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xxs }}>
        <StatusPill
          icon={ICONS[recording.availability]}
          label={recording.availabilityLabel}
          tone={TONES[recording.availability]}
        />
        <FreshnessLabel observedAt={recording.startedAt} />
      </View>
    </Pressable>
  );
}
```

```tsx
// apps/mobile/src/redesign-v2/more/components/NotificationRow.tsx
import React from 'react';
import { Pressable, Text, View } from 'react-native';

import { FreshnessLabel } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import type { NotificationRowModel } from '../notificationProjection';

export function NotificationRow({
  notification,
  onPress,
}: {
  notification: NotificationRowModel;
  onPress: (notification: NotificationRowModel) => void;
}) {
  const theme = useTheme();

  return (
    <Pressable
      accessibilityRole="button"
      // Unread state is spoken, not only shown as a dot.
      accessibilityLabel={`${notification.read ? 'Read' : 'Unread'}. ${notification.title}. ${notification.message}`}
      onPress={() => onPress(notification)}
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: theme.spacing.xs,
        paddingVertical: theme.spacing.sm,
        minHeight: theme.touch.minimum,
      }}
    >
      <View
        style={{
          width: 8,
          height: 8,
          marginTop: 6,
          borderRadius: theme.radius.pill,
          backgroundColor: notification.read ? 'transparent' : theme.color.primary,
        }}
      />
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.body,
            fontWeight: notification.read ? theme.fontWeight.regular : theme.fontWeight.semibold,
          }}
        >
          {notification.title}
        </Text>
        <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>
          {notification.message}
        </Text>
        <FreshnessLabel observedAt={notification.occurredAt} />
      </View>
    </Pressable>
  );
}
```

```tsx
// apps/mobile/src/redesign-v2/more/components/SettingRow.tsx
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { useTheme } from '../../design-system/theme';

export function SettingRow({
  label,
  value,
  onPress,
  accessory,
}: {
  label: string;
  value?: string;
  onPress?: () => void;
  accessory?: React.ReactNode;
}) {
  const theme = useTheme();
  // A row with a press handler and nothing on the right is a destination, not a
  // value. Without this it is pixel-identical to a read-only row.
  const navigates = Boolean(onPress) && !accessory && !value;
  const content = (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        minHeight: theme.touch.minimum,
        paddingVertical: theme.spacing.xs,
      }}
    >
      <Text style={{ color: theme.color.text, fontSize: theme.fontSize.body }}>{label}</Text>
      {accessory ??
        (value ? (
          <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>{value}</Text>
        ) : navigates ? (
          <MaterialIcons
            accessibilityLabel={`Opens ${label}`}
            color={theme.color.text3}
            name={'chevron-right' as never}
            size={22}
          />
        ) : null)}
    </View>
  );

  if (!onPress) return content;

  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}>
      {content}
    </Pressable>
  );
}
```

```ts
// apps/mobile/src/redesign-v2/more/components/index.ts
export { RecordingCard } from './RecordingCard';
export { NotificationRow } from './NotificationRow';
export { SettingRow } from './SettingRow';
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/more-components.render.test.tsx`
  Expected: PASS — six tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/more/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 recording, notification and setting components"
```

---

## Task 5: Recordings list and player

**Files:**

- Create: `apps/mobile/src/redesign-v2/more/RecordingsScreen.tsx`
- Create: `apps/mobile/src/redesign-v2/more/RecordingPlayerScreen.tsx`
- Test: `apps/mobile/tests/render/v2/recordings.render.test.tsx`

**Interfaces:**

- Consumes: `NativeRecordingVideoSurface` from `../../native/media`; the
  `PrivateRecordingVideoSource` type from `../../services/mobileRecordingPlaybackRuntime`.
- Produces:
  - `RecordingsScreen({ state, search, onChangeSearch, onOpenRecording, onRetry })`
  - `RecordingPlayerScreen({ recording, source, error, onClose, onPlaybackError, onRetry })`

**The source is not a local file and it is not a bare URI.** `NativeRecordingVideoSurface`'s real
signature is:

```tsx
export function NativeRecordingVideoSurface(props: {
  source: PrivateRecordingVideoSource; // { uri, headers, contentType, useCaching }
  onClose(): void;
  onPlaybackError(message: string): void;
}): JSX.Element;
```

`PrivateRecordingVideoSource` is
`{ uri: string; headers: { authorization: string; 'cache-control': 'no-store' };
contentType: 'progressive'; useCaching: false }` — a **remote HTTPS** proxy URL plus a bearer header.
Typing the prop as `{ uri: string }` drops the header and every playback returns 401. All three props
are required: omitting `onPlaybackError` throws "props.onPlaybackError is not a function" the moment
the player reports an error, which is exactly the path that most needs to work.

**The surface owns the whole screen.** Its root style is
`{ ...StyleSheet.absoluteFillObject, zIndex: 110 }` and it renders its own v1-styled header
("SECURE RECORDING" / "Protected playback" / a Close button) plus a security footnote. A v2 header
rendered behind it would be either a second header or invisible under the overlay. So the player
screen renders **either** its own v2 chrome (while authorising, or on failure) **or** the surface —
never both.

> **Known visual seam, flag it:** while a recording is playing the user sees v1 chrome inside a v2
> app, and that chrome says "Protected playback" rather than naming the camera. Resolving it means
> giving `NativeRecordingVideoSurface` a `title`/`headerless` prop, which touches a file v1 still
> ships. Deferred to the release-readiness plan; recorded here so it is a decision and not an
> accident. Step 5 of Task 9 verifies it on device.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/recordings.render.test.tsx
import React from 'react';
import { render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { RecordingsScreen } from '../../../src/redesign-v2/more/RecordingsScreen';
import { RecordingPlayerScreen } from '../../../src/redesign-v2/more/RecordingPlayerScreen';

const recording = {
  id: 'recording-1',
  cameraName: 'Main Gate',
  startedAt: null,
  durationLabel: '2 min',
  availability: 'ready' as const,
  availabilityLabel: 'Ready to watch',
  playable: true,
};

// Exactly what ExpoRecordingPlaybackRuntime emits through onSource
// (mobileRecordingPlaybackRuntime.ts:47-55). A remote HTTPS proxy URL with a
// bearer header - never a file:// path.
const source = {
  uri: 'https://api.veyviz.test/api/mobile/v1/recordings/recording-1/clip',
  headers: { authorization: 'Bearer secret-access-token', 'cache-control': 'no-store' as const },
  contentType: 'progressive' as const,
  useCaching: false as const,
};

// Every screen in this plan renders AppShell, which reads sites, the workspace and
// the account control out of ServicesContext (R6), and MoreHubScreen calls
// useServices() directly. Without this provider the render throws
// "useServices must be used within ServicesProvider". Only the members these screens
// read are stubbed; the cast keeps the rest of Services out of the test. The other
// render tests in this plan use this same object.
const stubServices = {
  sites: [],
  workspaces: [],
  activeWorkspaceId: null,
  accountLabel: 'operator@veyviz.test',
  onOpenAccount: jest.fn(),
  onSelectWorkspace: jest.fn(),
  onRequestReauth: jest.fn(),
  onSignOut: jest.fn(),
} as never;

const wrap = (node: React.ReactElement) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={stubServices}>
        <CapabilityProvider granted={['recordings']}>
          <ScopeProvider>{node}</ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

describe('v2 recordings', () => {
  it('lists recordings', () => {
    const view = wrap(
      <RecordingsScreen
        search=""
        state={{ status: 'ready', data: [recording], error: null, truncated: null }}
        onChangeSearch={jest.fn()}
        onOpenRecording={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Main Gate')).toBeTruthy();
  });

  it('says there are no recordings rather than showing a blank list', () => {
    const view = wrap(
      <RecordingsScreen
        search=""
        state={{ status: 'empty', data: [], error: null, truncated: null }}
        onChangeSearch={jest.fn()}
        onOpenRecording={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('No recordings here')).toBeTruthy();
  });

  it('says a capped list is capped rather than presenting itself as complete', () => {
    const view = wrap(
      <RecordingsScreen
        search=""
        state={{ status: 'partial', data: [recording], error: null, truncated: { shown: 50 } }}
        onChangeSearch={jest.fn()}
        onOpenRecording={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText(/more not loaded/i)).toBeTruthy();
  });

  it('reports a playback failure in human words with a retry', () => {
    const view = wrap(
      <RecordingPlayerScreen
        error="unavailable"
        onClose={jest.fn()}
        onPlaybackError={jest.fn()}
        onRetry={jest.fn()}
        recording={recording}
        source={undefined}
      />,
    );
    expect(view.getByText('This recording could not be played')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('names the recording while its private source is being authorised', () => {
    const view = wrap(
      <RecordingPlayerScreen
        error={null}
        onClose={jest.fn()}
        onPlaybackError={jest.fn()}
        onRetry={jest.fn()}
        recording={recording}
        source={undefined}
      />,
    );
    expect(view.getByText('Main Gate')).toBeTruthy();
  });

  it('hands the whole authenticated source to the surface, headers included', () => {
    const view = wrap(
      <RecordingPlayerScreen
        error={null}
        onClose={jest.fn()}
        onPlaybackError={jest.fn()}
        onRetry={jest.fn()}
        recording={recording}
        source={source}
      />,
    );
    // The surface is mounted; the v2 chrome is not, because the surface fills the screen.
    expect(view.getByLabelText('Secure recording player')).toBeTruthy();
  });

  it('never renders the playback URL or the bearer token as text', () => {
    const view = wrap(
      <RecordingPlayerScreen
        error={null}
        onClose={jest.fn()}
        onPlaybackError={jest.fn()}
        onRetry={jest.fn()}
        recording={recording}
        source={source}
      />,
    );
    // The runtime emits an https:// proxy URL, never a file:// path, so this is the
    // scheme worth asserting against.
    expect(view.queryByText(/https:\/\//)).toBeNull();
    expect(view.queryByText(/Bearer /)).toBeNull();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/recordings.render.test.tsx`
  Expected: FAIL — modules do not exist.

- [ ] **Step 3: Write `RecordingsScreen.tsx`**

```tsx
// apps/mobile/src/redesign-v2/more/RecordingsScreen.tsx
import React from 'react';
import { ScrollView, View } from 'react-native';

import { AppShell, ResourceBoundary, TextField } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import type { ResourceState } from '../state/resourceState';
import { RecordingCard } from './components';
import type { RecordingSummary } from './recordingProjection';

export function RecordingsScreen({
  state,
  search,
  onChangeSearch,
  onOpenRecording,
  onRetry,
  onBack,
}: {
  state: ResourceState<RecordingSummary[]>;
  search: string;
  onChangeSearch: (next: string) => void;
  onOpenRecording: (recording: RecordingSummary) => void;
  onRetry: () => void;
  /** Renders the back control in TopBar (R7). Omitted only for a root screen. */
  onBack?: () => void;
}) {
  const theme = useTheme();
  // sites, the account control and the workspace come from AppShell's own context (R6),
  // so no screen hard-codes sites={[]} any more.
  return (
    <AppShell title="Recordings" onBack={onBack}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.xs }}>
        <TextField label="Search recordings" onChangeText={onChangeSearch} value={search} />
        <ResourceBoundary
          state={state}
          emptyTitle="No recordings here"
          emptyBody="Recordings appear here once cameras have saved footage."
          onRetry={onRetry}
        >
          {(rows) => (
            <View style={{ gap: theme.spacing.xs }}>
              {rows.map((recording) => (
                <RecordingCard key={recording.id} onPress={onOpenRecording} recording={recording} />
              ))}
            </View>
          )}
        </ResourceBoundary>
      </ScrollView>
    </AppShell>
  );
}
```

- [ ] **Step 4: Write `RecordingPlayerScreen.tsx`**

```tsx
// apps/mobile/src/redesign-v2/more/RecordingPlayerScreen.tsx
import React from 'react';
import { Text, View } from 'react-native';

import { NativeRecordingVideoSurface } from '../../native/media';
import type { PrivateRecordingVideoSource } from '../../services/mobileRecordingPlaybackRuntime';
import { ErrorState, IconButton, LoadingSkeleton } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import type { RecordingSummary } from './recordingProjection';

export function RecordingPlayerScreen({
  recording,
  source,
  error,
  onClose,
  onPlaybackError,
  onRetry,
}: {
  recording: RecordingSummary;
  /**
   * The whole authenticated source object, not a URI. It arrives out of band from
   * ExpoRecordingPlaybackRuntime's onSource callback and carries the bearer header
   * the media proxy requires; passing only `uri` would 401.
   */
  source: PrivateRecordingVideoSource | undefined;
  error: string | null;
  onClose: () => void;
  /** Required by the surface. Without it the error path throws instead of reporting. */
  onPlaybackError: (message: string) => void;
  onRetry: () => void;
}) {
  const theme = useTheme();

  // The surface is absolutely positioned with zIndex 110 and draws its own header
  // and close control, so it replaces the v2 chrome rather than sitting inside it.
  if (source) {
    return (
      <NativeRecordingVideoSurface
        onClose={onClose}
        onPlaybackError={onPlaybackError}
        source={source}
      />
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.color.bg }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: theme.spacing.xs,
        }}
      >
        <Text
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.section,
            fontWeight: theme.fontWeight.bold,
          }}
        >
          {recording.cameraName ?? 'Recording'}
        </Text>
        <IconButton accessibilityLabel="Close recording" icon="close" onPress={onClose} />
      </View>

      {error ? (
        <ErrorState
          body="It may still be being prepared, or it may no longer be available."
          onRetry={onRetry}
          title="This recording could not be played"
        />
      ) : (
        // Authorising. The URI and the bearer token are never rendered as text.
        <LoadingSkeleton lines={2} />
      )}
    </View>
  );
}
```

`NativeRecordingVideoSurface` is verified at
`apps/mobile/src/native/media/NativeRecordingVideoSurface.tsx:10-14` — it takes exactly
`{ source: PrivateRecordingVideoSource; onClose(): void; onPlaybackError(message: string): void }`.
Pass all three. Do not adapt the prop spelling; these are the names.

- [ ] **Step 5: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/recordings.render.test.tsx`
  Expected: PASS — seven tests.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/redesign-v2/more/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 recordings list and player"
```

---

## Task 6: Notifications and Reports screens

**Files:**

- Create: `apps/mobile/src/redesign-v2/more/NotificationsScreen.tsx`
- Create: `apps/mobile/src/redesign-v2/more/ReportsScreen.tsx`
- Test: `apps/mobile/tests/render/v2/notifications-reports.render.test.tsx`

**Interfaces:**

- Produces:
  - `NotificationsScreen({ state, onOpenNotification, onMarkAllRead, onRetry, onLoadMore, canLoadMore, onBack })`
  - `ReportsScreen({ state, onRetry, onBack })` where `state` is
    `ResourceState<ReportRowModel[]>` **resolved independently of the notifications list**.

`listNotifications` is cursor-paginated: it returns `{ rows, nextCursor }` and `mapNotificationRows`
lifts the cursor onto `result.meta.nextCursor` (`veyvizPorts.ts:1082-1098`). The server clamps the
page with `boundedInteger(limit, 25, 1, 50)`, so a bigger `limit` is not a way to read more history:
**Show older notifications** steps the cursor and appends a page (Task 8 Step 4). A screen that
reads 25 rows, never reads `meta`, and presents them as the whole list is the capped-list defect the
spec forbids. `NotificationsScreen` therefore shows the truncation line from `state.truncated` and
offers **Show older notifications** while `canLoadMore` is true.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/notifications-reports.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { NotificationsScreen } from '../../../src/redesign-v2/more/NotificationsScreen';
import { ReportsScreen } from '../../../src/redesign-v2/more/ReportsScreen';

const notification = {
  id: 'notification-opaque-1',
  title: 'Security alert requires review',
  message: 'Open the alert to review current authorized details.',
  occurredAt: null,
  read: false,
  destination: { tab: 'Alerts' as const, screen: 'AlertDetail', params: { alertId: 'alert-1' } },
};

const report = {
  id: 'notification-opaque-2',
  title: 'Report sent to your mail provider',
  message: 'Your mail provider accepted it. We cannot yet confirm it reached the inbox.',
  lifecycle: 'accepted' as const,
  occurredAt: null,
};

// Same stub as tests/render/v2/recordings.render.test.tsx (Task 5): both screens
// render AppShell, which calls useServices().
const stubServices = {
  sites: [],
  workspaces: [],
  activeWorkspaceId: null,
  accountLabel: 'operator@veyviz.test',
  onOpenAccount: jest.fn(),
  onSelectWorkspace: jest.fn(),
  onRequestReauth: jest.fn(),
  onSignOut: jest.fn(),
} as never;

const wrap = (node: React.ReactElement) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={stubServices}>
        <CapabilityProvider granted={['notifications', 'reports']}>
          <ScopeProvider>{node}</ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

describe('v2 notifications and reports', () => {
  it('lists notifications and marks them all read', () => {
    const onMarkAllRead = jest.fn();
    const view = wrap(
      <NotificationsScreen
        canLoadMore={false}
        state={{ status: 'ready', data: [notification], error: null, truncated: null }}
        onLoadMore={jest.fn()}
        onMarkAllRead={onMarkAllRead}
        onOpenNotification={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Security alert requires review')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Mark all as read' }));
    expect(onMarkAllRead).toHaveBeenCalled();
  });

  it('admits the list is capped and offers the rest', () => {
    const onLoadMore = jest.fn();
    const view = wrap(
      <NotificationsScreen
        canLoadMore
        state={{ status: 'partial', data: [notification], error: null, truncated: { shown: 25 } }}
        onLoadMore={onLoadMore}
        onMarkAllRead={jest.fn()}
        onOpenNotification={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText(/more not loaded/i)).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Show older notifications' }));
    expect(onLoadMore).toHaveBeenCalled();
  });

  it('hides the load-more control once there is nothing older to load', () => {
    const view = wrap(
      <NotificationsScreen
        canLoadMore={false}
        state={{ status: 'ready', data: [notification], error: null, truncated: null }}
        onLoadMore={jest.fn()}
        onMarkAllRead={jest.fn()}
        onOpenNotification={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.queryByRole('button', { name: 'Show older notifications' })).toBeNull();
  });

  it('shows report history without claiming delivery', () => {
    const view = wrap(
      <ReportsScreen
        state={{ status: 'ready', data: [report], error: null, truncated: null }}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Report sent to your mail provider')).toBeTruthy();
    expect(view.queryByText(/delivered/i)).toBeNull();
  });

  it('offers no send action, because the API has none', () => {
    const view = wrap(
      <ReportsScreen
        state={{ status: 'ready', data: [report], error: null, truncated: null }}
        onRetry={jest.fn()}
      />,
    );
    expect(view.queryByRole('button', { name: /send/i })).toBeNull();
  });

  it('explains that reports are requested elsewhere', () => {
    const view = wrap(
      <ReportsScreen
        state={{ status: 'empty', data: [], error: null, truncated: null }}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('No reports yet')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/notifications-reports.render.test.tsx`
  Expected: FAIL — modules do not exist.

- [ ] **Step 3: Write both screens**

```tsx
// apps/mobile/src/redesign-v2/more/NotificationsScreen.tsx
import React from 'react';
import { ScrollView, View } from 'react-native';

import { AppShell, ResourceBoundary, SecondaryButton } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import type { ResourceState } from '../state/resourceState';
import { NotificationRow } from './components';
import type { NotificationRowModel } from './notificationProjection';

export function NotificationsScreen({
  state,
  onOpenNotification,
  onMarkAllRead,
  onRetry,
  onLoadMore,
  canLoadMore,
  onBack,
}: {
  state: ResourceState<NotificationRowModel[]>;
  onOpenNotification: (notification: NotificationRowModel) => void;
  onMarkAllRead: () => void;
  onRetry: () => void;
  onLoadMore: () => void;
  /** True while the server is still returning a cursor for an older page. */
  canLoadMore: boolean;
  onBack?: () => void;
}) {
  const theme = useTheme();
  return (
    <AppShell title="Notifications" onBack={onBack}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.xs }}>
        <SecondaryButton label="Mark all as read" onPress={onMarkAllRead} />
        {/* ResourceBoundary renders the "Showing N \u00B7 more not loaded" line from
            state.truncated, so a capped page never reads as the whole history. */}
        <ResourceBoundary
          state={state}
          emptyTitle="Nothing new"
          emptyBody="Notifications about your sites appear here."
          onRetry={onRetry}
        >
          {(rows) => (
            <View>
              {rows.map((notification) => (
                <NotificationRow
                  key={notification.id}
                  notification={notification}
                  onPress={onOpenNotification}
                />
              ))}
            </View>
          )}
        </ResourceBoundary>
        {canLoadMore ? (
          <SecondaryButton label="Show older notifications" onPress={onLoadMore} />
        ) : null}
      </ScrollView>
    </AppShell>
  );
}
```

```tsx
// apps/mobile/src/redesign-v2/more/ReportsScreen.tsx
import React from 'react';
import { ScrollView, Text, View } from 'react-native';

import {
  AppShell,
  FreshnessLabel,
  ResourceBoundary,
  StatusPill,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import type { ResourceState } from '../state/resourceState';
import type { ReportLifecycle, ReportRowModel } from './notificationProjection';

const TONES: Record<ReportLifecycle, 'healthy' | 'warning' | 'danger'> = {
  accepted: 'healthy',
  retrying: 'warning',
  failed: 'danger',
};

const ICONS: Record<ReportLifecycle, string> = {
  accepted: 'mark-email-read',
  retrying: 'schedule',
  failed: 'error-outline',
};

// Short status words for the pill. The card title already carries the full sentence,
// so repeating it here would say the same thing twice.
const PILL_LABELS: Record<ReportLifecycle, string> = {
  accepted: 'Accepted',
  retrying: 'Delayed',
  failed: 'Not sent',
};

// Read-only. There is no reports route on the mobile API, so there is no send action.
// `state` is resolved from the report rows themselves, never borrowed from the
// notifications list: a tenant with notifications but no reports must see
// "No reports yet", not a ready status over an empty array.
export function ReportsScreen({
  state,
  onRetry,
  onBack,
}: {
  state: ResourceState<ReportRowModel[]>;
  onRetry: () => void;
  onBack?: () => void;
}) {
  const theme = useTheme();
  return (
    <AppShell title="Reports" onBack={onBack}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.xs }}>
        <ResourceBoundary
          state={state}
          emptyTitle="No reports yet"
          emptyBody="Reports you request elsewhere show their progress here."
          onRetry={onRetry}
        >
          {(rows) => (
            <View style={{ gap: theme.spacing.xs }}>
              {rows.map((report) => (
                <View
                  key={report.id}
                  style={{
                    gap: 4,
                    padding: theme.spacing.md,
                    borderRadius: theme.radius.lg,
                    borderWidth: 1,
                    borderColor: theme.color.border,
                    backgroundColor: theme.color.surface,
                  }}
                >
                  <Text
                    style={{
                      color: theme.color.text,
                      fontSize: theme.fontSize.body,
                      fontWeight: theme.fontWeight.semibold,
                    }}
                  >
                    {report.title}
                  </Text>
                  <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>
                    {report.message}
                  </Text>
                  <StatusPill
                    icon={ICONS[report.lifecycle]}
                    label={PILL_LABELS[report.lifecycle]}
                    tone={TONES[report.lifecycle]}
                  />
                  <FreshnessLabel observedAt={report.occurredAt} />
                </View>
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

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/notifications-reports.render.test.tsx`
  Expected: PASS — six tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/more/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 notifications and read-only reports screens"
```

---

## Task 7: Settings screen

**Files:**

- Create: `apps/mobile/src/redesign-v2/more/SettingsScreen.tsx`
- Test: `apps/mobile/tests/render/v2/settings.render.test.tsx`

**Interfaces:**

- Consumes: `UNLOCK_DELAY_OPTIONS`, `requiresReauthToChange`, `visibleSettingKeys`, `SettingRow`.
- Produces:
  - `SettingsScreen({ biometricAvailable, biometricEnabled, biometricError, unlockDelayMs, appVersion, onToggleBiometric, onChangeUnlockDelay, onClearCache, onSignOut, onOpenPrivacy, onOpenSupport, onBack })`

Three prop changes from the original:

- **`biometricEnabled: boolean | null`.** The stored flag is read asynchronously, so starting at
  `false` makes the switch visibly flip on a beat after the screen paints — the app appearing to
  turn a security control on by itself. `null` means "not resolved yet": the switch is disabled and
  announces its state as busy until the real value arrives.
- **`biometricError: string | null`.** `biometric.enable()` can fail — on Android the keystore write
  itself prompts, and a cancelled or failed prompt rejects. The switch must not be left showing on
  after a failure, so enabled-ness is only ever rendered from the store's own answer and the failure
  is stated in words underneath.
- **`notificationsSupported` is gone**, with the "Notification preferences" row it gated. That row
  called `onOpenSupport`, so tapping it opened Help; and `getPreferences` / `updatePreferences` were
  listed as consumed and never called. See **Interfaces consumed** for why the row is removed rather
  than wired.

`sites` and `onOpenAccount` are gone too: `AppShell` reads both from `ServicesContext` (R6).

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/settings.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { SettingsScreen } from '../../../src/redesign-v2/more/SettingsScreen';

const props = {
  biometricAvailable: true,
  biometricEnabled: true as boolean | null,
  biometricError: null as string | null,
  unlockDelayMs: 300_000,
  appVersion: '0.1.0 (42)',
  onToggleBiometric: jest.fn(),
  onChangeUnlockDelay: jest.fn(),
  onClearCache: jest.fn(),
  onSignOut: jest.fn(),
  onOpenPrivacy: jest.fn(),
  onOpenSupport: jest.fn(),
  onBack: jest.fn(),
};

// Same stub as tests/render/v2/recordings.render.test.tsx (Task 5).
const stubServices = {
  sites: [],
  workspaces: [],
  activeWorkspaceId: null,
  accountLabel: 'operator@veyviz.test',
  onOpenAccount: jest.fn(),
  onSelectWorkspace: jest.fn(),
  onRequestReauth: jest.fn(),
  onSignOut: jest.fn(),
} as never;

const wrap = (node: React.ReactElement) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={stubServices}>
        <CapabilityProvider granted={['notifications']}>
          <ScopeProvider>{node}</ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

describe('SettingsScreen', () => {
  beforeEach(() => props.onToggleBiometric.mockClear());

  it('shows the fingerprint controls when the device supports them', () => {
    const view = wrap(<SettingsScreen {...props} />);
    expect(view.getByText('Fingerprint unlock')).toBeTruthy();
    expect(view.getByText('After 5 minutes')).toBeTruthy();
  });

  it('hides fingerprint controls entirely when the device cannot do it', () => {
    const view = wrap(<SettingsScreen {...props} biometricAvailable={false} />);
    expect(view.queryByText('Fingerprint unlock')).toBeNull();
    expect(view.queryByText('Require unlock')).toBeNull();
  });

  it('warns that turning fingerprint off needs confirmation', () => {
    const view = wrap(<SettingsScreen {...props} />);
    fireEvent(view.getByLabelText('Fingerprint unlock'), 'valueChange', false);
    expect(props.onToggleBiometric).toHaveBeenCalledWith(false, true);
  });

  it('turning fingerprint on does not demand confirmation', () => {
    const view = wrap(<SettingsScreen {...props} biometricEnabled={false} />);
    fireEvent(view.getByLabelText('Fingerprint unlock'), 'valueChange', true);
    expect(props.onToggleBiometric).toHaveBeenCalledWith(true, false);
  });

  it('shows the app version', () => {
    const view = wrap(<SettingsScreen {...props} />);
    expect(view.getByText('0.1.0 (42)')).toBeTruthy();
  });

  it('offers sign out', () => {
    const view = wrap(<SettingsScreen {...props} />);
    expect(view.getByRole('button', { name: 'Sign out' })).toBeTruthy();
  });

  it('does not flip the fingerprint switch on after the screen has painted', () => {
    // biometricEnabled is null until the stored flag has been read.
    const view = wrap(<SettingsScreen {...props} biometricEnabled={null} />);
    const toggle = view.getByLabelText('Fingerprint unlock');
    expect(toggle.props.value).toBe(false);
    expect(toggle.props.disabled).toBe(true);
    expect(toggle.props.accessibilityState).toMatchObject({ busy: true });
  });

  it('does not leave the switch showing on when enabling failed', () => {
    const view = wrap(
      <SettingsScreen
        {...props}
        biometricEnabled={false}
        biometricError="Fingerprint unlock could not be turned on. Nothing was changed."
      />,
    );
    expect(view.getByLabelText('Fingerprint unlock').props.value).toBe(false);
    expect(
      view.getByText('Fingerprint unlock could not be turned on. Nothing was changed.'),
    ).toBeTruthy();
  });

  it('renders no row for a setting that does not exist', () => {
    const view = wrap(<SettingsScreen {...props} />);
    // The preferences payload is untyped, so there is no preferences row at all -
    // and in particular no row that silently opens Help instead.
    expect(view.queryByText('Notification preferences')).toBeNull();
    expect(view.queryByText('Appearance')).toBeNull();
    expect(view.queryByText('Account')).toBeNull();
    expect(view.queryByText('Workspace')).toBeNull();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/settings.render.test.tsx`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```tsx
// apps/mobile/src/redesign-v2/more/SettingsScreen.tsx
import React from 'react';
import { ScrollView, Switch, Text, View } from 'react-native';

import { AppShell, SectionHeader, SecondaryButton } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { SettingRow } from './components';
import { requiresReauthToChange, UNLOCK_DELAY_OPTIONS, visibleSettingKeys } from './settingsModel';

export function SettingsScreen({
  biometricAvailable,
  biometricEnabled,
  biometricError,
  unlockDelayMs,
  appVersion,
  onToggleBiometric,
  onChangeUnlockDelay,
  onClearCache,
  onSignOut,
  onOpenPrivacy,
  onOpenSupport,
  onBack,
}: {
  biometricAvailable: boolean;
  /** `null` while the stored flag is still being read. */
  biometricEnabled: boolean | null;
  biometricError: string | null;
  unlockDelayMs: number;
  appVersion: string;
  /** `needsReauth` is true when the change removes protection. */
  onToggleBiometric: (next: boolean, needsReauth: boolean) => void;
  onChangeUnlockDelay: (ms: number) => void;
  onClearCache: () => void;
  onSignOut: () => void;
  onOpenPrivacy: () => void;
  onOpenSupport: () => void;
  onBack?: () => void;
}) {
  const theme = useTheme();
  const keys = visibleSettingKeys({ biometricAvailable });
  // Unresolved reads as off and is not operable, so the control never appears to
  // switch itself on a frame after the screen paints.
  const resolving = biometricEnabled === null;
  const enabled = biometricEnabled === true;
  const delayLabel =
    UNLOCK_DELAY_OPTIONS.find((option) => option.ms === unlockDelayMs)?.label ?? 'Immediately';

  function cycleDelay() {
    const index = UNLOCK_DELAY_OPTIONS.findIndex((option) => option.ms === unlockDelayMs);
    const next = UNLOCK_DELAY_OPTIONS[(index + 1) % UNLOCK_DELAY_OPTIONS.length];
    onChangeUnlockDelay(next.ms);
  }

  return (
    <AppShell title="Settings" onBack={onBack}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.xs }}>
        {keys.includes('fingerprint') ? (
          <>
            <SectionHeader title="Security" />
            <SettingRow
              accessory={
                <Switch
                  accessibilityLabel="Fingerprint unlock"
                  accessibilityState={{ busy: resolving, checked: enabled }}
                  disabled={resolving}
                  onValueChange={(next) =>
                    // Removing the protection is the direction that needs proof of identity.
                    onToggleBiometric(
                      next,
                      requiresReauthToChange({ currentlyEnabled: enabled, nextEnabled: next }),
                    )
                  }
                  value={enabled}
                />
              }
              label="Fingerprint unlock"
            />
            {/* An attempt that failed says so, rather than leaving a switch that
                looks on over a protection that is off. */}
            {biometricError ? (
              <Text style={{ color: theme.color.danger, fontSize: theme.fontSize.label }}>
                {biometricError}
              </Text>
            ) : null}
            {enabled ? (
              <SettingRow label="Require unlock" onPress={cycleDelay} value={delayLabel} />
            ) : null}
          </>
        ) : null}

        <SectionHeader title="This app" />
        <SettingRow label="Clear saved data on this device" onPress={onClearCache} />
        <SettingRow label="Privacy" onPress={onOpenPrivacy} />
        <SettingRow label="Help and support" onPress={onOpenSupport} />
        <SettingRow label="Version" value={appVersion} />

        <View style={{ height: theme.spacing.md }} />
        <SecondaryButton label="Sign out" onPress={onSignOut} />
      </ScrollView>
    </AppShell>
  );
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/settings.render.test.tsx`
  Expected: PASS — nine tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/more/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 settings with guarded fingerprint controls"
```

---

## Task 8: More hub, help, navigator and wiring

**Files:**

- Create: `apps/mobile/src/redesign-v2/more/MoreHubScreen.tsx`
- Create: `apps/mobile/src/redesign-v2/more/HelpScreen.tsx`
- Create: `apps/mobile/src/redesign-v2/more/useRecordings.ts`
- Create: `apps/mobile/src/redesign-v2/more/useNotifications.ts`
- Create: `apps/mobile/src/redesign-v2/more/MoreNavigator.tsx`
- Create: `apps/mobile/src/redesign-v2/auth/relock.ts`
- Modify: `apps/mobile/src/redesign-v2/navigation/tabs/MoreTab.tsx` (Step 7; the whole body)
- Modify: `apps/mobile/src/redesign-v2/auth/useAuthController.ts` (one call, Step 6)
- Modify: `apps/mobile/src/redesign-v2/state/resourceState.ts` (carry `requestId` on the error)
- Test: `apps/mobile/tests/render/v2/more-hub.render.test.tsx`
- Test: `apps/mobile/src/redesign-v2/auth/relock.contract.test.mjs`

**Neither `AppTabs.tsx` nor `RedesignV2App.tsx` is in that list, and neither may be added to it.**
R6 writes both once and they are off-limits to every feature plan. This plan mounts its tab by
replacing the body of `navigation/tabs/MoreTab.tsx`, the one file it alone owns. See the
**Tab registration** section at the top of this document, which governs.

**Interfaces:**

- Consumes: `useServices()` from `../state/ServicesContext` (R6); `createExpoRecordingPlaybackRuntimeFromEnv`
  and the `PrivateRecordingVideoSource` type from `../../services/mobileRecordingPlaybackRuntime`;
  `createProtectedStorage` from `../auth/protectedStorage` (R4); `shouldRequireUnlock` from
  `../auth/biometricState`; `CommonActions` from `@react-navigation/native`; `AsyncStorage` from
  `@react-native-async-storage/async-storage` (already a dependency).
  **Not** `resolveAvailability`: the capability question is answered by
  `createProtectedStorage().canUseBiometrics()`, which wraps
  `SecureStore.canUseBiometricAuthentication()` and additionally confirms the enrolled method is
  strong enough for keystore protection.
- Produces:
  - `MoreHubScreen({ onOpen })` — capabilities and the account control come from context.
  - `useRecordings({ api, session, names, siteId, search })`
  - `useNotifications({ api, session })` →
    `{ list, reports, canLoadMore, loadMore }` where `list` is
    `ResourceState<NotificationRowModel[]>` and `reports` is an **independently resolved**
    `ResourceState<ReportRowModel[]>`.
  - `MoreNavigator()` — takes no props at all, and is the module's **default export** (R6).

**`MoreNavigator` takes no props and is exported as default.** R6 moved every runtime, the session,
the API, `names`, `sites`, `sessions`, `access`, `onRequestReauth`, `onSignOut` and `onOpenAccount`
into `ServicesContext`, and gave each tab its own entry file so no feature plan edits `AppTabs.tsx`.
The navigator therefore calls `useServices()` for everything, including `sessions`, and no screen
hard-codes `sites={[]}` — `AppShell` reads sites from the same context. Every pushed screen receives
`onBack` so `TopBar` renders the back control (R7).

The default export is not stylistic: `MoreTab.tsx` is `export { default } from '../../more/MoreNavigator';`.
With only a named export that re-export is `undefined`, Metro raises nothing, the tab silently keeps
R6's placeholder, and every test in this plan still passes because navigator render tests mount
navigators directly. Ship `export default MoreNavigator;`.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/more-hub.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { MoreHubScreen } from '../../../src/redesign-v2/more/MoreHubScreen';

// Same stub as tests/render/v2/recordings.render.test.tsx (Task 5). MoreHubScreen
// calls useServices() for onOpenAccount, so without this the render throws.
const stubServices = {
  sites: [],
  workspaces: [],
  activeWorkspaceId: null,
  accountLabel: 'operator@veyviz.test',
  onOpenAccount: jest.fn(),
  onSelectWorkspace: jest.fn(),
  onRequestReauth: jest.fn(),
  onSignOut: jest.fn(),
} as never;

const wrap = (node: React.ReactElement, granted: string[]) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={stubServices}>
        <CapabilityProvider granted={granted}>
          <ScopeProvider>{node}</ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

describe('MoreHubScreen', () => {
  it('lists the destinations the workspace supports', () => {
    const view = wrap(<MoreHubScreen onOpen={jest.fn()} />, [
      'recordings',
      'notifications',
      'reports',
    ]);
    expect(view.getByRole('button', { name: 'Recordings' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Notifications' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Reports' })).toBeTruthy();
  });

  it('omits destinations the workspace does not have', () => {
    const view = wrap(<MoreHubScreen onOpen={jest.fn()} />, []);
    expect(view.queryByRole('button', { name: 'Recordings' })).toBeNull();
    expect(view.queryByRole('button', { name: 'Reports' })).toBeNull();
  });

  it('always offers settings and help', () => {
    const view = wrap(<MoreHubScreen onOpen={jest.fn()} />, []);
    expect(view.getByRole('button', { name: 'Settings' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Help and support' })).toBeTruthy();
  });

  it('opens a destination', () => {
    const onOpen = jest.fn();
    const view = wrap(<MoreHubScreen onOpen={onOpen} />, ['recordings']);
    fireEvent.press(view.getByRole('button', { name: 'Recordings' }));
    expect(onOpen).toHaveBeenCalledWith('Recordings');
  });

  it('does not file recordings, notifications or reports under a heading about places', () => {
    const view = wrap(<MoreHubScreen onOpen={jest.fn()} />, ['recordings']);
    expect(view.queryByText('Your places')).toBeNull();
    expect(view.getByText('Everything else')).toBeTruthy();
  });

  it('shows a destination as a destination, not as a read-only value', () => {
    const view = wrap(<MoreHubScreen onOpen={jest.fn()} />, ['recordings']);
    expect(view.getByLabelText('Opens Recordings')).toBeTruthy();
    expect(view.getByLabelText('Opens Settings')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/more-hub.render.test.tsx`
  Expected: FAIL — module does not exist. When it exists: PASS — six tests.

- [ ] **Step 3: Write `MoreHubScreen.tsx` and `HelpScreen.tsx`**

```tsx
// apps/mobile/src/redesign-v2/more/MoreHubScreen.tsx
import React from 'react';
import { ScrollView, View } from 'react-native';

import { AppShell, SectionHeader } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import { useServices } from '../state/ServicesContext';
import { SettingRow } from './components';

export function MoreHubScreen({ onOpen }: { onOpen: (screen: string) => void }) {
  const theme = useTheme();
  const recordings = useCapability('recordings');
  const notifications = useCapability('notifications');
  const reports = useCapability('reports');
  // sites and the account control come from ServicesContext through AppShell (R6).
  const { onOpenAccount } = useServices();

  return (
    <AppShell title="More">
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md }}>
        {/* Not "Your places": a recording, a notification and a report are none of
            them a place. Every row here is a destination and carries a chevron. */}
        <SectionHeader title="Everything else" />
        <View>
          {/* Each entry appears only when the workspace really has it. */}
          {recordings ? (
            <SettingRow label="Recordings" onPress={() => onOpen('Recordings')} />
          ) : null}
          {notifications ? (
            <SettingRow label="Notifications" onPress={() => onOpen('Notifications')} />
          ) : null}
          {reports ? <SettingRow label="Reports" onPress={() => onOpen('Reports')} /> : null}
        </View>

        <SectionHeader title="Your account" />
        <View>
          <SettingRow label="Account and workspace" onPress={onOpenAccount} />
          <SettingRow label="Settings" onPress={() => onOpen('Settings')} />
          <SettingRow label="Help and support" onPress={() => onOpen('Help')} />
        </View>
      </ScrollView>
    </AppShell>
  );
}
```

```tsx
// apps/mobile/src/redesign-v2/more/HelpScreen.tsx
import React from 'react';
import { Linking, ScrollView, Text } from 'react-native';

import { AppShell, PrimaryButton, SectionHeader } from '../design-system/components';
import { useTheme } from '../design-system/theme';

// Confirmed by the product owner, 2026-07-27.
const SUPPORT_EMAIL = 'support@veyviz.com';

export function HelpScreen({
  supportReference,
  onBack,
}: {
  /**
   * MobileApiError.requestId from the most recent failure, or null when nothing has
   * failed. This is the value an on-call engineer traces a request by. It is NOT a
   * session or principal identifier - those are never rendered.
   */
  supportReference: string | null;
  onBack?: () => void;
}) {
  const theme = useTheme();

  const body = supportReference ? `\n\n---\nRequest reference: ${supportReference}` : '';

  return (
    <AppShell title="Help and support" onBack={onBack}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.sm }}>
        <SectionHeader title="Getting help" />
        <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>
          If something does not look right, email the Veyviz support team and describe what you were
          doing. They usually reply within one working day.
        </Text>
        {/* The contact channel. Without one, "Help and support" is a page that helps
            with nothing. */}
        <PrimaryButton
          label="Email support"
          onPress={() =>
            void Linking.openURL(
              `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
                'Veyviz mobile support request',
              )}&body=${encodeURIComponent(body)}`,
            )
          }
        />
        <Text style={{ color: theme.color.text3, fontSize: theme.fontSize.label }}>
          {SUPPORT_EMAIL}
        </Text>

        {supportReference ? (
          <>
            <SectionHeader title="Reference for the last problem" />
            <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>
              Include this with your message. It lets support find the exact request that failed.
            </Text>
            {/* Selectable rather than a Copy button: no clipboard package is
                installed, and the Email support action already prefills the
                reference into the message body, which is where it needs to end up. */}
            <Text
              selectable
              style={{
                color: theme.color.text,
                fontSize: theme.fontSize.body,
                fontWeight: theme.fontWeight.semibold,
              }}
            >
              {supportReference}
            </Text>
          </>
        ) : null}
      </ScrollView>
    </AppShell>
  );
}
```

**Why the reference changed.** It was `session.sessionId.slice(0, 8)` — a session identifier rendered
as a label and copied to the clipboard, which the spec forbids twice and which the session-ID threat
model in the reviews flags directly. `MobileApiError.requestId` (`mobileApiClient.ts:1-8`, populated
by `readRequestId` at `:330-334`) is the value that actually traces a failure, and the app currently
throws it away. Carrying it through costs one optional field:

```ts
// apps/mobile/src/redesign-v2/state/resourceState.ts - widen the error shape
export type ResourceState<T> = {
  status: ResourceStatus;
  data: T | null;
  error: { code: string; message: string; retryable: boolean; requestId?: string } | null;
  truncated: { shown: number } | null;
};
```

and copying `requestId: error.requestId` where `resolveResourceState` builds that object. When
nothing has failed there is no reference and the section is absent — an empty reference box would
be a control that does nothing.

- [ ] **Step 4: Write the hooks**

```ts
// apps/mobile/src/redesign-v2/more/useRecordings.ts
import { useCallback } from 'react';

import type { AuthSession, VeyvizApiPorts } from '../../services/veyvizPorts';
import type { NameMaps } from '../state/nameResolution';
import { PAGE_LIMIT, useResource } from '../state/useResource';
import { projectRecordings, type RecordingSummary } from './recordingProjection';

export function useRecordings(input: {
  api: VeyvizApiPorts;
  session: AuthSession;
  names: NameMaps;
  siteId: string | undefined;
  search: string;
}) {
  const { api, session, names, siteId, search } = input;
  const needle = search.trim().toLowerCase();

  const loader = useCallback(async () => {
    const result = await api.getRecordings(session, siteId, 1);
    if (!result.ok) return { ok: false as const, error: result.error };
    const rows = projectRecordings(names, result.data);
    // The camera name is the only text a recording carries: the row has no siteId
    // and no zoneId, so there is no location to match against (Task 1).
    const matched = needle
      ? rows.filter((row) => (row.cameraName ?? '').toLowerCase().includes(needle))
      : rows;
    return {
      ok: true as const,
      data: matched,
      // The server caps the page at DEFAULT_PAGE_LIMIT = 50. Report the page cap and
      // only the page cap, so a full page never presents itself as the complete
      // history (R5). A failed fetch is reported through the error path, not here.
      truncation: { shown: result.data.length, capped: result.data.length >= PAGE_LIMIT },
    };
  }, [api, session, names, siteId, needle]);

  // useResource keys on the loader identity (R5), so no separate deps array.
  return useResource<RecordingSummary[]>(loader, { isEmpty: (rows) => rows.length === 0 });
}
```

`search` reaches this hook already debounced by 300 ms (R5 Step 3), so typing does not fire a
request per keystroke.

```ts
// apps/mobile/src/redesign-v2/more/useNotifications.ts
import { useCallback, useMemo, useRef, useState } from 'react';

import type { AuthSession, MobileNotification, VeyvizApiPorts } from '../../services/veyvizPorts';
import type { ResourceState } from '../state/resourceState';
import { NOTIFICATION_LIMIT, useResource } from '../state/useResource';
import {
  projectNotifications,
  projectReports,
  type NotificationRowModel,
  type ReportRowModel,
} from './notificationProjection';

export function useNotifications(input: { api: VeyvizApiPorts; session: AuthSession }) {
  const { api, session } = input;
  // The cursor to fetch next, not the one just used. null means "the first page".
  const [cursor, setCursor] = useState<string | null>(null);
  const [rows, setRows] = useState<MobileNotification[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  // Accumulates pages. It is a ref, not state, because the loader must read it
  // without listing it as a dependency, which would refetch on every append.
  const loaded = useRef<MobileNotification[]>([]);

  const loader = useCallback(async () => {
    // The limit stays at the server default on every page. Raising it does nothing:
    // boundedInteger(limit, 25, 1, 50) clamps, so asking for 50 to "load the rest"
    // returns one page and then reports no more, having loaded nothing new.
    const result = await api.listNotifications(session, {
      limit: NOTIFICATION_LIMIT,
      ...(cursor ? { cursor } : {}),
    });
    if (!result.ok) return { ok: false as const, error: result.error };
    // A cursor fetch appends; a first-page fetch replaces, so a reload does not
    // double the list.
    const fetched = cursor ? [...loaded.current, ...result.data] : result.data;
    loaded.current = fetched;
    // The cursor lives on meta, not in data: mapNotificationRows lifts it there
    // (veyvizPorts.ts:1082-1098). Never reading it is how a 25-row page passes
    // itself off as the whole history.
    setNextCursor(
      typeof result.meta?.nextCursor === 'string' ? (result.meta.nextCursor as string) : null,
    );
    setRows(fetched);
    return {
      ok: true as const,
      data: projectNotifications(fetched),
      // Truncation reports the page cap and nothing else. A failed source is
      // reported through the partial/error status, never folded in here.
      truncation: { shown: fetched.length, capped: fetched.length >= NOTIFICATION_LIMIT },
    };
  }, [api, session, cursor]);

  const list = useResource<NotificationRowModel[]>(loader, {
    isEmpty: (notifications) => notifications.length === 0,
  });

  // Reports are a view over the same fetch - there is no reports route - but their
  // state is resolved from the report rows themselves. Spreading the notifications
  // state over a reports array gives a tenant with notifications and no reports a
  // 'ready' status over an empty list, so "No reports yet" would never render.
  const reports = useMemo<ResourceState<ReportRowModel[]>>(() => {
    if (list.data === null) {
      return { status: list.status, data: null, error: list.error, truncated: null };
    }
    const projected = projectReports(rows);
    if (projected.length === 0) {
      return { status: 'empty', data: projected, error: null, truncated: null };
    }
    return {
      status: list.status === 'partial' ? 'partial' : 'ready',
      data: projected,
      error: null,
      truncated: list.truncated,
    };
  }, [list, rows]);

  return {
    list,
    reports,
    // "Show older" is a cursor step, not a bigger page. Changing `cursor` changes the
    // loader identity, so useResource refetches and the next page is appended.
    canLoadMore: Boolean(nextCursor),
    loadMore: () => setCursor(nextCursor),
  };
}
```

**Why the cursor and not a bigger limit.** The endpoint clamps with
`boundedInteger(limit, 25, 1, 50)`, so `setLimit(50)` on a default page of 25 returns at most one
further page and, on a tenant whose page is already full, returns the same 25 rows: `canLoadMore`
would go false and the control would vanish having loaded nothing. `listNotifications` does accept
`query.cursor` (`veyvizPorts.ts:789-797`) and lifts `nextCursor` onto `result.meta`, so cursor
paging is available and is what this hook uses. The control disappears when the server stops
returning a cursor, which is the only honest end of the list.

- [ ] **Step 5: Write `MoreNavigator.tsx`**

```tsx
// apps/mobile/src/redesign-v2/more/MoreNavigator.tsx
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CommonActions } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import {
  createExpoRecordingPlaybackRuntimeFromEnv,
  type PrivateRecordingVideoSource,
} from '../../services/mobileRecordingPlaybackRuntime';
import { loadUnlockDelayMs, saveUnlockDelayMs } from '../auth/relock';
import { createProtectedStorage } from '../auth/protectedStorage';
import { useScope } from '../state/ScopeContext';
import { useServices } from '../state/ServicesContext';
import { HelpScreen } from './HelpScreen';
import { MoreHubScreen } from './MoreHubScreen';
import { NotificationsScreen } from './NotificationsScreen';
import { RecordingPlayerScreen } from './RecordingPlayerScreen';
import { RecordingsScreen } from './RecordingsScreen';
import { ReportsScreen } from './ReportsScreen';
import { SettingsScreen } from './SettingsScreen';
import { useNotifications } from './useNotifications';
import { useRecordings } from './useRecordings';
import type { RecordingSummary } from './recordingProjection';

export type MoreStackParamList = {
  MoreHub: undefined;
  Recordings: undefined;
  RecordingPlayer: { recordingId: string } | undefined;
  Notifications: undefined;
  Reports: undefined;
  Settings: undefined;
  Help: undefined;
};

const Stack = createNativeStackNavigator<MoreStackParamList>();

const APP_VERSION = process.env.EXPO_PUBLIC_MOBILE_APP_VERSION ?? '0.0.0';

// Takes no props: every dependency, `sessions` included, comes from ServicesContext
// (R6). Exported as default at the bottom of this file, because MoreTab.tsx
// re-exports the default and a named-only export makes that re-export undefined.
export function MoreNavigator() {
  const { api, session, sessions, names, biometric, onRequestReauth, onSignOut } = useServices();
  const { scope } = useScope();
  const siteId = scope.kind === 'site' ? scope.siteId : undefined;

  const [search, setSearch] = useState('');
  const [recording, setRecording] = useState<RecordingSummary | null>(null);
  const [source, setSource] = useState<PrivateRecordingVideoSource | undefined>(undefined);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [biometricEnabled, setBiometricEnabled] = useState<boolean | null>(null);
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricError, setBiometricError] = useState<string | null>(null);
  const [unlockDelayMs, setUnlockDelayMs] = useState(0);

  // The runtime returns { recordingId, status } from startPlayback and delivers the
  // playable source OUT OF BAND through this callback. Constructing it any other way
  // means the source never arrives.
  const playbackRuntime = useRef(createExpoRecordingPlaybackRuntimeFromEnv(setSource)).current;

  const recordings = useRecordings({ api, session, names, siteId, search });
  const {
    list: notifications,
    reports,
    canLoadMore,
    loadMore,
  } = useNotifications({ api, session });

  // The only reference ever shown to a user. Never a session or principal id.
  const supportReference = recordings.error?.requestId ?? notifications.error?.requestId ?? null;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      // isEnabled() reads the plain enabled flag and canUseBiometrics() is a
      // capability probe, so neither fires a keystore prompt (R4). Only read()
      // prompts, and it is never called here.
      const [enabled, usable, delayMs] = await Promise.all([
        biometric.isEnabled(),
        createProtectedStorage().canUseBiometrics(),
        loadUnlockDelayMs(),
      ]);
      if (cancelled) return;
      setBiometricEnabled(enabled);
      setBiometricAvailable(usable);
      setUnlockDelayMs(delayMs);
    })();
    return () => {
      cancelled = true;
    };
  }, [biometric]);

  // The runtime holds a bearer token in memory until it is cleared, so drop it when
  // the tab goes away.
  useEffect(() => () => playbackRuntime.clear(), [playbackRuntime]);

  const openRecording = useCallback(
    async (selected: RecordingSummary) => {
      setRecording(selected);
      // Pushes undefined through onSource, so the previous clip cannot flash behind
      // the next one while the new source is being built.
      playbackRuntime.clear();
      setPlaybackError(null);
      const result = await playbackRuntime.startPlayback({
        session,
        recordingId: selected.id,
      });
      // There is no uri on this result - it is { recordingId, status: 'ready' }.
      // The source has already been delivered to setSource by the time it resolves.
      if (!result.ok) setPlaybackError(result.error.code);
    },
    [playbackRuntime, session],
  );

  const toggleBiometric = useCallback(
    async (next: boolean, needsReauth: boolean) => {
      setBiometricError(null);
      // Removing the protection must be proved first. Enabling it need not be.
      if (needsReauth && !(await onRequestReauth())) return;
      // Busy while the keystore prompt is up. On Android EVERY protected operation
      // prompts, writes included, so turning fingerprint unlock ON also prompts.
      setBiometricEnabled(null);
      try {
        if (next) await biometric.enable(session);
        else await biometric.disable();
      } catch {
        setBiometricError(
          next
            ? 'Fingerprint unlock could not be turned on. Nothing was changed.'
            : 'Fingerprint unlock could not be turned off. Nothing was changed.',
        );
      }
      // Always re-read from the store rather than trusting `next`. A cancelled or
      // failed keystore write must not leave the switch showing a protection that
      // is not there.
      setBiometricEnabled(await biometric.isEnabled());
    },
    [biometric, session, onRequestReauth],
  );

  const changeUnlockDelay = useCallback((ms: number) => {
    setUnlockDelayMs(ms);
    // Without this the choice dies with the process and the relock gate reads 0.
    void saveUnlockDelayMs(ms);
  }, []);

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="MoreHub">
        {({ navigation }) => (
          <MoreHubScreen onOpen={(screen) => navigation.navigate(screen as 'Recordings')} />
        )}
      </Stack.Screen>

      <Stack.Screen name="Recordings">
        {({ navigation }) => (
          <RecordingsScreen
            onBack={() => navigation.goBack()}
            onChangeSearch={setSearch}
            onOpenRecording={(selected) => {
              void openRecording(selected);
              navigation.navigate('RecordingPlayer', { recordingId: selected.id });
            }}
            onRetry={recordings.reload}
            search={search}
            state={recordings}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="RecordingPlayer">
        {({ navigation, route }) => {
          // A deep link or a notification tap arrives with only an id, so resolve it
          // against the loaded list rather than rendering nothing.
          const requested = route.params?.recordingId;
          const selected =
            recording?.id === requested
              ? recording
              : (recordings.data?.find((row) => row.id === requested) ?? recording);
          if (!selected) {
            navigation.navigate('Recordings');
            return null;
          }
          return (
            <RecordingPlayerScreen
              error={playbackError}
              onClose={() => {
                playbackRuntime.clear();
                navigation.goBack();
              }}
              onPlaybackError={setPlaybackError}
              onRetry={() => void openRecording(selected)}
              recording={selected}
              source={source}
            />
          );
        }}
      </Stack.Screen>

      <Stack.Screen name="Notifications">
        {({ navigation }) => (
          <NotificationsScreen
            canLoadMore={canLoadMore}
            onBack={() => navigation.goBack()}
            onLoadMore={loadMore}
            onMarkAllRead={() => {
              void api.markAllNotificationsRead(session).then(() => notifications.reload());
            }}
            onOpenNotification={(row) => {
              // A notification with no routable target goes nowhere rather than guessing.
              if (!row.destination) return;
              const { tab, screen, params } = row.destination;
              if (tab === 'More' && screen === 'RecordingPlayer') {
                navigation.navigate('RecordingPlayer', { recordingId: params.recordingId });
                return;
              }
              // The target lives in another tab's stack. navigate(screen) from here
              // resolves nothing, which is why the old `as never` casts silently
              // no-opped; the navigation has to go up to the tab navigator.
              navigation
                .getParent()
                ?.dispatch(CommonActions.navigate({ name: tab, params: { screen, params } }));
            }}
            onRetry={notifications.reload}
            state={notifications}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="Reports">
        {({ navigation }) => (
          <ReportsScreen
            onBack={() => navigation.goBack()}
            onRetry={notifications.reload}
            // Resolved from the report rows, not borrowed from the notifications list.
            state={reports}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="Settings">
        {({ navigation }) => (
          <SettingsScreen
            appVersion={APP_VERSION}
            biometricAvailable={biometricAvailable}
            biometricEnabled={biometricEnabled}
            biometricError={biometricError}
            onBack={() => navigation.goBack()}
            onChangeUnlockDelay={changeUnlockDelay}
            // clearCachedMetadata lives on NativeMobileSessionRuntime, not on the API
            // ports (NativeApp.tsx:2622). It drops cached workspace metadata and
            // leaves the session alone, which is what this row promises.
            onClearCache={() => void sessions.clearCachedMetadata()}
            onOpenPrivacy={() => undefined}
            onOpenSupport={() => navigation.navigate('Help')}
            onSignOut={onSignOut}
            onToggleBiometric={(next, needsReauth) => void toggleBiometric(next, needsReauth)}
            unlockDelayMs={unlockDelayMs}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="Help">
        {({ navigation }) => (
          <HelpScreen
            onBack={() => navigation.goBack()}
            // MobileApiError.requestId from the last failure, or nothing at all.
            // Never session.sessionId: that is an identifier, and rendering or
            // copying it is exactly what the session-ID threat model forbids.
            supportReference={supportReference}
          />
        )}
      </Stack.Screen>
    </Stack.Navigator>
  );
}

// Required by navigation/tabs/MoreTab.tsx, which is `export { default } from ...`.
export default MoreNavigator;
```

`startPlayback` returns `MobileApiResult<{ recordingId: string; status: 'ready' }>`
(`mobileRecordingPlaybackRuntime.ts:32-57`). **It has no `uri`.** Reading `result.data.uri` does not
compile, and typing the runtime's return as `PrivateRecordingVideoSource` is simply wrong. The
source reaches the screen only through the `onSource` callback given to the constructor.

`onRequestReauth` comes from `ServicesContext` and is wired to the auth controller's `unlock`, so
the confirmation uses the same biometric prompt as the lock screen. It must resolve `false` on
cancellation, so a cancelled confirmation leaves the protection switched on.

`onOpenPrivacy` is still inert — the static policy screens land in the release-readiness plan.
Until it is wired, do not mount Settings for customers. Everything else on the screen now does
something: `onOpenSupport` pushes Help in this same stack, and `onClearCache` calls
`sessions.clearCachedMetadata()`, which drops cached metadata without touching the session.

- [ ] **Step 6: Persist the unlock delay and make the relock gate real**

  `shouldRequireUnlock` exists (foundation Task 12), is fully tested, and is called by nothing. A
  delay the user picks that never relocks the app is a security control that only looks like one, so
  this step gives it a caller and a durable home. The delay is not a secret, so it lives in
  AsyncStorage (already a dependency) — putting it behind `createProtectedStorage` would fire a
  keystore prompt every time the app resumes.

```ts
// apps/mobile/src/redesign-v2/auth/relock.ts
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { shouldRequireUnlock } from './biometricState';
import { readUnlockDelayMs, UNLOCK_DELAY_KEY } from '../more/settingsModel';

export async function loadUnlockDelayMs(): Promise<number> {
  return readUnlockDelayMs(await AsyncStorage.getItem(UNLOCK_DELAY_KEY));
}

export async function saveUnlockDelayMs(ms: number): Promise<void> {
  await AsyncStorage.setItem(UNLOCK_DELAY_KEY, String(ms));
}

/**
 * Locks the app when it comes back to the foreground after longer than the chosen
 * delay. Lives in the auth controller, not in a tab, because a gate that only runs
 * while one tab happens to be mounted is not a gate.
 */
export function useRelockOnForeground(input: { enabled: boolean; onLock: () => void }) {
  const backgroundedAt = useRef<number | null>(null);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') {
        backgroundedAt.current = Date.now();
        return;
      }
      void (async () => {
        const gracePeriodMs = await loadUnlockDelayMs();
        if (
          shouldRequireUnlock({
            enabled: input.enabled,
            backgroundedAt: backgroundedAt.current,
            now: Date.now(),
            gracePeriodMs,
          })
        ) {
          input.onLock();
        }
        backgroundedAt.current = null;
      })();
    });
    return () => subscription.remove();
  }, [input.enabled, input.onLock]);
}
```

In `useAuthController`, call it once with the biometric enabled flag it already holds and its own
transition back to the `Unlock` route:

```ts
useRelockOnForeground({
  enabled: biometricEnabled,
  onLock: () => setPhase({ phase: 'prompting' }),
});
```

Add a contract test for the storage round-trip and for the gate, driving `shouldRequireUnlock`
through `loadUnlockDelayMs` rather than a literal:
`apps/mobile/src/redesign-v2/auth/relock.contract.test.mjs`. Expected: PASS — three tests
(a stored delay round-trips; an unrecognised stored value locks immediately; a return inside the
grace period does not lock).

- [ ] **Step 7: Register the More tab**

  Replace the whole body of the one file this plan owns. There is no `screens` map, no entry to add
  anywhere else, and **`RedesignV2App.tsx` and `AppTabs.tsx` are not opened**:

```tsx
// apps/mobile/src/redesign-v2/navigation/tabs/MoreTab.tsx
export { default } from '../../more/MoreNavigator';
```

Three things this depends on, all of which fail silently if they are wrong:

- `MoreNavigator` is a **default export** (`export default MoreNavigator;`, Step 5). A named export
  alone makes this re-export `undefined`, the tab keeps R6's placeholder, and every test here is
  still green.
- `MoreNavigator` takes **no props**. `AppTabs` statically imports this file and renders it bare.
- The file is `.tsx` and capitalised exactly `MoreTab.tsx`. On Windows a `moreTab.ts` resolves
  differently and Metro ignores it without an error.

Confirm it by hand: run the app and open the More tab. Navigator render tests mount `MoreNavigator`
directly and never go through `AppTabs`, so nothing in the suite catches an unwired tab.

- [ ] **Step 8: Run the full suite and verify it passes**

  Run: `cd apps/mobile && pnpm run test:all`
  Expected: PASS, including every pre-existing v1 test.

  Then prove the wiring type-checks, which is what the old `result.data.uri` and the `as never`
  navigation casts defeated:

  Run: `cd apps/mobile && pnpm exec tsc --noEmit`
  Expected: PASS — no errors.

- [ ] **Step 9: Commit**

```bash
git add apps/mobile/src/redesign-v2/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): wire the v2 more tab"
```

---

## Task 9: Device verification of the More tab

- [ ] **Step 1: Verify recordings**

```bash
cd apps/mobile
EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2 pnpm run android
```

Confirm recordings list with human durations; every card is headed by a camera **name**, or by
"Recording" when the camera cannot be named, and never by an identifier; there is no location line,
because a recording carries no site or zone. Confirm a recording that is preparing or expired
cannot be opened and says why, and that a recording the API reports as having a clip **is**
openable even when it carries no `status`. Confirm a ready recording actually plays, which proves
the bearer header survived to the player, and that no URL, token or storage path appears on screen.
A 401 here means the source object was flattened to a bare `uri` somewhere.

- [ ] **Step 2: Verify the playback chrome seam**

  While a recording plays, note that the header reads "SECURE RECORDING / Protected playback" in v1
  styling with its own Close button, and that no v2 header is visible behind it. Confirm exactly one
  header is on screen and that Close returns to the list and stops playback. Record the seam in the
  README so the release-readiness plan can resolve it deliberately.

- [ ] **Step 3: Verify notifications and reports**

  Confirm unread notifications are visually and audibly distinct, and Mark all as read works. Tap a
  **recording** notification and confirm it opens the player rather than doing nothing; tap an
  **alert** notification and confirm the alert detail screen loads that alert rather than opening
  blank, which proves the `alertId` param travelled; tap a **vehicle** notification and confirm it
  crosses into the Insights tab. With more than 25 notifications, confirm the list says it is showing
  a subset, that **Show older notifications** appends an older page rather than re-showing the same
  rows, and that the control disappears once the server stops returning a cursor.

  On Reports, confirm the wording never claims delivery and there is no send action. Then, on a
  tenant that has notifications but **no** report-delivery notifications, confirm Reports says
  "No reports yet" rather than showing a blank ready list.

- [ ] **Step 4: Verify the fingerprint controls**

  On entering Settings, confirm the fingerprint switch does **not** visibly flip on a moment after
  the screen appears — it is inert until the stored flag has been read.

  Turn fingerprint unlock **off** and confirm the app demands biometric or password confirmation
  before it does so. Turn it back **on** and confirm no re-authentication is demanded — but do expect
  the **system keystore prompt**, because on Android every protected operation prompts, writes
  included. Cancel that prompt and confirm the switch settles back to off with a message, never
  showing on over a protection that is not there.

  Change `Require unlock`, force-quit and relaunch, and confirm the choice survived. Then background
  the app for longer than the chosen delay and confirm it demands unlock on return; background it for
  less and confirm it does not.

  On a device with no enrolled fingerprint, confirm both rows are absent rather than disabled.

- [ ] **Step 5: Verify help and sign out**

  On Help, confirm **Email support** opens the mail client addressed to the support box. Force a
  failure (aeroplane mode, then open Recordings), return to Help, and confirm the reference shown is
  the request id from that failure — and that no session or account identifier appears anywhere on
  the screen.

  Sign out and confirm the app returns to account discovery and that relaunching does not restore
  the session.

- [ ] **Step 6: Verify accessibility**

  At font scale 2.0 with TalkBack on, confirm no text overlaps or clips on any More screen, every
  switch announces its state (including "busy" while the fingerprint flag is resolving), navigation
  rows announce that they open something, and hardware Back walks the stack back correctly.

- [ ] **Step 7: Record results and commit**

  Append a `More` section to `apps/mobile/src/redesign-v2/README.md`.

```bash
git add apps/mobile/src/redesign-v2/README.md
git commit -m "docs(mobile): record v2 more tab device verification"
```

---

## Follow-on plan

- Responsive, accessibility and release readiness: the 360 / 393 / 800 sweep, font scale 2.0,
  TalkBack, screenshots, and the v1 cutover decision.
