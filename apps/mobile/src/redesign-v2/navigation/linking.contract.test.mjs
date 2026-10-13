// apps/mobile/src/redesign-v2/navigation/linking.contract.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { resolveNotificationRoute, buildLinkingConfig } = loadServiceModule(
  '../redesign-v2/navigation/linking.ts',
);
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
  // VehicleVisitDetail lives in the Plates stack, not in whichever stack is
  // doing the navigating. It used to name an 'Insights' tab, which the design
  // does not have at all.
  assert.deepEqual(plain(resolveNotificationRoute({ type: 'lnpr', id: 'visit-1' })), {
    tab: 'Plates',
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

test('every web address the installed app claims is one it can actually route', () => {
  // Three separate registrations of the same fact: the iOS entitlement, the
  // Android intent filter, and this list. Miss one and the tap is accepted and
  // then goes nowhere, which looks to the owner like the app ignoring them. The
  // staging address is here because that is the environment being stood up; the
  // production one stays because one binary is built for both.
  const app = JSON.parse(fs.readFileSync(new URL('../../../app.json', import.meta.url), 'utf8'));
  const ios = app.expo.ios.associatedDomains.map((entry) => entry.replace('applinks:', '')).sort();
  const android = app.expo.android.intentFilters
    .flatMap((filter) => filter.data)
    .filter((entry) => entry.scheme === 'https')
    .map((entry) => entry.host)
    .sort();
  // plain() for the same cross-realm reason as everywhere else in this file.
  const routed = plain(buildLinkingConfig().prefixes)
    .filter((prefix) => prefix.startsWith('https://'))
    .map((prefix) => prefix.slice('https://'.length))
    .sort();

  assert.ok(routed.includes('staging.veyviz.com'), 'staging links would land nowhere');
  assert.deepEqual(ios, routed, 'iOS associatedDomains and the linking prefixes disagree');
  assert.deepEqual(android, routed, 'Android intentFilters and the linking prefixes disagree');
});

test('the tab bar is the five tabs the design defines, in the design order', () => {
  // 'Veyviz Mobile v2.dc.html' line 1315 defines tabDef once and explicitly.
  // The fourth tab is Plates. There is no Insights tab in the prototype at
  // all - Insights is a top-bar button opening an overlay - so this assertion
  // is the guard against that whole structure drifting back.
  assert.deepEqual(plain(TAB_ORDER), ['Home', 'Live', 'Alerts', 'Plates', 'More']);
  for (const name of TAB_ORDER) {
    assert.equal(typeof TAB_ICONS[name], 'string', name);
    assert.ok(TAB_ICONS[name].length > 0, name);
  }
});
