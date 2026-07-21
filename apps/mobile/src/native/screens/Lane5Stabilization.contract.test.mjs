import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = (path) => readFile(new URL(path, import.meta.url), 'utf8');

const analyticsIds = [
  'ANALYTICS-SECTION-SELECTOR',
  'ANALYTICS-SECTION-OVERVIEW',
  'ANALYTICS-SECTION-ALERTS',
  'ANALYTICS-SECTION-CAMERAS',
  'ANALYTICS-SECTION-OCCUPANCY',
  'ANALYTICS-SECTION-LNPR',
];
const lnprIds = [
  'LNPR-ANALYTICS-OPEN',
  'LNPR-FILTER-OPEN',
  'LNPR-FILTER-SEARCH',
  'LNPR-FILTER-STATUS',
  'LNPR-FILTER-ORDER',
  'LNPR-FILTER-SITE',
  'LNPR-FILTER-FLOOR',
  'LNPR-FILTER-ZONE',
  'LNPR-FILTER-CAMERA',
  'LNPR-FILTER-FROM',
  'LNPR-FILTER-TO',
];
const resolverIds = [
  'NOTIFICATION-RESOLVER-RESOLVING',
  'NOTIFICATION-RESOLVER-DEFERRED-AUTH',
  'NOTIFICATION-RESOLVER-SITE-SWITCH-REQUIRED',
  'NOTIFICATION-RESOLVER-RETRYABLE-ERROR',
  'NOTIFICATION-RESOLVER-OFFLINE',
  'NOTIFICATION-RESOLVER-WRONG-TENANT',
  'NOTIFICATION-RESOLVER-DENIED',
  'NOTIFICATION-RESOLVER-UNAVAILABLE',
];

test('every Analytics acceptance ID is locked to authoritative MobileCapabilities', async () => {
  const analytics = await source('./AnalyticsScreen.tsx');
  for (const id of analyticsIds) assert.match(analytics, new RegExp(`'${id}'`));
  assert.match(analytics, /mobileCapabilities\?: MobileAnalyticsCapabilities/);
  assert.match(analytics, /if \(props\.mobileCapabilities\)/);
  assert.match(analytics, /const selectedTab: OperationalTab = 'Dashboard'/);
  assert.doesNotMatch(analytics, /View Detailed Log|System Diagnostics & Device Health|DIAGNOSE/);
  assert.doesNotMatch(analytics, /\['Overview', 'Cameras', 'Network'\]/);
  assert.doesNotMatch(
    analytics,
    /title="Plate Category Breakdown"|title="Busiest Traffic Lanes"|title="Top Repeat Vehicles"/,
  );
  assert.doesNotMatch(analytics, /String\(props\.visits\.length\)|String\(loadedAlertTotal\)/);
  assert.match(analytics, /findOwnerMetric\(owner, \/total\.\*visit\|visit\.\*total\/i\)/);
  assert.match(analytics, /findOwnerMetric\(owner, \/total\.\*alert\|alert\.\*total\/i\)/);
  const nativeApp = await source('../NativeApp.tsx');
  assert.doesNotMatch(nativeApp, /LnprExportScreen|f12-lpr-export/);
  assert.doesNotMatch(analytics, /LnprExportScreen|Export Backend Pending/);
  assert.match(analytics, /capabilities\[analyticsCapabilityKey\(section\)\]/);
  assert.doesNotMatch(
    analytics,
    /View Visit List \(Pending\)|Export Report \(Pending\)|Person Watchlist/,
  );
});

test('every LNPR acceptance ID has a typed filter intent boundary', async () => {
  const [screen, adapter] = await Promise.all([
    source('./LnprScreen.tsx'),
    source('../presenters/mobileLnprQueryIntent.ts'),
  ]);
  for (const id of lnprIds) assert.match(screen + adapter, new RegExp(`['\"\x60]${id}`));
  for (const field of [
    'cameraResourceId',
    'siteId',
    'floorId',
    'zoneId',
    'status',
    'from',
    'to',
    'page',
    'pageSize',
  ])
    assert.match(adapter, new RegExp(`readonly ${field}\\?`));
  assert.match(screen, /filterIntent\?: MobileLnprQueryIntent/);
  assert.match(screen, /onFilterPress\?: \(intent: MobileLnprQueryIntent\)/);
  assert.match(screen, /props\.onFilterPress\?\.\(props\.filterIntent \?\? \{\}\)/);
  assert.match(adapter, /cameraId: clean\(intent\.cameraResourceId\)/);
  assert.match(adapter, /disposition: clean\(intent\.status\)/);
  assert.match(adapter, /mergeMobileLnprQueryIntent/);
  assert.match(screen, /!props\.onFilterPress && props\.onDispositionChange/);
  assert.match(screen, /!props\.onFilterPress && props\.onOrderChange/);
  assert.doesNotMatch(screen, /LNPR analytics unavailable|\(UNAVAILABLE\)|EXPORT/);
});

test('notification failures expose exact IDs, offline retry and wrong-tenant denial', async () => {
  const [screen, adapter] = await Promise.all([
    source('./NotificationResolverScreen.tsx'),
    source('../presenters/notificationResolverFailure.ts'),
  ]);
  for (const id of resolverIds) assert.match(adapter, new RegExp(`'${id}'`));
  assert.match(screen, /NOTIFICATION-RESOLVER-\$\{props\.state\.toUpperCase\(\)\}/);
  assert.match(adapter, /state: 'offline', retryable: true/);
  assert.match(adapter, /state: 'wrong-tenant', retryable: false/);
  assert.match(adapter, /state === 'retryable-error' \|\| state === 'offline'/);
  assert.match(
    screen,
    /props\.onRetry && \(props\.state === 'retryable-error' \|\| props\.state === 'offline'\)/,
  );
});

test('push settings use authoritative provider capability and exact acceptance ID', async () => {
  const settings = await source('./SettingsScreen.tsx');
  assert.match(settings, /pushProviderCapability\?: MobilePushProviderCapability/);
  assert.match(settings, /props\.pushProviderCapability\.status === 'available'/);
  assert.match(settings, /SETTINGS-NOTIFICATIONS-PUSH/);
  assert.match(settings, /mobilePushAvailable\(props\) \? \(/);
  assert.match(settings, /props\.notificationCategoryControlsAvailable \? \(/);
  assert.doesNotMatch(
    settings,
    /UnavailablePreferenceRow label="(?:High priority|Medium priority|Watchlist hits|Restricted entry)"/,
  );
  assert.doesNotMatch(
    settings,
    /title="Active sessions"|title="Administration"|title="Appearance"/,
  );
});
