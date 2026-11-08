import Redis from 'ioredis';
import {projectionFixture} from '../services/__fixtures__/measurement-config.fixture';
import {
  DashboardChangeRelay,
  DASHBOARD_ANALYTICS_READY,
  DASHBOARD_ANALYTICS_STREAM,
  committedAppliedAreas,
  CHECKPOINT_BINDINGS,
} from './dashboard-change-relay';
import {measurementPayloadHash} from '../services/measurement-v2-episode';
import {CanonicalCameraMeasurementFrameV2Schema} from '@veyviz/shared/dist/domain/measurement-v2';

describe('dashboard committed change relay', () => {
  it('uses every committed fresh current-only binding even with a stale sibling and redundant tenant omitted',()=>{
    const p=projectionFixture(),at=new Date().toISOString();
    const observations=p.bindings.map((binding,index)=>({geometryId:binding.geometryId,measurementBindingId:binding.measurementBindingId,
      bindingRevisionId:binding.bindingRevisionId,bindingHash:binding.bindingHash,objectClass:'person',
      ...(index?{measurementKind:'occupancy',occupancy:0}:{measurementKind:'queue_depth',queueDepth:6})}));
    const frame={schemaVersion:2,eventId:'mixed-current',sourceInstanceId:'source-a',sequence:1,registryId:p.registryId,
      calibrationVersion:1,projectionSeq:1,deliveryMode:'live',occurredAt:at,emittedAt:at,ruleTargets:[],observations};
    const payloadHash=measurementPayloadHash({tenantId:p.tenantId,publisherId:'worker-a',body:CanonicalCameraMeasurementFrameV2Schema.parse(frame)});
    const applied=observations.map((observation,index)=>({version:1,tenantId:p.tenantId,siteId:p.siteId,registryId:p.registryId,
      eventId:frame.eventId,payloadHash,calibrationVersion:1,projectionSeq:1,geometryId:observation.geometryId,
      measurementBindingId:observation.measurementBindingId,bindingRevisionId:observation.bindingRevisionId,bindingHash:observation.bindingHash,
      measurementKind:observation.measurementKind,occurredAt:Date.parse(at),result:index?'advanced':'stale',currentAdvanced:!!index,
      historyRecorded:false,evaluationAdvanced:false,observation}));
    const row={_id:{toString:()=> 'inbox-mixed'},tenantId:p.tenantId,publisherId:'worker-a',payloadHash,frame,
      outcome:{result:'accepted',reason:'stale_replay'},appliedBindingChanges:applied};
    const first=committedAppliedAreas(row as never);
    expect(first).toEqual([expect.objectContaining({tenantId:p.tenantId,cameraId:p.registryId,
      perimeterId:`measurement-v2:${p.registryId}:crowd`,sourceEventId:'mixed-current',observedAt:at})]);
    expect(committedAppliedAreas({...row,appliedBindingChanges:applied.map(item=>({...item,result:'stale',currentAdvanced:false,historyRecorded:true}))} as never)).toEqual([]);
    applied[0].result='advanced';applied[0].currentAdvanced=true;
    const both=committedAppliedAreas(row as never);expect(both).toHaveLength(2);expect(new Set(both.map(item=>item.changeId)).size).toBe(2);
    expect(committedAppliedAreas(row as never)).toEqual(both);
    expect(committedAppliedAreas({...row,tenantId:'foreign'} as never)).toEqual([]);
    expect(CHECKPOINT_BINDINGS.lastIndexOf("redis.call('SET'")).toBeGreaterThan(CHECKPOINT_BINDINGS.indexOf("redis.call('XADD'"));
  });
  it('uses shared Redis DB 0 even when the service URL selects DB 2', async () => {
    const url = process.env.REDIS_URL;
    const file = process.env.REDIS_URL_FILE;
    const enabled = process.env.DASHBOARD_STATS_STREAM_ENABLED;
    process.env.REDIS_URL = 'rediss://user:pass@unused.invalid:6379/2?db=2&family=4';
    delete process.env.REDIS_URL_FILE;
    process.env.DASHBOARD_STATS_STREAM_ENABLED = '1';
    const connect = jest.spyOn(Redis.prototype, 'connect').mockResolvedValue(undefined);
    const run = jest
      .spyOn(DashboardChangeRelay.prototype as never, 'run' as never)
      .mockResolvedValue(undefined as never);
    try {
      const relay = new DashboardChangeRelay({ db: {} } as never);
      await relay.onModuleInit();
      const options = (relay as unknown as { redis: Redis }).redis.options;
      expect(options).toMatchObject({
        db: 0,
        username: 'user',
        password: 'pass',
        family: 4,
        tls: true,
      });
      expect(connect).toHaveBeenCalledTimes(1);
      await relay.onModuleDestroy();
    } finally {
      run.mockRestore();
      connect.mockRestore();
      if (url === undefined) delete process.env.REDIS_URL;
      else process.env.REDIS_URL = url;
      if (file === undefined) delete process.env.REDIS_URL_FILE;
      else process.env.REDIS_URL_FILE = file;
      if (enabled === undefined) delete process.env.DASHBOARD_STATS_STREAM_ENABLED;
      else process.env.DASHBOARD_STATS_STREAM_ENABLED = enabled;
    }
  });
  it('does not mark a resumed epoch ready when Mongo rejects its resume token', async () => {
    const failure = Object.assign(new Error('resume token unavailable'), { code: 286 });
    const watch = { tryNext: jest.fn().mockRejectedValue(failure) };
    const redis = {
      get: jest.fn().mockResolvedValueOnce('epoch-a').mockResolvedValueOnce('{"_data":"lost"}'),
      eval: jest.fn(),
    };
    const relay = Object.assign(Object.create(DashboardChangeRelay.prototype), {
      connection: { db: { watch: () => watch } },
      redis,
      stopped: false,
    }) as DashboardChangeRelay;
    await expect(
      (relay as unknown as { relay(owner: string): Promise<void> }).relay('lease-a'),
    ).rejects.toBe(failure);
    expect(watch.tryNext).toHaveBeenCalledTimes(1);
    expect(redis.eval).not.toHaveBeenCalled();
  });
  it('opens the source cursor before publishing a new epoch', async () => {
    const watch = {
      tryNext: jest.fn().mockResolvedValue(null),
    };
    const database = { watch: jest.fn().mockReturnValue(watch) };
    const redis = { get: jest.fn().mockResolvedValue(null), eval: jest.fn().mockResolvedValue(1) };
    const relay = Object.assign(Object.create(DashboardChangeRelay.prototype), {
      connection: { db: database },
      redis,
      stopped: false,
    }) as DashboardChangeRelay;
    redis.eval.mockImplementation(async (script: string) => {
      if (script.includes("'PX', 10000")) (relay as unknown as { stopped: boolean }).stopped = true;
      return 1;
    });
    await (relay as unknown as { relay(owner: string): Promise<void> }).relay('lease-a');
    expect(watch.tryNext).toHaveBeenCalledTimes(1);
    expect(watch.tryNext.mock.invocationCallOrder[0]).toBeLessThan(
      redis.eval.mock.invocationCallOrder[0],
    );
    expect(redis.eval.mock.calls[1]).toEqual([
      expect.any(String),
      2,
      expect.any(String),
      DASHBOARD_ANALYTICS_READY,
      'lease-a',
      expect.any(String),
    ]);
  });
  it('checkpoints a committed insert with stable identity and scoped metadata', async () => {
    const watch = {
      tryNext: jest.fn().mockResolvedValue({
        operationType: 'insert',
        ns: { coll: 'perimeter_events' },
        _id: { _data: 'resume-next' },
        fullDocument: {
          _id: { toString: () => 'history-1' },
          tenantId: 'tenant-a',
          siteId: 'site-a',
          cameraId: 'camera-a',
          perimeterId: 'area-a',
          sourceEventId: 'source-a',
          ts: 1000,
        },
      }),
      close: jest.fn(),
    };
    const database = { watch: jest.fn().mockReturnValue(watch) };
    const redis = {
      get: jest
        .fn()
        .mockResolvedValueOnce('epoch-a')
        .mockResolvedValueOnce('{"_data":"resume-before"}'),
      eval: jest.fn(),
    };
    const relay = Object.assign(Object.create(DashboardChangeRelay.prototype), {
      connection: { db: database },
      redis,
      stopped: false,
      watch,
    }) as DashboardChangeRelay;
    redis.eval.mockImplementation(async (script: string) => {
      if (script.includes("redis.call('XADD'"))
        (relay as unknown as { stopped: boolean }).stopped = true;
      return 1;
    });
    await (relay as unknown as { relay(owner: string): Promise<void> }).relay('lease-a');
    expect(database.watch).toHaveBeenCalledWith(
      [
        {
          $match: {
            operationType: 'insert',
            $or: [
              {
                'ns.coll': 'perimeter_events',
                'fullDocument.aiRuleIntent': 'count_zone',
                'fullDocument.objectClass': 'person',
              },
              {
                'ns.coll': 'operator_first_crossing_progress',
                'fullDocument.format': 'veyviz.crossing-progress.v1',
              },
              { 'ns.coll': 'occupancy_corrections' },
              { 'ns.coll': 'measurement_history', 'fullDocument.measurementKind': 'occupancy', 'fullDocument.observation.objectClass': 'person' },
              { 'ns.coll': 'measurement_inbox', 'fullDocument.outcome.result': 'accepted', 'fullDocument.outcome.reason': {$exists:false} },
              { 'ns.coll': 'measurement_inbox', 'fullDocument.outcome.result': 'accepted', 'fullDocument.appliedBindingChanges.currentAdvanced':true },
            ],
          },
        },
      ],
      expect.objectContaining({ resumeAfter: { _data: 'resume-before' } }),
    );
    const args = redis.eval.mock.calls[1];
    expect(args[3]).toBe(DASHBOARD_ANALYTICS_STREAM);
    expect(args.slice(5)).toEqual([
      'lease-a',
      'epoch-a',
      'history-1',
      'tenant-a',
      'site-a',
      'camera-a',
      'area-a',
      'source-a',
      '1970-01-01T00:00:01.000Z',
      '{"_data":"resume-next"}',
      'areas',
    ]);
  });

  it('publishes a site-estimate invalidation only after a committed progress receipt', async () => {
    const watch = {
      tryNext: jest.fn().mockResolvedValue({
        operationType: 'insert',
        ns: { coll: 'operator_first_crossing_progress' },
        _id: { _data: 'resume-progress' },
        fullDocument: {
          _id: 'progress-1',
          format: 'veyviz.crossing-progress.v1',
          tenantId: 'tenant-a',
          siteId: 'site-a',
          cameraId: 'camera-a',
          boundaryId: 'door-a',
          sourceEventId: 'source-a',
          observedAt: '2026-09-25T00:00:01.000Z',
        },
      }),
    };
    const redis = {
      get: jest.fn().mockResolvedValueOnce('epoch-a').mockResolvedValueOnce('{"_data":"before"}'),
      eval: jest.fn(),
    };
    const relay = Object.assign(Object.create(DashboardChangeRelay.prototype), {
      connection: { db: { watch: () => watch } },
      redis,
      stopped: false,
    }) as DashboardChangeRelay;
    redis.eval.mockImplementation(async (script: string) => {
      if (script.includes("redis.call('XADD'"))
        (relay as unknown as { stopped: boolean }).stopped = true;
      return 1;
    });
    await (relay as unknown as { relay(owner: string): Promise<void> }).relay('lease-a');
    expect(redis.eval.mock.calls[1].slice(5)).toEqual([
      'lease-a',
      'epoch-a',
      'progress-1',
      'tenant-a',
      'site-a',
      'camera-a',
      'door-a',
      'source-a',
      '2026-09-25T00:00:01.000Z',
      '{"_data":"resume-progress"}',
      'site-estimate-history',
    ]);
  });

  it('invalidates the site after a committed opening balance correction', async () => {
    const watch = {
      tryNext: jest.fn().mockResolvedValue({
        operationType: 'insert',
        ns: { coll: 'occupancy_corrections' },
        _id: { _data: 'resume-correction' },
        fullDocument: {
          _id: 'correction-1',
          tenantId: 'tenant-a',
          siteId: 'site-a',
          boundarySetId: 'exterior',
          recordedAt: '2026-09-25T00:00:01.000Z',
        },
      }),
    };
    const redis = {
      get: jest.fn().mockResolvedValueOnce('epoch-a').mockResolvedValueOnce('{"_data":"before"}'),
      eval: jest.fn(),
    };
    const relay = Object.assign(Object.create(DashboardChangeRelay.prototype), {
      connection: { db: { watch: () => watch } },
      redis,
      stopped: false,
    }) as DashboardChangeRelay;
    redis.eval.mockImplementation(async (script: string) => {
      if (script.includes("redis.call('XADD'"))
        (relay as unknown as { stopped: boolean }).stopped = true;
      return 1;
    });
    await (relay as unknown as { relay(owner: string): Promise<void> }).relay('lease-a');
    expect(redis.eval.mock.calls[1].slice(5)).toEqual([
      'lease-a',
      'epoch-a',
      'correction-1',
      'tenant-a',
      'site-a',
      '*',
      'exterior',
      '',
      '2026-09-25T00:00:01.000Z',
      '{"_data":"resume-correction"}',
      'site-estimate-history',
    ]);
  });

  it.each([
    ['measurement_history', true],
    ['measurement_inbox', true],
    ['measurement_inbox', false],
  ] as const)('relays committed canonical %s with body tenant %s, including zero', async (collection, includeBodyTenant) => {
    const p=projectionFixture();p.bindings[1].intent='count_zone';p.bindings[1].currentAnalyticsEnabled=true;
    const b=p.bindings[1],at='2026-10-29T00:00:00.000Z';
    const observation={geometryId:b.geometryId,measurementKind:'occupancy',measurementBindingId:b.measurementBindingId,bindingRevisionId:b.bindingRevisionId,bindingHash:b.bindingHash,objectClass:'person',occupancy:0};
    const frame={schemaVersion:2,...(includeBodyTenant ? {tenantId:p.tenantId} : {}),registryId:p.registryId,eventId:'zero-event',sourceInstanceId:'source-a',sequence:1,occurredAt:at,emittedAt:at,calibrationVersion:p.calibrationVersion,projectionSeq:p.projectionSeq,ruleTargets:[],deliveryMode:'replay',observations:[observation]};
    if (collection === 'measurement_inbox') {
      const relay = Object.create(DashboardChangeRelay.prototype) as {canonicalArea(row: unknown, collection: string): Promise<unknown>};
      const mismatched = { tenantId: p.tenantId, frame: { ...frame, tenantId: 'different-tenant' }, outcome: { result: 'accepted' } };
      expect(await relay.canonicalArea(mismatched, collection)).toBeUndefined();
    }
    const history={_id:'row-1',tenantId:p.tenantId,siteId:p.siteId,registryId:p.registryId,geometryId:b.geometryId,measurementKind:'occupancy',measurementBindingId:b.measurementBindingId,bindingRevisionId:b.bindingRevisionId,bindingHash:b.bindingHash,eventId:frame.eventId,occurredAt:Date.parse(at),observation};
    if (collection === 'measurement_history') {
      const payloadHash=measurementPayloadHash({tenantId:p.tenantId,publisherId:'worker-a',body:CanonicalCameraMeasurementFrameV2Schema.parse(frame)});
      const historyOnly={_id:{toString:()=> 'inbox-history'},tenantId:p.tenantId,publisherId:'worker-a',payloadHash,frame,outcome:{result:'accepted'},
        appliedBindingChanges:[{version:1,tenantId:p.tenantId,siteId:p.siteId,registryId:p.registryId,eventId:frame.eventId,payloadHash,
          calibrationVersion:p.calibrationVersion,projectionSeq:p.projectionSeq,geometryId:b.geometryId,measurementBindingId:b.measurementBindingId,
          bindingRevisionId:b.bindingRevisionId,bindingHash:b.bindingHash,measurementKind:'occupancy',occurredAt:Date.parse(at),
          result:'stale',currentAdvanced:false,historyRecorded:true,observation}]};
      expect(committedAppliedAreas(historyOnly as never)).toEqual([]);
    }
    const document=collection==='measurement_history'?history:{_id:'row-1',tenantId:p.tenantId,frame,outcome:{result:'accepted'}};
    const watch={tryNext:jest.fn().mockResolvedValue({operationType:'insert',ns:{coll:collection},_id:{_data:'canonical-resume'},fullDocument:document})};
    const findOne=jest.fn().mockResolvedValue({projection:p});
    const redis={get:jest.fn().mockResolvedValueOnce('epoch-a').mockResolvedValueOnce('{"_data":"before"}'),eval:jest.fn()};
    const relay=Object.assign(Object.create(DashboardChangeRelay.prototype),{connection:{db:{watch:()=>watch,collection:()=>({findOne})}},redis,stopped:false}) as DashboardChangeRelay;
    redis.eval.mockImplementation(async(script:string)=>{if(script.includes("redis.call('XADD'"))(relay as unknown as {stopped:boolean}).stopped=true;return 1;});
    if (collection === 'measurement_inbox') {
      expect(await (relay as unknown as {canonicalArea(row: unknown, collection: string): Promise<unknown>})
        .canonicalArea({ tenantId: p.tenantId, frame: { ...frame, observations: [] }, outcome: { result: 'accepted' } }, collection)).toBeUndefined();
    }
    await (relay as unknown as {relay(owner:string):Promise<void>}).relay('lease-a');
    expect(redis.eval.mock.calls[1].slice(5)).toEqual(['lease-a','epoch-a','row-1',p.tenantId,p.siteId,p.registryId,'measurement-v2:resource-a:crowd','zero-event',at,'{"_data":"canonical-resume"}',collection==='measurement_history'?'area-history':'areas']);
    if(collection==='measurement_inbox')expect(findOne).toHaveBeenCalledWith({tenantId:p.tenantId,registryId:p.registryId,projectionSeq:p.projectionSeq,calibrationVersion:p.calibrationVersion},expect.objectContaining({maxTimeMS:3000}));
    else expect(findOne).not.toHaveBeenCalled();
  });

  it('does not infer an old historical site or relay contradictory binding/class evidence',async()=>{
    const p=projectionFixture(),b=p.bindings[1];
    const observation={geometryId:b.geometryId,measurementKind:'occupancy',measurementBindingId:b.measurementBindingId,bindingRevisionId:b.bindingRevisionId,bindingHash:b.bindingHash,objectClass:'person',occupancy:0};
    const row={_id:'row',tenantId:p.tenantId,siteId:p.siteId,registryId:p.registryId,geometryId:b.geometryId,measurementKind:'occupancy',measurementBindingId:b.measurementBindingId,bindingRevisionId:b.bindingRevisionId,bindingHash:b.bindingHash,eventId:'event',occurredAt:1000,observation};
    const relay=Object.create(DashboardChangeRelay.prototype) as {canonicalArea(row:unknown,collection:string):Promise<unknown>};
    for(const invalid of [{...row,siteId:undefined},{...row,observation:{...observation,objectClass:'vehicle'}},{...row,bindingHash:`sha256:${'b'.repeat(64)}`}])
      expect(await relay.canonicalArea(invalid,'measurement_history')).toBeUndefined();
    expect(await relay.canonicalArea({tenantId:'tenant-a',outcome:{result:'accepted',reason:'stale_replay'}},'measurement_inbox')).toBeUndefined();
    for (const outcome of [{ result: 'duplicate' }, { result: 'accepted', reason: 'no_reading' }, { result: 'accepted', reason: 'stale_replay' }])
      expect(await relay.canonicalArea({ tenantId: p.tenantId, outcome }, 'measurement_inbox')).toBeUndefined();
  });
});
