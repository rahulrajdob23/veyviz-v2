import { buildReportCameraHistory } from './report-camera-history';
import { buildReportCustomerPresentation, renderReportCustomerHtml, reportCustomerText, type ReportCustomerData } from './report-customer-presentation';
import type { ReportBusinessAnalysis } from '@veyviz/shared/dist/domain/report-business';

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

function businessReport(): ReportCustomerData {
  const data=report();
  data.summary.text='Entrance activity rose during the observed period. The missing interval limits the comparison.';
  const from=Date.parse('2026-10-30T00:00:00Z'),step=15*60_000;
  const analysis:ReportBusinessAnalysis={schemaVersion:'report.business.v1',purpose:'Understand entrance demand and decide whether staffing needs follow-up.',
    syntheticTestData:true,configurationAsOf:'2026-10-30T01:00:00Z',sections:[{
      id:'private-feature-id',title:'Entrance activity',question:'When did demand rise, and is this a reliable comparison?',
      summary:'The available intervals show higher entrance activity late in the period; one interval is missing.',configured:'configured',status:'partial',configurationRefs:['private-config-id'],
      metrics:[{label:'Entries in available intervals',value:'50',unit:'entries',timeBasis:'Three observed intervals within the selected report period'}],
      comparison:{status:'unavailable',label:'Comparison with the previous equivalent period',reason:'The previous period has no verified history, so a percentage change cannot be established.'},
      findings:[{title:'Late-period activity',statement:'The final two observed intervals recorded 20 and 30 entries. A missing interval prevents a complete period total.',evidenceIds:['private-evidence-id']}],
      coverage:{statement:'Three of four intervals are available for the entrance only.',cameraHealth:'No complete camera-health history was retained; activity gaps cannot be called a fall in demand.',
        missingPeriods:[{from:from+step,to:from+2*step}],changes:['No verified camera-position or model-change history was supplied.']},
      series:[{label:'Recorded entrance activity',unit:'entries',points:[{from,to:from+step,value:0},{from:from+step,to:from+2*step,value:null},
        {from:from+2*step,to:from+3*step,value:20},{from:from+3*step,to:from+4*step,value:30}]}],
    },{id:'unconfigured',title:'Vehicle access',question:'Is vehicle access measured?',summary:'Vehicle-access measurement is not configured at this entrance.',
      configured:'not_configured',status:'unavailable',metrics:[{label:'Irrelevant vehicle zero',value:'0',unit:'visits',timeBasis:'Not configured'}],findings:[],
      coverage:{statement:'No vehicle-access conclusion is supported for this scope.',cameraHealth:'Not used for this feature.',changes:[]}}],
    incidents:[{id:'private-incident-id',when:from+3*step,lastObservedAt:from+3*step+1000,where:'North entrance',type:'Suspected camera obstruction',
      what:'A rule detected a possible obstruction; physical tamper is not established.',state:'Retained observation; recovery unknown',evidenceIds:['private-evidence-id'],recordingAvailable:false}],
    actions:[{text:'Inspect the North entrance camera for an expected obstruction before interpreting the missing activity interval.',evidenceIds:['private-evidence-id']}],
    continuity:{status:'unavailable',statement:'No prior approved recommendation status was available; this report does not claim that an earlier issue was resolved.'},
    limitations:['The entrance result cannot be generalized to other areas.']};
  data.reportBusinessAnalysis=analysis;return data;
}

describe('business report presentation',()=>{
  it('replaces the status digest with period explanation, incident context, grounded action and scoped uncertainty',()=>{
    const data=businessReport(),p=buildReportCustomerPresentation(data),html=renderReportCustomerHtml(p,{locale:'en',direction:'ltr'}),text=reportCustomerText(p);
    for(const statement of [data.reportBusinessAnalysis!.purpose,'Entrance activity','When did demand rise',
      'The previous period has no verified history','Three of four intervals','North entrance','recovery unknown',
      'Inspect the North entrance camera','No prior approved recommendation status','cannot be generalized']){
      expect(html).toContain(statement);expect(text).toContain(statement);
    }
    expect(html).toContain('TEST DATA —');expect(html).toContain('Scope configuration as of');
    expect(html).not.toContain('Other verified findings');expect(html).not.toContain('Irrelevant vehicle zero');
    expect(html).not.toContain('private-feature-id');expect(html).not.toContain('private-config-id');expect(html).not.toContain('private-evidence-id');expect(html).not.toContain('private-incident-id');
    expect(html).not.toContain('Review the available recording');
    expect(html.indexOf('Entrance activity')).toBeLessThan(html.indexOf('Incidents that help explain'));
  });

  it('plots actual intervals, preserves zero and missing gaps, and does not invent a single-bar history',()=>{
    const data=businessReport(),html=renderReportCustomerHtml(buildReportCustomerPresentation(data),{locale:'en',direction:'ltr'});
    expect(html.match(/<circle /g)).toHaveLength(3);expect(html.match(/<polyline /g)).toHaveLength(1);
    expect(html).toContain(': 0 entries</title>');expect(html).toContain('Gaps mean data is unavailable; they do not mean zero.');
    data.reportBusinessAnalysis!.sections[0].series![0].points=data.reportBusinessAnalysis!.sections[0].series![0].points.slice(0,1);
    const single=renderReportCustomerHtml(buildReportCustomerPresentation(data),{locale:'en',direction:'ltr'});
    expect(single).not.toContain('<svg');expect(single).toContain('class="series-values"');expect(single).toContain('0 entries');
  });

  it.each(['en','ar'] as const)('keeps model/fallback evidence, email and PDF projection identical in %s',locale=>{
    const fallback=businessReport(),assisted={...fallback,summary:{...fallback.summary,text:'Prioritize the incomplete entrance comparison and the relevant camera inspection.'}};
    const a=buildReportCustomerPresentation(assisted,{locale}),b=buildReportCustomerPresentation(fallback,{locale});
    expect({...a,overview:''}).toEqual({...b,overview:''});
    const html=renderReportCustomerHtml(a,{locale,direction:locale==='ar'?'rtl':'ltr'}),email=renderReportCustomerHtml(a,{locale,direction:locale==='ar'?'rtl':'ltr',email:true});
    expect(email.replace('<p>'+a.attachmentNotice+'</p>','')).toBe(html);
    expect(html).toContain(locale==='ar'?'بيانات اختبار':'TEST DATA');expect(html).toContain(locale==='ar'?'الخطوات التالية ولماذا':'Next steps and why');
    expect(html).toContain('50 entries');expect(html).not.toContain('Other verified findings');
  });

  it('escapes narrative, scope and chart labels without changing old frozen presentation',()=>{
    const data=businessReport();data.reportBusinessAnalysis!.sections[0].title='<script>bad()</script>';
    data.reportBusinessAnalysis!.sections[0].series![0].label='<img src=x onerror=bad()>';
    const html=renderReportCustomerHtml(buildReportCustomerPresentation(data),{locale:'en',direction:'ltr'});
    expect(html).not.toContain('<script>');expect(html).not.toContain('<img src=x');expect(html).toContain('&lt;script&gt;');expect(html).toContain('&lt;img');
    delete data.reportBusinessAnalysis;
    const old=renderReportCustomerHtml(buildReportCustomerPresentation(data),{locale:'en',direction:'ltr'});
    expect(old).toContain('Safety and activity summary');expect(old).not.toContain('Business and operations report');
  });
});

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

  it.each(['en', 'ar'] as const)('shows the frozen partial incident baseline in %s', locale => {
    const data = report();
    data.incidentFacts = { ...data.incidentFacts!, completeness: 'partial', reportSnapshot: {
      capturedAt: '2026-10-30T00:30:00.000Z', freshness: { status: 'partial' },
    } as never };
    const presentation = buildReportCustomerPresentation(data, { locale });
    const text = reportCustomerText(presentation);
    expect(text).toContain(locale === 'ar' ? 'آخر لقطة أساسية مؤكدة للحوادث' : 'Last confirmed incident baseline');
    expect(presentation.limitations.some(item => item.includes(locale === 'ar' ? 'السجلات الأحدث' : 'Newer records'))).toBe(true);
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
