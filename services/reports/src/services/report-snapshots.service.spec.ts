import { ReportSnapshotsService } from './report-snapshots.service';
import { buildReportMetricAudit } from './report-metrics';
import { mongo } from 'mongoose';

it('keeps the first finalized summary under the atomic tenant/run conditional update', async () => {
  const row = { tenantId: 'tenant-a', reportRunId: 'prepared-run' } as Record<string, unknown>;
  const model = {
    findOneAndUpdate: jest.fn((query: unknown, update: { $set: { summary: string } }) => ({ lean: () => ({ exec: async () => {
      expect(query).toEqual({ tenantId: 'tenant-a', reportRunId: 'prepared-run', summary: { $exists: false } });
      if (row.summary !== undefined) return null;
      row.summary = update.$set.summary;
      return { ...row };
    } }) })),
    findOne: jest.fn(() => ({ lean: () => ({ exec: async () => ({ ...row }) }) })),
  };
  const service = new ReportSnapshotsService(model as never);
  const winners = await Promise.all([
    service.saveSummary('tenant-a', 'prepared-run', 'First frozen checked summary'),
    service.saveSummary('tenant-a', 'prepared-run', 'Different checked summary'),
  ]);
  expect(winners.map(winner => winner?.summary)).toEqual(['First frozen checked summary', 'First frozen checked summary']);
  expect(row.summary).toBe('First frozen checked summary');
});

it('history reads only the latest bounded tenant artifacts in stable order', async () => {
  const exec = jest.fn().mockResolvedValue([]);
  const lean = jest.fn().mockReturnValue({exec});
  const limit = jest.fn().mockReturnValue({lean});
  const sort = jest.fn().mockReturnValue({limit});
  const find = jest.fn().mockReturnValue({sort});
  const service = new ReportSnapshotsService({find} as never);
  expect(await service.listArtifacts('tenant-a', undefined, ['camera-a'])).toEqual([]);
  const allowed = {$type: 'array', $ne: [], $not: {$elemMatch: {$nin: ['camera-a']}}};
  expect(find).toHaveBeenCalledWith({tenantId: 'tenant-a', artifact: {$exists: true}, $or: [
    {'snapshot.accessScope.cameraIds': allowed},
    {'snapshot.accessScope': {$exists: false}, 'snapshot.template.siteFacts.scope.cameraIds': allowed},
  ]});
  expect(sort).toHaveBeenCalledWith({frozenAt: -1, _id: -1});
  expect(limit).toHaveBeenCalledWith(50);
});

it('selects frozen site history before the tenant-wide limit and preserves all-sites history', async () => {
  const rows = [...Array.from({length: 51}, (_, index) => ({tenantId: 'tenant-a', artifact: {},
    reportRunId: `other-${index}`, snapshot: {template: {meta: {runContext: {site: 'site-b'}}}}})),
    {tenantId: 'tenant-a', artifact: {}, reportRunId: 'archived-site-report',
      snapshot: {template: {meta: {runContext: {site: 'site-a'}}}}}];
  const find = jest.fn((query: any) => ({sort: () => ({limit: (max: number) => ({lean: () => ({exec: async () =>
    rows.filter(row => !query['snapshot.template.meta.runContext.site'] ||
      row.snapshot.template.meta.runContext.site === query['snapshot.template.meta.runContext.site']).slice(0, max),
  })})})}));
  const service = new ReportSnapshotsService({find} as never);
  expect((await service.listArtifacts('tenant-a', 'site-a', ['camera-a'])).map(row => row.reportRunId)).toEqual(['archived-site-report']);
  expect(find.mock.calls.at(-1)![0]).toMatchObject({tenantId: 'tenant-a', artifact: {$exists: true},
    'snapshot.template.meta.runContext.site': 'site-a'});
  expect(await service.listArtifacts('tenant-a', 'all', ['camera-a'])).toHaveLength(50);
  expect(find.mock.calls.at(-1)![0]).not.toHaveProperty('snapshot.template.meta.runContext.site');
});

it('freezes one tenant-scoped fact set, rejects key reuse, and propagates persistence failures', async () => {
  const rows = new Map<string, Record<string, unknown>>();
  const key = (q: { tenantId: string; reportRunId: string }) => `${q.tenantId}:${q.reportRunId}`;
  const model = {
    createIndexes: jest.fn(async () => undefined),
    findOne: jest.fn((q) => ({ lean: () => ({ exec: async () => rows.get(key(q)) ?? null }) })),
    updateOne: jest.fn((q, update) => ({
      exec: async () => {
        if (!rows.has(key(q))) rows.set(key(q), mongo.BSON.deserialize(mongo.BSON.serialize(update.$setOnInsert, {ignoreUndefined:false})));
      },
    })),
  };
  const service = new ReportSnapshotsService(model as never);
  const first = await service.freeze('tenant-a', 'run-1', 'site-a:hour', { incidents: 2 });
  const retry = await service.freeze('tenant-a', 'run-1', 'site-a:hour', { incidents: 9 });
  expect(retry.snapshot).toEqual(first.snapshot);
  expect(await service.read('tenant-b', 'run-1', 'site-a:hour')).toBeNull();
  await expect(service.read('tenant-a', 'run-1', 'site-b:hour')).rejects.toThrow(
    'different report scope',
  );
  model.updateOne.mockImplementationOnce(() => ({
    exec: async () => {
      throw new Error('store down');
    },
  }));
  await expect(service.freeze('tenant-a', 'run-2', 'site-a:hour', {})).rejects.toThrow(
    'store down',
  );
});

it('preserves a pre-upgrade frozen relative run while keeping absolute scope checks strict', async () => {
  const scope = { site: 'site-a', windowMs: 60_000, locale: 'en', timezone: 'UTC' };
  const run = 'RPT-tenanta-IDEM-0123456789abcdef01234567';
  const row = { tenantId: 'tenant-a', reportRunId: run,
    scope: JSON.stringify({ ...scope, from: 1_000_000, to: 1_060_000 }), snapshot: { incidents: 2 } };
  const service = new ReportSnapshotsService({
    findOne: () => ({ lean: () => ({ exec: async () => row }) }),
  } as never);
  expect(await service.read('tenant-a', run, JSON.stringify({ ...scope, mode: 'relative' }))).toBe(row);
  for (const mismatch of [{ site: 'site-b' }, { windowMs: 30_000 }, { locale: 'ar' }, { timezone: 'Asia/Kolkata' }]) {
    await expect(service.read('tenant-a', run, JSON.stringify({ ...scope, ...mismatch, mode: 'relative' })))
      .rejects.toThrow('different report scope');
  }
  await expect(service.read('tenant-a', run, JSON.stringify({ ...scope, from: 2_000_000, to: 2_060_000 })))
    .rejects.toThrow('different report scope');
  await expect(service.read('tenant-a', 'scheduled-run', JSON.stringify({...scope, mode:'relative'})))
    .rejects.toThrow('different report scope');
  for (const invalid of [
    {...scope, from: 1_000_000, to: 1_060_001}, {...scope, from: '1000000', to: 1_060_000},
    {...scope, from: 1_000_000, to: 1_060_000, extra:true}, {...scope, from: 1_000_000, to: 1_060_000, mode:'absolute'},
    {...scope, from: Number.MAX_SAFE_INTEGER + 1, to: Number.MAX_SAFE_INTEGER + 60_001},
  ]) {
    row.scope = JSON.stringify(invalid);
    await expect(service.read('tenant-a', run, JSON.stringify({...scope, mode:'relative'})))
      .rejects.toThrow('different report scope');
  }
  row.scope = JSON.stringify({...scope, from:1_000_000, to:1_060_000});
  await expect(service.read('tenant-a', run, JSON.stringify({...scope, mode:'other'})))
    .rejects.toThrow('different report scope');
  await expect(service.read('tenant-a', run, JSON.stringify({...scope, mode:'relative', from:2_000_000})))
    .rejects.toThrow('different report scope');
});


it('freezes per-metric owner provenance without inventing watermarks and leaves legacy rows unchanged', async () => {
  const from = '2026-04-17T00:00:00.000Z', to = '2026-04-18T00:00:00.000Z';
  const capturedAt = '2026-04-18T00:05:00.000Z', dataThrough = '2026-04-17T20:00:00.000Z';
  const scope = {tenantId:'tenant-a', siteId:'site-a', cameraIds:['Camera-A']};
  const old = {tenantId:'tenant-a', reportRunId:'legacy', scope:'site-a',
    snapshot:{template:{kpis:{cameraTotal:1}}}, frozenAt:new Date('2026-04-16')};
  const before = structuredClone(old);
  const rows = new Map<string, any>([['legacy', old]]);
  const model = {
    createIndexes: jest.fn(async () => undefined),
    findOne: (q: {reportRunId:string}) => ({lean: () => ({exec: async () => rows.get(q.reportRunId) ?? null})}),
    updateOne: (q: {reportRunId:string}, update: {$setOnInsert:Record<string,unknown>}) => ({exec: async () => {
      if (!rows.has(q.reportRunId)) rows.set(q.reportRunId, structuredClone(update.$setOnInsert));
    }}),
  };
  const service = new ReportSnapshotsService(model as never);
  const input = {accessScope:{...scope, basis:'topology_owner_v1'}, template:{
    meta:{dateFrom:from, dateTo:to, generatedAt:capturedAt, runContext:{timezone:'UTC'}},
    kpis:{cameraTotal:1, totalEntries:0}, alerts:{total:0},
    analytics:{perimeters:[{cameraId:99, calibrationVersion:7, bucketStart:123, mysteryMetric:4, windowFlow:8}]},
    operatorFacts:{reportingTime:{startInclusive:from, endExclusive:to}, boundaries:[{dayEntries:{
      value:0, observedAt:dataThrough, timezone:'UTC', businessDate:'2026-04-17',
      provenance:{contractVersion:2, metric:'entry_crossings', unit:'crossings', calculation:'direct_reading',
        scope:{kind:'boundary', id:'door-a', label:'Door A'}, quality:{state:'good'},
        source:{perimeterOrBoundaryIds:['door-a'], methodVersion:'native-exact-v2', exactness:'exact_post_cutover'}},
    }}]},
    incidentFacts:{total:0, tenantId:'tenant-a', generatedAt:capturedAt, timeBasis:'detection_event_time',
      completeness:'partial', journalCursor:{throughRevision:73},
      reportSnapshot:{source:'alerts.incidents.changes.page.v2', sourceContractVersion:'native-owner-v2', scope:{...scope, from:Date.parse(from), to:Date.parse(to)}}},
    siteFacts:{scope, sources:{systemHealth:{source:'topology.cameras + live_state.current_status', capturedAt,
      dataThrough, basis:'retained_live_state_observations', metrics:{configuredCameras:1}},
      recordingMedia:{source:'recordings.report_summary', capturedAt, dataThrough, completeness:'partial',
        basis:'confirmed_media_interval_unions', timeBasis:'confirmed media intervals in [from,to)', metrics:{mediaCoverageMs:1000}},
      watchlistProfiles:{source:'watchlist.report_summary', attribution:'tenant_wide', dataThrough:null,
        metrics:{profileInventory:2}}}},
    forecast:{scope:{siteId:'site-a', timezone:'UTC', unit:'detections', sourceRevision:'owner-revision-73', watermark:'cursor-73', capturedAt},
      method:{version:'weekday-mean-v1'}, completeness:{status:'partial'},
      forecast:[{horizon:1, day:'2026-04-18', point:3, lower:0, upper:6}], quality:{candidateMae:2}},
  }};
  const frozen = await service.freeze('tenant-a', 'new', 'site-a', input);
  const audit = (frozen.snapshot.template as {metricAudit:Record<string, any>}).metricAudit;
  expect(audit['kpis.totalEntries']).toMatchObject({value:0, unit:'crossings', authorizedScope:{...scope, basis:'topology_owner_v1'},
    owner:{source:'analytics.operator_facts.current', version:'native-exact-v2', watermark:null}, dataThrough:null,
    calculatedAt:null, completeness:null, estimationMethod:{methodVersion:'native-exact-v2', exactness:'exact_post_cutover'},
    metricScope:{tenantId:'tenant-a', kind:'boundary', id:'door-a', label:'Door A'},
    interval:{from,to,bounds:'[from,to)',businessDate:'2026-04-17'}, timezone:'UTC'});
  expect(audit['kpis.totalEntries'].unsupported).toMatchObject({watermark:expect.any(String), calculatedAt:expect.any(String), dataThrough:expect.any(String), completeness:expect.any(String)});
  expect(audit['alerts.total']).toMatchObject({unit:'incidents', value:0, calculatedAt:capturedAt,
    owner:{version:'native-owner-v2',watermark:73}, completeness:'partial', dataThrough:null});
  expect(audit['siteFacts.sources.recordingMedia.metrics.mediaCoverageMs']).toMatchObject({value:1000,
    unit:'camera_milliseconds', dataThrough, calculatedAt:null, completeness:'partial',
    sourceEvidenceRef:'/template/siteFacts/sources/recordingMedia'});
  expect(audit['siteFacts.sources.watchlistProfiles.metrics.profileInventory'].metricScope).toEqual({tenantId:'tenant-a', attribution:'tenant_wide'});
  expect(audit['analytics.perimeters.0.mysteryMetric']).toMatchObject({value:4,unit:null,unsupported:{unit:expect.any(String)}});
  expect(audit['analytics.perimeters.0.windowFlow'].unit).toBeNull();
  expect(audit['forecast.forecast.0.point']).toMatchObject({value:3,unit:'detections',
    owner:{version:'weekday-mean-v1',watermark:null},forecastSourceRevision:'owner-revision-73',forecastSourceWatermark:'cursor-73',interval:{day:'2026-04-18',timezone:'UTC'},dataThrough:null});
  for (const key of ['analytics.perimeters.0.cameraId','analytics.perimeters.0.calibrationVersion',
    'analytics.perimeters.0.bucketStart','forecast.forecast.0.horizon']) expect(audit[key]).toBeUndefined();
  for (const [key, entry] of Object.entries(audit) as Array<[string, any]>) {
    const value = entry.evidenceRef.split('/').slice(2).reduce((v: any, name: string) => v[name], input.template);
    expect(entry.value).toEqual(value);
    expect(entry.metricKey).toBe(key);
  }
  expect(input.template).not.toHaveProperty('metricAudit');
  await service.freeze('tenant-a', 'legacy', 'site-a', input);
  expect(rows.get('legacy')).toEqual(before);
  await service.freeze('tenant-a', 'new', 'site-a', {...input, template:{kpis:{cameraTotal:9}}});
  expect(rows.get('new')).toEqual(frozen);
});

it('does not label a foreign access scope as authorized report evidence', async () => {
  const model = {createIndexes: async () => undefined,
    updateOne: (_q: unknown, update: {$setOnInsert:Record<string,unknown>}) => ({exec: async () => {row = update.$setOnInsert;}}),
    findOne: () => ({lean: () => ({exec: async () => row})})};
  let row: any;
  const service = new ReportSnapshotsService(model as never);
  const frozen = await service.freeze('tenant-a','foreign','site-a', {
    accessScope:{basis:'topology_owner_v1',tenantId:'tenant-b',siteId:'site-a',cameraIds:['camera-a']},
    template:{kpis:{cameraTotal:1},meta:{generatedAt:'2026-04-18T00:00:00.000Z'}}});
  expect((frozen.snapshot.template as {metricAudit:Record<string, any>}).metricAudit['kpis.cameraTotal']).toMatchObject({authorizedScope:null,
    dataThrough:null,calculatedAt:null,timezone:null,unsupported:{authorizedScope:expect.any(String),interval:expect.any(String)}});
});


it('retains unavailable metric slots and resolves literal dots, slashes and tildes in metric keys', () => {
  const snapshot = {template:{alerts:{total:null}, analytics:{perimeters:[{windowFlow:null}]},
    forecast:{scope:{unit:'detections'}, forecast:[{day:'2026-04-18',point:null,lower:null,upper:null}]},
    siteFacts:{sources:{'owner.scope/~':{metrics:{'category.Motion/~':4}}}}}};
  const audit = buildReportMetricAudit(snapshot,'tenant-a');
  for (const key of ['alerts.total','analytics.perimeters.0.windowFlow',
    'forecast.forecast.0.point','forecast.forecast.0.lower','forecast.forecast.0.upper']) {
    expect(audit[key]).toMatchObject({value:null,unsupported:{value:expect.any(String)}});
  }
  expect(audit['analytics.perimeters.0.windowFlow']).toMatchObject({unit:null,unsupported:{unit:expect.any(String)}});
  const metric = audit['siteFacts.sources.owner.scope/~.metrics.category.Motion/~'];
  expect(metric.evidenceRef).toBe('/template/siteFacts/sources/owner.scope~1~0/metrics/category.Motion~1~0');
  const resolve = (pointer: string) => pointer.slice(1).split('/').reduce((value: any, token) =>
    value[token.replace(/~1/g,'/').replace(/~0/g,'~')], snapshot);
  expect(resolve(metric.evidenceRef as string)).toBe(metric.value);
  expect(resolve(metric.sourceEvidenceRef as string)).toBe(snapshot.template.siteFacts.sources['owner.scope/~']);
});


it('audits rendered evidence counts while separating envelope contract from upstream owner provenance', () => {
  const generatedAt = '2026-04-18T00:00:00.000Z';
  const snapshot = {template:{evidence:{schemaVersion:'veyviz.reportEvidence.v1',
    sources:[{id:'E-001',recordCount:0,generatedAt,queryRef:'reports.liveState.cameraHealth'}],
    coverage:{supported:1,partial:2,unavailable:3},claims:[{status:'supported'}]}}};
  const audit = buildReportMetricAudit(snapshot,'tenant-a');
  expect(Object.keys(audit)).toEqual(['evidence.sources.0.recordCount','evidence.coverage.supported','evidence.coverage.partial','evidence.coverage.unavailable']);
  expect(audit['evidence.sources.0.recordCount']).toMatchObject({value:0,unit:null,
    reportEvidenceContract:'veyviz.reportEvidence.v1',owner:{source:'reports.report_evidence',version:null,watermark:null},
    completeness:null,calculatedAt:null,dataThrough:null,evidenceRef:'/template/evidence/sources/0/recordCount',
    sourceEvidenceRef:'/template/evidence/sources/0',unsupported:{unit:expect.any(String),version:expect.any(String)}});
  expect(audit['evidence.coverage.supported']).toMatchObject({value:1,unit:'claims',
    reportEvidenceContract:'veyviz.reportEvidence.v1',owner:{version:null},completeness:null,dataThrough:null,
    evidenceRef:'/template/evidence/coverage/supported',estimationMethod:'supported_report_claim_count'});
  expect(snapshot.template.evidence.sources[0].recordCount).toBe(0);
});

it('keeps local envelopes, forecast input revisions and current snapshots separate from upstream metadata', () => {
  const audit = buildReportMetricAudit({template:{
    meta:{dateFrom:'2026-04-17T00:00:00.000Z',dateTo:'2026-04-18T00:00:00.000Z',runContext:{timezone:'UTC'}},
    alerts:{total:0},incidentFacts:{reportSnapshot:{schemaVersion:'reports.incident-summary.v1',source:'alerts.incidents.journal.page.v1'}},
    operatorFacts:{areas:[{currentPeople:{value:null,provenance:{responseVersion:'operator.fact.v1',contractVersion:2,source:null}}}]},
    siteFacts:{sources:{systemHealth:{metrics:{configuredCameras:1}},unknown:{metrics:{total:2}}}},
    forecast:{scope:{unit:'detections',sourceRevision:'alerts-owner@73',watermark:'73'},method:{version:'daily-detection-weekday-mean-v1'},quality:{candidateMae:2}},
  }},'tenant-a');
  expect(audit['alerts.total']).toMatchObject({reportIncidentContract:'reports.incident-summary.v1',owner:{version:null},unsupported:{version:expect.any(String)}});
  expect(audit['operatorFacts.areas.0.currentPeople.value']).toMatchObject({operatorFactContract:{responseVersion:'operator.fact.v1',contractVersion:2},owner:{version:null},unsupported:{version:expect.any(String)}});
  expect(audit['forecast.quality.candidateMae']).toMatchObject({owner:{version:'daily-detection-weekday-mean-v1',watermark:null},forecastSourceRevision:'alerts-owner@73',forecastSourceWatermark:'73',interval:{basis:'held_out_forecast_evaluation',from:null,to:null},unsupported:{interval:expect.any(String),watermark:expect.any(String)}});
  for (const key of ['siteFacts.sources.systemHealth.metrics.configuredCameras','siteFacts.sources.unknown.metrics.total']) {
    expect(audit[key]).toMatchObject({interval:{from:null,to:null},unsupported:{interval:expect.any(String)}});
  }
});

it('audits every rendered history bucket quantity with its owner calendar bounds and PDF evidence claim states', () => {
  const from=Date.parse('2026-04-17T00:00:00.000Z'),to=Date.parse('2026-04-18T00:00:00.000Z');
  const snapshot={template:{meta:{dateFrom:new Date(from+1000).toISOString(),dateTo:new Date(to-1000).toISOString(),runContext:{timezone:'UTC'}},
    incidentFacts:{timeBasis:'detection_event_time',timezone:'Asia/Kolkata',completeness:'partial',journalCursor:{throughRevision:9},
      reportSnapshot:{source:'alerts.incidents.changes.page.v2',sourceContractVersion:'alerts.incidents.changes.page.v2'},
      hourly:[{from,to:from+3600000,incidentCount:1,detectionCount:2}],daily:[{from:from-19800000,to:to-19800000,incidentCount:1,detectionCount:3}],
    },evidence:{coverage:{supported:1,partial:2,unavailable:0}}}};
  const audit=buildReportMetricAudit(snapshot,'tenant-a');
  expect(audit['incidentFacts.hourly.0.incidentCount']).toMatchObject({value:1,unit:'incidents',timezone:'Asia/Kolkata',interval:{from:new Date(from).toISOString(),to:new Date(from+3600000).toISOString(),bucketPeriod:'hourly'},estimationMethod:'distinct_incident_ids_in_event_time_bucket'});
  expect(audit['incidentFacts.daily.0.detectionCount']).toMatchObject({value:3,unit:'detections',interval:{from:new Date(from-19800000).toISOString(),to:new Date(to-19800000).toISOString(),bucketPeriod:'daily'},estimationMethod:'detection_event_count_in_event_time_bucket'});
  expect(audit['evidence.coverage.partial']).toMatchObject({value:2,unit:'claims',estimationMethod:'partial_report_claim_count'});
  expect(audit['evidence.coverage.unavailable']).toMatchObject({value:0,unit:'claims',estimationMethod:'unavailable_report_claim_count'});
  const unknown=buildReportMetricAudit({template:{incidentFacts:{hourly:[{incidentCount:0,detectionCount:0}]}}},'tenant-a');
  expect(unknown['incidentFacts.hourly.0.detectionCount']).toMatchObject({unit:'detections',interval:{from:null,to:null},timezone:null,unsupported:{interval:expect.any(String),timezone:expect.any(String)}});
});


it('audits the native persisted null slots without losing dates, absent keys or BSON scalar types', async () => {
  const date=new Date('2026-04-18T00:00:00.000Z');
  const input={template:{analytics:{systemUptimePct:undefined,avgCaptureRate:undefined,
    footfall:{totalIn:undefined,totalOut:undefined,netTally:undefined}},
    kpis:{cameraHealth:undefined,floorsMonitored:undefined,activeZones:undefined},
    sourceArchive:{date,integer:new mongo.BSON.Int32(1),double:new mongo.BSON.Double(1),
      long:mongo.BSON.Long.fromString('9007199254740993'),binary:new mongo.BSON.Binary(Buffer.from([1,2,3]))}}};
  let stored:any;
  const service=new ReportSnapshotsService({createIndexes:async()=>undefined,
    updateOne:(_q:unknown,u:any)=>({exec:async()=>{stored=u.$setOnInsert;}}),
    findOne:()=>({lean:()=>({exec:async()=>mongo.BSON.deserialize(mongo.BSON.serialize(stored,{ignoreUndefined:false}))})}),
  } as never);
  const row=await service.freeze('tenant-a','native-bson','site-a',input);
  const audit=(row.snapshot.template as any).metricAudit;
  const slots=['analytics.systemUptimePct','analytics.avgCaptureRate','analytics.footfall.totalIn',
    'analytics.footfall.totalOut','analytics.footfall.netTally','kpis.cameraHealth','kpis.floorsMonitored','kpis.activeZones'];
  for(const key of slots){
    expect(audit[key]).toMatchObject({value:null,unsupported:{value:expect.any(String)}});
    const value=audit[key].evidenceRef.slice(1).split('/').reduce((v:any,k:string)=>v[k.replace(/~1/g,'/').replace(/~0/g,'~')],row.snapshot);
    expect(value).toBeNull();
  }
  expect(Object.prototype.hasOwnProperty.call((row.snapshot.template as any).kpis,'cameraTotal')).toBe(false);
  expect((row.snapshot.template as any).sourceArchive.date).toEqual(date);
  expect((row.snapshot.template as any).sourceArchive.date).toBeInstanceOf(Date);
  expect(input.template.analytics.systemUptimePct).toBeUndefined();
  const archive=stored.snapshot.template.sourceArchive;
  expect(archive.integer).toBeInstanceOf(mongo.BSON.Int32);
  expect(archive.double).toBeInstanceOf(mongo.BSON.Double);
  expect(archive.long).toBeInstanceOf(mongo.BSON.Long);
  expect(archive.long.toString()).toBe('9007199254740993');
  expect(archive.binary).toBeInstanceOf(mongo.BSON.Binary);
  const {metricAudit,...template}=stored.snapshot.template;
  expect(mongo.BSON.serialize({...stored.snapshot,template},{ignoreUndefined:false}))
    .toEqual(mongo.BSON.serialize(input,{ignoreUndefined:false}));
});
