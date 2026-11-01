import { buildReportEvidencePackage, REPORT_FEATURE_ADAPTERS, validateReportModelReceipt } from './report-evidence-package';

function report() {
  return {
    meta: { reportId: 'run-a', locale: 'en', siteName: 'Site A', generatedAt: '2026-10-30T04:00:00.000Z',
      runContext: { tenantId: 'tenant-a', site: 'site-a', from: '2026-10-30T03:00:00.000Z',
        to: '2026-10-30T04:00:00.000Z', timezone: 'UTC' } },
    kpis: { cameraTotal: 14, cameraOffline: 9, totalEntries: 0 },
    alerts: { total: 3, byCategory: [{ category: 'suspicious', count: 2 }], byType: [{type:'tamper',count:3}] },
    evidence: { claims: [{ id: 'C-001', status: 'supported' }, { id: 'C-002', status: 'supported' },
      { id: 'C-003', status: 'supported' }, { id: 'C-004', status: 'unavailable' }] },
    siteFacts: { scope: { tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['cam-a'], from: 1, to: 2 },
      sources: { lpr: { status: 'partial', metrics: { totalVisits: 0 }, reason: 'retained',
        timeBasis: 'entry time in report window', capturedAt: '2026-10-30T04:00:00.000Z' } } },
  } as unknown as Parameters<typeof buildReportEvidencePackage>[0];
}

function businessReport() {
  const input = report();
  input.reportBusinessAnalysis = {
    schemaVersion: 'report.business.v1', purpose: 'Understand entrance demand.', syntheticTestData: true,
    configurationAsOf: '2026-10-30T04:00:00.000Z', sections: [{ id: 'entrance', title: 'Entrance activity',
      question: 'When did demand rise?', summary: 'Activity rose in the observed intervals.', configured: 'configured', status: 'partial',
      configurationRefs: ['configuration-a'], metrics: [{ label: 'Observed entries', value: '20', unit: 'entries', timeBasis: 'observed_report_intervals' }],
      comparison: { status: 'unavailable', label: 'Prior period', reason: 'Verified prior history is missing; no percentage change is established.' },
      findings: [{ title: 'Observed rise', statement: 'The final observed interval recorded 20 entries.', evidenceIds: ['finding-a'] }],
      coverage: { statement: 'One interval is missing.', cameraHealth: 'Historic camera availability is unknown.', changes: [],
        missingPeriods: [{ from: Date.parse('2026-10-30T03:00:00Z'), to: Date.parse('2026-10-30T03:15:00Z') }] },
      series: [{ label: 'Entrance', unit: 'entries', points: [{ from: 1, to: 2, value: 20 }] }],
    }, { id: 'vehicles', title: 'Unconfigured vehicle module', question: 'Vehicle demand?', summary: 'Unconfigured diagnostic dump',
      configured: 'not_configured', status: 'unavailable', metrics: [{ label: 'Irrelevant zero', value: '0', timeBasis: 'none' }], findings: [],
      coverage: { statement: 'Unconfigured', cameraHealth: 'Unused', changes: [] } }],
    incidents: [{ id: 'incident-a', when: Date.parse('2026-10-30T03:30:00Z'), where: 'Entrance', type: 'Possible obstruction',
      what: 'A detection requires review; physical tamper is not established.', state: 'Recovery unknown', evidenceIds: ['incident-evidence'], recordingAvailable: false }],
    actions: [{ text: 'Review the entrance obstruction before interpreting the gap.', evidenceIds: ['finding-a'] }],
    continuity: { status: 'unavailable', statement: 'Earlier recommendation status is unknown.' }, limitations: ['Entrance observations cannot represent other areas.'],
  };
  return input;
}

it.each(['en', 'ar'] as const)('includes the frozen partial baseline in %s model facts', locale => {
  const input = businessReport();
  Object.assign(input.meta, { locale });
  Object.assign(input, { incidentFacts: { completeness: 'partial', reportSnapshot: {
    capturedAt: '2026-10-30T03:00:00.000Z', freshness: { status: 'partial' },
  } } });
  const frozen = buildReportEvidencePackage(input);
  expect(frozen.catalogue['B-incident-cut']).toContain(locale === 'ar' ? 'آخر لقطة أساسية مؤكدة للحوادث' : 'Last confirmed incident baseline');
  expect(frozen.coverage.mandatoryFactIds).toContain('B-incident-cut');
  expect(frozen.coverage.status).toBe('partial');
  expect(buildReportEvidencePackage(input)).toEqual(frozen);
});

describe('REPORT-P1-002 business evidence catalogue', () => {
  it('supplies configured business findings without legacy module zeros or diagnostics', () => {
    const result = buildReportEvidencePackage(businessReport());
    const text = Object.values(result.catalogue).join(' ');
    expect(text).toContain('Understand entrance demand.');
    expect(text).toContain('Observed entries: 20 entries');
    expect(text).toContain('Historic camera availability is unknown.');
    expect(text).toContain('Verified prior history is missing; no percentage change');
    expect(text).toContain('2026-10-30T03:00:00.000Z to 2026-10-30T03:15:00.000Z');
    expect(text).toContain('synthetic test data');
    expect(text).toContain('physical tamper is not established');
    expect(text).not.toMatch(/Irrelevant zero|Unconfigured diagnostic dump|Recorded vehicle visits/);
    expect(Object.keys(result.catalogue).every(id => id.startsWith('B-'))).toBe(true);
    expect(result.coverage.sources).toHaveLength(1);
    expect(result.coverage.facts['B-section-0-metric-0']).toMatchObject({ unit: 'entries', timeBasis: 'observed_report_intervals', status: 'partial' });
    expect(result.modelContext.scope).toEqual(businessReport().siteFacts!.scope);
    expect(result.modelContext.timezone).toBe('UTC');
    expect(result.coverage.mandatoryFactIds).toHaveLength(3);
  });

  it('binds all frozen period data and requires an exact catalogue receipt', () => {
    const input = businessReport();
    const { coverage } = buildReportEvidencePackage(input);
    const receipt = { modelId: 'lfm3', snapshotHash: coverage.snapshotHash, processedFactIds: coverage.expectedFactIds, factIds: ['B-purpose'] };
    expect(validateReportModelReceipt(coverage, receipt)).toEqual(expect.arrayContaining(coverage.mandatoryFactIds));
    expect(() => validateReportModelReceipt(coverage, { ...receipt, processedFactIds: coverage.expectedFactIds.slice(1) })).toThrow();
    input.reportBusinessAnalysis!.sections[0].series![0].points[0].value = 21;
    expect(buildReportEvidencePackage(input).coverage.snapshotHash).not.toBe(coverage.snapshotHash);
  });

  it('accepts only actions grounded in owned findings, configuration or incidents', () => {
    for (const evidenceId of ['finding-a', 'configuration-a', 'incident-a', 'incident-evidence']) {
      const input = businessReport(); input.reportBusinessAnalysis!.actions[0].evidenceIds = [evidenceId];
      expect(buildReportEvidencePackage(input).catalogue['B-action-0']).toContain('Review the entrance');
    }
    for (const evidenceIds of [[], ['invented'], ['finding-a', 'invented']]) {
      const input = businessReport(); input.reportBusinessAnalysis!.actions[0].evidenceIds = evidenceIds;
      expect(() => buildReportEvidencePackage(input)).toThrow('analysis-owned evidence');
    }
  });

  it('preserves the legacy package when business analysis is absent', () => {
    const input = report();
    const before = buildReportEvidencePackage(input);
    input.reportBusinessAnalysis = undefined;
    expect(buildReportEvidencePackage(input)).toEqual(before);
    expect(before.catalogue['C-003']).toContain(': 0.');
    expect(before.catalogue['B-purpose']).toBeUndefined();
  });

  it('normalizes absent and undefined object fields while retaining explicit null and array-null semantics', () => {
    const input = report();
    const before = buildReportEvidencePackage(input).coverage.snapshotHash;
    Object.assign(input, { optionalContext: undefined });
    expect(buildReportEvidencePackage(input).coverage.snapshotHash).toBe(before);
    Object.assign(input, { optionalContext: null });
    expect(buildReportEvidencePackage(input).coverage.snapshotHash).not.toBe(before);
    Object.assign(input, { optionalContext: [undefined] });
    const arrayHash = buildReportEvidencePackage(input).coverage.snapshotHash;
    Object.assign(input, { optionalContext: [null] });
    expect(buildReportEvidencePackage(input).coverage.snapshotHash).toBe(arrayHash);
  });
});

describe('REPORT-WEBGPU-001 evidence coverage boundary', () => {
  it('preserves real zero and unknown separately and keeps every catalogue item accounted', () => {
    const result = buildReportEvidencePackage(report());
    expect(result.catalogue['C-003']).toContain(': 0.');
    expect(result.catalogue['C-004']).toBeUndefined();
    expect(result.catalogue['S-lpr-totalVisits']).toContain('0. Retained records are partial');
    expect(result.coverage.expectedFactIds).toEqual(Object.keys(result.catalogue).sort());
    expect(result.coverage.mandatoryFactIds).toEqual(expect.arrayContaining(['C-001', 'C-002', 'C-002-review']));
    expect(result.coverage.facts['S-lpr-totalVisits'].unit).toBe('visits');
    expect(result.coverage.sources.find(row => row.id === 'recordings')?.status).toBe('unavailable');
  });

  it('accounts for new sources explicitly until a versioned owner adapter exists', () => {
    const input = report();
    input.siteFacts!.sources.newFeature = { status: 'available', source: 'new.owner.summary',
      reason: 'complete', timeBasis: 'report window', metrics: { count: 42 } };
    const unsupported = buildReportEvidencePackage(input);
    expect(unsupported.coverage.sources.find(row => row.id === 'newFeature')?.status).toBe('unsupported');
    expect(unsupported.catalogue['G-newFeature']).toContain('data was not supplied to the model');
    expect(Object.keys(unsupported.catalogue)).not.toContain('S-newFeature-count');
    const registered = buildReportEvidencePackage(input, [...REPORT_FEATURE_ADAPTERS,
      { id: 'newFeature', owner: 'new-owner', version: 'new.summary.v1',
        metrics: [{ key: 'count', en: 'New feature records', ar: 'سجلات الميزة الجديدة', unit: 'records' }] }]);
    expect(registered.catalogue['S-newFeature-count']).toBe('New feature records: 42.');
    expect(registered.coverage.sources.find(row => row.id === 'newFeature')?.adapterVersion).toBe('new.summary.v1');
    expect(() => buildReportEvidencePackage(input, [...REPORT_FEATURE_ADAPTERS, REPORT_FEATURE_ADAPTERS[0]])).toThrow();
  });

  it('keeps stale camera observations, unknown status and partial coverage in the selected sentence', () => {
    const input = report();
    input.evidence!.claims.find(claim => claim.id === 'C-001')!.status = 'partial';
    input.siteFacts!.sources.systemHealth = {status:'partial',source:'camera-owner',reason:'incomplete',
      timeBasis:'status_snapshot',capturedAt:'2026-10-30T03:00:00.000Z',dataThrough:'2026-10-30T02:00:00.000Z',
      metrics:{unreportedCameras:3}};
    const sentence = buildReportEvidencePackage(input).catalogue['C-001'];
    expect(sentence).toContain('03:00');
    expect(sentence).toContain('02:00');
    expect(sentence).toContain('3 camera statuses were unknown');
    expect(sentence).toContain('Status coverage is partial');
    expect(sentence).toContain('does not establish current availability');
    expect(sentence).not.toContain('At report generation');
    expect(buildReportEvidencePackage(input).coverage.sources.find(source => source.id === 'systemHealth')?.excludedMetricKeys).toEqual([]);
  });

  it('never turns tenant-wide inventory or an unknown metric into a selected-site claim', () => {
    const input = report();
    input.siteFacts!.sources.lpr = { ...input.siteFacts!.sources.lpr, attribution: 'tenant_wide',
      metrics: { totalVisits: 99, secretMeasurement: 123 } };
    const result = buildReportEvidencePackage(input);
    expect(result.catalogue['S-lpr-totalVisits']).toBeUndefined();
    const source = result.coverage.sources.find(row => row.id === 'lpr');
    expect(source?.status).toBe('unavailable');
    expect(source?.excludedMetricKeys).toContain('secretMeasurement');
    expect(JSON.stringify(result.modelContext)).not.toContain('secretMeasurement');
    expect(JSON.stringify(result.catalogue)).not.toContain('123');
  });

  it('supplies every authorized area and boundary with its own time meaning, including real zero', () => {
    const input = report();
    const fact = (value: number) => ({status:'available' as const,value,observedAt:'2026-10-30T03:50:00.000Z'});
    input.kpis.totalEntries = 12;
    input.operatorFacts = {status:'available',siteId:'site-a',areas:[{id:'area-a',label:'Lobby',currentPeople:fact(0)}],
      boundaries:['Main Door','Side Door'].map((label,index) => ({id:`boundary-${index}`,label,
        latestEntries:fact(3),latestExits:fact(1),dayEntries:fact(12),dayExits:fact(9),mallEstimate:fact(3)}))};
    const result = buildReportEvidencePackage(input);
    expect(result.catalogue['P-area-0']).toContain('Lobby: 0.');
    expect(result.catalogue['P-boundary-0-latestEntries']).toContain('Main Door: 3.');
    expect(result.catalogue['P-boundary-1-dayExits']).toContain('Side Door: 9.');
    expect(result.catalogue['C-003']).toContain('Main Door: 12.');
    expect(result.coverage.facts['P-boundary-0-latestEntries'].timeBasis).toBe('latest_movement');
    expect(result.coverage.facts['P-boundary-1-dayExits'].timeBasis).toBe('reporting_day');
    expect(result.coverage.expectedFactIds.filter(id => id.startsWith('P-'))).toHaveLength(11);
    expect(result.coverage.sources.find(source => source.id === 'people')?.factIds).toEqual(expect.arrayContaining(['P-area-0','P-boundary-1-dayExits']));
  });

  it('binds receipt to every frozen fact and retains required critical findings', () => {
    const { coverage } = buildReportEvidencePackage(report());
    const receipt = { modelId: 'lfm3', snapshotHash: coverage.snapshotHash, processedFactIds: coverage.expectedFactIds,
      factIds: ['S-lpr-totalVisits'] };
    expect(validateReportModelReceipt(coverage, receipt)).toEqual(expect.arrayContaining(coverage.mandatoryFactIds));
    for (const bad of [ { ...receipt, processedFactIds: receipt.processedFactIds.slice(1) },
      { ...receipt, processedFactIds: [...receipt.processedFactIds, receipt.processedFactIds[0]] },
      { ...receipt, snapshotHash: '0'.repeat(64) }, { ...receipt, modelId: undefined }, { ...receipt, factIds: ['invented'] } ]) {
      expect(() => validateReportModelReceipt(coverage, bad)).toThrow('complete frozen catalogue');
    }
    const changed = report(); changed.alerts.total = 4;
    expect(buildReportEvidencePackage(changed).coverage.snapshotHash).not.toBe(coverage.snapshotHash);
    const chartChanged = report(); chartChanged.timeAnalysis = {...chartChanged.timeAnalysis, hourly: [{time:'01:00',count:13}]};
    expect(buildReportEvidencePackage(chartChanged).coverage.snapshotHash).not.toBe(coverage.snapshotHash);
  });

  it('keeps Arabic wording and identical numeric scope in the same package', () => {
    const input = report(); input.meta.locale = 'ar';
    const result = buildReportEvidencePackage(input);
    expect(result.catalogue['C-002']).toContain('حادثة');
    expect(result.catalogue['C-001']).toContain('لقطة حالة');
    expect(result.modelContext.scope?.tenantId).toBe('tenant-a');
  });
});
