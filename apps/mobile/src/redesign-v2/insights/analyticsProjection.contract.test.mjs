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

const section = (overrides = {}) => ({
  status: 'available',
  metrics: [],
  points: [],
  buckets: [],
  cameras: [],
  ...overrides,
});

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
    overview: section({ metrics: [{ key: 'totalVisitors', value: 14 }] }),
    alerts: section({
      metrics: [{ key: 'total', value: 3 }],
      buckets: [{ key: 'critical', value: 2, category: 'severity' }],
    }),
    cameras: section({ cameras: [{ id: 'camera-1', name: 'Gate', status: 'online' }] }),
    occupancy: section({
      status: 'partial',
      reason: 'owner_unavailable',
      metrics: [{ key: 'currentOccupancy', value: 8 }],
    }),
    lpr: section({ status: 'unavailable', reason: 'disabled' }),
  },
};

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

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

test('unmapped keys use unavailable labels in either casing', () => {
  assert.equal(m.humanizeKey('cameras_online'), 'Status unavailable');
  assert.equal(m.humanizeKey('peakVehicleCount'), 'Status unavailable');
});

test('the window control carries the design options and defaults to seven days', () => {
  assert.deepEqual(plain(m.ANALYTICS_WINDOWS.map((option) => option.key)), ['24h', '7d', '30d']);
  assert.equal(m.DEFAULT_ANALYTICS_WINDOW, '7d');
  assert.equal(m.windowLabel('7d'), '7 days');
  assert.equal(m.windowLabel('24h'), '24h');
});

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

test('the header says when the figures were built, in words', () => {
  const generated = '2026-07-18T10:00:00.000Z';
  assert.equal(m.updatedLabel(generated, new Date('2026-07-18T10:00:30.000Z')), 'Updated just now');
  assert.equal(
    m.updatedLabel(generated, new Date('2026-07-18T10:04:00.000Z')),
    'Updated 4 minutes ago',
  );
  assert.equal(m.updatedLabel(null), 'Updated — unknown');
  assert.equal(m.updatedLabel('not a time'), 'Updated — unknown');
});

test('the retired legacy occupancy section does not mark visible analytics incomplete', () => {
  const completeness = m.projectCompleteness(response);
  assert.equal(completeness.complete, true);
  assert.equal(completeness.label, 'Complete');
});

test('no diagnostic reason ever reaches customer copy', () => {
  const rendered = JSON.stringify([
    m.projectCompleteness(response),
    m.projectAlertAnalytics(response.sections.alerts),
    m.projectCameraAvailability(response.sections.cameras),
    m.analyticsEmptyReason(response),
  ]);
  for (const reason of ['owner_unavailable', 'disabled', 'upstream_service_timeout', 'forbidden']) {
    assert.equal(rendered.includes(reason), false, reason);
  }
});

// ---------------------------------------------------------------------------
// Trend labels - the finding this file's own comment names
// ---------------------------------------------------------------------------

test('a date bucket is labelled by its weekday, not by its raw key', () => {
  const trend = m.projectTrend(
    section({
      points: [
        { key: '2026-07-13', values: { critical: 2, high: 1 } },
        { key: '2026-07-14T00:00:00.000Z', values: { critical: 1 } },
      ],
    }),
  );
  assert.deepEqual(plain(trend), [
    { label: 'Mon', total: 3 },
    { label: 'Tue', total: 1 },
  ]);
});

test('a bare array index is never printed as if it were a value', () => {
  // settledAnalyticsPoints falls back to the row's own array index when the
  // aggregation key is neither a string nor a number. "0" on a chart is a lie;
  // its position in the series is the only true thing left to say.
  const trend = m.projectTrend(
    section({
      points: [
        { key: 0, values: { total: 5 } },
        { key: 1, values: { total: 7 } },
      ],
    }),
  );
  assert.deepEqual(plain(trend), [
    { label: 'Day 1', total: 5 },
    { label: 'Day 2', total: 7 },
  ]);
});

test('a machine key on a trend point is humanized, never shown raw', () => {
  const trend = m.projectTrend(
    section({ points: [{ key: 'crowd_threshold_exceeded', values: { total: 5 } }] }),
  );
  assert.equal(trend[0].label, 'Crowd threshold exceeded');
  assert.equal(trend[0].label.includes('_'), false);
});

test('sampled movement history adds only entry and exit samples, never area readings', () => {
  const trend = m.projectSampledMovementTrend(
    section({
      points: [
        {
          key: '2026-07-13',
          values: { entries: 3, exits: 1, avg_occupancy: 87, peak_occupancy: 95 },
        },
        { key: '2026-07-14', values: { avg_occupancy: 42, peak_occupancy: 51 } },
      ],
    }),
  );
  assert.deepEqual(plain(trend), [{ label: 'Mon', total: 4 }]);
});

test('an already-readable short key is left alone apart from its capital', () => {
  const trend = m.projectTrend(section({ points: [{ key: 'mon', values: { total: 3 } }] }));
  assert.equal(trend[0].label, 'Mon');
});

// ---------------------------------------------------------------------------
// Alert analytics
// ---------------------------------------------------------------------------

test('the same alerts are never counted three times over in one flat list', () => {
  // status, category and severity are three facets of one set of alerts. The
  // previous screen flattened all three into a single caption list.
  const projected = m.projectAlertAnalytics(
    section({
      metrics: [{ key: 'total', value: 8 }],
      buckets: [
        { key: 'new', value: 6, category: 'status' },
        { key: 'closed', value: 2, category: 'status' },
        { key: 'crowd_threshold_exceeded', value: 5, category: 'category' },
        { key: 'loitering', value: 3, category: 'category' },
        { key: 'high', value: 7, category: 'severity' },
        { key: 'medium', value: 1, category: 'severity' },
      ],
    }),
  );
  assert.equal(projected.total, '8');
  // 'new' is not a resolved status; 'closed' is.
  assert.equal(projected.activeNow, 6);
  assert.deepEqual(plain(projected.groups.map((group) => group.label)), [
    'What triggered them',
    'How serious',
  ]);
  assert.deepEqual(plain(projected.groups[0].rows.map((row) => [row.label, row.count])), [
    ['Crowd threshold exceeded', 5],
    ['Loitering', 3],
  ]);
  assert.deepEqual(plain(projected.groups[1].rows.map((row) => [row.label, row.count])), [
    ['High', 7],
    ['Medium', 1],
  ]);
  // The wire's own facet names are vocabulary, never headings.
  const rendered = JSON.stringify(projected.groups.map((group) => group.label));
  assert.equal(rendered.includes('category'), false);
  assert.equal(rendered.includes('severity'), false);
});

test('an acknowledged alert still counts as still open, matching Home', () => {
  // Real vocabulary is 'new' | 'ack' | 'closed' - Home's own canonical rule
  // (homeProjection.ts) is that only 'closed' is resolved, so on a 77 new / 1 ack
  // account Home reads "78 open alerts". This card used to fold 'ack' into
  // resolved and read "77 still open" for the exact same tenant at the exact same
  // moment; it must now agree with Home rather than quietly disagree with it.
  const projected = m.projectAlertAnalytics(
    section({
      buckets: [
        { key: 'new', value: 77, category: 'status' },
        { key: 'ack', value: 1, category: 'status' },
      ],
    }),
  );
  assert.equal(projected.activeNow, 78);
});

test('an unknown status counts as still needing someone, never as finished', () => {
  const projected = m.projectAlertAnalytics(
    section({ buckets: [{ key: 'escalated_to_guard', value: 4, category: 'status' }] }),
  );
  assert.equal(projected.activeNow, 4);
});

test('a breakdown that carries no facet at all still renders rather than vanishing', () => {
  const projected = m.projectAlertAnalytics(
    section({ buckets: [{ key: 'tailgating', label: 'Tailgating', value: 2 }] }),
  );
  assert.deepEqual(plain(projected.groups.map((group) => group.label)), ['Breakdown']);
  assert.equal(projected.groups[0].rows[0].label, 'Tailgating');
  const unnamed = m.projectAlertAnalytics(section({ buckets: [{ key: 'tailgating', value: 2 }] }));
  assert.equal(unnamed.groups[0].rows[0].label, 'Status unavailable');
  assert.equal(unnamed.groups[0].rows[0].count, 2);
});

test('a section the server could not build shows nothing rather than an empty card', () => {
  assert.equal(m.projectAlertAnalytics(section({ status: 'unavailable' })), null);
  assert.equal(m.projectAlertAnalytics(undefined), null);
  assert.equal(m.projectAlertAnalytics(null), null);
});

// ---------------------------------------------------------------------------
// Camera availability
// ---------------------------------------------------------------------------

test('camera availability carries a denominator and a percentage, not a bare count', () => {
  const availability = m.projectCameraAvailability(
    section({
      cameras: [
        { id: 'c1', status: 'online', siteId: 'site-1' },
        { id: 'c2', status: 'online', siteId: 'site-1' },
        { id: 'c3', status: 'online', siteId: 'site-2' },
        { id: 'c4', status: 'offline', siteId: 'site-2' },
        { id: 'c5', status: 'degraded', siteId: 'site-2' },
      ],
    }),
  );
  assert.equal(availability.available, 3);
  assert.equal(availability.total, 5);
  assert.equal(availability.percentage, 60);
  // A camera fault is its own state and is never folded into offline.
  assert.equal(availability.offline, 1);
  assert.equal(availability.notWorking, 1);
  assert.equal(availability.capped, false);
});

test('a camera that reported no health is counted apart, never as one that is down', () => {
  const availability = m.projectCameraAvailability(
    section({
      cameras: [
        { id: 'c1', status: 'online', siteId: 'site-1' },
        { id: 'c2', status: 'offline', siteId: 'site-1' },
        { id: 'c3', status: 'unknown', siteId: 'site-1' },
      ],
    }),
  );
  // The denominator is the cameras that answered, so the ring agrees with the
  // digits beside it. Counting the third one in would print "1 of 3 · 33%",
  // which claims two cameras are not available when the wire said so about one.
  assert.equal(availability.available, 1);
  assert.equal(availability.reported, 2);
  assert.equal(availability.percentage, 50);
  assert.equal(availability.statusNotReported, 1);
  // `total` is the whole page either way, so it means the same thing here as it
  // does on the capped branch, and the same thing Home's camera count means.
  assert.equal(availability.total, 3);
});

test('cameras that all reported nothing show no availability figure at all', () => {
  // The captured production tenant sends exactly this. "0% available" would be
  // an outage the wire never claimed.
  const availability = m.projectCameraAvailability(
    section({
      cameras: [
        { id: 'c1', status: 'unknown', siteId: 'site-1' },
        { id: 'c2', status: 'unknown', siteId: 'site-1' },
      ],
    }),
  );
  assert.equal(availability.percentage, null);
  assert.equal(availability.statusNotReported, 2);
  assert.equal(availability.reported, 0);
  assert.equal(availability.total, 2);
  // The site keeps its row and its name. Dropping it would take the site off the
  // list altogether, and a site that has vanished cannot tell the owner why.
  assert.deepEqual(
    plain(
      m.projectCameraSites(
        section({
          cameras: [
            { id: 'c1', status: 'unknown', siteId: 'site-1' },
            { id: 'c2', status: 'unknown', siteId: 'site-1' },
          ],
        }),
        new Map([['site-1', 'Central Warehouse']]),
      ),
    ),
    [{ name: 'Central Warehouse', online: 0, total: 0, statusNotReported: 2 }],
  );
});

test('a site whose cameras all went unreported keeps its row beside the sites that answered', () => {
  const sites = m.projectCameraSites(
    section({
      cameras: [
        { id: 'c1', status: 'online', siteId: 'site-1' },
        { id: 'c2', status: 'unknown', siteId: 'site-2' },
        { id: 'c3', status: 'unknown', siteId: 'site-2' },
      ],
    }),
    new Map([
      ['site-1', 'Central Warehouse'],
      ['site-2', 'North Yard'],
    ]),
  );
  // Dropping North Yard would leave the owner reading a one-site list for a
  // two-site account, with nothing on the card naming the site that went quiet.
  assert.deepEqual(plain(sites), [
    { name: 'Central Warehouse', online: 1, total: 1, statusNotReported: 0 },
    { name: 'North Yard', online: 0, total: 0, statusNotReported: 2 },
  ]);
});

test('a capped page of cameras withholds the percentage rather than guessing one', () => {
  // libs/contracts/src/mobile-v1.ts caps `cameras` at 100. Counting only the first
  // 100 of a larger estate and printing "80%" would be a portfolio figure computed
  // from a page known to be incomplete - the same lie the design already refuses to
  // tell about the site total elsewhere on this card.
  const cameras = Array.from({ length: 100 }, (_, index) => ({
    id: `c${index}`,
    status: 'online',
    siteId: 'site-1',
  }));
  const availability = m.projectCameraAvailability(section({ cameras }));
  assert.equal(availability.capped, true);
  assert.equal(availability.total, 100);
  assert.equal('available' in availability, false);
  assert.equal('percentage' in availability, false);
  assert.equal('offline' in availability, false);
  assert.equal('notWorking' in availability, false);
});

test('cameras are grouped by site under the site name, never under its identifier', () => {
  const names = new Map([['site-1', 'Central Warehouse']]);
  const sites = m.projectCameraSites(
    section({
      cameras: [
        { id: 'c1', status: 'online', siteId: 'site-1' },
        { id: 'c2', status: 'offline', siteId: 'site-1' },
        { id: 'c3', status: 'online', siteId: 'site-2' },
        { id: 'c4', status: 'online' },
      ],
    }),
    names,
  );
  assert.deepEqual(plain(sites), [
    { name: 'Central Warehouse', online: 1, total: 2, statusNotReported: 0 },
    // 'site-2' has no name on this account and the camera with no site at all
    // both fall to plain words. Neither prints an identifier.
    { name: 'Site not named', online: 1, total: 1, statusNotReported: 0 },
    { name: 'Site not named', online: 1, total: 1, statusNotReported: 0 },
  ]);
  const rendered = JSON.stringify(sites);
  assert.equal(rendered.includes('site-1'), false);
  assert.equal(rendered.includes('site-2'), false);
});

test('a camera section with no cameras has no availability card at all', () => {
  assert.equal(m.projectCameraAvailability(section()), null);
  assert.deepEqual(plain(m.projectCameraSites(section(), new Map())), []);
});

// ---------------------------------------------------------------------------
// Vehicle activity and the Plates header
// ---------------------------------------------------------------------------

test("the plates figures use the design's own wording, not a de-slugged key", () => {
  const metrics = m.projectVehicleActivity(
    section({
      metrics: [
        { key: 'totalVisits', value: 312 },
        { key: 'uniqueVehicles', value: 186 },
        { key: 'monitoredHits', value: 4 },
      ],
    }),
  );
  assert.deepEqual(plain(metrics.map((metric) => [metric.label, metric.value])), [
    ['visits', '312'],
    ['unique plates', '186'],
    ['watchlist matches', '4'],
  ]);
  // Only the two figures that imply a decision are emphasised.
  assert.deepEqual(plain(metrics.map((metric) => metric.emphasis)), [false, false, true]);
});

test('an unknown metric retains its value with an unavailable name', () => {
  const metrics = m.projectVehicleActivity(
    section({ metrics: [{ key: 'peakHourReads', value: 9 }] }),
  );
  assert.deepEqual(plain(metrics), [
    { key: 'peakHourReads', label: 'Metric name unavailable', value: '9', emphasis: false },
  ]);
});

test('the Plates header reads its counts from the same section the Insights card does', () => {
  const summary = m.projectPlateSummary(
    section({
      metrics: [
        { key: 'totalVisits', value: 312 },
        { key: 'uniqueVehicles', value: 186 },
        { key: 'monitoredHits', value: 4 },
      ],
    }),
  );
  assert.equal(summary.headline, '312');
  assert.equal(summary.caption, 'plate reads · 186 unique plates · 4 watchlist matches');
});

test('a count the server did not send is left out of the header, never defaulted to zero', () => {
  const summary = m.projectPlateSummary(section({ metrics: [{ key: 'totalVisits', value: 12 }] }));
  assert.equal(summary.headline, '12');
  assert.equal(summary.caption, 'plate reads');
  assert.equal(summary.caption.includes('0'), false);
  assert.equal(m.projectPlateSummary(section()), null);
  assert.equal(m.projectPlateSummary(section({ status: 'unavailable' })), null);
});

test('no previous-period figure and no delta is ever produced', () => {
  const rendered = JSON.stringify([
    m.projectAlertAnalytics(response.sections.alerts),
    m.projectVehicleActivity(
      section({
        metrics: [
          { key: 'totalVisits', value: 312 },
          { key: 'monitoredHits', value: 4 },
        ],
      }),
    ),
    m.projectPlateSummary(section({ metrics: [{ key: 'totalVisits', value: 312 }] })),
  ]);
  for (const forbidden of ['prev', 'vs last', 'change', 'delta']) {
    assert.equal(rendered.toLowerCase().includes(forbidden), false, forbidden);
  }
});

// ---------------------------------------------------------------------------
// Legacy occupancy isolation
// ---------------------------------------------------------------------------

test('the ambiguous legacy occupancy field has no customer projection', () => {
  assert.equal(m.projectOccupancy, undefined);
});

test('legacy occupancy figures are also excluded from the Overview card', () => {
  const overview = m.projectOverview(
    section({
      metrics: [
        { key: 'totalVisitors', value: 14 },
        { key: 'currentOccupancy', value: 142 },
        { key: 'avgDwellMinutes', value: 9 },
        { key: 'activeZones', value: 3 },
      ],
    }),
  );
  assert.deepEqual(plain(overview.map((metric) => metric.key)), ['totalVisitors']);
  assert.equal(overview[0].label, 'sampled activity reading');
});

// ---------------------------------------------------------------------------
// Empty states - the reason has to match the cause
// ---------------------------------------------------------------------------

test('a permission wall says so, instead of blaming a quiet site', () => {
  const forbidden = section({ status: 'unavailable', reason: 'forbidden' });
  const reason = m.analyticsEmptyReason({
    ...response,
    sections: {
      overview: forbidden,
      alerts: forbidden,
      cameras: forbidden,
      occupancy: forbidden,
      lpr: forbidden,
    },
  });
  assert.equal(reason.title, 'Not available to you');
  assert.match(reason.body, /administrator/i);
});

test('a site with no cameras says that, instead of blaming a lack of activity', () => {
  const reason = m.analyticsEmptyReason({
    ...response,
    sections: { ...response.sections, cameras: section() },
  });
  assert.equal(reason.title, 'No cameras here yet');
  assert.match(reason.body, /cameras/i);
});

test('a genuinely quiet site keeps the original wording', () => {
  const reason = m.analyticsEmptyReason(response);
  assert.equal(reason.title, 'Nothing to show yet');
  assert.match(reason.body, /Once activity is recorded/);
  assert.equal(m.analyticsEmptyReason(null).title, 'Nothing to show yet');
});

// ---------------------------------------------------------------------------
// Which site the figures are about
// ---------------------------------------------------------------------------

test("the owner's own site choice always wins", () => {
  const site = m.resolveAnalyticsSite({ kind: 'site', siteId: 'site-9', siteName: 'Gate House' }, [
    { id: 'site-1', name: 'Annexe' },
  ]);
  assert.deepEqual(plain(site), {
    siteId: 'site-9',
    siteName: 'Gate House',
    chosenByOwner: true,
  });
});

test('the all-sites default picks one site rather than showing nothing', () => {
  const site = m.resolveAnalyticsSite({ kind: 'all-sites' }, [
    { id: 'site-2', name: 'Warehouse' },
    { id: 'site-1', name: 'Annexe' },
  ]);
  // Sorted by name, so the same site comes up every time the overlay opens.
  assert.deepEqual(plain(site), {
    siteId: 'site-1',
    siteName: 'Annexe',
    chosenByOwner: false,
  });
});

test('an account with no sites gets a notice, not an empty dashboard', () => {
  assert.equal(m.resolveAnalyticsSite({ kind: 'all-sites' }, []), null);
  const notice = m.analyticsScopeNotice(null);
  assert.ok(notice);
  assert.equal(notice.title, 'No sites to report on');
  assert.equal(m.analyticsScopeNotice(undefined).title, notice.title);
  // An empty string is not a site either; getAnalytics would throw on it.
  assert.equal(m.analyticsScopeNotice('').title, notice.title);
  assert.equal(m.analyticsScopeNotice('site-1'), null);
});

// ---------------------------------------------------------------------------

test('a watchlist match score never crosses into a projected card', () => {
  // No section on the wire carries a score field - this locks the composition
  // so nobody adds one later, by name, without touching this test.
  const rendered = JSON.stringify([
    m.projectOverview(response.sections.overview),
    m.projectAlertAnalytics(response.sections.alerts),
    m.projectCameraAvailability(response.sections.cameras),
    m.projectVehicleActivity(section({ metrics: [{ key: 'monitoredHits', value: 4 }] })),
  ]);
  assert.equal(/score/i.test(rendered), false);
});

test('configured metric and bucket labels override keys and unknown metrics are safely unnamed', () => {
  assert.equal(m.projectOverview(section({ metrics: [{ key: 'custom_count', label: 'Count_custom_1', value: 4 }] }))[0].label, 'Count_custom_1');
  assert.equal(m.projectOverview(section({ metrics: [{ key: 'custom_count', value: 4 }] }))[0].label, 'Metric name unavailable');
  const value = m.projectAlertAnalytics(section({ buckets: [{ key: 'custom_type', label: 'Custom Type', value: 2 }] }));
  assert.equal(value.categories[0].label, 'Custom Type');
});
