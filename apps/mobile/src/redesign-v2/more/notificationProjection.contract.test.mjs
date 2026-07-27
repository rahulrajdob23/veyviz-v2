import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/more/notificationProjection.ts');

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

test('a non report-delivery notification passes its own title, message and a real destination', () => {
  const item = m.projectNotification(baseNotification());
  assert.equal(item.title, 'Original title');
  assert.equal(item.message, 'Original message');
  assert.equal(item.isReportDelivery, false);
  assert.deepEqual(plain(item.destination), {
    tab: 'Alerts',
    screen: 'AlertDetail',
    params: { alertId: 'alert-1' },
  });
});

test('a report-delivery notification gets its lifecycle copy, not its own title/message', () => {
  const item = m.projectNotification(
    baseNotification({
      resource: { resourceType: 'report-delivery', resourceId: 'report-1' },
      severity: 'critical',
      title: 'raw title should be overridden',
      message: 'raw message should be overridden',
    }),
  );
  assert.equal(item.title, 'Report delivery failed');
  assert.ok(item.message.includes('provider handoff failed'));
  assert.equal(item.isReportDelivery, true);
});

test('a report-delivery notification has no destination, since nothing registers a report-delivery screen', () => {
  const item = m.projectNotification(
    baseNotification({ resource: { resourceType: 'report-delivery', resourceId: 'report-1' } }),
  );
  assert.equal(item.destination, null);
});

test('read and occurredAt pass through unchanged', () => {
  const item = m.projectNotification(baseNotification({ read: true, occurredAt: undefined }));
  assert.equal(item.read, true);
  assert.equal(item.occurredAt, null);
});

test('projectNotifications maps every row in order', () => {
  const items = m.projectNotifications([
    baseNotification({ id: 'a' }),
    baseNotification({ id: 'b' }),
  ]);
  assert.deepEqual(
    items.map((i) => i.id),
    ['a', 'b'],
  );
});

test('a camera, recording or lnpr notification resolves to its own registered destination', () => {
  const camera = m.projectNotification(
    baseNotification({ resource: { resourceType: 'camera', resourceId: 'camera-9' } }),
  );
  assert.deepEqual(plain(camera.destination), {
    tab: 'Live',
    screen: 'CameraDetail',
    params: { cameraId: 'camera-9' },
  });

  const recording = m.projectNotification(
    baseNotification({ resource: { resourceType: 'recording', resourceId: 'rec-9' } }),
  );
  assert.deepEqual(plain(recording.destination), {
    tab: 'More',
    screen: 'RecordingPlayer',
    params: { recordingId: 'rec-9' },
  });

  const lnpr = m.projectNotification(
    baseNotification({ resource: { resourceType: 'lnpr', resourceId: 'visit-9' } }),
  );
  assert.deepEqual(plain(lnpr.destination), {
    tab: 'Insights',
    screen: 'VehicleVisitDetail',
    params: { visitId: 'visit-9' },
  });
});
