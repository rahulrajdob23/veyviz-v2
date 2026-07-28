import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/more/settingsModel.ts');
const auth = loadServiceModule('../redesign-v2/auth/biometricState.ts');

test('the Appearance row names the theme it would switch to, not the one in use', () => {
  // The design's own label: `s.theme==='dark' ? 'Light' : 'Dark'`
  // (Veyviz Mobile v2.dc.html line 1375), rendered as "{{ themeLabel }} mode".
  assert.equal(m.themeToggleLabel('dark'), 'Light mode');
  assert.equal(m.themeToggleLabel('light'), 'Dark mode');
  assert.equal(m.nextTheme('dark'), 'light');
  assert.equal(m.nextTheme('light'), 'dark');
});

test('a stored theme that is not one of the two schemes is ignored, never coerced', () => {
  for (const value of ['light', 'dark']) assert.equal(m.isThemeScheme(value), true, value);
  for (const value of [null, undefined, '', 'Dark', 'system', 0, {}]) {
    assert.equal(m.isThemeScheme(value), false, String(value));
  }
});

test('every unlock delay option has a human label with no raw key leaking through', () => {
  for (const option of m.UNLOCK_DELAY_OPTIONS) {
    const label = m.unlockDelayLabel(option);
    assert.equal(typeof label, 'string');
    assert.ok(label.length > 0);
    assert.ok(!label.includes('_'));
    assert.ok(!label.includes(option));
    // Four of these sit side by side in one 38dp chip row on a 360dp phone
    // (prototype 977-982). "After 15 minutes" does not fit a quarter of that.
    assert.ok(label.length <= 11, `"${label}" is too long for a quarter-width chip`);
  }
});

test('the build label states the app is a preview without inventing a version number', () => {
  // app.json says 0.1.0 and there is no expo-constants here; the design's
  // "2.0.0" is fiction, so no number is shown at all.
  assert.ok(m.APP_BUILD_LABEL.includes('preview'));
  assert.ok(!/\d+\.\d+\.\d+/.test(m.APP_BUILD_LABEL));
});

test('unlockDelayMs matches the shared GRACE_PERIODS values exactly, never a re-derived number', () => {
  for (const option of m.UNLOCK_DELAY_OPTIONS) {
    assert.equal(m.unlockDelayMs(option), auth.GRACE_PERIODS[option]);
  }
});

test('every notification switch names a real server preference key, in plain words', () => {
  // The server merges only the keys it recognises (preferenceNotificationPatch
  // in veyvizPorts.ts) and silently ignores the rest, so one wrong key would
  // flip on screen and change nothing at all. These four are that list.
  const keys = m.NOTIFICATION_PREF_ROWS.map((row) => row.key);
  assert.deepEqual(JSON.parse(JSON.stringify(keys)), [
    'criticalAlerts',
    'systemUpdates',
    'lnprHits',
    'backgroundPush',
  ]);
  for (const row of m.NOTIFICATION_PREF_ROWS) {
    assert.ok(!row.label.includes(row.key), `"${row.label}" leaks the raw key`);
    assert.ok(!/[_A-Z]{2}/.test(row.label));
    assert.ok(row.detail.length > 0);
  }
});

test('the notification section never claims anything will actually be delivered', () => {
  // Nothing on this handset is registered for push yet. The note has to say so,
  // or a switch left on is a promise the app cannot keep.
  assert.ok(/not switched on yet/i.test(m.NOTIFICATION_DELIVERY_NOTE));
  assert.ok(!/will be sent|you will receive|delivered to you/i.test(m.NOTIFICATION_DELIVERY_NOTE));
});

test('a preference the server did not send stays absent rather than defaulting to on or off', () => {
  const partial = m.readNotificationPreferences({ criticalAlerts: false, lnprHits: 'yes' });
  assert.deepEqual(JSON.parse(JSON.stringify(partial)), { criticalAlerts: false });
  assert.deepEqual(JSON.parse(JSON.stringify(m.readNotificationPreferences(undefined))), {});
  assert.deepEqual(JSON.parse(JSON.stringify(m.readNotificationPreferences(null))), {});
  const all = m.readNotificationPreferences({
    criticalAlerts: true,
    systemUpdates: false,
    lnprHits: true,
    backgroundPush: false,
    // Not a choice the owner makes, so it never becomes a switch.
    defaultCameraQuality: 'sd',
    autoStartLive: true,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(all)), {
    criticalAlerts: true,
    systemUpdates: false,
    lnprHits: true,
    backgroundPush: false,
  });
});

test('turning fingerprint unlock off requires confirmation, turning it on does not', () => {
  assert.equal(m.biometricToggleRequiresConfirmation(false), true);
  assert.equal(m.biometricToggleRequiresConfirmation(true), false);
});
