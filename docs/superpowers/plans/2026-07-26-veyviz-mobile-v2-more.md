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

## Status — corrected 2026-07-27

**Tasks 1 through 8 are built and on disk.** `apps/mobile/src/redesign-v2/more/` contains
`recordingProjection.ts`, `notificationProjection.ts`, `settingsModel.ts`, `supportReference.ts`,
`useRecordings.ts`, `useNotifications.ts`, `components/{RecordingCard,NotificationRow,SettingRow}`,
and all seven screens plus `MoreNavigator.tsx`. `navigation/tabs/MoreTab.tsx` re-exports it, so the
tab is mounted. Contract tests exist for all three projections; `tests/render/v2/more-components.render.test.tsx`
and `appearance.render.test.tsx` cover the components and the theme control. **Task 9 (device
verification) is the only original task still open**, and its Step 3 was corrected below.

**Re-verified 2026-07-28 against the working tree, and most of the 2026-07-27 gap list has since
been closed in code.** Do not re-execute it either. `MoreHubScreen.tsx` is now the design's shape —
profile card, one card of rows, full-width Sign out, version line — and it **mounts**
`WorkspaceSwitcherSheet` itself (`MoreHubScreen.tsx:6`, `:185`). `SettingsScreen.tsx` has dropped
Sign out (`:177-179`), gained the always-visible unlock-delay chip row (`:125-174`), the
`Password stays your backup` subtitle (`:118`) and the version line (`:187`).
`notificationProjection.ts` now resolves a `where` line and a severity tone, and
`NotificationRow.tsx` renders the severity-coloured hollow-when-read dot and an unread row
background. `recordingProjection.recordingAvailability` renders the Ready/Preparing/Expired pill.
Each gap section below is marked with what is left. **Tasks 7 and 8 are superseded on one point:
their code samples put Sign out in Settings (`:2224`, `:2367`). The design puts it on the hub only.
Do not restore it.**

Read those tasks as a record of decisions already taken. Do not re-execute them. What remains is in
the four new sections at the end of this document:

- **Design conformance gaps — More group.** What the built screens still do not match in the
  prototype markup. This is the real remaining work.
- **Backend wiring.** Endpoint, permission, fields and projection for every screen here.
- **Missing contracts.** What the design shows that no endpoint sends.
- **Web application impact.** What each proposed contract change could break at `app.veyviz.com`.

**One structural correction runs through this document.** Notification destinations used to name an
`Insights` tab. There is no Insights tab. The design's bottom navigation is Home, Live, Alerts,
**Plates**, More (`docs/design/mobile-v2/Veyviz Mobile v2.dc.html` line 1315), and Insights is a
top-bar button opening an app-wide overlay. `VehicleVisitDetail` is registered by the **Plates**
stack. The repo is already correct (`navigation/routes.ts:65-78`, `navigation/linking.ts:15-23`); the passages
below were not, and now are.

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
expiresAt?, severity, read, readAt? }` — confirmed at `veyvizPorts.ts:249-269` and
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

**Corrected 2026-07-27.** There is no `AccountSwitcherSheet.tsx` and there never was. The sheet the
design calls for is `redesign-v2/auth/WorkspaceSwitcherSheet.tsx` — it exists, it renders the
design's own strings ("Switch tenant", "Each business is a separate tenant with its own login.",
"Add another account"), and `tests/render/v2/workspace-switcher-sheet.render.test.tsx`
covers it. It **also** renders a "Sign out" button (`WorkspaceSwitcherSheet.tsx:174`, `:190`) that
the design's sheet does **not** have: prototype 495-513 ends at "+ Add another account", and Sign out
is a More-hub element (475). That extra button is part of open decision 2, not a design string.

**Re-verified 2026-07-28 — the sheet is mounted.** `MoreHubScreen.tsx:6` imports it and `:185`
renders it, with the hub owning `switcherOpen` state and the profile card opening it (`:75`).
`services.onOpenAccount` (`RedesignV2App.tsx:209`) still calls `controller.switchAccount()`, and
that is now correct: it is what the sheet's "+ Add another account" button does, not what the
profile row does. The earlier "mounted nowhere / wire it in Task 10" text was written before that
landed and is void.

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
(`services/mobile-experience/src/contracts.ts:322-333`) is `.strict()` with exactly eight fields:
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
  // projectedRecordingSchema is .strict() (contracts.ts:322-333). These eight fields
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
  Plates: ['PlatesList', 'VehicleVisitDetail'],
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
`lnpr → VehicleVisitDetail` failed for a second reason: that screen lives in another tab's stack,
not in the More stack doing the navigating. Every destination therefore names its owning tab, and a
contract test asserts every destination is a route `REGISTERED_ROUTES` actually lists.

**Corrected 2026-07-27.** That owning tab is **Plates**, not Insights. The design's bottom
navigation is Home, Live, Alerts, Plates, More — defined once at
`docs/design/mobile-v2/Veyviz Mobile v2.dc.html` line 1315. There is no Insights tab and there
never was; Insights is a top-bar button that opens an app-wide overlay
(`redesign-v2/insights/InsightsOverlay.tsx`). `VehicleVisitDetail` is mounted by
`redesign-v2/insights/PlatesNavigator.tsx`, which `navigation/tabs/PlatesTab.tsx` mounts as the
fourth tab. Both files below are **already written this way in the repo**
(`navigation/routes.ts:63-75`, `navigation/linking.ts:12-25`); the code blocks in this task are
kept as a record of the reasoning, not as work to do. Verified line ranges:
`navigation/routes.ts:65-78` (`REGISTERED_ROUTES`) and `navigation/linking.ts:15-23`
(`NOTIFICATION_ROUTES`).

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
  // VehicleVisitDetail lives in the Plates stack, not in the stack doing the navigating.
  assert.deepEqual(resolveNotificationRoute({ type: 'lnpr', id: 'visit-1' }), {
    tab: 'Plates',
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
// Superseded 2026-07-27 — see "Backend wiring > NotificationsScreen". The design DOES
// route report-delivery (prototype 1356, 1364: dest:'reports'). When that lands, this
// case must move to an unroutable type the design really has no destination for, and a
// new case must assert report-delivery resolves to { tab: 'More', screen: 'Reports' }.
// Do not leave this test asserting the old behaviour while the screen does the new one.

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
  Plates: ['PlatesList', 'VehicleVisitDetail'],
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
// Plates. 'RecordingDetail' was previously listed here and registered nowhere.
const NOTIFICATION_ROUTES: Record<
  string,
  { tab: keyof typeof REGISTERED_ROUTES; screen: string; paramName: string }
> = {
  alert: { tab: 'Alerts', screen: 'AlertDetail', paramName: 'alertId' },
  recording: { tab: 'More', screen: 'RecordingPlayer', paramName: 'recordingId' },
  camera: { tab: 'Live', screen: 'CameraDetail', paramName: 'cameraId' },
  lnpr: { tab: 'Plates', screen: 'VehicleVisitDetail', paramName: 'visitId' },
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

> **Corrected 2026-07-27 — "there is no appearance control anywhere in v2" is now false.**
> The design has one: `Veyviz Mobile v2.dc.html` line 961 is an `Appearance` section whose Theme row
> shows `{{ themeLabel }} mode`, backed by `toggleTheme` at line 1375 reading
> `s.theme==='dark' ? 'Light' : 'Dark'` — the row names the theme you would switch **to**. That is
> built: `design-system/theme.ts` owns the scheme, defaults to `light` (the prototype's own brand
> `defaultTheme`), exposes `useThemeControl()`, and `more/SettingsScreen.tsx:105-113` renders the
> Appearance section. `useColorScheme()` is gone. See `docs/design/mobile-v2/CONFORMANCE-GAPS.md`
> items 4 and 5.
>
> **The shipped `settingsModel.ts` also has a different shape from the one specified here.** What
> exists (`more/settingsModel.ts`): `UnlockDelayOption = keyof typeof GRACE_PERIODS` (a string union,
> not `{ ms, label }`), `UNLOCK_DELAY_OPTIONS` as a string array, `unlockDelayLabel`, `unlockDelayMs`,
> `biometricToggleRequiresConfirmation(nextEnabled)`, plus `THEME_KEY`, `themeToggleLabel`,
> `nextTheme` and `isThemeScheme`. There is no `requiresReauthToChange`, no `visibleSettingKeys` and
> no `readUnlockDelayMs`. The Step 1 test below is a record of the intended behaviour, not the test
> that runs — `more/settingsModel.contract.test.mjs` is written against the shipped names.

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
  crosses into the **Plates** tab (not Insights — Insights is an overlay, not a tab). With more than
  25 notifications, confirm the list says it is showing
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

## Design conformance gaps — More group

Added 2026-07-27, read out of the prototype markup rather than the extracted copy list. Every line
number below is `docs/design/mobile-v2/Veyviz Mobile v2.dc.html`, and every one of them was
re-checked against the markup on 2026-07-28 and holds.

**Re-checked against the code on 2026-07-28 as well, and the picture changed.** D1 is mostly closed,
D2 and D4 are closed, D6 is down to one card. What is actually left in this group:

1. **D3** — Recordings has no filter control, no `Today / 7 days / 30 days` chips and no poster
   thumbnail, and its location line cannot be rendered at all (M4).
2. **D5** — Reports has no scope line and no status pill (M8), and no `Send a report` (M9).
3. **D6** — the whole General card (985-991) is missing.
4. **D1 remainder** — the Watchlist row (open decision 1), the unread badge (M3), and `2.0.0` in the
   version string.
5. **The `report-delivery` notification still routes nowhere** — see the Destination note under
   NotificationsScreen. `NOTIFICATION_ROUTES` (`navigation/linking.ts:19-23`) has four entries and
   none of them is `report-delivery`.

### D1 — the More hub is the wrong shape (prototype 457-478) — **mostly closed 2026-07-28**

**Status.** The hub has since been rebuilt to the design's shape. `MoreHubScreen.tsx` now renders
the profile card with an `Avatar` and a `Switch ›` affordance (`:72-121`), one bordered card of rows
(`:123-148`), a full-width `dangerSoft`/`danger` Sign out (`:150-173`) and the centred version line
(`:175-183`), and it mounts the switcher sheet (`:185-193`). Row order is now Recordings / Reports /
Notifications / Settings / Help (`:53-65`) — the design's order minus Watchlist. **Three things are
still open**, and only these: the **Watchlist** row (open decision 1), the **unread badge** on
Notifications (M3), and the version string itself — `settingsModel.APP_BUILD_LABEL` is
`'Veyviz Mobile v2 · preview'` where the design reads `Veyviz Mobile v2 · 2.0.0 (preview)` (476).
Read the table below as the record of what was wrong, not as work to do.

| The design draws                                                                                                                                                                                                       | The build renders                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| A profile card at the top (460-464): avatar tile with initials, the **person's name** in bold, `Mehta Group · Owner` beneath (both on 462), and `Switch ›` in the primary colour (463). Tapping it opens the switcher. | `MoreHubScreen.tsx:28-36` — an "Account" section header, `services.accountLabel` as plain text, and a conditional "Switch workspace" row. |
| One card, **six rows in this order** (`moreItems`, 1294-1301): Recordings, Reports, Notifications _(unread badge)_, Watchlist, Settings, Help & support. Each row is icon tile, label, badge, chevron.                 | Three sections ("Account", "Evidence", "App"), order Recordings / Notifications / Reports / Settings / Help. No Watchlist row. No badge.  |
| A full-width **Sign out** button in `--dangerSoft` on `--danger` (475).                                                                                                                                                | Sign out lives inside Settings instead.                                                                                                   |
| A centred version line, `Veyviz Mobile v2 · 2.0.0 (preview)` (476).                                                                                                                                                    | Nowhere in the app.                                                                                                                       |

**`accountLabel` can still be a raw email address, but it no longer reaches the screen.**
`RedesignV2App.tsx:208` now sets it to `loaded.displayName || controller.account?.email || ''`, and
`MoreHubScreen.tsx:19-48` refuses any label containing `@`, falling back to the active workspace's
`displayLabel` and then to `'Your account'`. So the login identifier is fenced off at the screen
rather than at the source. It stays a live defect only while the gateway sends no `displayName`
(M1) — every phone on the current backend shows a **business** name where the design shows a
**person's** name, and the design's `Mehta Group · Owner` second line is dropped entirely because
the role word has no field (M2). DESIGN_SYSTEM.md's human/owner-first language rule is satisfied;
the design's content is not yet.

**What each row is for** — an element whose purpose cannot be stated is a finding, not a thing to
build:

- _Recordings_ — "show me what the camera saw at the time I care about." Answers: is there footage,
  and can I play it now.
- _Reports_ — "did the summary I asked for actually go out." Answers a delivery question, not an
  analysis one.
- _Notifications_ — "what has the system told me since I last looked." The badge is the reason to
  open it; without an unread count the row answers nothing the list does not.
- _Settings_ — "how does this phone let me in, and how does it look."
- _Help & support_ — "something is broken and I need to tell someone which failure it was." The
  request reference is the only load-bearing content.
- _Watchlist_ — **purpose unstated in the design.** `onMoreTap` (1425) maps Recordings, Reports,
  Notifications, Settings and Help & support and falls through to `setState({tab:'insights'})` for
  anything else — a tab that does not exist. The Insights overlay labels "People watchlist
  analytics" **Planned** and says it "Needs a dedicated Watchlist mobile contract before it can be
  wired — matches currently surface inside Alerts" (675-676). **Open decision, see below.** Do not
  ship a row that leads nowhere.

**One difference nobody has recorded: the design has no Help screen.** `onMoreTap` (1425) maps
`'Help & support'` to the **Settings** overlay, and Settings' own General card carries a
`Help & support` row (990). The build has a whole `HelpScreen` behind the row instead. Keep it —
the request reference is real content the design never worked out where to put — but record it as a
decision rather than letting it read as conformance.

### D2 — the switcher sheet is built and mounted nowhere (prototype 495-513) — **closed 2026-07-28**

`auth/WorkspaceSwitcherSheet.tsx` renders the design's own strings, is covered by
`tests/render/v2/workspace-switcher-sheet.render.test.tsx`, **and is now mounted**:
`MoreHubScreen.tsx:6` imports it, `:185-193` renders it, `:33` and `:75` own the open state, and the
profile card is what opens it — exactly the design's `openSwitcher` on 460.
`services.onOpenAccount` (`RedesignV2App.tsx:209`) still calls `controller.switchAccount()` and is
now wired to the sheet's "+ Add another account", which is the right destination for it.
The design's per-account role line (`Owner · 5 businesses`, markup 507, data 1305) has no field
behind it and the component correctly omits it (M10). **Still open:** the sheet renders a Sign out
button the design's sheet does not have (`WorkspaceSwitcherSheet.tsx:174`, `:190`) — open decision 2.

### D3 — Recordings is missing its whole header and row furniture (prototype 887-912)

Design: a filter button in the header; a `Today / 7 days / 30 days` range chip row; each row is a
96×64 poster with a play glyph and a duration badge, then camera name, a **location line**, a
timestamp, and an availability pill reading `Ready` / `Preparing` / `Expired`.
Build (`RecordingsScreen.tsx`, `components/RecordingCard.tsx`): a plain list, no header control, no
range chips, no poster. The location line **cannot** be rendered — see Missing contracts M4.

### D4 — Notifications differs in header and row (prototype 913-931) — **closed 2026-07-28**

**Status.** All four differences below have been fixed. `NotificationsScreen.tsx:44-64` renders
`Read all` as a small text action at the top right. `notificationProjection.ts:32-71` resolves a
`where` line from `scope.siteId` / `scope.zoneId` / `scope.cameraId` through `services.names` and
maps `severity` to a tone; `NotificationRow.tsx:18-59` colours the dot by that tone, keeps it hollow
with a border once read rather than dropping it, and changes the row background for unread.
The second line is `where ?? message` (`:28`), i.e. the design's `where` when scope resolves and the
message only as a fallback — which is the right answer to "what is the second line for". Nothing in
D4 is outstanding; the text below is the record.

Design: a `Read all` text button on the right of the header; each row is an unread dot coloured by
severity (hollow when read), title, a `where` line, and a right-aligned relative time, with the row
background changing for unread.
Build: a full-width "Mark all as read" `SecondaryButton` above the list, and `NotificationRow`
without a `where` line — the notification's `scope.siteId` / `scope.cameraId` are never resolved to
names even though `services.names` holds the maps.

Three more differences in the same row, found 2026-07-27:

- The build renders a **two-line `message`** where the design renders the one-line `where`
  (`NotificationRow.tsx` second `<Text>`, prototype 924). The design's row is dot / title / where /
  time — there is no message body. Ask what the second line is _for_ before keeping it: "Apex
  Warehouse · Loading Dock" tells the owner which camera to go look at; a restatement of the title
  tells them nothing.
- The design's dot is **coloured by severity** and **hollow with a border when read**
  (`dotBg`/`dotBorder`, 1364). The build's is always `theme.color.primary` and goes fully
  `transparent` when read, so a read row loses the dot entirely and a critical row looks like a
  routine one. `severity` is on the wire (`veyvizPorts.ts:266`) and the projection drops it.
- The design changes the **row background** for unread (`rowBg`, 1364). The build uses `surface`
  for both.

### D5 — Reports (prototype 932-953)

Design: a primary `Send a report` button (939), a `RECENT REPORTS` uppercase section label (940),
then rows with a document icon, title, a **scope** line (`All businesses · Jul 19–25`), and a status
pill (`Delivered` / `Generating` / `Submitted`) — 945-946, data at 1360-1363.
Build: no send action (deliberate — see "Two deliberate omissions"), and `NotificationRow` reused,
so there is no scope line and no pill. Both need fields nothing sends; see M8.

### D6 — Settings is missing the General card and the version line (prototype 954-996)

**Status 2026-07-28: only the General card is still open.** `SettingsScreen.tsx` now renders the
unlock-delay chips as a four-across `flex:1` row that stays visible whether or not fingerprint
unlock is on (`:125-174`), with the design's own short labels via `settingsModel.unlockDelayLabel`
(`Immediately` / `1 min` / `5 min` / `15 min`, `settingsModel.ts:42-52`); the fingerprint row carries
`Password stays your backup` (`:118`); the version line renders `APP_BUILD_LABEL` (`:187`); and Sign
out has been removed with a comment saying why (`:177-179`). The remaining items are struck through
below.

Built: Appearance (Theme) and Security (Fingerprint unlock, Require unlock after). Correct, and
items 4 and 5 of `CONFORMANCE-GAPS.md` are closed by it. Still missing or different:

- The whole **General** card (985-991): `Notification preferences` (987),
  `Clear private cache · 48 MB` (988), `Privacy & data` (989), `Help & support` (990).
- ~~The version line `Veyviz Mobile v2 · 2.0.0 (preview build)` (992).~~ **Done** — but
  `APP_BUILD_LABEL` reads `Veyviz Mobile v2 · preview`, without the `2.0.0` the design carries here
  and on the hub (476). One string, two screens; decide it once.
- ~~`Require unlock after` is a **four-across chip row inside the security card and always visible**
  (977-982). The build renders four radio rows and only when fingerprint is already on.~~ **Done.**
- ~~**The chip labels are wrong.**~~ **Done — the short labels shipped.** `requireOpts` (1365) is
  `['Immediately','1 min','5 min','15 min']`. `settingsModel.unlockDelayLabel` returns
  `Immediately` / `After 1 minute` / `After 5 minutes` / `After 15 minutes`. Those are radio-row
  labels; four of them will not fit a `flex:1`, 38px-high, 12px chip row on a 360dp phone. Shorten
  them when the chip row is built, and keep the `settingsModel` contract test in step with the
  change.
- ~~The fingerprint row's subtitle `Password stays your backup` (971) is not rendered.~~ **Done**
  (`SettingsScreen.tsx:118`).
- ~~The design has **no Sign out in Settings** — it lives on the More hub. The build has it here.~~
  **Done** — removed at `SettingsScreen.tsx:177-179`, and the hub now has it. Note this contradicts
  Task 7/8's code samples above; those are history, not instructions.

---

## Backend wiring

Every citation verified 2026-07-27 against the files named. A wrong citation here becomes wrong code.

### Shared

All mobile routes hang off `@Controller('api/mobile/v1')`
(`services/api-gateway/src/api/mobile/mobile-read.controller.ts:66`), guarded by
`MobileAvailabilityGuard` (`:67`). Capabilities are resolved once from
`GET /api/mobile/v1/me` (`mobile-read.controller.ts:74-82` — **no `@Roles` and no
`@RequirePermission`**; only `@Header('Cache-Control', …)` sits on it, so the class-level
`MobileAvailabilityGuard` (`:67`) and the global auth guard are its whole gate) into `CanonicalAccess`
(`apps/mobile/src/services/canonicalModels.ts:3-12`), then mapped by
`apps/mobile/src/redesign-v2/state/accessResolution.ts:18-38`:
`recordings → recording.files.read`, `notifications → alerts.alerts.read`,
`reports → alerts.alerts.read` (there is no reports port, so the notification read is the real gate).

### MoreHubScreen

No endpoint of its own. Reads `services.accountLabel`, `services.workspaces`,
`services.onOpenAccount`, `services.onSignOut` from `state/ServicesContext.tsx:19-38`, all supplied
by `RedesignV2App.tsx:197-217`. `workspaces` comes from `discoverTenants`
(`apps/mobile/src/services/veyvizPorts.ts:490-495`) → `POST /api/mobile/v1/auth/config`
(`mobile-auth.controller.ts:69`), which is unauthenticated and carries no permission. Its payload is
`{ tenants: Array<{ tenantId, displayLabel }> }` (`veyvizPorts.ts:64-66`) — **`displayLabel` only**.
Row visibility comes from `useCapability('recordings' | 'notifications' | 'reports')`.

### RecordingsScreen

- Port: `getRecordings(session, siteId?, page?)` — `veyvizPorts.ts:372-376`, implemented at
  `:739-748` as `GET /api/mobile/v1/recordings?page=&limit=50&siteId=`.
- Route and permission: `mobile-read.controller.ts:445` `@Get('recordings')`,
  `@Roles('admin','viewer')` (`:446`), `@RequirePermission('recording.files.read')` (`:447`),
  `Cache-Control: private, no-store, max-age=0` (`:448`).
- Query contract: `MobileV1ListQuerySchema` (`libs/contracts/src/mobile-v1.ts:5-16`) — `page`
  (1..10 000, default 1), `limit` (1..50, **default 20**), `siteId`, `floorId`, `zoneId`,
  `cameraId`, `from`, `to`; `.strict()`. The client always sends `limit = DEFAULT_PAGE_LIMIT = 50`
  (`veyvizPorts.ts:434`, `:744`) and never sends `from`/`to`.
- Row contract: `projectedRecordingSchema` (`services/mobile-experience/src/contracts.ts:322-333`),
  `.strict()`, produced by `projectRecording` (`services/mobile-experience/src/projection.ts:114-125`).
  Exactly eight keys: `id?`, `cameraId?`, `cameraName?`, `startedAt?`, `endedAt?`,
  `durationSeconds?`, `status?`, `hasClip`.
- Projection: `more/recordingProjection.ts` consumes `id`, `cameraName`, `startedAt`,
  `durationSeconds`, `status`, `hasClip`. A row with no `id` is dropped rather than shown
  unopenable; an unreadable `hasClip` becomes `false`, never `true`.
- Scope: `useRecordings(siteId)` (`more/useRecordings.ts:13-31`) passes the site only when
  `ScopeContext` is on a single site. `truncation.capped` is `items.length >= PAGE_LIMIT`
  (`state/useResource.ts:7`).

### RecordingPlayerScreen

- Playback source: `createExpoRecordingPlaybackRuntimeFromEnv(setSource)` builds
  `${origin}/api/mobile/v1/recordings/{id}/clip`
  (`apps/mobile/src/services/mobileRecordingPlaybackRuntime.ts:80`) with headers
  `{ authorization: 'Bearer …', 'cache-control': 'no-store' }` (`:6`, `:50`).
- Route and permission: `mobile-media.controller.ts:28` `@Get('recordings/:recordingId/clip')`,
  `@RequirePermission('recording.files.read')` (`:30`).
- The sibling `@Get('recordings/:recordingId/thumbnail')` (`mobile-media.controller.ts:50-52`, same
  permission) exists and `getRecordingDetail` already builds its path (`veyvizPorts.ts:764`), but no
  v2 screen calls it. That is the poster in D3.
- `requestRecordingPlaybackToken` (`veyvizPorts.ts:770-778`) is a local stub that returns
  `{ recordingId, status: 'ready', playbackVariant: 'mp4-proxy' }` without a network call. Do not
  read it as server confirmation that a clip exists.

### NotificationsScreen

- Port: `listNotifications(session, query?)` — `veyvizPorts.ts:402-405`, implemented at `:789-797`
  as `GET /api/mobile/v1/notifications?cursor=&limit=`.
- Route and permission: `mobile-read.controller.ts:146` `@Get('notifications')`,
  `@RequirePermission('alerts.alerts.read')` (`:148`), `Cache-Control: no-store` (`:149`).
- Query contract: `MobileV1NotificationListQuerySchema` (`libs/contracts/src/mobile-v1.ts:359-371`)
  — `cursor`, `limit` (1..100, default 20), and **`unreadOnly` (default `false`)**. The mobile port
  forwards only `cursor` and `limit`, clamped to 25 by `boundedInteger(query.limit, 25, 1, 50)`
  (`veyvizPorts.ts:794`) and requested as `NOTIFICATION_LIMIT = 25`
  (`state/useResource.ts:8`). **`unreadOnly` is never sent.** See M3.
- Payload: `MobileNotification` (`veyvizPorts.ts:249-269`) — `id`, `type`, `title`, `message`,
  `source`, `resource: { resourceType, resourceId }`, `scope: { cameraId, siteId?, floorId?,
zoneId? }`, `category`, `occurredAt?`, `severity`, `read`, `readAt?`.
- Projection: `more/notificationProjection.ts` consumes `id`, `title`, `message`, `occurredAt`,
  `read`, `resource.resourceType`, `resource.resourceId`. `severity`, `category` and the whole
  `scope` object are read by nothing — that is why there is no `where` line (D4).
- Destination: `resolveNotificationRoute` (`navigation/linking.ts:25-33`) checked against
  `REGISTERED_ROUTES` (`navigation/routes.ts:65-78`). `alert → Alerts/AlertDetail`,
  `recording → More/RecordingPlayer`, `camera → Live/CameraDetail`,
  `lnpr → **Plates**/VehicleVisitDetail`. `report-delivery` has no entry and routes nowhere.
  **Corrected 2026-07-27 — "by design" was wrong.** The prototype's own notification data routes it:
  `{title:'Weekly report is ready', …, dest:'reports'}` (1356) and `onOpen` does
  `this.setState({overlay:n.dest})` (1364), i.e. tapping it opens the Reports screen. A "your report
  is ready" notification whose only purpose is to send the owner to the report is the one destination
  that must not be dropped. The fix is client-only and needs no contract: add
  `'report-delivery': { tab: 'More', screen: 'Reports' }` to `NOTIFICATION_ROUTES`
  (`navigation/linking.ts:15-23`) — `Reports` is already in `REGISTERED_ROUTES.More`
  (`routes.ts:65-78`), so the contract test passes. It needs no `paramName`: Reports is a list, not a
  detail, so `resolveNotificationRoute`'s `if (!route || !target.id) return null` guard has to allow a
  param-less destination rather than reject it for having no id.
  Same class of gap, lower stakes: the design sends camera-health notifications to the **Live tab**
  (`dest:'live'` → `setState({overlay:null,tab:'live'})`, 1358, 1360, 1364) while the build sends them
  to `Live/CameraDetail`. The build's is the better answer — it names the camera that went down — so
  keep it; recorded here only so the difference is a decision, not an accident.
- Mark read: `POST /api/mobile/v1/notifications/read` (`mobile-read.controller.ts:168`,
  `alerts.alerts.read` at `:170`), body `{ notificationIds }` with 1..100 ids
  (`mobile-v1.ts:375-377`); client de-dupes and slices to 100 (`veyvizPorts.ts:798-805`).
- Mark all read: `POST /api/mobile/v1/notifications/read-all` (`:190`, `alerts.alerts.read` at
  `:192`), optional ISO-8601 `cutoff` (`mobile-v1.ts:381-383`). The screen sends no cutoff.
- `resolveNotification` (`POST .../notifications/resolve`, `:212`) and the device routes
  (`GET/POST .../devices`, `:234`, `:256`, `:278`) exist and this group calls none of them.

### ReportsScreen

**No endpoint.** It mounts the same `useNotifications()` resource and filters client-side on
`resource.resourceType === 'report-delivery'` (`more/notificationProjection.ts`,
`more/ReportsScreen.tsx:19-22`). Wording comes from `reportDeliveryPresentation`
(`apps/mobile/src/services/mobileReportDeliveryPresentation.ts`), which is the module that keeps
"accepted by the provider" from reading as "delivered".

A real reports API does exist, but on the **web** prefix, not the mobile one:
`services/api-gateway/src/api/reports/reports.controller.ts:255` `@Controller('api/reports')` —
`POST /run` (`report.jobs.execute`, `:263-264`), `POST /summary` (`report.summary.read`,
`:279-280`), `GET /:reportId/deliveries` (`report.summary.read`, `:341-342`),
`GET /recipients` (`report.recipients.read`, `:334-336`). No mobile port targets any of them and no
mobile capability resolves those permissions.

### SettingsScreen

**No endpoint.** Theme and unlock delay persist through `createBiometricFlagStorage()`
(`auth/protectedStorage.ts`) under `veyviz.mobile.v2.theme` and `veyviz.mobile.v2.unlock-delay`
(`more/settingsModel.ts`). Fingerprint enable/disable goes through `services.biometric`
(`auth/biometricStore.ts`), built on `createProtectedStorage()`. Sign out is
`services.onSignOut` → `controller.signOut()` → `POST /api/mobile/v1/auth/logout`
(`mobile-auth.controller.ts:102`).

`getPreferences` / `updatePreferences` (`veyvizPorts.ts:288-292`) →
`GET/POST /api/mobile/v1/preferences` (`mobile-read.controller.ts:84`, `:93`) are deliberately not
called; see M12.

### HelpScreen

**No endpoint.** Renders the most recent `MobileApiError.requestId` captured by
`more/supportReference.ts`, set from each failing loader in `useRecordings` / `useNotifications`.
`requestId` is a support-trace value, never a session or principal id.

---

## Missing contracts

Values the design displays that no endpoint sends today.

| #   | The design shows                                                                | What would have to be added                                                                                                                                                                                                                                                                                                                                                                                                                            | Additive-safe?                                                                                                               |
| --- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| M1  | The person's name — `Rajan Mehta`, `Good evening, Rajan` (462)                  | **Half-landed 2026-07-28: the client is ready, the server is not.** `CanonicalAccess` now declares `displayName?: string` (`canonicalModels.ts:11`) and `RedesignV2App.tsx:142`, `:208` read it. Nothing on the gateway emits it — `MobileExperienceClient.me()` (`api/mobile/mobile-experience.client.ts:104-135`) returns principal ids, roles, permissions and scoped permissions only. Add the field to that response from the caller's own token. | **Additive-safe.** `/api/mobile/v1/me` has no web caller. Until it lands the hub shows the _business_ name, never the email. |
| M2  | The role word — `Owner` (462)                                                   | Nothing. `me` already returns `roles: string[]`, but those are role **keys** (`admin`, `viewer`) which the language rule forbids rendering. Map key → word on the device.                                                                                                                                                                                                                                                                              | **No contract change.** Prefer this over a server `roleLabel`.                                                               |
| M3  | The unread badge `3` on the Notifications row (**1297**)                        | Either (a) forward the `unreadOnly` flag the gateway already accepts (`mobile-v1.ts:369`) and count the returned page — honest only up to the page cap — or (b) add `meta.unreadCount` to the notifications envelope.                                                                                                                                                                                                                                  | (a) **client-only, additive-safe.** (b) touches `mobileEnvelope`, shared by every mobile route.                              |
| M4  | The recording location line — `Apex · Central Distribution` (904, data at 1346) | `siteId` / `zoneId` on `projectedRecordingSchema` (`contracts.ts:322-333`) **and** on `projectRecording` (`projection.ts:114-125`). The schema is `.strict()`, so the field cannot arrive today even when the upstream row carries it.                                                                                                                                                                                                                 | **Additive on the wire**, but it changes a `mobile-experience` contract. Prove with that service's own spec suite.           |
| M5  | The availability pill — `Ready` / `Preparing` / `Expired` (905)                 | An enumerated availability. The wire gives `hasClip: boolean` plus an optional free-text `status`. Either map `status` on the device with an explicit **unknown** branch, or enumerate it server-side.                                                                                                                                                                                                                                                 | Device mapping: **no contract change**. Server enum: additive but needs upstream agreement.                                  |
| M6  | The recording poster with play glyph and duration (903)                         | Nothing new — `GET /api/mobile/v1/recordings/:id/thumbnail` already exists (`mobile-media.controller.ts:50-52`, `recording.files.read`). Needs a list-row path and an image loader that carries the bearer header.                                                                                                                                                                                                                                     | **No contract change.**                                                                                                      |
| M7  | The `Today / 7 days / 30 days` range chips (896-898)                            | Nothing new — `MobileV1ListQuerySchema` already has `from` / `to` as epoch integers (`mobile-v1.ts:13-14`). `getRecordings(session, siteId, page)` has no parameter for them.                                                                                                                                                                                                                                                                          | **Client-only widening of the port signature.**                                                                              |
| M8  | Report scope line and status pill (945-946, data at 1360-1363)                  | A reports resource. `/api/reports` exists on the web prefix with `GET /:reportId/deliveries` and `POST /summary`; nothing mobile reaches it. A report-delivery notification carries no scope and no lifecycle beyond what `reportDeliveryPresentation` derives.                                                                                                                                                                                        | **Not additive.** New mobile routes over a web-shared service — see Web application impact.                                  |
| M9  | The `Send a report` button (939)                                                | `POST /api/reports/run` requires `report.jobs.execute` (`reports.controller.ts:263-264`), which no mobile capability resolves.                                                                                                                                                                                                                                                                                                                         | **Not additive.** Same as M8, plus a new permission on the mobile token.                                                     |
| M10 | Switcher role and business count — `Owner · 5 businesses` (505)                 | `discoverTenants` returns `{ tenantId, displayLabel }` only (`veyvizPorts.ts:64-66`). The sheet already omits the line rather than inventing it.                                                                                                                                                                                                                                                                                                       | Additive, but it is an **unauthenticated** endpoint — do not put role or portfolio size on it.                               |
| M11 | `Clear private cache · 48 MB` (988)                                             | A device-local number, not a contract.                                                                                                                                                                                                                                                                                                                                                                                                                 | **No endpoint needed.**                                                                                                      |
| M12 | `Notification preferences` (987)                                                | `CanonicalPreferences.notificationPrefs` is `Record<string, unknown>` (`canonicalModels.ts:115-119`) — an untyped bag. A screen built over it would be guessing at the payload.                                                                                                                                                                                                                                                                        | **Not additive.** Typing it is shared with whatever else writes preferences.                                                 |
| M13 | The `Watchlist` More row (1298)                                                 | No mobile route enforces `watchlist.matches.read` — `state/accessResolution.ts:31-33` says so in a comment, and the Insights overlay marks people-watchlist **Planned** (675-676).                                                                                                                                                                                                                                                                     | **Not additive.** Needs a watchlist mobile contract that does not exist.                                                     |

---

## Web application impact

The api-gateway serves this phone app **and** the website at `app.veyviz.com`. Scoping, per change:

**Mobile-only, no web caller.** Everything under `/api/mobile/v1` — `mobile-read.controller.ts:67`,
`mobile-live.controller.ts:80`, `mobile-auth.controller.ts:54`, `mobile-media.controller.ts:23`.
`apps/web` contains no reference to `api/mobile/v1`. The `mobileEnvelope` helper is imported only by
those four mobile controllers. So M1, M3(a), M6 and M7 cannot reach web behaviour at all.

**Shared through a service, not a route.** M4 (recording `siteId`/`zoneId`) changes
`services/mobile-experience` contracts. That service is consumed only by
`services/api-gateway/src/api/mobile/mobile-experience.client.ts` — it is not on the web path — but
it has its own spec suite (`contracts.spec.ts`, `mobile-experience.service.spec.ts`) that must pass.
Adding an **optional** key to a `.strict()` Zod object is backward-compatible for parsing; removing
or renaming one is not. Only add.

**Genuinely web-shared.** M8 and M9 touch `/api/reports`, which the website calls through its own
proxy routes (`apps/web/app/web-api/reports/summary/route.ts`,
`.../template-data/route.ts`, `.../template-html/route.ts`, plus
`apps/web/lib/report-delivery-status.ts` and `apps/web/hooks/use-report-recipients-offline.ts`).
Risks and how to avoid them:

- **Do not change `/api/reports` response shapes.** The web's delivery-status logic reads them.
  Build any mobile Reports surface as a **new** route under `/api/mobile/v1` that calls the existing
  reports service internally, so the web contract is untouched.
- **Do not widen the mobile token's permissions to include `report.jobs.execute`** as a side effect.
  A phone that can execute report jobs is a new authorisation decision, not a UI change.
- **Do not type `CanonicalPreferences.notificationPrefs` (M12) from a mobile change.** Whatever
  writes preferences today writes free-form keys; giving it a schema is a cross-surface migration.

**Where this gets built and proven.** Locally only. Focused tests for the changed area, then
`pnpm run release:docker:verify`. **Nothing is deployed.** Production changes go through Cloud Build,
Terraform and Helm, on a separate explicit instruction — no exceptions from this plan.

---

## Task 10: Wire the switcher sheet and correct the More hub — **Steps 1-3 done 2026-07-28**

**Files:** `apps/mobile/src/redesign-v2/more/MoreHubScreen.tsx`,
`apps/mobile/src/redesign-v2/RedesignV2App.tsx` (the `onOpenAccount` binding only).

- [x] **Step 1:** Mount `auth/WorkspaceSwitcherSheet.tsx`. Done — `MoreHubScreen.tsx:6`, `:33`,
      `:75`, `:185-193`. `onSwitchAccount` is still `services.onOpenAccount` →
      `controller.switchAccount()`, so the "each business is a separate tenant with its own login"
      rule still holds.
- [x] **Step 2:** Rebuild the hub to the design's shape (D1). Done — profile card `:72-121`, one
      card of rows `:123-148`, Sign out `:150-173`, version line `:175-183`; Sign out removed from
      `SettingsScreen.tsx:177-179`.
- [x] **Step 3:** Stop rendering the email. Done, though not the way this step described it:
      `MoreHubScreen.tsx:19-48` rejects any label containing `@` and falls back to the active
      workspace's `displayLabel`, then to `'Your account'`. `SelectedAccount.tenantLabel` was not
      used. The guard lives on the screen, so any future caller of `services.accountLabel` is
      unprotected — if a second screen needs it, move the guard into `RedesignV2App.tsx:208`.
- [ ] **Step 4:** Decide the Watchlist row before building it (see Open decisions). Do not ship a
      row that leads nowhere.
- [ ] **Step 5 (new):** The unread badge on the Notifications row (M3) and the `2.0.0` in the
      version string are the only other D1 items left. Neither is started.

## Open decisions — need a human

1. **The Watchlist row on More.** The design lists it; the prototype gives it no destination; the
   Insights overlay calls people-watchlist "Planned" and says matches surface inside Alerts. Options:
   omit the row until a watchlist contract exists; or ship it pointing at Alerts filtered to
   watchlist matches. No repository file decides this.
2. **Where Sign out lives.** The design puts it in exactly **one** place: the More hub (475). Its
   switcher sheet (495-513) has none, and its Settings screen (954-996) has none. **Half-resolved
   2026-07-28:** the hub now has it (`MoreHubScreen.tsx:150-173`) and Settings no longer does
   (`:177-179`). One copy the design does not have survives — `WorkspaceSwitcherSheet.tsx:174,190`.
   Deleting it changes a shipped, render-tested component
   (`tests/render/v2/workspace-switcher-sheet.render.test.tsx`), so it still needs a call. Keeping it
   is defensible: the sheet is where an owner goes when the wrong account is loaded, and signing out
   is the other thing they might want there.
3. **Whether Reports stays a delivery history.** The read-only history is honest and needs no new
   route. A real Reports surface with scope, status and "Send a report" is new mobile routes over a
   web-shared service (M8, M9). That is a product call, not a technical one.
4. **Notification preferences (M12).** The Settings row is in the design; the payload behind it is
   an untyped bag. Type it, or leave the row out.

---

## Follow-on plan

- Responsive, accessibility and release readiness: the 360 / 393 / 800 sweep, font scale 2.0,
  TalkBack, screenshots, and the v1 cutover decision.
