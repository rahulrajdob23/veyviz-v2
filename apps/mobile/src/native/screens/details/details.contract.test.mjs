import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('./', import.meta.url);
const read = (name) => readFile(new URL(name, root), 'utf8');

test('shared detail state models every required boundary state', async () => {
  const source = await read('types.ts');
  for (const status of ['ready', 'loading', 'empty', 'denied', 'offline', 'error']) {
    assert.match(source, new RegExp(`status: '${status}'`));
  }
});

test('all native detail screens use the shared state-aware layout', async () => {
  const screens = [
    ['CameraDetailScreen.tsx', 'CameraDetailScreen'],
    ['AlertDetailScreen.tsx', 'AlertDetailScreen'],
    ['LnprEventDetailScreen.tsx', 'LnprEventDetailScreen'],
    ['RecordingDetailScreen.tsx', 'RecordingDetailScreen'],
  ];
  for (const [file, symbol] of screens) {
    const source = await read(file);
    assert.match(source, new RegExp(`export function ${symbol}`));
    assert.match(source, /<DetailScreenLayout/);
    assert.match(source, /state\.status === 'ready'/);
  }
});

test('detail state UI exposes retry, access, offline, and error semantics', async () => {
  const source = await read('DetailPrimitives.tsx');
  assert.match(source, /Access restricted/);
  assert.match(source, /Request access/);
  assert.match(source, /Connection lost/);
  assert.match(source, /Retry connection/);
  assert.match(source, /Unable to load detail/);
  assert.match(source, /accessibilityLiveRegion="polite"/);
});

test('camera detail hides diagnostics and exposes exact alert and recording links', async () => {
  const source = await read('CameraDetailScreen.tsx');
  assert.doesNotMatch(source, /onDiagnostics|Diagnostics \(Unavailable\)|label="Diagnostics"/);
  assert.match(source, /onViewAlerts \? <ActionButton label="Alerts"/);
  assert.match(source, /onViewRecordings \? <ActionButton label="Recordings"/);
  assert.match(source, /onRecentAlertPress\?\.\(alert\.id\)/);
  assert.match(source, /accessibilityRole="button"/);
  assert.match(source, /No recent alerts in the current authorized camera scope/);
  assert.doesNotMatch(source, /label="Refresh status"/);
  assert.match(source, /topologyDisplayLocation/);
  assert.match(source, /Camera location \$\{locationLabel\}/);
});

test('LNPR detail distinguishes standard visits from critical triage without inert controls', async () => {
  const source = await read('LnprEventDetailScreen.tsx');

  assert.match(source, /variant\?: 'standard' \| 'critical'/);
  assert.match(source, /critical \? 'Triage data' : 'Visit data'/);
  assert.match(source, /!critical && onShare \? \(/);
  assert.match(source, /onReviewEvidence && event\.evidence\?\.state === 'available' \? \(/);
  assert.match(source, /event\.evidence\?\.state === 'available'/);
  assert.match(source, /critical && onFlag \? \(/);
  assert.match(source, /onViewProfile \? \(/);
  assert.match(source, /onDismissMatch \? \(/);
  assert.match(source, /onSightingPress \? \(/);
  assert.match(source, /accessibilityLabel=\{\`Open sighting at/);
  assert.doesNotMatch(source, /\bREC\b|recording indicator/i);
});
