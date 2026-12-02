import { mongo } from 'mongoose';
import { readReportBusinessAnalysis, type ReportBusinessAnalysisInput, type ReportBusinessOwnerRead } from './report-business-analysis';
import { ReportSnapshotsService } from './report-snapshots.service';

jest.mock('node:perf_hooks', () => ({ performance: { now: () => Date.now() } }));
const from = Date.UTC(2026, 9, 30, 6), to = from + 2 * 3_600_000;
const capturedAt = '2026-10-30T08:00:00.000Z';
const areaId = 'measurement-v2:registry-a:binding-a';
function input(): ReportBusinessAnalysisInput {
  const scope = { tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['registry-a'], from, to, timezone: 'Asia/Kolkata', capturedAt };
  const journalCursor = { fromRevision: 0, throughRevision: 1, baselineComplete: true };
  return { scope, cameras: [{ cameraId: 'registry-a', registryId: 'registry-a', label: 'Floor Entrance', aliases: ['camera-a', 'registry-a'] }],
    locale: 'en', operatorFacts: { status: 'available', siteId: 'site-a', areas: [{ id: areaId, label: 'Entrance lobby',
      currentPeople: { status: 'available', value: 12, observedAt: capturedAt } }], boundaries: [] },
    incidentFacts: { tenantId: 'tenant-a', from, to, metric: 'grouped_incidents', timeBasis: 'detection_event_time',
      completeness: 'complete', total: 0, detectionTotal: 0, byFloor: [], byZone: [], journalCursor,
      reportSnapshot: { schemaVersion: 'reports.incident-summary.v2', source: 'alerts.incidents.changes.page.v2', scope: { ...scope, cameraIds: [...scope.cameraIds] },
        metric: 'grouped_incidents', timeBasis: 'detection_event_time', timezone: scope.timezone, dimensions: [],
        buckets: { hourly: 'unavailable', daily: 'unavailable' }, journalCursor, completeness: 'complete',
        identityEvidence: { revisionBasis: 'alerts.incidents.changes.page.v2', ownerRevision: 1, completeness: 'complete',
          overflow: false, sourceEventIds: [], incidentIds: [] } } } };
}
function projection() {
  const identity = { tenantId: 'tenant-a', siteId: 'site-a', registryId: 'registry-a', cameraId: 'camera-a', calibrationVersion: 1 };
  return { data: { ...identity, projectionSeq: 1, projectedAt: capturedAt,
    geometries: [{ ...identity, geometryId: 'geometry-a', geometryRevisionId: 'geometry-revision-a',
      geometryHash: `sha256:${'a'.repeat(64)}`, geometryType: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }],
      createdBy: 'operator-a', createdAt: capturedAt }],
    bindings: [{ ...identity, geometryId: 'geometry-a', measurementBindingId: 'binding-a', measurementKind: 'occupancy', intent: 'count_zone',
      objectClass: 'person', requiredCapabilities: [], currentAnalyticsEnabled: true, historyAnalyticsEnabled: true,
      siteOccupancyContribution: false, freshnessThresholdSeconds: 60, enabled: true, bindingRevisionId: 'binding-revision-a',
      bindingHash: `sha256:${'a'.repeat(64)}`, createdBy: 'operator-a', createdAt: capturedAt, updatedBy: 'operator-a', updatedAt: capturedAt }],
    rules: [], geometryRevisionIdByMeasurementBindingId: { 'binding-a': 'geometry-revision-a' }, geometryRevisionIdByRuleId: {} } };
}
const observation = (id: string, offsetMinutes: number, value: number, overrides: Record<string, unknown> = {}) => ({
  changeId: `measurement-v2:${Buffer.from(id).toString('hex').padEnd(24, '0').slice(0, 24)}`, perimeterId: areaId, cameraId: 'registry-a', siteId: 'site-a',
  observedAt: new Date(from + offsetMinutes * 60_000).toISOString(), count: value,
  calibrationVersion: 1, objectClass: 'person', observationConflict: false, ...overrides,
});
const areaPage = (points: unknown[], overrides: Record<string, unknown> = {}) => ({ readAt: capturedAt, truncated: false, nextCursor: null, points, ...overrides });
function siteHistory(points: unknown[] = []) {
  return { tenantId: 'tenant-a', siteId: 'site-a', readAt: capturedAt, points, truncated: false,
    current: { responseVersion: 'operator.fact.v1', contractVersion: 2, tenantId: 'tenant-a', metric: 'mall_occupancy_estimate',
      unit: 'people', calculation: 'entry_exit_balance', scope: { kind: 'site', id: 'site-a', label: 'Aluva' },
      status: 'available', value: 20, observedAt: capturedAt, businessDate: '2026-10-30', timezone: 'Asia/Kolkata',
      timePolicyVersion: 1, quality: { state: 'good' }, source: { perimeterOrBoundaryIds: ['door-a'], methodVersion: 'exact-v1', exactness: 'exact_post_cutover' } } };
}
function owners(options: { config?: unknown; areaPages?: unknown[]; site?: unknown; incidentPages?: unknown[] } = {}) {
  let areaIndex = 0, incidentIndex = 0;
  return jest.fn<ReturnType<ReportBusinessOwnerRead>, Parameters<ReportBusinessOwnerRead>>(async (_owner, command) => {
    if (command === 'measurement-config-projection.read') return options.config ?? projection();
    if (command === 'analytics.dashboard.areas.history') return options.areaPages?.[areaIndex++] ?? areaPage([]);
    if (command === 'analytics.dashboard.site.history') return options.site ?? siteHistory();
    if (command === 'alerts.list') return options.incidentPages?.[incidentIndex++] ?? { data: [], meta: { limit: 100, total: 0,
      window: { from, to }, hasMore: false, nextCursor: null } };
    throw new Error(`Unexpected owner command ${command}`);
  });
}
afterEach(() => jest.useRealTimers());

it('accepts one authorized camera alias in the frozen incident scope without accepting an unknown identity', async () => {
  const source = input();
  source.incidentFacts.reportSnapshot.scope.cameraIds = ['camera-a'];
  const result = await readReportBusinessAnalysis(source, owners());
  expect(result.sections.find(section => section.id === 'incident-review')?.status).toBe('available');
  source.incidentFacts.reportSnapshot.scope.cameraIds = ['other-camera'];
  expect((await readReportBusinessAnalysis(source, owners())).sections.find(section => section.id === 'incident-review')?.status).toBe('unavailable');
});

it('preserves real zero incident buckets and inserts unknown intervals instead of joining across missing history', async () => {
  const source = input();
  source.incidentFacts.hourly = [{ from, to: from + 30 * 60_000, incidentCount: 0, detectionCount: 0 },
    { from: from + 60 * 60_000, to, incidentCount: 2, detectionCount: 3 }];
  const result = await readReportBusinessAnalysis(source, owners());
  const section = result.sections.find(section => section.id === 'incident-review')!;
  expect(section.series?.[0].points.map(point => point.value)).toEqual([0, null, 2]);
  expect(section.series?.[0].points[1]).toEqual({ from: from + 30 * 60_000, to: from + 60 * 60_000, value: null });
});

it('reads published configuration and canonical owner history, preserving zero and sampled extrema without overlap totals', async () => {
  const read = owners({ areaPages: [areaPage([observation('one', 10, 0), observation('two', 20, 20), observation('three', 80, 10)])] });
  const result = await readReportBusinessAnalysis(input(), read);
  const area = result.sections.find(section => section.id === areaId)!;
  expect(read).toHaveBeenCalledWith('topology', 'measurement-config-projection.read', { tenantId: 'tenant-a', registryId: 'registry-a' });
  expect(read).toHaveBeenCalledWith('analytics', 'analytics.dashboard.areas.history', { tenantId: 'tenant-a', siteId: 'site-a',
    allowedCameraIds: ['registry-a'], from: new Date(from).toISOString(), to: new Date(to).toISOString(), limit: 500 });
  expect(area).toMatchObject({ title: 'Entrance lobby', configured: 'configured', status: 'partial',
    comparison: { status: 'unavailable' }, configurationRefs: ['binding-revision-a', 'geometry-revision-a'] });
  expect(area.metrics.find(metric => metric.label === 'Lowest observed')?.value).toBe('0');
  expect(area.metrics.find(metric => metric.label === 'Highest observed')).toMatchObject({ value: '20', observedAt: new Date(from + 20 * 60_000).toISOString() });
  expect(area.series?.[0].points.map(point => point.value)).toEqual([10, 10, null]);
  expect(area.coverage.missingPeriods?.length).toBeGreaterThan(0);
  expect(result.limitations.join(' ')).toContain('were not summed');
  expect(result.continuity.status).toBe('unavailable');
});

it('reopens the saved analysis with identical geometry and observation evidence after an owner correction', async () => {
  const current = projection().data;
  const [geometry] = current.geometries;
  const ruleGeometry = { ...geometry, geometryId: 'geometry-rule', geometryRevisionId: 'geometry-rule-a' };
  const config = { data: { ...current, geometries: [geometry, ruleGeometry], rules: [{
    ruleId: 'rule-a', ruleRevisionId: 'rule-revision-a', ruleHash: `sha256:${'b'.repeat(64)}`,
    name: 'Review lobby occupancy', tenantId: current.tenantId, registryId: current.registryId,
    cameraId: current.cameraId, calibrationVersion: current.calibrationVersion, geometryId: ruleGeometry.geometryId,
    measurementBindingIds: ['binding-a'],
    condition: { operator: 'all', predicates: [{ predicate: 'occupancy_count', comparison: 'gte', value: 10 }] },
    schedule: { mode: 'always_active', timezone: 'UTC' },
    episodePolicy: { clearDurationSeconds: 0, cooldownSeconds: 0, evidenceLossGraceSeconds: 0 },
    enabled: true, active: true, reviewStatus: 'approved', updatedBy: 'operator-a', updatedAt: capturedAt,
  }], geometryRevisionIdByRuleId: { 'rule-a': ruleGeometry.geometryRevisionId } } };
  const fixed = await readReportBusinessAnalysis(input(), owners({ config, areaPages: [areaPage([observation('first', 10, 7)])] }));
  const originalArea = fixed.sections.find(section => section.id === areaId);
  expect(originalArea?.configurationRefs).toEqual(['binding-revision-a', 'geometry-revision-a', 'rule-revision-a', 'geometry-rule-a']);

  const rows = new Map<string, Uint8Array>();
  const key = ({ tenantId, reportRunId }: { tenantId: string; reportRunId: string }) => `${tenantId}:${reportRunId}`;
  const model = {
    createIndexes: async () => undefined,
    findOne: (query: Parameters<typeof key>[0]) => ({ lean: () => ({ exec: async () => {
      const stored = rows.get(key(query));
      return stored ? mongo.BSON.deserialize(stored) : null;
    } }) }),
    updateOne: (query: Parameters<typeof key>[0], update: { $setOnInsert: Record<string, unknown> }) => ({ exec: async () => {
      if (!rows.has(key(query))) rows.set(key(query), mongo.BSON.serialize(update.$setOnInsert));
    } }),
  };
  const store = new ReportSnapshotsService(model as never);
  const scope = 'site-a:analysis-window';
  const first = await store.freeze('tenant-a', 'saved-analysis', scope, { template: { reportBusinessAnalysis: fixed } });

  const corrected = structuredClone(config);
  corrected.data.geometries[0].geometryRevisionId = 'geometry-revision-b';
  corrected.data.geometries[1].geometryRevisionId = 'geometry-rule-b';
  corrected.data.geometryRevisionIdByMeasurementBindingId['binding-a'] = 'geometry-revision-b';
  corrected.data.geometryRevisionIdByRuleId['rule-a'] = 'geometry-rule-b';
  const live = await readReportBusinessAnalysis(input(), owners({ config: corrected, areaPages: [areaPage([observation('first', 10, 99)])] }));
  const changedArea = live.sections.find(section => section.id === areaId);
  expect(changedArea?.configurationRefs).toEqual(['binding-revision-a', 'geometry-revision-b', 'rule-revision-a', 'geometry-rule-b']);
  expect(changedArea?.series).not.toEqual(originalArea?.series);

  const reopenedOwner = new ReportSnapshotsService(model as never);
  const retry = await reopenedOwner.freeze('tenant-a', 'saved-analysis', scope, { template: { reportBusinessAnalysis: live } });
  const reopened = await reopenedOwner.readRun('tenant-a', 'saved-analysis');
  expect(retry.snapshot).toEqual(first.snapshot);
  expect(reopened.snapshot.template).toEqual(first.snapshot.template);
  expect(reopened.snapshot.template).toMatchObject({ reportBusinessAnalysis: { sections: expect.arrayContaining([expect.objectContaining({
    id: areaId, configurationRefs: originalArea?.configurationRefs, series: originalArea?.series,
  })]) } });
  expect(await reopenedOwner.read('tenant-b', 'saved-analysis', scope)).toBeNull();
});

it.each(['tenant', 'site', 'registry', 'alias', 'nested binding', 'geometry reference'])(
  'rejects a %s configuration mismatch without turning missing configuration into zero', async variant => {
    const config = projection();
    if (variant === 'tenant') config.data.tenantId = 'tenant-b';
    if (variant === 'site') config.data.siteId = 'site-b';
    if (variant === 'registry') config.data.registryId = 'registry-b';
    if (variant === 'alias') config.data.cameraId = 'neighbor-camera';
    if (variant === 'nested binding') config.data.bindings[0].tenantId = 'tenant-b';
    if (variant === 'geometry reference') config.data.geometryRevisionIdByMeasurementBindingId['binding-a'] = 'missing';
    const read = owners({ config });
    const result = await readReportBusinessAnalysis(input(), read);
    expect(result.sections.find(section => section.id === 'configured-areas')).toMatchObject({ configured: 'unknown', status: 'unavailable', metrics: [] });
    expect(read.mock.calls.some(([, command]) => command === 'analytics.dashboard.areas.history')).toBe(false);
  },
);

it.each(['disabled', 'history disabled', 'unsupported queue'])('reports %s configuration without inventing measurements', async variant => {
  const config = projection();
  if (variant === 'disabled') config.data.bindings[0].enabled = false;
  if (variant === 'history disabled') config.data.bindings[0].historyAnalyticsEnabled = false;
  if (variant === 'unsupported queue') { config.data.bindings[0].measurementKind = 'queue_depth'; config.data.bindings[0].intent = 'queue_zone'; }
  const read = owners({ config });
  const result = await readReportBusinessAnalysis(input(), read);
  expect(result.sections.find(section => section.id === areaId)).toMatchObject({ configured: 'configured', status: 'unavailable', metrics: [] });
  expect(read.mock.calls.some(([, command]) => command === 'analytics.dashboard.areas.history')).toBe(false);
});

it('distinguishes a published empty configuration from a failed configuration read', async () => {
  const config = projection(); config.data.bindings = []; config.data.geometries = [];
  const result = await readReportBusinessAnalysis(input(), owners({ config }));
  expect(result.sections.find(section => section.id === 'configured-areas')).toMatchObject({ configured: 'not_configured', status: 'unavailable' });
});

it.each([
  { siteId: 'other-site' }, { cameraId: 'other-camera' }, { calibrationVersion: 2 }, { changeId: 'legacy-row' },
  { perimeterId: 'measurement-v2:registry-a:unknown-binding' }, { objectClass: 'vehicle' }, { observationConflict: true },
  { observedAt: new Date(to).toISOString() }, { count: -1 },
])('excludes unsafe history observations: %j', async override => {
  const result = await readReportBusinessAnalysis(input(), owners({ areaPages: [areaPage([observation('bad', 10, 1, override)])] }));
  expect(result.sections.find(section => section.id === areaId)?.metrics).toEqual([]);
  expect(result.limitations.join(' ')).toContain('excluded');
});

it('exhausts area cursors and rejects repeated/conflicting observations without double counting', async () => {
  const read = owners({ areaPages: [areaPage([observation('duplicate', 10, 10)], { truncated: true, nextCursor: 'cursor_a' }),
    areaPage([observation('duplicate', 10, 10), observation('valid', 20, 20)])] });
  const result = await readReportBusinessAnalysis(input(), read);
  const area = result.sections.find(section => section.id === areaId)!;
  expect(area.metrics.find(metric => metric.label === 'Retained samples')?.value).toBe('1');
  expect(read.mock.calls.find(([, command, payload]) => command === 'analytics.dashboard.areas.history' && payload.after === 'cursor_a')).toBeDefined();
  expect(area.comparison?.status).toBe('unavailable');
});

it('excludes both observations when a change identity repeats at different times', async () => {
  const read = owners({ areaPages: [areaPage([observation('duplicate', 10, 100)], { truncated: true, nextCursor: 'cursor_a' }),
    areaPage([observation('duplicate', 20, 200), observation('valid', 30, 0)])] });
  const result = await readReportBusinessAnalysis(input(), read);
  const area = result.sections.find(section => section.id === areaId)!;
  expect(area.metrics.find(metric => metric.label === 'Retained samples')?.value).toBe('1');
  expect(area.metrics.find(metric => metric.label === 'Highest observed')?.value).toBe('0');
  expect(result.limitations.join(' ')).toContain('Repeated history records were excluded');
});

it('reports conflicting values for one area timestamp as excluded', async () => {
  const read = owners({ areaPages: [areaPage([observation('first', 10, 100),
    observation('second', 10, 200), observation('valid', 20, 0)])] });
  const result = await readReportBusinessAnalysis(input(), read);
  const area = result.sections.find(section => section.id === areaId)!;
  expect(area.metrics.find(metric => metric.label === 'Highest observed')?.value).toBe('0');
  expect(result.limitations.join(' ')).toContain('conflicting or unverified area observations were excluded');
});

it('marks only conflicting area intervals unknown through the next trusted sample or window end', async () => {
  const config = projection();
  config.data.bindings[0].freshnessThresholdSeconds = 7_200;
  const read = owners({ config, areaPages: [areaPage([observation('before', 5, 3),
    observation('first', 10, 100), observation('second', 10, 200), observation('valid', 20, 0),
    observation('owner-conflict', 30, 5, { observationConflict: true })])] });
  const result = await readReportBusinessAnalysis(input(), read);
  const area = result.sections.find(section => section.id === areaId)!;
  expect(area.coverage.missingPeriods).toEqual([
    { from: from + 10 * 60_000, to: from + 20 * 60_000 },
    { from: from + 30 * 60_000, to },
  ]);
  expect(area.metrics.find(metric => metric.label === 'Retained samples')?.value).toBe('2');
  expect(area.metrics.find(metric => metric.label === 'Lowest observed')?.value).toBe('0');
});

it('marks cursor repetition and unknown periods explicitly instead of claiming full-window coverage', async () => {
  const read = owners({ areaPages: [areaPage([observation('one', 10, 10)], { truncated: true, nextCursor: 'cursor_a' }),
    areaPage([observation('two', 20, 20)], { truncated: true, nextCursor: 'cursor_a' })] });
  const result = await readReportBusinessAnalysis(input(), read);
  expect(result.limitations.join(' ')).toContain('truncated');
  expect(result.sections.find(section => section.id === areaId)?.status).toBe('partial');
});

it('keeps qualified site estimates separate from areas and retains null gaps and owner truncation', async () => {
  const site = siteHistory([{ observedAt: new Date(from + 5 * 60_000).toISOString(), value: 50 },
    { observedAt: new Date(from + 10 * 60_000).toISOString(), value: null },
    { observedAt: new Date(from + 20 * 60_000).toISOString(), value: 70 }]);
  site.truncated = true;
  const result = await readReportBusinessAnalysis(input(), owners({ site }));
  const section = result.sections.find(row => row.id === 'site-people-estimate')!;
  expect(section.metrics.find(metric => metric.label === 'Highest observed')?.value).toBe('70');
  expect(section.coverage.missingPeriods).toEqual([{ from: from + 10 * 60_000, to: from + 20 * 60_000 }]);
  expect(section.coverage.statement).toContain('shortened or sampled');
  expect(section.comparison?.status).toBe('unavailable');
});

it('marks conflicting site samples unknown until the next observation without discarding zero', async () => {
  const at = (minutes: number) => new Date(from + minutes * 60_000).toISOString();
  const site = siteHistory([{ observedAt: at(5), value: 0 },
    { observedAt: at(10), value: 10 }, { observedAt: at(10), value: 20 },
    { observedAt: at(20), value: 30 }]);
  const result = await readReportBusinessAnalysis(input(), owners({ site }));
  const section = result.sections.find(row => row.id === 'site-people-estimate')!;
  expect(section.coverage.missingPeriods).toEqual([{ from: from + 10 * 60_000, to: from + 20 * 60_000 }]);
  expect(section.metrics.find(metric => metric.label === 'Lowest observed')?.value).toBe('0');
  expect(section.metrics.find(metric => metric.label === 'Retained samples')?.value).toBe('2');
});

it('rejects cross-tenant whole-site history', async () => {
  const site = siteHistory([{ observedAt: new Date(from + 5 * 60_000).toISOString(), value: 999 }]); site.tenantId = 'tenant-b';
  const result = await readReportBusinessAnalysis(input(), owners({ site }));
  expect(result.sections.find(row => row.id === 'site-people-estimate')?.metrics).toEqual([]);
});

it('reads authorized frozen incident identities with original timestamps and replay labels, without invented recording or recovery evidence', async () => {
  const source = input(); source.incidentFacts.total = 1;
  source.incidentFacts.reportSnapshot.identityEvidence!.incidentIds = ['incident-a'];
  const row = { incidentId: 'incident-a', tenantId: 'tenant-a', siteId: 'site-a', cameraId: 'registry-a', type: 'tamper',
    firstSeenAt: from - 60_000, lastSeenAt: from + 10_000, incidentStatus: 'closed', summary: 'Camera obstruction detected', testReplay: true,
    closedAt: to, alertRecordingUrl: '/unverified-media' };
  const read = owners({ incidentPages: [{ data: [row], meta: { limit: 100, total: 1, window: { from, to }, hasMore: false, nextCursor: null } }] });
  const result = await readReportBusinessAnalysis(source, read);
  expect(result.syntheticTestData).toBe(true);
  expect(result.incidents[0]).toMatchObject({ id: 'incident-a', when: from - 60_000, lastObservedAt: from + 10_000, where: 'Floor Entrance', evidenceIds: ['incident-a'] });
  expect(result.incidents[0].state).toContain('physical recovery is not established');
  expect(result.incidents[0].what).toContain('TEST REPLAY');
  expect(result.incidents[0]).not.toHaveProperty('recordingAvailable');
  expect(read.mock.calls.find(([, command]) => command === 'alerts.list')?.[2]).toMatchObject({ query: { timeBasis: 'detection_event_time', cameraIds: ['registry-a'] } });
});

it('rejects out-of-scope and nonfrozen incident details', async () => {
  const row = { incidentId: 'neighbor', tenantId: 'tenant-b', siteId: 'site-b', cameraId: 'neighbor', type: 'tamper',
    firstSeenAt: from, lastSeenAt: from + 1, incidentStatus: 'active' };
  const result = await readReportBusinessAnalysis(input(), owners({ incidentPages: [{ data: [row], meta: { limit: 100, total: 1,
    window: { from, to }, hasMore: false, nextCursor: null } }] }));
  expect(result.incidents).toEqual([]);
});

it('uses Arabic business text and preserves unsupported comparisons', async () => {
  const source = input(); source.locale = 'ar';
  const result = await readReportBusinessAnalysis(source, owners());
  expect(result.purpose).toContain('شرح');
  expect(result.sections[0].comparison?.reason).toContain('الفترتين');
});

it('qualifies named synthetic demonstration data without labeling every incident as simulated', async () => {
  const source = input(); source.operatorFacts.areas[0].label = 'SYNTHETIC DASHBOARD DEMO';
  const result = await readReportBusinessAnalysis(source, owners());
  expect(result.syntheticTestData).toBe(true);
  expect(result.limitations.join(' ')).toContain('does not classify other areas or incidents');
  const trusted = input(); trusted.testReplay = true;
  expect((await readReportBusinessAnalysis(trusted, owners())).syntheticTestData).toBe(true);
});

it('keeps overlapping configured areas separate instead of summing their counts', async () => {
  const config = projection();
  config.data.bindings.push({ ...config.data.bindings[0], measurementBindingId: 'binding-b', bindingRevisionId: 'binding-revision-b' });
  Object.assign(config.data.geometryRevisionIdByMeasurementBindingId, { 'binding-b': 'geometry-revision-a' });
  const result = await readReportBusinessAnalysis(input(), owners({ config, areaPages: [areaPage([
    observation('one', 10, 10), observation('two', 10, 100, { perimeterId: 'measurement-v2:registry-a:binding-b' }),
  ])] }));
  const peaks = result.sections.filter(section => section.id.startsWith('measurement-v2:')).map(section =>
    section.metrics.find(metric => metric.label === 'Highest observed')?.value);
  expect(peaks).toEqual(['10', '100']);
  expect(result.sections.find(section => section.id === 'site-people-estimate')?.metrics).toEqual([]);
});

it('does not relabel an incident identity receipt from another frozen site', async () => {
  const source = input(); source.incidentFacts.reportSnapshot.scope.siteId = 'other-site';
  const read = owners();
  const result = await readReportBusinessAnalysis(source, read);
  expect(result.incidents).toEqual([]);
  expect(read.mock.calls.some(([, command]) => command === 'alerts.list')).toBe(false);
});

it('bounds repeated area pages at ten and explicitly marks the unread history', async () => {
  const areaPages = Array.from({ length: 10 }, (_, index) => areaPage([observation(`row-${index}`, 10 + index, index)],
    { truncated: true, nextCursor: `cursor_${index}` }));
  const read = owners({ areaPages });
  const result = await readReportBusinessAnalysis(input(), read);
  expect(read.mock.calls.filter(([, command]) => command === 'analytics.dashboard.areas.history')).toHaveLength(10);
  expect(result.limitations.join(' ')).toContain('unread periods remain unknown');
});

it('partitions multi-day area reads into owner-supported windows without changing the selected scope', async () => {
  const source = input(); source.scope.to = from + 2 * 24 * 3_600_000;
  source.incidentFacts.to = source.scope.to; source.incidentFacts.reportSnapshot.scope.to = source.scope.to;
  const read = owners();
  await readReportBusinessAnalysis(source, read);
  const calls = read.mock.calls.filter(([, command]) => command === 'analytics.dashboard.areas.history');
  expect(calls).toHaveLength(2);
  expect(calls[0][2]).toMatchObject({ from: new Date(from).toISOString(), to: new Date(from + 24 * 3_600_000).toISOString() });
  expect(calls[1][2]).toMatchObject({ from: new Date(from + 24 * 3_600_000).toISOString(), to: new Date(source.scope.to).toISOString() });
});

it('bounds owner requests and does not leave unavailable reads pending', async () => {
  jest.useFakeTimers();
  const read = jest.fn<ReturnType<ReportBusinessOwnerRead>, Parameters<ReportBusinessOwnerRead>>(() => new Promise(() => {}));
  const pending = readReportBusinessAnalysis(input(), read);
  await jest.advanceTimersByTimeAsync(3_000);
  const result = await pending;
  expect(result.sections.filter(section => section.id !== 'incident-review').every(section => section.status === 'unavailable')).toBe(true);
  expect(result.limitations.join(' ')).toContain('could not');
});

it('enforces one ten-second deadline across successful configuration and repeated history reads', async () => {
  jest.useFakeTimers();
  const base = owners(); let page = 0;
  const read = jest.fn<ReturnType<ReportBusinessOwnerRead>, Parameters<ReportBusinessOwnerRead>>((service, command, payload) =>
    new Promise(resolve => setTimeout(async () => {
      if (command === 'analytics.dashboard.areas.history') {
        page++; resolve(areaPage([observation(`row-${page}`, page * 10, page)], { truncated: true, nextCursor: `cursor_${page}` }));
      } else resolve(await base(service, command, payload));
    }, 2_500)));
  const pending = readReportBusinessAnalysis(input(), read);
  await jest.advanceTimersByTimeAsync(10_000);
  const result = await pending;
  expect(result.limitations.join(' ')).toContain('owner deadline');
  expect(result.sections.find(section => section.id === areaId)?.status).toBe('partial');
});
