import {
  deriveReportIncidentFacts,
  getReportIncidentBucketBounds,
  materializeReportIncidentFacts,
  ReportIncidentFactsSchema,
  ReportIncidentChangePageSchema,
} from './report-incident-facts';

it('carries authoritative replay metadata through grouped facts without changing counts', () => {
  const scope = {tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['camera-a'], from: 0, to: 3_600_000, timezone: 'UTC'};
  const base = {tenantId: 'tenant-a', sourceEventId: 'event-a', incidentId: 'incident-a', occurredAt: 1_000, cameraId: 'camera-a', siteId: 'site-a', type: 'ai_rule_restricted_presence', severity: 'high'};
  const journalCursor = {fromRevision: 0, throughRevision: 2, baselineComplete: true};
  const generatedAt = '2026-10-01T12:00:00.000Z';
  const ordinary = deriveReportIncidentFacts({events: [base, {...base, sourceEventId: 'event-b'}], scope, journalCursor, generatedAt});
  const replay = deriveReportIncidentFacts({events: [{...base, testReplay: true}, {...base, sourceEventId: 'event-b'}], scope, journalCursor, generatedAt});
  expect(replay.byType).toEqual([{type: 'ai_rule_restricted_presence', count: 1, testReplay: true}]);
  expect({...replay, byType: ordinary.byType}).toEqual(ordinary);
});

it('preserves an explicit partial projection cut without changing its baseline revision', () => {
  const scope = { tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['camera-a'], from: 0, to: 3_600_000, timezone: 'UTC' };
  const facts = deriveReportIncidentFacts({ events: [], scope, generatedAt: '2026-10-01T12:00:00.000Z',
    journalCursor: { fromRevision: 4, throughRevision: 7, baselineComplete: true } });
  facts.completeness = 'partial';
  const frozen = materializeReportIncidentFacts(facts, scope, { capturedAt: '2026-10-01T11:00:00.000Z',
    freshness: { status: 'partial', checkedAt: '2026-10-01T12:00:00.000Z', ownerRevision: 7 },
    missingData: ['alerts_projection_not_caught_up'] });
  expect(frozen.reportSnapshot).toMatchObject({ completeness: 'partial', capturedAt: '2026-10-01T11:00:00.000Z',
    journalCursor: { fromRevision: 4, throughRevision: 7, baselineComplete: true },
    freshness: { status: 'partial', ownerRevision: 7 }, missingData: ['alerts_projection_not_caught_up'] });
});

it('uses the report timezone for repeated local hours and DST-shortened reporting days', () => {
  const firstRepeatedHour = getReportIncidentBucketBounds(
    Date.parse('2026-11-01T05:30:00.000Z'),
    'America/New_York',
    'hour',
  );
  const secondRepeatedHour = getReportIncidentBucketBounds(
    Date.parse('2026-11-01T06:30:00.000Z'),
    'America/New_York',
    'hour',
  );
  expect(firstRepeatedHour).toEqual({
    from: Date.parse('2026-11-01T05:00:00.000Z'),
    to: Date.parse('2026-11-01T06:00:00.000Z'),
  });
  expect(secondRepeatedHour).toEqual({
    from: Date.parse('2026-11-01T06:00:00.000Z'),
    to: Date.parse('2026-11-01T07:00:00.000Z'),
  });
  const springDay = getReportIncidentBucketBounds(
    Date.parse('2026-03-08T16:00:00.000Z'),
    'America/New_York',
    'day',
  );
  expect(springDay.from).toBe(Date.parse('2026-03-08T05:00:00.000Z'));
  expect(springDay.to).toBe(Date.parse('2026-03-09T04:00:00.000Z'));
  expect(springDay.to - springDay.from).toBe(23 * 60 * 60 * 1000);
});

it('keeps Lord Howe hourly buckets non-overlapping across half-hour DST changes', () => {
  const hour = 60 * 60 * 1000;
  const cases = [
    {
      timestamps: [
        '2026-04-04T14:59:00.000Z',
        '2026-04-04T15:00:00.000Z',
        '2026-04-04T16:00:00.000Z',
      ],
      starts: ['2026-04-04T14:00:00.000Z', '2026-04-04T15:00:00.000Z', '2026-04-04T16:00:00.000Z'],
    },
    {
      timestamps: [
        '2026-10-03T14:59:00.000Z',
        '2026-10-03T15:30:00.000Z',
        '2026-10-03T16:00:00.000Z',
      ],
      starts: ['2026-10-03T14:00:00.000Z', '2026-10-03T15:00:00.000Z', '2026-10-03T16:00:00.000Z'],
    },
  ];

  for (const testCase of cases) {
    const windows = testCase.timestamps.map((timestamp) =>
      getReportIncidentBucketBounds(Date.parse(timestamp), 'Australia/Lord_Howe', 'hour'),
    );
    expect(windows.map(({ from }) => new Date(from).toISOString())).toEqual(testCase.starts);
    expect(windows.every(({ to, from }) => to - from === hour)).toBe(true);
    expect(windows.slice(1).every((window, index) => windows[index].to <= window.from)).toBe(true);
  }
});

it('preserves owner calculation time without inventing freshness for older owner responses', () => {
  const ownerFacts = {
    tenantId: 'tenant-a',
    from: 0,
    to: 3_599_999,
    metric: 'grouped_incidents',
    timeBasis: 'detection_event_time',
    completeness: 'complete',
    total: 1,
    detectionTotal: 2,
    byFloor: [],
    byZone: [],
    journalCursor: { fromRevision: 0, throughRevision: 2, baselineComplete: true },
    hourly: [{ from: 0, to: 3_600_000, incidentCount: 1, detectionCount: 2 }],
  };
  const generatedAt = '2026-09-30T12:00:00.000Z';
  expect(ReportIncidentFactsSchema.parse({ ...ownerFacts, generatedAt })).toMatchObject({
    generatedAt,
    hourly: ownerFacts.hourly,
  });
  const olderFacts = ReportIncidentFactsSchema.parse(ownerFacts);
  expect(olderFacts).not.toHaveProperty('generatedAt');
  const olderSnapshot = materializeReportIncidentFacts(olderFacts, {
    tenantId: 'tenant-a',
    siteId: 'site-a',
    cameraIds: [],
    from: 0,
    to: 3_600_000,
  });
  expect(olderSnapshot.reportSnapshot).not.toHaveProperty('capturedAt');
  expect(olderSnapshot.reportSnapshot.completeness).toBe('complete');
  expect(olderSnapshot.reportSnapshot).not.toHaveProperty('watermark');
  expect(() =>
    ReportIncidentFactsSchema.parse({ ...ownerFacts, generatedAt: 'unknown' }),
  ).toThrow();
});

it('freezes hourly and daily buckets in a versioned scoped owner snapshot without inventing a watermark', () => {
  const ownerFacts = ReportIncidentFactsSchema.parse({
    tenantId: 'tenant-a',
    from: 0,
    to: 86_399_999,
    metric: 'grouped_incidents',
    timeBasis: 'detection_event_time',
    completeness: 'partial',
    total: 2,
    detectionTotal: 5,
    byFloor: [],
    byZone: [],
    journalCursor: { fromRevision: 0, throughRevision: 2, baselineComplete: true },
    generatedAt: '2026-09-30T12:00:00.000Z',
    hourly: [{ from: 0, to: 3_600_000, incidentCount: 1, detectionCount: 3 }],
    daily: [{ from: 0, to: 86_400_000, incidentCount: 2, detectionCount: 5 }],
  });

  const frozen = materializeReportIncidentFacts(ownerFacts, {
    tenantId: 'tenant-a',
    siteId: 'site-a',
    cameraIds: ['camera-a'],
    from: 0,
    to: 86_400_000,
  });

  expect(frozen).toMatchObject({
    to: 86_400_000,
    hourly: ownerFacts.hourly,
    daily: ownerFacts.daily,
    reportSnapshot: {
      schemaVersion: 'reports.incident-summary.v1',
      source: 'alerts.incidents.journal.page.v1',
      scope: {
        tenantId: 'tenant-a',
        siteId: 'site-a',
        cameraIds: ['camera-a'],
        from: 0,
        to: 86_400_000,
      },
      metric: 'grouped_incidents',
      timeBasis: 'detection_event_time',
      timezone: 'UTC',
      dimensions: [],
      buckets: { hourly: 'available', daily: 'available' },
      capturedAt: '2026-09-30T12:00:00.000Z',
      journalCursor: { fromRevision: 0, throughRevision: 2, baselineComplete: true },
      completeness: 'partial',
    },
  });
  expect(frozen.reportSnapshot).not.toHaveProperty('watermark');
});

it('derives distinct incident hourly and daily facts from event time and freezes the cursor', () => {
  const hour = 60 * 60 * 1000;
  const events = [
    {
      tenantId: 'tenant-a',
      revision: 1,
      sourceEventId: 'event-a1',
      incidentId: 'incident-a',
      occurredAt: 5 * 60 * 1000,
      cameraId: 'camera-a',
      siteId: 'site-a',
      floorId: 'floor-a',
      zoneId: 'zone-a',
      type: 'queue',
      category: 'operational',
      severity: 'high',
    },
    {
      tenantId: 'tenant-a',
      revision: 2,
      sourceEventId: 'event-a2',
      incidentId: 'incident-a',
      occurredAt: 10 * 60 * 1000,
      cameraId: 'camera-a',
      siteId: 'site-a',
      floorId: 'floor-a',
      zoneId: 'zone-a',
      type: 'queue',
      category: 'operational',
      severity: 'high',
    },
    {
      tenantId: 'tenant-a',
      revision: 3,
      sourceEventId: 'event-a3',
      incidentId: 'incident-a',
      occurredAt: hour + 5 * 60 * 1000,
      cameraId: 'camera-a',
      siteId: 'site-a',
      floorId: 'floor-a',
      zoneId: 'zone-a',
      type: 'queue',
      category: 'operational',
      severity: 'high',
    },
    {
      tenantId: 'tenant-a',
      revision: 4,
      sourceEventId: 'event-b1',
      incidentId: 'incident-b',
      occurredAt: 15 * 60 * 1000,
      cameraId: 'camera-a',
      siteId: 'site-a',
      type: 'crowd',
      category: 'suspicious',
      severity: 'critical',
    },
    {
      tenantId: 'tenant-a',
      revision: 5,
      sourceEventId: 'event-outside',
      incidentId: 'incident-outside',
      occurredAt: 2 * hour,
      cameraId: 'camera-a',
      siteId: 'site-a',
      type: 'queue',
      severity: 'high',
    },
    {
      tenantId: 'tenant-a',
      revision: 6,
      sourceEventId: 'event-other-site',
      incidentId: 'incident-other-site',
      occurredAt: 20 * 60 * 1000,
      cameraId: 'camera-b',
      siteId: 'site-b',
      type: 'queue',
      severity: 'high',
    },
  ];
  const facts = deriveReportIncidentFacts({
    events,
    generatedAt: '2026-09-30T12:00:00.000Z',
    journalCursor: { fromRevision: 0, throughRevision: 6, baselineComplete: false },
    scope: {
      tenantId: 'tenant-a',
      siteId: 'site-a',
      cameraIds: ['camera-a'],
      from: 0,
      to: 2 * hour,
    },
  });

  expect(facts).toMatchObject({
    total: 2,
    detectionTotal: 4,
    completeness: 'partial',
    hourly: [
      { from: 0, to: hour, incidentCount: 2, detectionCount: 3 },
      { from: hour, to: 2 * hour, incidentCount: 1, detectionCount: 1 },
    ],
    daily: [{ from: 0, to: 24 * hour, incidentCount: 2, detectionCount: 4 }],
    journalCursor: { fromRevision: 0, throughRevision: 6, baselineComplete: false },
  });
  const frozen = materializeReportIncidentFacts(facts, {
    tenantId: 'tenant-a',
    siteId: 'site-a',
    cameraIds: ['camera-a'],
    from: 0,
    to: 2 * hour,
  });
  expect(frozen.reportSnapshot).toMatchObject({
    source: 'alerts.incidents.journal.page.v1',
    journalCursor: { fromRevision: 0, throughRevision: 6, baselineComplete: false },
    completeness: 'partial',
  });
});


it('excludes validated manual reports from detection-derived figures and rejects malformed manual changes', () => {
  const scope = {tenantId:'tenant-a',siteId:'site-a',cameraIds:['camera-a'],from:0,to:3600000,timezone:'UTC'};
  const machine = {tenantId:'tenant-a',sourceEventId:'event-a',incidentId:'incident-a',occurredAt:1000,cameraId:'camera-a',siteId:'site-a',type:'ai_rule_restricted_presence',severity:'high'};
  const manual = {...machine,sourceEventId:'manual-a',incidentId:'manual-incident',sourceKind:'manual' as const,type:'manual_incident'};
  const input = {events:[machine,manual],scope,generatedAt:'2026-10-01T12:00:00.000Z',journalCursor:{fromRevision:0,throughRevision:2,baselineComplete:true}};
  expect(deriveReportIncidentFacts(input)).toMatchObject({total:1,detectionTotal:1,journalCursor:{throughRevision:2}});
  const fact = (({tenantId,...rest}) => rest)(manual);
  const event = {tenantId:'tenant-a',eventId:'change-a',revision:2,sourceEventId:'manual-a',operation:'create',before:null,after:fact,queueOperation:'no_queue_change',queueBefore:null,queueAfter:null};
  const page = {events:[event],afterRevision:1,nextCursor:2,highWatermark:2,retainedFromRevision:0,hasMore:false,resetRequired:false};
  expect(ReportIncidentChangePageSchema.parse(page).events[0].after?.sourceKind).toBe('manual');
  expect(ReportIncidentChangePageSchema.safeParse({...page,events:[{...event,queueOperation:'detection'}]}).success).toBe(false);
  expect(ReportIncidentChangePageSchema.safeParse({...page,events:[{...event,after:{...fact,sourceKind:undefined}}]}).success).toBe(false);
});
