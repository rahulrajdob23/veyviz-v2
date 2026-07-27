// apps/mobile/src/redesign-v2/navigation/linking.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { resolveNotificationRoute } = loadServiceModule('../redesign-v2/navigation/linking.ts');
const { REGISTERED_ROUTES, TAB_ORDER, TAB_ICONS } = loadServiceModule(
  '../redesign-v2/navigation/routes.ts',
);

// assert.deepEqual fails across the vm realm boundary on structurally
// identical objects, so values are round-tripped through JSON first.
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

test('a notification tap resolves to the tab and screen that shows the evidence', () => {
  assert.deepEqual(plain(resolveNotificationRoute({ type: 'alert', id: 'alert-1' })), {
    tab: 'Alerts',
    screen: 'AlertDetail',
    params: { alertId: 'alert-1' },
  });
  assert.deepEqual(plain(resolveNotificationRoute({ type: 'camera', id: 'camera-1' })), {
    tab: 'Live',
    screen: 'CameraDetail',
    params: { cameraId: 'camera-1' },
  });
});

test('a recording notification targets the route the app really registers', () => {
  // The old table said 'RecordingDetail', which nothing registers, so the tap
  // silently did nothing. The registered screen is 'RecordingPlayer'.
  assert.deepEqual(plain(resolveNotificationRoute({ type: 'recording', id: 'rec-1' })), {
    tab: 'More',
    screen: 'RecordingPlayer',
    params: { recordingId: 'rec-1' },
  });
});

test('a vehicle notification names the tab that actually owns the screen', () => {
  // VehicleVisitDetail lives in the Insights stack, not in whichever stack is
  // doing the navigating.
  assert.deepEqual(plain(resolveNotificationRoute({ type: 'lnpr', id: 'visit-1' })), {
    tab: 'Insights',
    screen: 'VehicleVisitDetail',
    params: { visitId: 'visit-1' },
  });
});

test('an unroutable or identifier-less notification lands nowhere rather than guessing', () => {
  assert.equal(resolveNotificationRoute({ type: 'alert' }), null);
  assert.equal(resolveNotificationRoute({ type: 'unknown', id: 'x' }), null);
});

test('every notification destination names a route this app actually registers', () => {
  const cases = [
    { type: 'alert', id: 'x' },
    { type: 'recording', id: 'x' },
    { type: 'camera', id: 'x' },
    { type: 'lnpr', id: 'x' },
  ];
  for (const target of cases) {
    const destination = resolveNotificationRoute(target);
    assert.ok(destination, target.type);
    assert.ok(
      REGISTERED_ROUTES[destination.tab].includes(destination.screen),
      `${target.type} -> ${destination.tab}/${destination.screen} is not registered`,
    );
  }
});

test('the tab registry lists all five tabs, each with an icon', () => {
  assert.deepEqual(plain(TAB_ORDER), ['Home', 'Live', 'Alerts', 'Insights', 'More']);
  for (const name of TAB_ORDER) {
    assert.equal(typeof TAB_ICONS[name], 'string', name);
    assert.ok(TAB_ICONS[name].length > 0, name);
  }
});
