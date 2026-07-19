import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const settingsUrl = new URL('./SettingsScreen.tsx', import.meta.url);
const failureUrl = new URL('./FailureStateScreen.tsx', import.meta.url);

test('settings maps the Stitch H01-H18 families without inert unsupported controls', async () => {
  const source = await readFile(settingsUrl, 'utf8');

  for (const section of [
    'appearance',
    'notifications',
    'sessions',
    'security',
    'cache',
    'privacy',
    'help',
    'user-management',
    'watchlist-admin',
    'audit-log',
  ]) {
    assert.match(source, new RegExp(section));
  }
  assert.match(source, /Administration/);
  assert.match(source, /UnavailableSettingsFeature/);
  assert.match(source, /Quick actions/);
  assert.match(source, /Contact & diagnostics/);
  assert.match(source, /disabled[\s\S]*label=\{\x60\$\{selected\.action\} ? unavailable\x60\}/);
  assert.match(source, /user authority is not exposed to mobile/);
  assert.match(source, /watchlist administration is not exposed to mobile/);
  assert.match(source, /audit-log query authority is not exposed to mobile/);
  assert.doesNotMatch(source, /Sarah Jenkins|Marcus Cole|Elena Rostova|David Kim/);
});

test('failure states map the Stitch I01 I04 I05 I10 and I14 structures truthfully', async () => {
  const source = await readFile(failureUrl, 'utf8');

  for (const kind of [
    'offline',
    'generic-error',
    'permission-denied',
    'maintenance',
    'storage-full',
  ]) {
    assert.match(source, new RegExp(kind));
  }
  for (const panel of [
    'Cached data availability',
    'Connection diagnostics',
    'Security context',
    'System health',
    'Storage utilization',
  ]) {
    assert.match(source, new RegExp(panel));
  }
  assert.match(source, /useWindowDimensions/);
  assert.match(source, /width < 420 \|\| fontScale >= 1\.3/);
  assert.match(source, /accessibilityRole="alert"/);
  assert.match(
    source,
    /The Veyviz backend is currently being updated for better performance and security/,
  );
  assert.match(source, /Access Restricted/);
  assert.doesNotMatch(source, /65% Complete|128\.00 GB|Sarah Jenkins/);
});
