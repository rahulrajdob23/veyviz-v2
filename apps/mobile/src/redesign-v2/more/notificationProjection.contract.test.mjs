import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/more/notificationProjection.ts');

const NAMES = {
  camera: new Map([['camera-1', 'Loading Dock']]),
  site: new Map([['site-1', 'Apex Warehouse']]),
  zone: new Map([['zone-1', 'Bay 4']]),
};

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function baseNotification(overrides) {
  return {
    id: 'note-1',
    type: 'alert',
    title: 'Original title',
    message: 'Original message',
    source: 'server',
    resource: { resourceType: 'alert', resourceId: 'alert-1' },
    scope: { cameraId: 'camera-1' },
    category: 'security',
    occurredAt: '2026-07-26T11:00:00.000Z',
    severity: 'high',
    read: false,
    ...overrides,
  };
}

test('an older alert notification uses safe copy and keeps its real destination', () => {
  const item = m.projectNotification(baseNotification(), NAMES);
  assert.equal(item.title, 'Alert type unavailable');
  assert.equal(item.message, 'Open the alert to review current authorized details.');
  assert.equal(item.isReportDelivery, false);
  assert.deepEqual(plain(item.destination), {
    tab: 'Alerts',
    screen: 'AlertDetail',
    params: { alertId: 'alert-1' },
  });
});

test('a report-delivery notification gets neutral copy when no outcome was provided', () => {
  const item = m.projectNotification(
    baseNotification({
      resource: { resourceType: 'report-delivery', resourceId: 'report-1' },
      severity: 'critical',
      title: 'raw title should be overridden',
      message: 'raw message should be overridden',
    }),
    NAMES,
  );
  assert.equal(item.title, 'Report handoff status unknown');
  assert.ok(item.message.includes('No delivery outcome was provided'));
  assert.equal(item.isReportDelivery, true);
});

test('reports are read-only: no delivery outcome is produced, in words or in colour', () => {
  // Reports are set up and sent on the website. The phone neither requests one
  // nor sends one, so it has no standing to say what became of it. These are
  // the only three severities a report delivery can arrive with: the owner
  // service maps accepted to info, retrying to warning and failed to critical
  // (alert-fact-consumer.service.ts:240), so severity IS the outcome in
  // disguise and the dot must not repaint what the copy withholds.
  for (const severity of ['info', 'warning', 'critical']) {
    const item = m.projectNotification(
      baseNotification({
        resource: { resourceType: 'report-delivery', resourceId: 'report-1' },
        severity,
      }),
      NAMES,
    );
    assert.equal(item.title, 'Report handoff status unknown');
    assert.equal(item.tone, 'neutral');
    assert.ok(!/accepted|delivered|sent|failed|retry/i.test(item.title + item.message));
  }
  // An alert at the same severity still colours, so the rule above is about
  // reports rather than a flattened palette.
  assert.equal(
    m.projectNotification(baseNotification({ severity: 'critical' }), NAMES).tone,
    'danger',
  );
});

test('a report-delivery notification has no destination, since nothing registers a report-delivery screen', () => {
  const item = m.projectNotification(
    baseNotification({ resource: { resourceType: 'report-delivery', resourceId: 'report-1' } }),
    NAMES,
  );
  assert.equal(item.destination, null);
});

test('read and occurredAt pass through unchanged', () => {
  const item = m.projectNotification(
    baseNotification({ read: true, occurredAt: undefined }),
    NAMES,
  );
  assert.equal(item.read, true);
  assert.equal(item.occurredAt, null);
});

test('projectNotifications maps every row in order', () => {
  const items = m.projectNotifications(
    [baseNotification({ id: 'a' }), baseNotification({ id: 'b' })],
    NAMES,
  );
  assert.deepEqual(
    items.map((i) => i.id),
    ['a', 'b'],
  );
});

test('the where line names the place, and never falls back to an identifier', () => {
  const named = m.projectNotification(
    baseNotification({ scope: { cameraId: 'camera-1', siteId: 'site-1', zoneId: 'zone-1' } }),
    NAMES,
  );
  assert.equal(named.where, 'Apex Warehouse · Bay 4 · Loading Dock');

  // A level that cannot be named is dropped, not printed as its id.
  const partial = m.projectNotification(
    baseNotification({ scope: { cameraId: 'camera-1', siteId: 'site-unknown' } }),
    NAMES,
  );
  assert.equal(partial.where, 'Loading Dock');
  assert.ok(!partial.where.includes('site-unknown'));

  // Nothing resolvable at all is null, so the row omits the line entirely.
  const none = m.projectNotification(
    baseNotification({ scope: { cameraId: 'camera-unknown' } }),
    NAMES,
  );
  assert.equal(none.where, null);

  // A report delivery carries no camera, so its lifecycle message is the only
  // second line it can have.
  const report = m.projectNotification(
    baseNotification({
      resource: { resourceType: 'report-delivery', resourceId: 'report-1' },
      scope: { cameraId: null },
    }),
    NAMES,
  );
  assert.equal(report.where, null);
});

test('severity decides the dot colour, and an unknown severity is never escalated', () => {
  assert.equal(m.notificationTone('critical'), 'danger');
  // High is not Critical. While both painted the same dot, a night of routine
  // High notifications looked exactly like the arrival of the one that was not.
  assert.equal(m.notificationTone('high'), 'dangerHigh');
  assert.notEqual(m.notificationTone('high'), m.notificationTone('critical'));
  assert.equal(m.notificationTone('medium'), 'warning');
  assert.equal(m.notificationTone('low'), 'neutral');
  assert.equal(m.notificationTone('something-new'), 'neutral');
  assert.equal(m.notificationTone(undefined), 'neutral');

  assert.equal(
    m.projectNotification(baseNotification({ severity: 'critical' }), NAMES).tone,
    'danger',
  );
});

test('a camera, recording or lnpr notification resolves to its own registered destination', () => {
  const camera = m.projectNotification(
    baseNotification({ resource: { resourceType: 'camera', resourceId: 'camera-9' } }),
    NAMES,
  );
  assert.deepEqual(plain(camera.destination), {
    tab: 'Live',
    screen: 'CameraDetail',
    params: { cameraId: 'camera-9' },
  });

  const recording = m.projectNotification(
    baseNotification({ resource: { resourceType: 'recording', resourceId: 'rec-9' } }),
    NAMES,
  );
  assert.deepEqual(plain(recording.destination), {
    tab: 'More',
    screen: 'RecordingPlayer',
    params: { recordingId: 'rec-9' },
  });

  const lnpr = m.projectNotification(
    baseNotification({ resource: { resourceType: 'lnpr', resourceId: 'visit-9' } }),
    NAMES,
  );
  assert.deepEqual(plain(lnpr.destination), {
    tab: 'Plates',
    screen: 'VehicleVisitDetail',
    params: { visitId: 'visit-9' },
  });
});

test('inbox uses current configured labels exactly and retains leading replay evidence', () => {
  const item = m.projectNotification(baseNotification({ alertType: 'ai_rule_restricted_presence', typeLabel: 'zone_custom_1', title: 'TEST REPLAY - earlier title' }), NAMES);
  assert.equal(item.title, 'TEST REPLAY — zone_custom_1');
  assert.ok(item.message.startsWith('TEST REPLAY'));
  assert.equal(m.projectNotification(baseNotification({ alertType: 'ai_rule_restricted_presence' }), NAMES).title, 'Restricted zone presence');
});

test('unavailable legacy replay context is visible instead of implying a live alert', () => {
  const item = m.projectNotification(baseNotification({ replayContextUnavailable: true }), NAMES);
  assert.ok(item.message.includes('Test/replay context unavailable'));
});
