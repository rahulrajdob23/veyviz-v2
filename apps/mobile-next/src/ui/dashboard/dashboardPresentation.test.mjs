import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const currentDir = fileURLToPath(new URL('.', import.meta.url));
const route = readFileSync(
  resolve(currentDir, '..', '..', '..', 'app', '(tabs)', 'dashboard.tsx'),
  'utf8',
);
const presentation = readFileSync(resolve(currentDir, 'DashboardPresentation.tsx'), 'utf8');

test('Dashboard route preserves owner loading, exact routes, and shared Live coordinator', () => {
  assert.match(route, /api\.getDashboard\(currentSession, currentSiteId\)/);
  assert.match(route, /liveCoordinator\.setVisibleCameras\(\s*'dashboard'/);
  assert.match(route, /observeLiveStream\(preview\.identity\.resourceId\)/);
  for (const action of ['analytics', 'online', 'attention', 'incidents', 'recordings']) {
    assert.match(route, new RegExp(`dashboardDestination\\('${action}'\\)`));
  }
  assert.match(route, /liveCameraDestination\(state\.preview\.identity\.resourceId\)/);
});

test('Dashboard route delegates to the C01 presentation without malformed emoji or raw card styles', () => {
  assert.match(route, /<DashboardWorkspace/);
  assert.doesNotMatch(route, /DashboardCard|StyleSheet\.create|headerActionText/);
  assert.doesNotMatch(route, /[^\x00-\x7F]/);
});

test('C01 presentation keeps authoritative totals and omits unavailable incident or LNPR rows', () => {
  assert.match(presentation, /dashboardTotalLabel\(/);
  assert.match(presentation, /dashboardSectionSummary\(/);
  assert.match(presentation, /Critical Now/);
  assert.match(presentation, /Active Feeds/);
  assert.match(presentation, /Active Incidents/);
  assert.match(presentation, /OPERATIONAL ANALYTICS/);
  assert.doesNotMatch(
    presentation,
    /Perimeter Gate 4 Breach|Suspicious Vehicle Loitering|RECENT LNPR HITS/,
  );
});
