# Veyviz Mobile v2 — More Group Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development` (recommended)
> or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`)
> syntax for tracking.

**Goal:** Build the v2 More tab — hub, recordings with playback, notifications, read-only reports,
settings including the fingerprint controls, and help.

**Architecture:** Screens read through `useResource` and render through `ResourceBoundary`.
Recording playback reuses `ExpoRecordingPlaybackRuntime`, which authorises per playback and never
exposes a signed URL. Reports are derived from `report-delivery` notifications, because no reports
route exists on the mobile API.

**Tech Stack:** React Native 0.81.5, Expo 54, `expo-video`, React Navigation 7.
Tests: `node --test` contract tests plus `jest-expo` render tests.

**Source spec:** `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-native-design.md`
**Depends on:** the foundation and shell/home plans, plus the auth controller from the foundation
plan for the fingerprint settings.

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
- Never render a signed URL or storage path for a recording. Playback goes through
  `ExpoRecordingPlaybackRuntime`, which authorises per playback.
- A recording whose availability cannot be read is *unknown*, not *ready*. Never offer playback for
  a recording that has not been confirmed playable.
- Turning fingerprint unlock **off** requires biometric confirmation or password re-authentication.
  This is a security requirement from spec §8, not a nicety.
- Settings shows only settings that work. No placeholder rows for future functionality.

## Interfaces consumed

| Symbol | Module |
| --- | --- |
| `getRecordings(session, siteId?, page?)`, `getRecordingDetail(session, recordingId)` | `VeyvizApiPorts` |
| `listNotifications(session, query?)`, `markNotificationsRead`, `markAllNotificationsRead` | `VeyvizApiPorts` |
| `getPreferences(session)`, `updatePreferences(session, input)` | `VeyvizApiPorts` |
| `ExpoRecordingPlaybackRuntime`, `createExpoRecordingPlaybackRuntimeFromEnv` | `src/services/mobileRecordingPlaybackRuntime` |
| `reportDeliveryPresentation(notification)` → `{ lifecycle, title, message }` | `src/services/mobileReportDeliveryPresentation` |
| `MobileNotification` | `src/services/veyvizPorts` |
| `BiometricSessionStore`, `resolveAvailability`, `GRACE_PERIODS` | `redesign-v2/auth` |

`MobileNotification` carries `{ id, type, title, message, resource: { resourceType, resourceId },
category, occurredAt?, severity, read, readAt? }`.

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
```

`AccountSwitcherSheet.tsx` already lives in `more/` from the shell and home plan.

---

## Task 1: Recording projection

**Files:**
- Create: `apps/mobile/src/redesign-v2/more/recordingProjection.ts`
- Test: `apps/mobile/src/redesign-v2/more/recordingProjection.contract.test.mjs`

**Interfaces:**
- Produces:

```ts
export type RecordingAvailability = 'ready' | 'preparing' | 'expired' | 'unknown';

export type RecordingSummary = {
  id: string;
  cameraName: string | null;
  location: string;
  startedAt: string | null;
  durationLabel: string;
  availability: RecordingAvailability;
  availabilityLabel: string;
  playable: boolean;
};

export function projectRecordings(rows: unknown[]): RecordingSummary[];
export function formatDuration(seconds: number | null): string;
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/more/recordingProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/more/recordingProjection.ts');

test('a recording without an identifier is dropped', () => {
  assert.deepEqual(m.projectRecordings([{ cameraName: 'Main Gate' }]), []);
});

test('duration is written for people, not in raw seconds', () => {
  assert.equal(m.formatDuration(45), '45 sec');
  assert.equal(m.formatDuration(90), '1 min 30 sec');
  assert.equal(m.formatDuration(3600), '1 hr');
  assert.equal(m.formatDuration(3725), '1 hr 2 min');
});

test('an unknown duration is a dash, never zero seconds', () => {
  assert.equal(m.formatDuration(null), '—');
  assert.equal(m.formatDuration(Number.NaN), '—');
});

test('a ready recording is playable', () => {
  const [row] = m.projectRecordings([{ id: 'r1', availability: 'ready' }]);
  assert.equal(row.availability, 'ready');
  assert.equal(row.playable, true);
  assert.equal(row.availabilityLabel, 'Ready to watch');
});

test('a preparing recording is not offered for playback yet', () => {
  const [row] = m.projectRecordings([{ id: 'r1', availability: 'preparing' }]);
  assert.equal(row.playable, false);
  assert.equal(row.availabilityLabel, 'Still being prepared');
});

test('an expired recording is not playable and says why', () => {
  const [row] = m.projectRecordings([{ id: 'r1', availability: 'expired' }]);
  assert.equal(row.playable, false);
  assert.equal(row.availabilityLabel, 'No longer available');
});

test('an unreadable availability is unknown and is never assumed playable', () => {
  const [row] = m.projectRecordings([{ id: 'r1' }]);
  assert.equal(row.availability, 'unknown');
  assert.equal(row.playable, false);
  assert.equal(row.availabilityLabel, 'Availability unknown');
});

test('location uses human names only', () => {
  const [row] = m.projectRecordings([{
    id: 'r1', cameraName: 'Main Gate', siteName: 'Warehouse', zoneName: 'Entrance',
  }]);
  assert.equal(row.cameraName, 'Main Gate');
  assert.equal(row.location, 'Warehouse · Entrance');
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/more/recordingProjection.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/more/recordingProjection.ts
import { readNumber, readString } from '../state/records';

export type RecordingAvailability = 'ready' | 'preparing' | 'expired' | 'unknown';

export type RecordingSummary = {
  id: string;
  cameraName: string | null;
  location: string;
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
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '—';
  if (seconds < 60) return `${Math.round(seconds)} sec`;

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = Math.round(seconds % 60);

  if (hours > 0) return minutes > 0 ? `${hours} hr ${minutes} min` : `${hours} hr`;
  return rest > 0 ? `${minutes} min ${rest} sec` : `${minutes} min`;
}

function readAvailability(row: unknown): RecordingAvailability {
  const raw = readString(row, 'availability', 'status')?.toLowerCase();
  if (raw === 'ready' || raw === 'available') return 'ready';
  if (raw === 'preparing' || raw === 'processing') return 'preparing';
  if (raw === 'expired') return 'expired';
  // Anything unreadable stays unknown. Assuming "ready" would offer playback
  // for something that may not play.
  return 'unknown';
}

export function projectRecordings(rows: unknown[]): RecordingSummary[] {
  const recordings: RecordingSummary[] = [];
  for (const row of rows) {
    const id = readString(row, 'id', 'recordingId');
    if (!id) continue;

    const availability = readAvailability(row);
    recordings.push({
      id,
      cameraName: readString(row, 'cameraName', 'camera'),
      location: [readString(row, 'siteName', 'site'), readString(row, 'zoneName', 'zone')]
        .filter(Boolean)
        .join(' · '),
      startedAt: readString(row, 'startedAt', 'startsAt', 'occurredAt'),
      durationLabel: formatDuration(readNumber(row, 'durationSeconds', 'duration')),
      availability,
      availabilityLabel: AVAILABILITY_LABELS[availability],
      // Only a confirmed-ready recording is offered for playback.
      playable: availability === 'ready',
    });
  }
  return recordings;
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/more/recordingProjection.contract.test.mjs`
  Expected: PASS — eight tests.

- [ ] **Step 5: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/more/ apps/mobile/package.json
git commit -m "feat(mobile): project recordings with honest availability"
```

---

## Task 2: Notification and report projection

**Files:**
- Create: `apps/mobile/src/redesign-v2/more/notificationProjection.ts`
- Test: `apps/mobile/src/redesign-v2/more/notificationProjection.contract.test.mjs`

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
  destination: { screen: string; params?: Record<string, string> } | null;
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

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/more/notificationProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/more/notificationProjection.ts');

const alertNotification = {
  id: 'n1', type: 'alert', title: 'Perimeter breach', message: 'At Main Gate',
  resource: { resourceType: 'alert', resourceId: 'a1' },
  severity: 'critical', read: false, occurredAt: '2026-07-26T11:00:00.000Z',
};

const reportNotification = {
  id: 'n2', type: 'report-delivery', title: 'Weekly report', message: 'Sent',
  resource: { resourceType: 'report-delivery', resourceId: 'rep1' },
  severity: 'info', read: true, occurredAt: '2026-07-26T09:00:00.000Z',
};

test('a notification resolves to the screen that shows the thing', () => {
  const [row] = m.projectNotifications([alertNotification]);
  assert.deepEqual(row.destination, { screen: 'AlertDetail', params: { alertId: 'a1' } });
});

test('a notification with no routable target has no destination rather than a guess', () => {
  const [row] = m.projectNotifications([
    { ...alertNotification, resource: { resourceType: 'report-delivery', resourceId: 'x' } },
  ]);
  assert.equal(row.destination, null);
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
  assert.equal(reports[0].id, 'n2');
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

```ts
// apps/mobile/src/redesign-v2/more/notificationProjection.ts
import { reportDeliveryPresentation } from '../../services/mobileReportDeliveryPresentation';
import type { MobileNotification } from '../../services/veyvizPorts';
import { resolveNotificationRoute } from '../navigation/linking';

export type NotificationRowModel = {
  id: string;
  title: string;
  message: string;
  occurredAt: string | null;
  read: boolean;
  destination: { screen: string; params?: Record<string, string> } | null;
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
  Expected: PASS — eight tests.

- [ ] **Step 5: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/more/ apps/mobile/package.json
git commit -m "feat(mobile): project notifications and report delivery without claiming delivery"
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

export function requiresReauthToChange(input: {
  currentlyEnabled: boolean;
  nextEnabled: boolean;
}): boolean;

export function visibleSettingKeys(input: {
  biometricAvailable: boolean;
  notificationsSupported: boolean;
}): string[];
```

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
  assert.deepEqual(m.UNLOCK_DELAY_OPTIONS.map((option) => option.ms), [0, 60000, 300000, 900000]);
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
  const keys = m.visibleSettingKeys({ biometricAvailable: false, notificationsSupported: true });
  assert.equal(keys.includes('fingerprint'), false);
  assert.equal(keys.includes('unlockDelay'), false);
});

test('fingerprint settings appear when the device can do it', () => {
  const keys = m.visibleSettingKeys({ biometricAvailable: true, notificationsSupported: true });
  assert.ok(keys.includes('fingerprint'));
  assert.ok(keys.includes('unlockDelay'));
});

test('notification preferences are hidden when unsupported', () => {
  const keys = m.visibleSettingKeys({ biometricAvailable: true, notificationsSupported: false });
  assert.equal(keys.includes('notifications'), false);
});

test('settings that always work are always listed', () => {
  const keys = m.visibleSettingKeys({ biometricAvailable: false, notificationsSupported: false });
  for (const key of ['appearance', 'clearCache', 'privacy', 'support', 'version', 'signOut']) {
    assert.ok(keys.includes(key), key);
  }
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

// Switching the protection off is the dangerous direction, so it is the one that
// demands proof of identity. Switching it on is not.
export function requiresReauthToChange(input: {
  currentlyEnabled: boolean;
  nextEnabled: boolean;
}): boolean {
  return input.currentlyEnabled && !input.nextEnabled;
}

// Only settings that genuinely work are listed. There are no placeholder rows.
export function visibleSettingKeys(input: {
  biometricAvailable: boolean;
  notificationsSupported: boolean;
}): string[] {
  const keys = ['account', 'workspace', 'appearance'];
  if (input.biometricAvailable) keys.push('fingerprint', 'unlockDelay');
  if (input.notificationsSupported) keys.push('notifications');
  keys.push('clearCache', 'privacy', 'support', 'version', 'signOut');
  return keys;
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/more/settingsModel.contract.test.mjs`
  Expected: PASS — eight tests.

- [ ] **Step 5: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/more/ apps/mobile/package.json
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
  - `SettingRow({ label, value, onPress, accessory })`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/more-components.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { NotificationRow, RecordingCard, SettingRow } from '../../../src/redesign-v2/more/components';

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

const recording = {
  id: 'r1', cameraName: 'Main Gate', location: 'Warehouse', startedAt: null,
  durationLabel: '2 min 30 sec', availability: 'ready' as const,
  availabilityLabel: 'Ready to watch', playable: true,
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
          ...recording, availability: 'expired', availabilityLabel: 'No longer available',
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
          id: 'n1', title: 'Perimeter breach', message: 'At Main Gate',
          occurredAt: null, read: false, destination: null,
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
  recording, onPress,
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
      <Text style={{
        color: theme.color.text,
        fontSize: theme.fontSize.section,
        fontWeight: theme.fontWeight.bold,
      }}>
        {recording.cameraName ?? 'Recording'}
      </Text>
      {recording.location ? (
        <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>
          {recording.location}
        </Text>
      ) : null}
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
  notification, onPress,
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
      <View style={{
        width: 8,
        height: 8,
        marginTop: 6,
        borderRadius: theme.radius.pill,
        backgroundColor: notification.read ? 'transparent' : theme.color.primary,
      }} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{
          color: theme.color.text,
          fontSize: theme.fontSize.body,
          fontWeight: notification.read ? theme.fontWeight.regular : theme.fontWeight.semibold,
        }}>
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

import { useTheme } from '../../design-system/theme';

export function SettingRow({
  label, value, onPress, accessory,
}: {
  label: string;
  value?: string;
  onPress?: () => void;
  accessory?: React.ReactNode;
}) {
  const theme = useTheme();
  const content = (
    <View style={{
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: theme.touch.minimum,
      paddingVertical: theme.spacing.xs,
    }}>
      <Text style={{ color: theme.color.text, fontSize: theme.fontSize.body }}>{label}</Text>
      {accessory ?? (
        value ? (
          <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>{value}</Text>
        ) : null
      )}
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
  Expected: PASS — five tests.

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
- Consumes: `ExpoRecordingPlaybackRuntime`, `NativeRecordingVideoSurface` from `src/native/media`.
- Produces:
  - `RecordingsScreen({ state, search, sites, onChangeSearch, onOpenRecording, onOpenAccount, onRetry })`
  - `RecordingPlayerScreen({ recording, source, error, onClose, onRetry })`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/recordings.render.test.tsx
import React from 'react';
import { render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { RecordingsScreen } from '../../../src/redesign-v2/more/RecordingsScreen';
import { RecordingPlayerScreen } from '../../../src/redesign-v2/more/RecordingPlayerScreen';

const recording = {
  id: 'r1', cameraName: 'Main Gate', location: 'Warehouse', startedAt: null,
  durationLabel: '2 min', availability: 'ready' as const,
  availabilityLabel: 'Ready to watch', playable: true,
};

const wrap = (node: React.ReactElement) =>
  render(
    <ThemeProvider scheme="dark">
      <CapabilityProvider granted={['recordings']}>
        <ScopeProvider>{node}</ScopeProvider>
      </CapabilityProvider>
    </ThemeProvider>,
  );

describe('v2 recordings', () => {
  it('lists recordings', () => {
    const view = wrap(
      <RecordingsScreen
        search=""
        sites={[]}
        state={{ status: 'ready', data: [recording], error: null, truncated: null }}
        onChangeSearch={jest.fn()}
        onOpenRecording={jest.fn()}
        onOpenAccount={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Main Gate')).toBeTruthy();
  });

  it('says there are no recordings rather than showing a blank list', () => {
    const view = wrap(
      <RecordingsScreen
        search=""
        sites={[]}
        state={{ status: 'empty', data: [], error: null, truncated: null }}
        onChangeSearch={jest.fn()}
        onOpenRecording={jest.fn()}
        onOpenAccount={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('No recordings here')).toBeTruthy();
  });

  it('reports a playback failure in human words with a retry', () => {
    const view = wrap(
      <RecordingPlayerScreen
        error="unavailable"
        onClose={jest.fn()}
        onRetry={jest.fn()}
        recording={recording}
        source={undefined}
      />,
    );
    expect(view.getByText('This recording could not be played')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('names the recording being watched', () => {
    const view = wrap(
      <RecordingPlayerScreen
        error={null}
        onClose={jest.fn()}
        onRetry={jest.fn()}
        recording={recording}
        source={{ uri: 'file:///clip.mp4' }}
      />,
    );
    expect(view.getByText('Main Gate')).toBeTruthy();
  });

  it('never renders a playback URL', () => {
    const view = wrap(
      <RecordingPlayerScreen
        error={null}
        onClose={jest.fn()}
        onRetry={jest.fn()}
        recording={recording}
        source={{ uri: 'file:///clip.mp4' }}
      />,
    );
    expect(view.queryByText(/file:\/\//)).toBeNull();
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
  state, search, sites, onChangeSearch, onOpenRecording, onOpenAccount, onRetry,
}: {
  state: ResourceState<RecordingSummary[]>;
  search: string;
  sites: Array<{ id: string; name: string }>;
  onChangeSearch: (next: string) => void;
  onOpenRecording: (recording: RecordingSummary) => void;
  onOpenAccount: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  return (
    <AppShell title="Recordings" sites={sites} onOpenAccount={onOpenAccount}>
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
import { ErrorState, IconButton, LoadingSkeleton } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import type { RecordingSummary } from './recordingProjection';

export function RecordingPlayerScreen({
  recording, source, error, onClose, onRetry,
}: {
  recording: RecordingSummary;
  source: { uri: string } | undefined;
  error: string | null;
  onClose: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();

  return (
    <View style={{ flex: 1, backgroundColor: theme.color.bg }}>
      <View style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: theme.spacing.xs,
      }}>
        <Text style={{
          color: theme.color.text,
          fontSize: theme.fontSize.section,
          fontWeight: theme.fontWeight.bold,
        }}>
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
      ) : source ? (
        // The private local source never appears as text anywhere on screen.
        <NativeRecordingVideoSurface source={source} />
      ) : (
        <LoadingSkeleton lines={2} />
      )}
    </View>
  );
}
```

  Check `NativeRecordingVideoSurface`'s exported prop names in `src/native/media/index.ts` before
  writing this and match them exactly; adapt the prop spelling if it differs from `source`.

- [ ] **Step 5: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/recordings.render.test.tsx`
  Expected: PASS — five tests.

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
  - `NotificationsScreen({ state, sites, onOpenNotification, onMarkAllRead, onOpenAccount, onRetry })`
  - `ReportsScreen({ state, sites, onOpenAccount, onRetry })`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/notifications-reports.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { NotificationsScreen } from '../../../src/redesign-v2/more/NotificationsScreen';
import { ReportsScreen } from '../../../src/redesign-v2/more/ReportsScreen';

const notification = {
  id: 'n1', title: 'Perimeter breach', message: 'At Main Gate',
  occurredAt: null, read: false,
  destination: { screen: 'AlertDetail', params: { alertId: 'a1' } },
};

const report = {
  id: 'rep1', title: 'Report sent to your mail provider',
  message: 'Your mail provider accepted it. We cannot yet confirm it reached the inbox.',
  lifecycle: 'accepted' as const, occurredAt: null,
};

const wrap = (node: React.ReactElement) =>
  render(
    <ThemeProvider scheme="dark">
      <CapabilityProvider granted={['notifications', 'reports']}>
        <ScopeProvider>{node}</ScopeProvider>
      </CapabilityProvider>
    </ThemeProvider>,
  );

describe('v2 notifications and reports', () => {
  it('lists notifications and marks them all read', () => {
    const onMarkAllRead = jest.fn();
    const view = wrap(
      <NotificationsScreen
        sites={[]}
        state={{ status: 'ready', data: [notification], error: null, truncated: null }}
        onMarkAllRead={onMarkAllRead}
        onOpenNotification={jest.fn()}
        onOpenAccount={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Perimeter breach')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Mark all as read' }));
    expect(onMarkAllRead).toHaveBeenCalled();
  });

  it('shows report history without claiming delivery', () => {
    const view = wrap(
      <ReportsScreen
        sites={[]}
        state={{ status: 'ready', data: [report], error: null, truncated: null }}
        onOpenAccount={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Report sent to your mail provider')).toBeTruthy();
    expect(view.queryByText(/delivered/i)).toBeNull();
  });

  it('offers no send action, because the API has none', () => {
    const view = wrap(
      <ReportsScreen
        sites={[]}
        state={{ status: 'ready', data: [report], error: null, truncated: null }}
        onOpenAccount={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.queryByRole('button', { name: /send/i })).toBeNull();
  });

  it('explains that reports are requested elsewhere', () => {
    const view = wrap(
      <ReportsScreen
        sites={[]}
        state={{ status: 'empty', data: [], error: null, truncated: null }}
        onOpenAccount={jest.fn()}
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

import {
  AppShell, ResourceBoundary, SecondaryButton,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import type { ResourceState } from '../state/resourceState';
import { NotificationRow } from './components';
import type { NotificationRowModel } from './notificationProjection';

export function NotificationsScreen({
  state, sites, onOpenNotification, onMarkAllRead, onOpenAccount, onRetry,
}: {
  state: ResourceState<NotificationRowModel[]>;
  sites: Array<{ id: string; name: string }>;
  onOpenNotification: (notification: NotificationRowModel) => void;
  onMarkAllRead: () => void;
  onOpenAccount: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  return (
    <AppShell title="Notifications" sites={sites} onOpenAccount={onOpenAccount}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.xs }}>
        <SecondaryButton label="Mark all as read" onPress={onMarkAllRead} />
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
      </ScrollView>
    </AppShell>
  );
}
```

```tsx
// apps/mobile/src/redesign-v2/more/ReportsScreen.tsx
import React from 'react';
import { ScrollView, Text, View } from 'react-native';

import { AppShell, FreshnessLabel, ResourceBoundary, StatusPill } from '../design-system/components';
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
export function ReportsScreen({
  state, sites, onOpenAccount, onRetry,
}: {
  state: ResourceState<ReportRowModel[]>;
  sites: Array<{ id: string; name: string }>;
  onOpenAccount: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  return (
    <AppShell title="Reports" sites={sites} onOpenAccount={onOpenAccount}>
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
                  <Text style={{
                    color: theme.color.text,
                    fontSize: theme.fontSize.body,
                    fontWeight: theme.fontWeight.semibold,
                  }}>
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
  Expected: PASS — four tests.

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
  - `SettingsScreen({ biometricAvailable, biometricEnabled, unlockDelayMs, notificationsSupported, appVersion, sites, onToggleBiometric, onChangeUnlockDelay, onClearCache, onSignOut, onOpenPrivacy, onOpenSupport, onOpenAccount })`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/settings.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { SettingsScreen } from '../../../src/redesign-v2/more/SettingsScreen';

const props = {
  biometricAvailable: true,
  biometricEnabled: true,
  unlockDelayMs: 300_000,
  notificationsSupported: true,
  appVersion: '0.1.0 (42)',
  sites: [],
  onToggleBiometric: jest.fn(),
  onChangeUnlockDelay: jest.fn(),
  onClearCache: jest.fn(),
  onSignOut: jest.fn(),
  onOpenPrivacy: jest.fn(),
  onOpenSupport: jest.fn(),
  onOpenAccount: jest.fn(),
};

const wrap = (node: React.ReactElement) =>
  render(
    <ThemeProvider scheme="dark">
      <CapabilityProvider granted={['notifications']}>
        <ScopeProvider>{node}</ScopeProvider>
      </CapabilityProvider>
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

  it('hides notification preferences when unsupported', () => {
    const view = wrap(<SettingsScreen {...props} notificationsSupported={false} />);
    expect(view.queryByText('Notification preferences')).toBeNull();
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
import { ScrollView, Switch, View } from 'react-native';

import { AppShell, SectionHeader, SecondaryButton } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { SettingRow } from './components';
import {
  requiresReauthToChange, UNLOCK_DELAY_OPTIONS, visibleSettingKeys,
} from './settingsModel';

export function SettingsScreen({
  biometricAvailable, biometricEnabled, unlockDelayMs, notificationsSupported, appVersion, sites,
  onToggleBiometric, onChangeUnlockDelay, onClearCache, onSignOut,
  onOpenPrivacy, onOpenSupport, onOpenAccount,
}: {
  biometricAvailable: boolean;
  biometricEnabled: boolean;
  unlockDelayMs: number;
  notificationsSupported: boolean;
  appVersion: string;
  sites: Array<{ id: string; name: string }>;
  /** `needsReauth` is true when the change removes protection. */
  onToggleBiometric: (next: boolean, needsReauth: boolean) => void;
  onChangeUnlockDelay: (ms: number) => void;
  onClearCache: () => void;
  onSignOut: () => void;
  onOpenPrivacy: () => void;
  onOpenSupport: () => void;
  onOpenAccount: () => void;
}) {
  const theme = useTheme();
  const keys = visibleSettingKeys({ biometricAvailable, notificationsSupported });
  const delayLabel =
    UNLOCK_DELAY_OPTIONS.find((option) => option.ms === unlockDelayMs)?.label ?? 'Immediately';

  function cycleDelay() {
    const index = UNLOCK_DELAY_OPTIONS.findIndex((option) => option.ms === unlockDelayMs);
    const next = UNLOCK_DELAY_OPTIONS[(index + 1) % UNLOCK_DELAY_OPTIONS.length];
    onChangeUnlockDelay(next.ms);
  }

  return (
    <AppShell title="Settings" sites={sites} onOpenAccount={onOpenAccount}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.xs }}>
        {keys.includes('fingerprint') ? (
          <>
            <SectionHeader title="Security" />
            <SettingRow
              accessory={
                <Switch
                  accessibilityLabel="Fingerprint unlock"
                  onValueChange={(next) =>
                    // Removing the protection is the direction that needs proof of identity.
                    onToggleBiometric(
                      next,
                      requiresReauthToChange({
                        currentlyEnabled: biometricEnabled,
                        nextEnabled: next,
                      }),
                    )
                  }
                  value={biometricEnabled}
                />
              }
              label="Fingerprint unlock"
            />
            {biometricEnabled ? (
              <SettingRow label="Require unlock" onPress={cycleDelay} value={delayLabel} />
            ) : null}
          </>
        ) : null}

        <SectionHeader title="This app" />
        {keys.includes('notifications') ? (
          <SettingRow label="Notification preferences" onPress={onOpenSupport} />
        ) : null}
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
  Expected: PASS — seven tests.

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
- Modify: `apps/mobile/src/redesign-v2/navigation/AppTabs.tsx`
- Test: `apps/mobile/tests/render/v2/more-hub.render.test.tsx`

**Interfaces:**
- Produces:
  - `MoreHubScreen({ entries, sites, onOpen, onOpenAccount })` where
    `entries: Array<{ key: string; label: string; icon: string }>`
  - `useRecordings({ api, session, siteId, search })`
  - `useNotifications({ api, session })` — returns notifications and reports from one fetch.
  - `MoreNavigator({ api, session, playbackRuntime, biometric, onSignOut, onOpenAccount })`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/more-hub.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { MoreHubScreen } from '../../../src/redesign-v2/more/MoreHubScreen';

const wrap = (node: React.ReactElement, granted: string[]) =>
  render(
    <ThemeProvider scheme="dark">
      <CapabilityProvider granted={granted}>
        <ScopeProvider>{node}</ScopeProvider>
      </CapabilityProvider>
    </ThemeProvider>,
  );

describe('MoreHubScreen', () => {
  it('lists the destinations the workspace supports', () => {
    const view = wrap(
      <MoreHubScreen onOpen={jest.fn()} onOpenAccount={jest.fn()} sites={[]} />,
      ['recordings', 'notifications', 'reports'],
    );
    expect(view.getByRole('button', { name: 'Recordings' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Notifications' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Reports' })).toBeTruthy();
  });

  it('omits destinations the workspace does not have', () => {
    const view = wrap(<MoreHubScreen onOpen={jest.fn()} onOpenAccount={jest.fn()} sites={[]} />, []);
    expect(view.queryByRole('button', { name: 'Recordings' })).toBeNull();
    expect(view.queryByRole('button', { name: 'Reports' })).toBeNull();
  });

  it('always offers settings and help', () => {
    const view = wrap(<MoreHubScreen onOpen={jest.fn()} onOpenAccount={jest.fn()} sites={[]} />, []);
    expect(view.getByRole('button', { name: 'Settings' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Help and support' })).toBeTruthy();
  });

  it('opens a destination', () => {
    const onOpen = jest.fn();
    const view = wrap(
      <MoreHubScreen onOpen={onOpen} onOpenAccount={jest.fn()} sites={[]} />,
      ['recordings'],
    );
    fireEvent.press(view.getByRole('button', { name: 'Recordings' }));
    expect(onOpen).toHaveBeenCalledWith('Recordings');
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/more-hub.render.test.tsx`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write `MoreHubScreen.tsx` and `HelpScreen.tsx`**

```tsx
// apps/mobile/src/redesign-v2/more/MoreHubScreen.tsx
import React from 'react';
import { ScrollView, View } from 'react-native';

import { AppShell, SectionHeader } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import { SettingRow } from './components';

export function MoreHubScreen({
  sites, onOpen, onOpenAccount,
}: {
  sites: Array<{ id: string; name: string }>;
  onOpen: (screen: string) => void;
  onOpenAccount: () => void;
}) {
  const theme = useTheme();
  const recordings = useCapability('recordings');
  const notifications = useCapability('notifications');
  const reports = useCapability('reports');

  return (
    <AppShell title="More" sites={sites} onOpenAccount={onOpenAccount}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md }}>
        <SectionHeader title="Your places" />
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
import { ScrollView, Text } from 'react-native';

import { AppShell, SecondaryButton, SectionHeader } from '../design-system/components';
import { useTheme } from '../design-system/theme';

export function HelpScreen({
  supportReference, sites, onCopyReference, onOpenAccount,
}: {
  supportReference: string;
  sites: Array<{ id: string; name: string }>;
  onCopyReference: () => void;
  onOpenAccount: () => void;
}) {
  const theme = useTheme();
  return (
    <AppShell title="Help and support" sites={sites} onOpenAccount={onOpenAccount}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.sm }}>
        <SectionHeader title="Getting help" />
        <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>
          If something does not look right, your Veyviz contact can help. Give them the reference
          below so they can find your account quickly.
        </Text>
        {/* A reference that identifies the session without exposing any secret. */}
        <Text style={{
          color: theme.color.text,
          fontSize: theme.fontSize.body,
          fontWeight: theme.fontWeight.semibold,
        }}>
          {supportReference}
        </Text>
        <SecondaryButton label="Copy reference" onPress={onCopyReference} />
      </ScrollView>
    </AppShell>
  );
}
```

- [ ] **Step 4: Write the hooks**

```ts
// apps/mobile/src/redesign-v2/more/useRecordings.ts
import { useCallback } from 'react';

import type { AuthSession, VeyvizApiPorts } from '../../services/veyvizPorts';
import { useResource } from '../state/useResource';
import { projectRecordings, type RecordingSummary } from './recordingProjection';

export function useRecordings(input: {
  api: VeyvizApiPorts;
  session: AuthSession;
  siteId: string | undefined;
  search: string;
}) {
  const { api, session, siteId, search } = input;
  const needle = search.trim().toLowerCase();

  const loader = useCallback(async () => {
    const result = await api.getRecordings(session, siteId, 1);
    if (!result.ok) return { ok: false as const, error: result.error };
    const rows = projectRecordings(result.data);
    return {
      ok: true as const,
      data: needle
        ? rows.filter(
            (row) =>
              row.cameraName?.toLowerCase().includes(needle) ||
              row.location.toLowerCase().includes(needle),
          )
        : rows,
    };
  }, [api, session, siteId, needle]);

  return useResource<RecordingSummary[]>(loader, {
    deps: [siteId, needle],
    isEmpty: (rows) => rows.length === 0,
  });
}
```

```ts
// apps/mobile/src/redesign-v2/more/useNotifications.ts
import { useCallback, useState } from 'react';

import type { AuthSession, MobileNotification, VeyvizApiPorts } from '../../services/veyvizPorts';
import { useResource } from '../state/useResource';
import {
  projectNotifications, projectReports,
  type NotificationRowModel, type ReportRowModel,
} from './notificationProjection';

export function useNotifications(input: { api: VeyvizApiPorts; session: AuthSession }) {
  const { api, session } = input;
  const [reports, setReports] = useState<ReportRowModel[]>([]);

  const loader = useCallback(async () => {
    const result = await api.listNotifications(session);
    if (!result.ok) return { ok: false as const, error: result.error };
    const rows = result.data as MobileNotification[];
    // Reports are a view over the same fetch; there is no separate reports route.
    setReports(projectReports(rows));
    return { ok: true as const, data: projectNotifications(rows) };
  }, [api, session]);

  const list = useResource<NotificationRowModel[]>(loader, {
    isEmpty: (rows) => rows.length === 0,
  });

  return { list, reports };
}
```

- [ ] **Step 5: Write `MoreNavigator.tsx`**

```tsx
// apps/mobile/src/redesign-v2/more/MoreNavigator.tsx
import React, { useCallback, useEffect, useState } from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import type { ExpoRecordingPlaybackRuntime } from '../../services/mobileRecordingPlaybackRuntime';
import type { AuthSession, VeyvizApiPorts } from '../../services/veyvizPorts';
import type { BiometricSessionStore } from '../auth/biometricStore';
import { resolveAvailability } from '../auth/biometricState';
import { useScope } from '../state/ScopeContext';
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

const Stack = createNativeStackNavigator();

const APP_VERSION = process.env.EXPO_PUBLIC_MOBILE_APP_VERSION ?? '0.0.0';

export function MoreNavigator({
  api, session, playbackRuntime, biometric, biometricCapability,
  onRequestReauth, onSignOut, onOpenAccount,
}: {
  api: VeyvizApiPorts;
  session: AuthSession;
  playbackRuntime: ExpoRecordingPlaybackRuntime;
  biometric: BiometricSessionStore;
  biometricCapability: { hasHardware: boolean; isEnrolled: boolean };
  /** Resolves true only when the user proved identity by biometric or password. */
  onRequestReauth: () => Promise<boolean>;
  onSignOut: () => void;
  onOpenAccount: () => void;
}) {
  const { scope } = useScope();
  const siteId = scope.kind === 'site' ? scope.siteId : undefined;

  const [search, setSearch] = useState('');
  const [recording, setRecording] = useState<RecordingSummary | null>(null);
  const [source, setSource] = useState<{ uri: string } | undefined>(undefined);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [biometricEnabled, setBiometricEnabled] = useState(false);
  const [unlockDelayMs, setUnlockDelayMs] = useState(0);

  const recordings = useRecordings({ api, session, siteId, search });
  const { list: notifications, reports } = useNotifications({ api, session });
  const biometricAvailable = resolveAvailability(biometricCapability) === 'available';

  useEffect(() => {
    let cancelled = false;
    void biometric.isEnabled().then((enabled) => {
      if (!cancelled) setBiometricEnabled(enabled);
    });
    return () => {
      cancelled = true;
    };
  }, [biometric]);

  const openRecording = useCallback(
    async (selected: RecordingSummary) => {
      setRecording(selected);
      setSource(undefined);
      setPlaybackError(null);
      const result = await playbackRuntime.startPlayback({
        session,
        recordingId: selected.id,
      });
      if (result.ok) setSource({ uri: result.data.uri });
      else setPlaybackError('unavailable');
    },
    [playbackRuntime, session],
  );

  const toggleBiometric = useCallback(
    async (next: boolean, needsReauth: boolean) => {
      // Removing the protection must be proved first. Enabling it need not be.
      if (needsReauth && !(await onRequestReauth())) return;
      if (next) {
        await biometric.enable(session);
      } else {
        await biometric.disable();
      }
      setBiometricEnabled(next);
    },
    [biometric, session, onRequestReauth],
  );

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="MoreHub">
        {({ navigation }) => (
          <MoreHubScreen
            onOpen={(screen) => navigation.navigate(screen)}
            onOpenAccount={onOpenAccount}
            sites={[]}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="Recordings">
        {({ navigation }) => (
          <RecordingsScreen
            onChangeSearch={setSearch}
            onOpenAccount={onOpenAccount}
            onOpenRecording={(selected) => {
              void openRecording(selected);
              navigation.navigate('RecordingPlayer');
            }}
            onRetry={recordings.reload}
            search={search}
            sites={[]}
            state={recordings}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="RecordingPlayer">
        {({ navigation }) =>
          recording ? (
            <RecordingPlayerScreen
              error={playbackError}
              onClose={() => navigation.goBack()}
              onRetry={() => void openRecording(recording)}
              recording={recording}
              source={source}
            />
          ) : null
        }
      </Stack.Screen>

      <Stack.Screen name="Notifications">
        {({ navigation }) => (
          <NotificationsScreen
            onMarkAllRead={() => {
              void api.markAllNotificationsRead(session).then(() => notifications.reload());
            }}
            onOpenAccount={onOpenAccount}
            onOpenNotification={(row) => {
              // A notification with no routable target goes nowhere rather than guessing.
              if (!row.destination) return;
              navigation.navigate(
                row.destination.screen as never,
                row.destination.params as never,
              );
            }}
            onRetry={notifications.reload}
            sites={[]}
            state={notifications}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="Reports">
        {() => (
          <ReportsScreen
            onOpenAccount={onOpenAccount}
            onRetry={notifications.reload}
            sites={[]}
            state={{ ...notifications, data: reports }}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="Settings">
        {() => (
          <SettingsScreen
            appVersion={APP_VERSION}
            biometricAvailable={biometricAvailable}
            biometricEnabled={biometricEnabled}
            notificationsSupported
            onChangeUnlockDelay={setUnlockDelayMs}
            onClearCache={() => undefined}
            onOpenAccount={onOpenAccount}
            onOpenPrivacy={() => undefined}
            onOpenSupport={() => undefined}
            onSignOut={onSignOut}
            onToggleBiometric={(next, needsReauth) => void toggleBiometric(next, needsReauth)}
            sites={[]}
            unlockDelayMs={unlockDelayMs}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="Help">
        {() => (
          <HelpScreen
            onCopyReference={() => undefined}
            onOpenAccount={onOpenAccount}
            sites={[]}
            // Identifies the session for support without exposing any secret.
            supportReference={(session.sessionId ?? '').slice(0, 8).toUpperCase() || 'Unavailable'}
          />
        )}
      </Stack.Screen>
    </Stack.Navigator>
  );
}
```

  `startPlayback`'s exact result shape is `MobileApiResult<PrivateRecordingVideoSource>`; read
  `src/services/mobileRecordingPlaybackRuntime.ts` and match the field that carries the local URI.

  `onRequestReauth` is supplied by `RedesignV2App` and wired to the auth controller's `unlock`, so
  the confirmation uses the same biometric prompt as the lock screen. It must resolve `false` on
  cancellation, so a cancelled confirmation leaves the protection switched on.

  `onClearCache`, `onOpenPrivacy` and `onOpenSupport` are wired in the release-readiness plan
  alongside `clearLocalState` and the static policy screens; leaving them inert here would ship dead
  controls, so do not mount Settings for customers until they are connected.

- [ ] **Step 6: Mount on the More tab**

  In `AppTabs.tsx`, replace the `More` placeholder with `MoreNavigator`, threading `api`, `session`,
  `playbackRuntime`, `biometric`, `biometricCapability`, `onRequestReauth`, `onSignOut` and
  `onOpenAccount` from `RedesignV2App`.

- [ ] **Step 7: Run the full suite and verify it passes**

  Run: `cd apps/mobile && pnpm run test:all`
  Expected: PASS, including every pre-existing v1 test.

- [ ] **Step 8: Commit**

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

  Confirm recordings list with human durations; a recording that is preparing or expired cannot be
  opened and says why; a ready recording plays; and no URL or storage path appears on screen.

- [ ] **Step 2: Verify notifications and reports**

  Confirm unread notifications are visually and audibly distinct, tapping one lands on the right
  screen, and Mark all as read works. On Reports, confirm the wording never claims delivery, and that
  there is no send action anywhere.

- [ ] **Step 3: Verify the fingerprint controls**

  Turn fingerprint unlock **off** and confirm the app demands biometric or password confirmation
  before it does so. Turn it back **on** and confirm no confirmation is demanded. Change
  `Require unlock` and confirm the app relocks after the chosen delay. On a device with no enrolled
  fingerprint, confirm both rows are absent rather than disabled.

- [ ] **Step 4: Verify sign out**

  Sign out and confirm the app returns to account discovery and that relaunching does not restore
  the session.

- [ ] **Step 5: Verify accessibility**

  At font scale 2.0 with TalkBack on, confirm no text overlaps or clips on any More screen, every
  switch announces its state, and hardware Back walks the stack back correctly.

- [ ] **Step 6: Record results and commit**

  Append a `More` section to `apps/mobile/src/redesign-v2/README.md`.

```bash
git add apps/mobile/src/redesign-v2/README.md
git commit -m "docs(mobile): record v2 more tab device verification"
```

---

## Follow-on plan

- Responsive, accessibility and release readiness: the 360 / 393 / 800 sweep, font scale 2.0,
  TalkBack, screenshots, and the v1 cutover decision.
