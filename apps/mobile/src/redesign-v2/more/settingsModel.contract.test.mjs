import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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

test('translated settings keep semantic choices and supply numeric plural counts', () => {
  const calls = [];
  const translate = (key, options) => { calls.push([key, options]); return key === 'lightMode' ? 'الوضع الفاتح' : key; };
  assert.equal(m.themeToggleLabel('dark', translate), 'الوضع الفاتح');
  m.unlockDelayLabel('fiveMinutes', translate);
  assert.equal(calls[1][0], 'delayMinute');
  assert.equal(calls[1][1].count, 5);
  assert.equal(m.nextTheme('dark'), 'light');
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
  assert.ok(/does not confirm notification delivery/i.test(m.NOTIFICATION_DELIVERY_NOTE));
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

test('a store that never held a choice gets the product default, one minute', async () => {
  const read = await m.readUnlockDelay({ getItemAsync: async () => null });
  assert.equal(read.option, m.DEFAULT_UNLOCK_DELAY);
  assert.equal(read.option, 'oneMinute');
  assert.equal(read.unreadable, false);
});

test('a stored choice is returned as stored, and junk falls back to the default', async () => {
  const read = await m.readUnlockDelay({ getItemAsync: async () => 'fifteenMinutes' });
  assert.equal(read.option, 'fifteenMinutes');
  assert.equal(read.unreadable, false);
  const junk = await m.readUnlockDelay({ getItemAsync: async () => 'later' });
  assert.equal(junk.option, m.DEFAULT_UNLOCK_DELAY);
  assert.equal(junk.unreadable, false);
});

test('a store that cannot be read fails closed to no grace at all, and says so', async () => {
  // A rejection cannot prove the owner asked for a longer grace. Answering
  // 'oneMinute' here hands a phone deliberately set to lock immediately sixty
  // seconds of open access, silently.
  const read = await m.readUnlockDelay({
    getItemAsync: async () => {
      throw new Error('Could not decrypt the value for key');
    },
  });
  assert.equal(read.option, m.UNREADABLE_UNLOCK_DELAY);
  assert.equal(read.option, 'immediately');
  assert.equal(m.unlockDelayMs(read.option), 0);
  // The caller has to be able to tell a failed read from a real choice, or the
  // chip it draws claims to be the owner's answer.
  assert.equal(read.unreadable, true);
});

test('a failed write of the unlock delay is reported, never swallowed', async () => {
  const written = [];
  const saved = await m.writeUnlockDelay(
    { setItemAsync: async (key, value) => void written.push([key, value]) },
    'fiveMinutes',
  );
  assert.equal(saved, true);
  assert.deepEqual(written, [[m.UNLOCK_DELAY_KEY, 'fiveMinutes']]);

  const refused = await m.writeUnlockDelay(
    {
      setItemAsync: async () => {
        throw new Error('Secure storage is unavailable.');
      },
    },
    'fiveMinutes',
  );
  assert.equal(refused, false);
});

test('the two failure sentences name what is in force, not just that something went wrong', () => {
  assert.match(m.UNLOCK_DELAY_UNREADABLE_NOTE, /could not be read/i);
  assert.match(m.UNLOCK_DELAY_UNREADABLE_NOTE, /straight away/i);
  assert.match(m.UNLOCK_DELAY_SAVE_FAILED_BODY, /not saved/i);
  assert.match(m.UNLOCK_DELAY_SAVE_FAILED_BODY, /still in force/i);
  for (const copy of [
    m.UNLOCK_DELAY_UNREADABLE_NOTE,
    m.UNLOCK_DELAY_SAVE_FAILED_TITLE,
    m.UNLOCK_DELAY_SAVE_FAILED_BODY,
  ]) {
    assert.ok(!copy.includes(m.UNLOCK_DELAY_KEY), 'copy leaks the storage key');
    assert.ok(!/immediately|oneMinute|fiveMinutes/.test(copy), 'copy leaks a raw option key');
  }
});

test('the Settings screen puts the chip back when the write did not land', async () => {
  const source = await readFile(new URL('./SettingsScreen.tsx', import.meta.url), 'utf8');
  // The chip moves before the write settles, so a swallowed failure leaves the
  // screen stating a security setting that was never stored.
  assert.match(source, /const previous = unlockDelay;/);
  assert.match(source, /writeUnlockDelay\(flagStorage, option\)\.then\(\(saved\) => \{/);
  assert.match(source, /setUnlockDelay\(previous\);/);
  assert.match(
    source,
    /Alert\.alert\(t\('unlockSaveFailedTitle'\), t\('unlockSaveFailedBody'\)\)/,
  );
  // The old shape: fire and forget, failure discarded.
  assert.doesNotMatch(source, /setItemAsync\(UNLOCK_DELAY_KEY, option\)\.catch/);
  // An unreadable store is surfaced rather than painted as a choice.
  assert.match(source, /\{unlockDelayUnreadable \? \(/);
  assert.match(source, /\{t\('unlockUnreadable'\)\}/);
});

test('the app applies the same unlock delay the Settings chip shows', async () => {
  const source = await readFile(new URL('../RedesignV2App.tsx', import.meta.url), 'utf8');
  // One reader for both, so the failure fallback cannot drift apart between the
  // screen that draws the choice and the controller that enforces it.
  assert.match(source, /readUnlockDelay\(createBiometricFlagStorage\(\)\)/);
  assert.match(source, /unlockDelayMs\(stored \?\? DEFAULT_UNLOCK_DELAY\)/);
  assert.doesNotMatch(source, /getItemAsync\(UNLOCK_DELAY_KEY\)/);
});
