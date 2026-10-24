import { reportAlertTypeLabel } from './report-operator-labels';
import { createReportsServiceFixture, DEFAULT_REPORT_FIXTURE_DOCS, FIXED_FROM, FIXED_NOW } from './__fixtures__/reports-service.fixture';
import type { ReportRunContext } from './report-run-context';

describe('report operator presentation', () => {
  it.each(['en', 'ar'])('keeps exact frozen custom and renamed labels in %s', locale => {
    expect(reportAlertTypeLabel({type: 'ai_rule_restricted_presence', label: 'north_gate_v2'}, locale)).toBe('north_gate_v2');
    expect(reportAlertTypeLabel({type: 'custom_internal_key', label: 'gate_review_A-01'}, locale)).toBe('gate_review_A-01');
    expect(reportAlertTypeLabel({type: 'custom_internal_key', label: 'north_gate_v2', testReplay: true}, locale)).toBe('TEST REPLAY — north_gate_v2');
  });

  it('translates built-ins and refuses to invent a label from unknown keys', () => {
    expect(reportAlertTypeLabel({type: 'ai_rule_restricted_presence'}, 'en')).toBe('Restricted zone presence');
    expect(reportAlertTypeLabel({type: 'missing_custom_type'}, 'en')).toBe('Alert type unavailable');
  });

  it('translates built-in and unavailable alert labels in Arabic', () => {
    expect(reportAlertTypeLabel({type: 'ai_rule_restricted_presence'}, 'ar')).toBe('وجود في منطقة محظورة');
    expect(reportAlertTypeLabel({type: 'missing_custom_type'}, 'ar')).toBe('نوع التنبيه غير متاح');
  });

  it('rejects foreign taxonomy and location names before enriching output', async () => {
    const {service} = createReportsServiceFixture();
    const access = service as unknown as {
      readSiteOwner: jest.Mock;
      readReportAlertLabels: (tenantId: string) => Promise<Map<string, string>>;
      readReportLocationNames: (tenantId: string, authority: {siteIds: string[]; cameraSites: Map<string, string>; cameras: Map<string, {agentId?: string}>}) => Promise<{floors: Map<string, string>; zones: Map<string, string>}>;
    };
    access.readSiteOwner = jest.fn(async (_owner: string, command: string) => command === 'alert-types.list'
      ? [{key: 'ai_rule_restricted_presence', label: 'Private foreign label', tenantId: 'foreign'}]
      : {data: [{id: 'floor-a', name: 'Private foreign floor', siteId: 'site-a', tenantId: 'foreign'}], meta: {page: 1, limit: 200}});
    expect(await access.readReportAlertLabels('tenant-1')).toEqual(new Map());
    expect(await access.readReportLocationNames('tenant-1', {siteIds: ['site-a'], cameraSites: new Map([['cam-a-1', 'site-a']]), cameras: new Map([['cam-a-1', {agentId: 'floor-a'}]])})).toEqual({floors: new Map(), zones: new Map()});
    expect(access.readSiteOwner).not.toHaveBeenCalledWith('topology', 'zones.list', expect.anything());
  });

  it('freezes one tenant taxonomy read and current names, preserving replay after rename', async () => {
    const priorMode = process.env.REPORTS_INCIDENT_SOURCE_MODE;
    process.env.REPORTS_INCIDENT_SOURCE_MODE = 'legacy';
    try {
      const fixture = createReportsServiceFixture({cameraDocs: DEFAULT_REPORT_FIXTURE_DOCS.cameraDocs.map(camera => ({...camera,
        zoneId: camera.agentId === 'floor-a' ? 'zone-a' : 'zone-b'})), alertDocs: [{
        ...DEFAULT_REPORT_FIXTURE_DOCS.alertDocs[0],
        type: 'ai_rule_restricted_presence',
        message: 'TEST REPLAY incident',
        zoneName: 'Historical zone',
      }]});
      let currentLabel = 'north_gate_v2';
      const access = fixture.service as unknown as {readSiteOwner: jest.Mock};
      access.readSiteOwner = jest.fn(async (_owner: string, command: string) => {
        if (command === 'alert-types.list') return [{key: 'ai_rule_restricted_presence', label: currentLabel}];
        if (command === 'agents.list') return {data: [{id: 'floor-a', tenantId: 'tenant-1', siteId: 'site-a', name: 'FLOOR_A-01'}], meta: {page: 1, limit: 200}};
        if (command === 'zones.list') return [{id: 'zone-a', floorId: 'floor-a', name: 'ZONE_A-01'}, {id: 'foreign-zone', floorId: 'foreign-floor', name: 'Private zone'}];
        throw new Error('Owner source unavailable');
      });
      const context: ReportRunContext = {tenantId: 'tenant-1', site: 'site-a', reportRunId: 'frozen-label-run', locale: 'en', timezone: 'UTC', from: new Date(FIXED_FROM).toISOString(), to: new Date(FIXED_NOW).toISOString(), generatedAt: new Date(FIXED_NOW).toISOString()};
      const first = await fixture.service.buildTemplateData(FIXED_NOW - FIXED_FROM, 'site-a', 'tenant-1', undefined, context);
      expect(first.alerts.byType).toEqual([{type: 'ai_rule_restricted_presence', label: 'TEST REPLAY — north_gate_v2', count: 1, testReplay: true}]);
      expect(first.meta.testReplay).toBe(true);
      expect(first.alerts.byZone).toEqual([{zone: 'ZONE_A-01', floor: undefined, count: 1}]);
      expect(first.alerts.byFloor).toEqual([{floor: 'FLOOR_A-01', count: 1}]);
      expect(first.analytics.anomalies[0].message).toBe('TEST REPLAY — north_gate_v2 — A Cam 1');
      currentLabel = 'Renamed after generation';
      const calls = access.readSiteOwner.mock.calls.length;
      const saved = await fixture.service.buildTemplateData(FIXED_NOW - FIXED_FROM, 'site-a', 'tenant-1', undefined, context);
      expect(saved.alerts.byType).toEqual(first.alerts.byType);
      expect(saved.meta.generatedAt).toBe(context.generatedAt);
      expect(access.readSiteOwner).toHaveBeenCalledTimes(calls);
      expect(access.readSiteOwner.mock.calls.filter(call => call[1] === 'alert-types.list')).toHaveLength(1);
    } finally {
      if (priorMode === undefined) delete process.env.REPORTS_INCIDENT_SOURCE_MODE;
      else process.env.REPORTS_INCIDENT_SOURCE_MODE = priorMode;
    }
  });

  it('preserves owner-only replay facts when the raw alert mirror has no row', async () => {
    const priorMode = process.env.REPORTS_INCIDENT_SOURCE_MODE;
    process.env.REPORTS_INCIDENT_SOURCE_MODE = 'owner';
    try {
      const fixture = createReportsServiceFixture({alertDocs: []});
      fixture.incidentProjection.readFacts.mockImplementation(async () => ({
        tenantId: 'tenant-1', from: FIXED_FROM, to: FIXED_NOW, generatedAt: new Date(FIXED_NOW).toISOString(), metric: 'grouped_incidents', timeBasis: 'detection_event_time', completeness: 'complete', total: 1, detectionTotal: 2,
        byFloor: [], byZone: [], byType: [{type: 'ai_rule_restricted_presence', count: 1, testReplay: true}],
        journalCursor: {fromRevision: 0, throughRevision: 2, baselineComplete: true},
        reportSnapshot: {source: 'alerts.incidents.changes.page.v2', schemaVersion: 'reports.incident-summary.v2', scope: {tenantId: 'tenant-1', siteId: 'site-a', cameraIds: ['cam-a-1'], from: FIXED_FROM, to: FIXED_NOW}, metric: 'grouped_incidents', timeBasis: 'detection_event_time', timezone: 'UTC', dimensions: [], buckets: {hourly: 'unavailable', daily: 'unavailable'}, journalCursor: {fromRevision: 0, throughRevision: 2, baselineComplete: true}, completeness: 'complete'},
      }));
      const context: ReportRunContext = {tenantId: 'tenant-1', site: 'site-a', reportRunId: 'owner-replay-label-run', locale: 'en', timezone: 'UTC', from: new Date(FIXED_FROM).toISOString(), to: new Date(FIXED_NOW).toISOString(), generatedAt: new Date(FIXED_NOW).toISOString()};
      const report = await fixture.service.buildTemplateData(FIXED_NOW - FIXED_FROM, 'site-a', 'tenant-1', undefined, context);
      expect(report.meta.testReplay).toBe(true);
      expect(report.alerts.byType[0].label).toBe('TEST REPLAY — Restricted zone presence');
      expect(report.summary.text).toMatch(/^TEST REPLAY/);
    } finally {
      if (priorMode === undefined) delete process.env.REPORTS_INCIDENT_SOURCE_MODE;
      else process.env.REPORTS_INCIDENT_SOURCE_MODE = priorMode;
    }
  });
});
