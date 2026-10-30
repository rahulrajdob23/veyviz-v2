import { buildReportCameraHistory } from './report-camera-history';
import { buildReportCustomerPresentation, renderReportCustomerHtml, reportCustomerText, type ReportCustomerData } from './report-customer-presentation';

function report(): ReportCustomerData {
  return {
    reportPresentationVersion: 'plain-v1',
    meta: { reportId: 'report-1', siteName: 'North gate', generatedAt: '2026-10-30T01:00:00Z',
      dateFrom: '2026-10-30T00:00:00Z', dateTo: '2026-10-30T01:00:00Z', locale: 'en', direction: 'ltr' },
    summary: { status: 'ready', text: 'Three incidents were recorded. Review the flagged incidents before deciding on follow-up.' },
    alerts: { byType: [] },
    incidentFacts: { total: 3, completeness: 'complete', byType: [{ type: 'camera_tamper', count: 3 }],
      byCategory: [{ category: 'suspicious', count: 3 }] },
    siteFacts: { sources: { systemHealth: { status: 'available', capturedAt: '2026-10-30T01:00:00Z',
      metrics: { configuredCameras: 4, onlineCameras: 3, confirmedOfflineCameras: 1 } } } },
  } as unknown as ReportCustomerData;
}

function history() {
  return buildReportCameraHistory({ scope: { tenantId: 'tenant-1', siteId: 'site-1', cameraIds: ['private-camera-id'],
    from: Date.parse('2026-10-30T00:00:00Z'), to: Date.parse('2026-10-30T01:00:00Z') },
    capturedAt: '2026-10-30T01:00:00Z', events: [{ id: 'incident-1', tenantId: 'tenant-1', siteId: 'site-1',
      cameraId: 'private-camera-id', dimension: 'tamper', kind: 'detection', state: 'suspected',
      at: Date.parse('2026-10-30T00:20:00Z'), endAt: Date.parse('2026-10-30T00:25:00Z'), source: 'alerts-owner' }] });
}

describe('shared customer report presentation', () => {
  it('keeps frozen facts and actions identical when only the assisted narrative changes', () => {
    const fallback = report();
    const assisted = { ...fallback, summary: { ...fallback.summary, text: 'Review three flagged incidents and check the unexpected camera outage.' } };
    const a = buildReportCustomerPresentation(assisted);
    const b = buildReportCustomerPresentation(fallback);
    expect(a.overview).not.toBe(b.overview);
    expect({ ...a, overview: '' }).toEqual({ ...b, overview: '' });
  });

  it('does not relabel retained camera observations as fresh current availability', () => {
    const input = report();
    input.siteFacts!.sources.systemHealth = {...input.siteFacts!.sources.systemHealth, status:'partial',
      dataThrough:'2026-10-29T23:00:00Z',metrics:{configuredCameras:4,onlineCameras:2,confirmedOfflineCameras:1,unreportedCameras:1}};
    const p = buildReportCustomerPresentation(input);
    expect(p.findings.find(row => row.label.includes('marked online'))?.note).toContain('Status coverage is partial');
    expect(p.findings.find(row => row.label === 'Camera status unknown')?.value).toBe('1');
    expect(p.actions.map(action => action.text).join(' ')).toContain('Confirm the current status');
    expect(p.findings.some(row => row.label.includes('at report preparation'))).toBe(false);
  });

  it('keeps every approved source finding inspectable when the assisted summary omits it', () => {
    const fallback = report();
    fallback.siteFacts!.sources.lpr = { status: 'partial', source: 'lpr-owner', reason: 'retained records',
      timeBasis: 'visit_time', metrics: { totalVisits: 0 } };
    fallback.siteFacts!.sources.lprDecisions = { status: 'available', source: 'lpr-owner', reason: 'retained decisions',
      timeBasis: 'decision_time', metrics: { decisionEvents: 4, distinctDecidedVisits: 2 } };
    fallback.reportFactCatalogue = {
      'S-lpr-totalVisits': 'Recorded vehicle visits: 0. Retained records are partial; this is not a complete total.',
      'S-lprDecisions-decisionEvents': 'Recorded vehicle decisions: 4.',
      'S-lprDecisions-distinctDecidedVisits': 'Unapproved membership must not be shown.',
      'S-unregistered-secret_key': 'An unregistered metric must not be shown.',
      'C-002': 'An existing incident finding must not be duplicated here.',
      'H-001': 'An existing camera finding must not be duplicated here.',
    };
    fallback.reportCoverage = { schemaVersion: 'report.coverage.v1', snapshotHash: 'frozen-snapshot', status: 'partial',
      expectedFactIds: Object.keys(fallback.reportFactCatalogue), mandatoryFactIds: [], sources: [
        { id: 'lpr', owner: 'lpr', adapterVersion: 'report-owner-summary.v1', status: 'partial', reason: 'retained',
          factIds: ['S-lpr-totalVisits'], excludedMetricKeys: [] },
        { id: 'lprDecisions', owner: 'lpr', adapterVersion: 'report-owner-summary.v1', status: 'available', reason: 'retained',
          factIds: ['S-lprDecisions-decisionEvents'], excludedMetricKeys: [] },
      ], facts: {
        'S-lpr-totalVisits': { sourceId: 'lpr', unit: 'visits', timeBasis: 'visit_time', status: 'partial' },
        'S-lprDecisions-decisionEvents': { sourceId: 'lprDecisions', unit: 'decisions', timeBasis: 'decision_time', status: 'available' },
        'S-lprDecisions-distinctDecidedVisits': { sourceId: 'lprDecisions', unit: 'visits', timeBasis: 'decision_time', status: 'available' },
      } };
    const assisted = { ...fallback, summary: { ...fallback.summary, text: 'Review the camera outage first.' } };
    const a = buildReportCustomerPresentation(assisted);
    const b = buildReportCustomerPresentation(fallback);
    expect(a.otherFindings).toEqual(b.otherFindings);
    expect(a.otherFindings.rows).toEqual([
      [fallback.reportFactCatalogue['S-lpr-totalVisits']], [fallback.reportFactCatalogue['S-lprDecisions-decisionEvents']],
    ]);
    for (const email of [false, true]) {
      const html = renderReportCustomerHtml(a, { locale: 'en', direction: 'ltr', email });
      expect(html).toContain('Recorded vehicle visits: 0.');
      expect(html).toContain('Recorded vehicle decisions: 4.');
      expect(html).not.toContain('S-lpr-');
      expect(html).not.toContain('secret_key');
      expect(html).not.toContain('must not be shown');
      expect(html).not.toContain('must not be duplicated');
    }
    delete fallback.reportFactCatalogue['S-lpr-totalVisits'];
    expect(() => buildReportCustomerPresentation(fallback)).toThrow('fact catalogue is incomplete');
  });

  it('distinguishes a partial retained zero from an unavailable count', () => {
    const partial = report();
    partial.incidentFacts = { ...partial.incidentFacts!, total: 0, completeness: 'partial', byType: [], byCategory: [] };
    const p = buildReportCustomerPresentation(partial);
    expect(p.findings.find(row => row.label === 'Recorded incidents')).toEqual(expect.objectContaining({ value: '0', note: expect.stringContaining('not a complete total') }));
    delete partial.incidentFacts;
    const unavailable = buildReportCustomerPresentation(partial);
    expect(unavailable.findings.some(row => row.label === 'Recorded incidents')).toBe(false);
    expect(unavailable.limitations).toContain('A verified incident count was not available.');
  });

  it('retains observations without inventing tamper duration, names or recovered state', () => {
    const data = report(); data.cameraHistory = history();
    const p = buildReportCustomerPresentation(data);
    const text = reportCustomerText(p);
    expect(text).toContain('Observation span; continuous tamper duration is unknown.');
    expect(text).toContain('Camera name unavailable');
    expect(text).not.toContain('private-camera-id');
    expect(text).not.toContain('recovered');
    expect(text).not.toContain('5 min');
    expect(p.actions.every(action => !action.text.includes('recording'))).toBe(true);
  });

  it('gives a named, qualified tamper action even without a suspicious incident category', () => {
    const data = report(); data.cameraHistory = history(); data.incidentFacts!.byCategory = [];
    data.cameraLabels = { 'private-camera-id': 'Loading bay' };
    const actions = buildReportCustomerPresentation(data).actions.map(row => row.text).join(' ');
    expect(actions).toContain('Suspected tamper was detected for “Loading bay”');
    expect(actions).toContain('Inspect it for obstruction or movement and confirm whether this was expected');
    expect(actions).not.toContain('recording');
    expect(actions).not.toContain('private-camera-id');
  });

  it('permits a recording recommendation only for an authorized covering clip in the same tenant and incident', () => {
    const data = report(); data.cameraHistory = history();
    const clip = { incidentId: 'incident-1', tenantId: 'tenant-1', cameraId: 'private-camera-id', siteId: 'site-1',
      from: Date.parse('2026-10-30T00:19:00Z'), to: Date.parse('2026-10-30T00:26:00Z'), recordingId: 'clip-1', authorized: true, confirmedAvailable: true };
    for (const invalid of [{ ...clip, authorized: false }, { ...clip, confirmedAvailable: false },
      { ...clip, tenantId: 'tenant-2' }, { ...clip, incidentId: 'another-incident' }, { ...clip, to: clip.from + 1000 }]) {
      data.verifiedIncidentRecordings = [invalid];
      expect(buildReportCustomerPresentation(data).actions.some(action => action.text.includes('recording'))).toBe(false);
    }
    data.verifiedIncidentRecordings = [clip];
    const actions = buildReportCustomerPresentation(data).actions;
    expect(actions.some(action => action.text.includes('recording linked to incident incident-1'))).toBe(true);
    expect(actions).toHaveLength(4); // No arbitrary three-action cap.
  });

  it.each(['en', 'ar'] as const)('uses the same escaped projection in customer HTML and email in %s', locale => {
    const data = report(); data.meta.siteName = 'Gate <script>alert(1)</script>'; data.cameraHistory = history();
    data.cameraLabels = { 'private-camera-id': 'Loading bay' };
    const p = buildReportCustomerPresentation(data, { locale });
    const html = renderReportCustomerHtml(p, { locale, direction: locale === 'ar' ? 'rtl' : 'ltr' });
    const email = renderReportCustomerHtml(p, { locale, direction: locale === 'ar' ? 'rtl' : 'ltr', email: true });
    expect(html).toContain('&lt;script&gt;'); expect(html).not.toContain('<script>');
    for (const value of [p.overview, p.headings.cameras, p.headings.actions, p.headings.limits]) {
      expect(html).toContain(value); expect(email).toContain(value);
    }
    expect(html).toContain('Loading bay');
    expect(html).not.toContain('private-camera-id');
    expect(html).not.toContain('evidence catalogue');
  });
});
