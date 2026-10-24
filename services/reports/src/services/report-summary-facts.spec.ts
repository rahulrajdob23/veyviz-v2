import { createReportI18n } from '../i18n/report-i18n';
import { buildSummaryCatalogue, buildSummaryCaveat } from './report-summary-facts';
import { buildReportEvidence } from './report-evidence';
import { createReportsServiceFixture, DEFAULT_REPORT_FIXTURE_DOCS, FIXED_FROM, FIXED_NOW } from './__fixtures__/reports-service.fixture';
import { reportOwnerSummaryFixture } from './__fixtures__/report-owner-summary.fixture';
import { renderEnterpriseReportHtml } from './report-enterprise-html.renderer';

it.each(['en', 'ar'] as const)('freezes localized checked zero/partial facts and mandatory unavailable caveats (%s)', async locale => {
  const fixture = createReportsServiceFixture({alertDocs: []});
  const data = await fixture.service.buildTemplateData(FIXED_NOW-FIXED_FROM, 'site-a', 'tenant-1', {locale},
    {tenantId:'tenant-1', site:'site-a', timezone:'Asia/Kolkata', locale,
      from:new Date(FIXED_FROM).toISOString(), to:new Date(FIXED_NOW).toISOString(), generatedAt:new Date(FIXED_NOW).toISOString()});
  const catalogue = buildSummaryCatalogue(data);
  expect(catalogue['C-002']).toContain('0');
  expect(catalogue['C-001']).not.toContain('at report end');
  expect(catalogue['C-004']).toContain(locale === 'ar' ? 'تقدير' : 'estimate');
  data.siteFacts!.sources.systemHealth.status = 'partial';
  data.operatorFacts!.boundaries[0].dayEntries.status = 'unavailable';
  data.evidence = buildReportEvidence(data, {tenantId:'tenant-1', site:'site-a', generatedAt:data.meta.generatedAt});
  const incomplete = buildSummaryCatalogue(data);
  expect(incomplete['C-001']).toContain(locale === 'ar' ? 'جزئية' : 'partial');
  expect(incomplete).not.toHaveProperty('C-003');
  expect(buildSummaryCaveat(data)).toContain(locale === 'ar' ? 'غير متاح' : 'unavailable');
  expect(data.evidence.claims.find(c => c.id === 'C-005')?.status).toBe('unavailable');
});

it.each(['en','ar'] as const)('keeps owner inventory, retained events and recording unions qualified in frozen sentences (%s)',async locale=>{
  const fixture=createReportsServiceFixture();
  Object.assign(fixture.service,{readSiteOwner:async(_owner:string,command:string,payload:Record<string,unknown>)=>{
    if (!['lpr.report_summary','watchlist.report_summary','recordings.report_summary'].includes(command)) throw new Error('Other owner unavailable in this focused catalogue fixture');
    return reportOwnerSummaryFixture(command,payload);
  }});
  const data=await fixture.service.buildTemplateData(FIXED_NOW-FIXED_FROM,'site-a','tenant-1',{locale},
    {tenantId:'tenant-1',site:'site-a',timezone:'Asia/Kolkata',locale,
      from:new Date(FIXED_FROM).toISOString(),to:new Date(FIXED_NOW).toISOString(),generatedAt:new Date(FIXED_NOW).toISOString()});
  const catalogue=buildSummaryCatalogue(data);
  expect(catalogue['S-lprPolicies']).toContain(data.siteFacts!.sources.lprPolicies.capturedAt!);
  expect(catalogue['S-lprPolicies']).toContain(locale==='ar'?'المستأجر':'tenant-wide');
  expect(catalogue['S-lpr']).toContain(locale==='ar'?'جزئية':'partial');
  expect(catalogue['S-lpr']).toContain(new Date(data.siteFacts!.scope.from).toISOString());
  expect(catalogue['S-lprDecisions']).toContain(locale==='ar'?'وقت القرار':'decision time');
  expect(catalogue['S-watchlistProfiles']).toContain(locale==='ar'?'المستأجر':'tenant-wide');
  expect(catalogue['S-recordings']).toContain(locale==='ar'?'ملي ثانية كاميرا':'camera-milliseconds');
  expect(catalogue['S-recordingMedia']).toContain(locale==='ar'?'التشغيل غير مثبت':'Playback is not established');
  expect(catalogue).not.toHaveProperty('S-recordingPlayback');
  data.siteFacts!.sources.lpr.status='unavailable';
  data.siteFacts!.sources.recordings.capturedAt=undefined;
  const rejected=buildSummaryCatalogue(data);
  expect(rejected).not.toHaveProperty('S-lpr');
  expect(rejected).not.toHaveProperty('S-recordings');
});

it.each(['en', 'ar'] as const)('keeps collection capture separate from retained camera observation bounds (%s)', async locale => {
  const observedFrom = new Date(FIXED_NOW - 2 * 3600000).toISOString();
  const dataThrough = new Date(FIXED_NOW - 3600000).toISOString();
  const fixture = createReportsServiceFixture({
    cameraDocs: ['cam-a-1', 'cam-a-2'].map(cameraId => ({
      ...DEFAULT_REPORT_FIXTURE_DOCS.cameraDocs[0], id: `floor-a-${cameraId}`, cameraId,
    })),
    liveStateDocs: [
      { tenantId: 'tenant-1', cameraId: 'cam-a-1', status: 'offline', updatedAt: FIXED_NOW - 2 * 3600000 },
      { tenantId: 'tenant-1', cameraId: 'cam-a-2', status: 'online', updatedAt: FIXED_NOW - 3600000 },
    ],
  });
  const data = await fixture.service.buildTemplateData(FIXED_NOW - FIXED_FROM, 'site-a', 'tenant-1', { locale },
    { tenantId: 'tenant-1', site: 'site-a', timezone: 'Asia/Kolkata', locale,
      from: new Date(FIXED_FROM).toISOString(), to: new Date(FIXED_NOW).toISOString(), generatedAt: new Date(FIXED_NOW).toISOString() });
  const health = data.siteFacts!.sources.systemHealth;
  const sentence = buildSummaryCatalogue(data)['C-001'];
  expect(health.observedFrom).toBe(observedFrom);
  expect(health.dataThrough).toBe(dataThrough);
  expect(sentence).toContain(health.capturedAt!);
  expect(sentence).toContain(observedFrom);
  expect(sentence).toContain(dataThrough);
  expect(sentence).toContain(locale === 'ar' ? 'المحتفظ بها' : 'Retained');
  expect(sentence).not.toContain('undefined');
});

it.each(['en', 'ar'] as const)('renders count-only actors and the unsupported policy-history gap (%s)', async locale => {
  const fixture = createReportsServiceFixture();
  Object.assign(fixture.service, { readSiteOwner: async (_owner: string, command: string, payload: Record<string, unknown>) => {
    const result = reportOwnerSummaryFixture(command, payload);
    if (command !== 'lpr.report_summary') return result;
    return { ...result, decisions: { ...result.decisions, events: 3, distinctVisits: 1,
      byDecision: { ...result.decisions.byDecision, resolved: 3 } },
      actors: { capturedAt: result.decisions.capturedAt, dataThrough: null, completeness: 'partial', basis: 'decision_time_retained_principals', reason: 'Retained history has no completeness watermark.', events: 3, distinctActors: 2, unknownActorEvents: 1 },
      policyHits: { capturedAt: result.decisions.capturedAt, dataThrough: null, completeness: 'unavailable', basis: 'historical_policy_evaluations_not_retained', reason: 'Immutable evaluated-policy history is not retained.' } };
  } });
  const data = await fixture.service.buildTemplateData(FIXED_NOW - FIXED_FROM, 'site-a', 'tenant-1', { locale },
    { tenantId: 'tenant-1', site: 'site-a', timezone: 'UTC', locale,
      from: new Date(FIXED_FROM).toISOString(), to: new Date(FIXED_NOW).toISOString(), generatedAt: new Date(FIXED_NOW).toISOString() });
  const catalogue = buildSummaryCatalogue(data);
  expect(catalogue['S-lprActors']).toContain(locale === 'ar' ? 'هويات مشغلين موثقة' : 'distinct verified actors');
  expect(catalogue['S-lprActors']).toContain(locale === 'ar' ? 'غير معروفة' : 'unknown actor');
  expect(catalogue['S-lprActors']).toContain(new Date(data.siteFacts!.scope.from).toISOString());
  expect(catalogue).not.toHaveProperty('S-lprPolicyHits');
  const html = renderEnterpriseReportHtml({ data, localeInput: { locale, timezone: 'UTC' } });
  expect(html).toContain('Immutable evaluated-policy history is not retained.');
  expect(html).toContain(locale === 'ar' ? 'أحداث بهوية مشغل غير معروفة' : 'Decision events with unknown operator identity');
  expect(html).not.toContain('undefined');
});

it.each(['en','ar'] as const)('renders partial policy matches by occurrence with distinct first-processing bounds and unknown legacy coverage (%s)',async locale=>{
  const fixture=createReportsServiceFixture(),evaluatedFrom=new Date(FIXED_NOW+60_000).toISOString(),evaluatedThrough=new Date(FIXED_NOW+120_000).toISOString();
  Object.assign(fixture.service,{readSiteOwner:async(_owner:string,command:string,payload:Record<string,unknown>)=>{
    const result=reportOwnerSummaryFixture(command,payload);
    if(command!=='lpr.report_summary')return result;
    return {...result,policyHits:{capturedAt:evaluatedThrough,dataThrough:null,completeness:'partial',
      basis:'first_commit_retained_policy_observations',reason:'Partial retained observations, legacy records unknown.',
      total:6,evaluated:5,matched:4,noMatch:1,unknown:1,byMode:{log_only:1,monitor:1,restrict:1,auto_allow:1},evaluatedFrom,evaluatedThrough}};
  }});
  const data=await fixture.service.buildTemplateData(FIXED_NOW-FIXED_FROM,'site-a','tenant-1',{locale},
    {tenantId:'tenant-1',site:'site-a',timezone:'UTC',locale,from:new Date(FIXED_FROM).toISOString(),to:new Date(FIXED_NOW).toISOString(),generatedAt:new Date(FIXED_NOW).toISOString()});
  const sentence=buildSummaryCatalogue(data)['S-lprPolicyHits'];
  expect(sentence).toContain(locale==='ar'?'جزئية':'partial');expect(sentence).toContain(locale==='ar'?'4 ملاحظات تطابق':'4 matched');
  expect(sentence).toContain(locale==='ar'?'غير معروف':'unknown');expect(sentence).toContain(evaluatedFrom);expect(sentence).toContain(evaluatedThrough);
  expect(sentence).toContain(new Date(FIXED_FROM).toISOString());expect(sentence).toContain(locale==='ar'?'المعالجة الأولى':'first processing');
  const html=renderEnterpriseReportHtml({data,localeInput:{locale,timezone:'UTC'}});
  const timestamp = new Intl.DateTimeFormat(createReportI18n({locale}).localeTag, {
    timeZone:'UTC',year:'numeric',month:'short',day:'2-digit',hour:'2-digit',minute:'2-digit',
    second:'2-digit',fractionalSecondDigits:3,hourCycle:'h23',timeZoneName:'longOffset',
  });
  for(const bound of [evaluatedFrom,evaluatedThrough,new Date(FIXED_FROM).toISOString(),new Date(FIXED_NOW).toISOString()])
    expect(html).toContain(`${timestamp.format(new Date(bound))} (UTC)`);
  expect(html).toContain('Retained recognition identities by source occurrence time');
  expect(html).toContain('First-processing observation times');
  expect(html).toContain('Partial retained observations, legacy records unknown.');
  expect(html).toContain(locale==='ar'?'ملاحظات تطابق سياسة':'Policy match observations');
  expect(html).not.toContain('undefined');
});

it.each(['en', 'ar'] as const)('renders retained tenant-wide profile sync events without complete mutation or site claims (%s)', async locale => {
  const fixture = createReportsServiceFixture();
  Object.assign(fixture.service, { readSiteOwner: async (_owner: string, command: string, payload: Record<string, unknown>) => {
    const result = reportOwnerSummaryFixture(command, payload);
    if (command !== 'watchlist.report_summary') return result;
    return { ...result, profileChanges: { capturedAt: result.matches.capturedAt, dataThrough: null,
      completeness: 'partial', basis: 'retained_profile_sync_events', attribution: 'tenant_wide',
      reason: 'Retained tenant-wide synchronization events only; stream trimming and projection gaps prevent complete profile mutation history. Upserts combine creates and updates.', total: 4, upserted: 4, deleted: 0 } };
  } });
  const data = await fixture.service.buildTemplateData(FIXED_NOW - FIXED_FROM, 'site-a', 'tenant-1', { locale },
    { tenantId: 'tenant-1', site: 'site-a', timezone: 'UTC', locale,
      from: new Date(FIXED_FROM).toISOString(), to: new Date(FIXED_NOW).toISOString(), generatedAt: new Date(FIXED_NOW).toISOString() });
  const sentence = buildSummaryCatalogue(data)['S-watchlistProfileChanges'];
  expect(sentence).toContain(locale === 'ar' ? 'المحتفظ بها على مستوى المستأجر' : 'Retained tenant-wide');
  expect(sentence).toContain(locale === 'ar' ? 'فجوات الإسقاط' : 'projection gaps');
  expect(sentence).toContain(locale === 'ar' ? 'لا توجد نسبة للموقع' : 'selected-site attribution is unavailable');
  expect(sentence).toContain(new Date(data.siteFacts!.scope.from).toISOString());
  const html = renderEnterpriseReportHtml({ data, localeInput: { locale, timezone: 'UTC' } });
  expect(html).toContain(locale === 'ar' ? 'أحداث مزامنة الملفات المحتفظ بها' : 'Retained profile synchronization events');
  data.siteFacts!.sources.watchlistProfileChanges = { ...data.siteFacts!.sources.watchlistProfileChanges, status: 'unavailable', metrics: undefined };
  expect(buildSummaryCatalogue(data)).not.toHaveProperty('S-watchlistProfileChanges');
});
