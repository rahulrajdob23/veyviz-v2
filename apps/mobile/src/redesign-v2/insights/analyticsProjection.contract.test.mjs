// apps/mobile/src/redesign-v2/insights/analyticsProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/insights/analyticsProjection.ts');
// loadServiceModule runs the module in its own vm context (a separate realm), so arrays
// and objects it returns are not `instanceof` this file's Array/Object even when every
// value inside is identical. assert.deepEqual (strict) treats that as a failure
// ("same structure but not reference-equal"). veyvizPorts.contract.test.mjs works around
// the same issue by round-tripping through JSON before comparing; do the same here.
const plain = (value) => JSON.parse(JSON.stringify(value));
// Copied verbatim from veyvizPorts.contract.test.mjs:117-169.
const response = {
  generatedAt: '2026-07-18T10:00:00.000Z',
  scope: {
    tenantId: 'tenant-a',
    siteId: 'site-1',
    cameraIds: ['camera-1'],
    window: '7d',
    from: '2026-07-17T10:00:00.000Z',
    to: '2026-07-18T10:00:00.000Z',
  },
  sections: {
    overview: {
      status: 'available',
      metrics: [{ key: 'totalVisitors', value: 14 }],
      points: [],
      buckets: [],
      cameras: [],
    },
    alerts: {
      status: 'available',
      metrics: [{ key: 'total', value: 3 }],
      points: [],
      buckets: [{ key: 'critical', value: 2, category: 'severity' }],
      cameras: [],
    },
    cameras: {
      status: 'available',
      metrics: [],
      points: [],
      buckets: [],
      cameras: [{ id: 'camera-1', name: 'Gate', status: 'online' }],
    },
    occupancy: {
      status: 'partial',
      reason: 'owner_unavailable',
      metrics: [{ key: 'currentOccupancy', value: 8 }],
      points: [],
      buckets: [],
      cameras: [],
    },
    lpr: {
      status: 'unavailable',
      reason: 'disabled',
      metrics: [],
      points: [],
      buckets: [],
      cameras: [],
    },
  },
};

test('the repo fixture projects exactly the sections the API reported', () => {
  assert.deepEqual(plain(m.projectAnalytics(response).map((section) => section.name)), [
    'overview',
    'alerts',
    'cameras',
    'occupancy',
  ]);
});
test('the unavailable section is removed from the layout entirely', () => {
  assert.equal(m.projectSection('lpr', response.sections.lpr).visible, false);
});
test('the partial section is shown and flagged as incomplete', () => {
  const section = m.projectSection('occupancy', response.sections.occupancy);
  assert.equal(section.visible, true);
  assert.equal(section.partial, true);
});
test('an available section is shown without a partial flag', () => {
  const section = m.projectSection('overview', response.sections.overview);
  assert.equal(section.visible, true);
  assert.equal(section.partial, false);
});
test('no diagnostic reason ever reaches customer copy', () => {
  const rendered = JSON.stringify(m.projectAnalytics(response));
  for (const reason of ['owner_unavailable', 'disabled', 'upstream_service_timeout']) {
    assert.equal(rendered.includes(reason), false, reason);
  }
  const other = m.projectSection('occupancy', {
    status: 'unavailable',
    reason: 'upstream_service_timeout',
    metrics: [],
    points: [],
    buckets: [],
    cameras: [],
  });
  assert.equal(JSON.stringify(other).includes('upstream_service_timeout'), false);
});
test('a missing section is treated as unavailable, not as empty data', () => {
  assert.equal(m.projectSection('occupancy', undefined).visible, false);
  assert.equal(m.projectSection('occupancy', null).visible, false);
});
test('camelCase keys the API actually sends become human labels', () => {
  const overview = m.projectSection('overview', response.sections.overview);
  assert.equal(overview.metrics[0].label, 'Visitors counted');
  const occupancy = m.projectSection('occupancy', response.sections.occupancy);
  assert.equal(occupancy.metrics[0].label, 'People now');
});
test('an unmapped key is de-slugged rather than shown raw, in either casing', () => {
  const section = m.projectSection('cameras', {
    status: 'available',
    metrics: [
      { key: 'cameras_online', value: 18 },
      { key: 'peakVehicleCount', value: 4 },
    ],
    points: [],
    buckets: [],
    cameras: [],
  });
  assert.equal(section.metrics[0].label, 'Cameras online');
  assert.equal(section.metrics[1].label, 'Peak vehicle count');
  for (const metric of section.metrics) {
    assert.equal(metric.label.includes('_'), false, metric.key);
    assert.equal(/[a-z][A-Z]/.test(metric.label), false, metric.key);
  }
});
test('a numeric metric renders as a number and a unit is appended', () => {
  assert.equal(m.formatMetricValue(18), '18');
  assert.equal(m.formatMetricValue(94, '%'), '94%');
});
test('a string metric is passed through rather than coerced', () => {
  assert.equal(m.formatMetricValue('Not measured'), 'Not measured');
});
test('an unreadable metric is a dash, never a zero', () => {
  assert.equal(m.formatMetricValue(undefined), '—');
  assert.equal(m.formatMetricValue(null), '—');
  assert.equal(m.formatMetricValue(Number.NaN), '—');
});
test('points are summed per bucket so a chart has one total per key', () => {
  const section = m.projectSection('alerts', {
    status: 'available',
    metrics: [],
    buckets: [],
    cameras: [],
    points: [
      { key: 'mon', values: { critical: 2, high: 1 } },
      { key: 'tue', values: { critical: 1 } },
    ],
  });
  assert.deepEqual(plain(section.points), [
    { key: 'mon', total: 3 },
    { key: 'tue', total: 1 },
  ]);
});
test('a section whose breakdown arrives as buckets still charts', () => {
  // The repo fixture's alerts section has points: [] and buckets: [{key:'critical', value:2}].
  // Reading only `points` renders an available section as a blank card.
  const section = m.projectSection('alerts', response.sections.alerts);
  // 'critical' is already a readable word, so it round-trips through humanizeKey
  // as 'Critical' - this alone would pass even with the raw key leaking through.
  assert.deepEqual(plain(section.points), [{ key: 'Critical', total: 2 }]);
});
test('a bucket-fallback key that is a real machine key is humanized, not shown raw', () => {
  // Unlike 'critical' above, this is an actual wire key (this file's own header
  // comment and alertProjection.ts both cite it as a leak already shipped once).
  // If sectionPoints ever regresses to `key: bucket.key` raw, this must fail.
  const section = m.projectSection('alerts', {
    status: 'available',
    metrics: [],
    points: [],
    cameras: [],
    buckets: [{ key: 'crowd_threshold_exceeded', value: 5, category: 'category' }],
  });
  assert.deepEqual(plain(section.points), [{ key: 'Crowd threshold exceeded', total: 5 }]);
  assert.equal(section.points[0].key.includes('_'), false);
});
test('a camera section with no metrics is summarised from the camera list it does carry', () => {
  const section = m.projectSection('cameras', response.sections.cameras);
  assert.deepEqual(plain(section.metrics.map((metric) => [metric.label, metric.value])), [
    ['Cameras online', '1'],
  ]);
});
test('degraded cameras are counted as their own state, never folded into offline', () => {
  const section = m.projectSection('cameras', {
    status: 'available',
    metrics: [],
    points: [],
    buckets: [],
    cameras: [
      { id: 'c1', status: 'online' },
      { id: 'c2', status: 'offline' },
      { id: 'c3', status: 'degraded' },
    ],
  });
  assert.deepEqual(plain(section.metrics.map((metric) => [metric.label, metric.value])), [
    ['Cameras online', '1'],
    ['Cameras offline', '1'],
    ['Cameras with a problem', '1'],
  ]);
});
test('a missing response yields nothing rather than an empty dashboard', () => {
  assert.deepEqual(plain(m.projectAnalytics(null)), []);
});
test('the all-sites scope asks for a site instead of reporting no activity', () => {
  const notice = m.analyticsScopeNotice(undefined);
  assert.ok(notice);
  assert.equal(notice.title, 'Choose a site to see insights');
  // The copy must name the control the user has to use, or it is a dead end.
  assert.match(notice.body, /site selector/i);
  assert.equal(m.analyticsScopeNotice(null).title, notice.title);
  // An empty string is not a site either; getAnalytics would throw on it.
  assert.equal(m.analyticsScopeNotice('').title, notice.title);
});
test('a chosen site produces no notice, so the dashboard renders', () => {
  assert.equal(m.analyticsScopeNotice('site-1'), null);
});
test("the plates section uses the design's own vehicle-activity wording, not a de-slugged key", () => {
  const section = m.projectSection('lpr', {
    status: 'available',
    metrics: [
      { key: 'totalVisits', value: 312 },
      { key: 'uniqueVehicles', value: 186 },
      { key: 'monitoredHits', value: 4 },
    ],
    points: [],
    buckets: [],
    cameras: [],
  });
  assert.deepEqual(plain(section.metrics.map((metric) => [metric.label, metric.value])), [
    ['visits', '312'],
    ['unique plates', '186'],
    ['watchlist matches', '4'],
  ]);
});
test('a watchlist match score never crosses into a projected section', () => {
  // No section on the wire carries a score field - this locks the composition
  // so nobody adds one later, by name, without touching this test.
  const rendered = JSON.stringify(m.projectAnalytics(response));
  assert.equal(/score/i.test(rendered), false);
});
test('there is no watchlist card in the unified section list - it is not an analytics section', () => {
  for (const section of m.projectAnalytics(response)) {
    assert.notEqual(section.name, 'watchlist');
  }
});
