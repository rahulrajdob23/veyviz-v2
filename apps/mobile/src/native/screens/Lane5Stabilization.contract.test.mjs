import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('Analytics selector exposes only capability-backed sections and hides pending actions', async () => {
  const analytics = await source('./AnalyticsScreen.tsx');
  assert.match(analytics, /enabledSections\?: readonly AnalyticsSection\[\]/);
  assert.match(analytics, /ANALYTICS-SECTION-SELECTOR/);
  assert.match(analytics, /status !== 'unavailable'/);
  assert.doesNotMatch(analytics, /View Visit List \(Pending\)|Export Report \(Pending\)|Person Watchlist/);
});

test('LNPR hides unsupported analytics and export while preserving canonical query identity', async () => {
  const [screen, adapter] = await Promise.all([
    source('./LnprScreen.tsx'),
    source('../presenters/mobileLnprQueryIntent.ts'),
  ]);
  assert.match(screen, /props\.onAnalyticsPress \? <View/);
  assert.doesNotMatch(screen, /LNPR analytics unavailable|\(UNAVAILABLE\)|EXPORT/);
  for (const field of ['cameraResourceId', 'siteId', 'floorId', 'zoneId', 'status', 'from', 'to', 'page', 'pageSize']) assert.match(adapter, new RegExp(`readonly ${field}\\?`));
  assert.match(adapter, /cameraId: clean\(intent\.cameraResourceId\)/);
  assert.match(adapter, /disposition: clean\(intent\.status\)/);
});

test('Settings and notification resolver hide unsupported features and expose truthful failures', async () => {
  const [settings, resolver] = await Promise.all([
    source('./SettingsScreen.tsx'),
    source('./NotificationResolverScreen.tsx'),
  ]);
  assert.doesNotMatch(settings, /title="Active sessions"|title="Administration"|title="Appearance"/);
  assert.match(settings, /\{props\.pushAvailable \? \(/);
  assert.doesNotMatch(settings, /Unavailable in this build.*Background notifications/s);
  assert.match(resolver, /'offline'/);
  assert.match(resolver, /'wrong-tenant'/);
  assert.match(resolver, /Different workspace/);
  assert.match(resolver, /Reconnect before opening this protected notification/);
});