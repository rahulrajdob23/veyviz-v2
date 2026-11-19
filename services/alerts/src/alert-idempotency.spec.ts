import {createConnection} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {AlertEntity,AlertSchema} from './models/alert.model';
import { AppService } from './app.service';
import { of } from 'rxjs';

const replaySnapshotUpload = { uploadGrantId: '00000000-0000-4000-8000-000000000001' };

function mockOwnerSnapshotVerification(service: AppService) {
  const verify = jest.fn(async (tenantId: string, alertId: string, cameraId: string, siteId?: string) => ({
    grant: { id: replaySnapshotUpload.uploadGrantId, tenantId, alertId, cameraId, siteId: siteId ?? 'site-a' },
    reference: {
      owner: 'alerts', provider: 'gcs', tenantId, cameraId, bucketName: 'owned-alerts',
      objectKey: ['tenants', tenantId, 'alerts', alertId, replaySnapshotUpload.uploadGrantId, 'snapshot.jpg'].join('/'),
      version: '1',
    },
    fingerprint: 'fixture-owner-capture', contentType: 'image/jpeg', sizeBytes: 3,
    md5Base64: 'kAFQmDzST7DWlj99KOF/cg==',
  }));
  Reflect.set(service, 'mediaUploads', { verify, consume: jest.fn() });
  return verify;
}

function restoreEnv(name: string, value: string | undefined) {
  if (typeof value === 'undefined') {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

describe('Alert idempotency key', () => {
  beforeEach(() => {
    process.env.WATCHLIST_REDIS_URL = '';
  });

  it('refuses foreign-camera alert-id replays before early or duplicate-race side effects', async () => {
    const original={id:'alert-shared',tenantId:'tenant-a',cameraId:'floor-camera',type:'intrusion',category:'operational',severity:'high',ts:1,payload:{}};
    let retained={...original},race=false,reads=0;
    const AlertModel:any=function(this:any,value:Record<string,unknown>){Object.assign(this,value);this._id={toString:()=> 'new-id'};this.save=jest.fn();};
    AlertModel.findOne=jest.fn().mockImplementation(()=>({lean:()=>({exec:async()=>race&&reads++===0?null:structuredClone(retained)})}));
    const cameraModel={findOne:jest.fn().mockReturnValue({lean:jest.fn().mockResolvedValue({tenantId:'tenant-a',id:'floor-camera',cameraId:'camera',name:'Camera'})})};
    const alertTypes={resolveSeverity:jest.fn().mockReturnValue('high')};
    const service=new AppService(AlertModel,cameraModel as any,{} as any,{} as any,alertTypes as any,{isEnabled:jest.fn().mockReturnValue(false)} as any,{} as any,{} as any);
    const owner=service as any;
    owner.resolveAlertType=jest.fn().mockResolvedValue({key:'intrusion',label:'Intrusion',category:'operational',defaultSeverity:'high'});
    owner.fillMissingAlertMedia=jest.fn().mockImplementation(async(value:unknown)=>value);
    owner.replaySourceDisposition=jest.fn().mockResolvedValue({status:'legacy'});owner.linkAlertToIncident=jest.fn().mockResolvedValue(undefined);
    owner.toAlertEvent=jest.fn().mockResolvedValue({id:'alert-shared'});owner.handleAlert=jest.fn().mockResolvedValue(undefined);
    owner.completeLegacyAfterNotify=jest.fn().mockResolvedValue(undefined);owner.ensureAlertWorkflowEvents=jest.fn().mockResolvedValue(undefined);
    owner.withMongoTransaction=jest.fn().mockRejectedValue(Object.assign(new Error('duplicate fixture'),{code:11000}));
    const input={id:'alert-shared',cameraId:'camera',type:'intrusion',ts:1,payload:{}};
    await expect(service.create(input,'tenant-a')).resolves.toMatchObject({id:'alert-shared'});
    expect(owner.fillMissingAlertMedia).toHaveBeenCalledTimes(1);expect(owner.linkAlertToIncident).toHaveBeenCalledTimes(1);expect(owner.handleAlert).toHaveBeenCalledTimes(1);expect(owner.ensureAlertWorkflowEvents).toHaveBeenCalledTimes(1);
    const previousBucket=process.env.GCS_ALERTS_BUCKET,upload=jest.fn().mockResolvedValue({url:'https://storage.example/tenant/alert'});owner.storage={isEnabled:jest.fn().mockReturnValue(true),uploadDataUrl:upload};process.env.GCS_ALERTS_BUCKET='fixture-bucket';
    try {
      await expect(service.create({ ...input, payload: { snapshotUrl: 'data:image/jpeg;base64,AA==' } },
        'tenant-a', undefined, 'external')).rejects.toThrow('external alert media requires an owner upload reference');
      expect(upload).not.toHaveBeenCalled();
    } finally {
      restoreEnv('GCS_ALERTS_BUCKET', previousBucket);
    }
    for(const name of ['fillMissingAlertMedia','replaySourceDisposition','linkAlertToIncident','handleAlert','completeLegacyAfterNotify','ensureAlertWorkflowEvents'])owner[name].mockClear();
    retained={...original,cameraId:'foreign-camera'};const before=structuredClone(retained);
    await expect(service.create(input,'tenant-a')).rejects.toThrow('alert_camera_conflict');
    expect(retained).toEqual(before);for(const name of ['fillMissingAlertMedia','replaySourceDisposition','linkAlertToIncident','handleAlert','completeLegacyAfterNotify','ensureAlertWorkflowEvents'])expect(owner[name]).not.toHaveBeenCalled();
    race=true;reads=0;await expect(service.create(input,'tenant-a')).rejects.toThrow('alert_camera_conflict');
    expect(owner.withMongoTransaction).toHaveBeenCalledTimes(1);expect(retained).toEqual(before);for(const name of ['fillMissingAlertMedia','replaySourceDisposition','linkAlertToIncident','handleAlert','completeLegacyAfterNotify','ensureAlertWorkflowEvents'])expect(owner[name]).not.toHaveBeenCalled();
  });

  (process.env.ALERTS_INTEGRATION_MONGO_URI?it:it.skip)('refuses an actual unique-index foreign-camera replay race without changing the winner',async()=>{
    const name=`alert_replay_camera_${randomUUID().replaceAll('-','')}`,connection=await createConnection(process.env.ALERTS_INTEGRATION_MONGO_URI!,{dbName:name}).asPromise();
    try{
      const alerts=connection.model(AlertEntity.name,AlertSchema);await alerts.init();const tenantId='tenant-a',id='alert-shared',dedupeKey=`id:${tenantId}:${id}`;
      const row={tenantId,id,dedupeKey,cameraId:'floor-camera',ts:1,type:'intrusion',category:'operational',severity:'high',payload:{}};
      await alerts.create(row);const camera={_id:'camera-row',tenantId,id:'floor-camera',cameraId:'camera',name:'Camera',permitted:true},cameraModel={findOne:jest.fn().mockReturnValue({lean:jest.fn().mockResolvedValue(camera)}),find:jest.fn().mockReturnValue({limit:()=>({lean:async()=>[camera]})})},storage={isEnabled:jest.fn().mockReturnValue(true),uploadDataUrl:jest.fn()};
      const service=new AppService(alerts as any,cameraModel as any,{} as any,{} as any,{resolveSeverity:jest.fn().mockReturnValue('high')} as any,storage as any,{} as any,{} as any),owner=service as any;
      owner.resolveAlertType=jest.fn().mockResolvedValue({key:'intrusion',label:'Intrusion',category:'operational',defaultSeverity:'high'});owner.fillMissingAlertMedia=jest.fn().mockImplementation(async(value:unknown)=>value);
      owner.replaySourceDisposition=jest.fn().mockResolvedValue({status:'legacy'});owner.linkAlertToIncident=jest.fn().mockResolvedValue(undefined);owner.toAlertEvent=jest.fn().mockResolvedValue({id});owner.handleAlert=jest.fn().mockResolvedValue(undefined);owner.completeLegacyAfterNotify=jest.fn().mockResolvedValue(undefined);owner.ensureAlertWorkflowEvents=jest.fn().mockResolvedValue(undefined);
      mockOwnerSnapshotVerification(service);
      const input={id,cameraId:'camera',type:'intrusion',ts:1,payload:{},snapshotUpload:replaySnapshotUpload},preflight=await service.preflightAlertIngestCamera(tenantId,input,'a'.repeat(64)),admission={...preflight,principalType:'client' as const,principalId:'client-a'};await expect(service.create(input,tenantId,undefined,'external',undefined,admission)).resolves.toMatchObject({id});expect(owner.fillMissingAlertMedia).toHaveBeenCalledTimes(1);
      for(const key of ['fillMissingAlertMedia','replaySourceDisposition','linkAlertToIncident','handleAlert','completeLegacyAfterNotify','ensureAlertWorkflowEvents'])owner[key].mockClear();await alerts.deleteOne({tenantId,id});
      const tx=owner.withMongoTransaction.bind(service);let duplicateCode:number|undefined,winnerBefore:unknown;
      owner.withMongoTransaction=jest.fn().mockImplementation(async(operation:unknown)=>{await alerts.create({...row,cameraId:'foreign-camera'});winnerBefore=await alerts.findOne({tenantId,id}).lean().exec();try{return await tx(operation);}catch(error){duplicateCode=(error as {code?:number}).code;throw error;}});
      await expect(service.create(input,tenantId,undefined,'external',undefined,admission)).rejects.toThrow('alert_camera_conflict');expect(storage.uploadDataUrl).not.toHaveBeenCalled();expect(duplicateCode).toBe(11000);expect(await alerts.findOne({tenantId,id}).lean().exec()).toEqual(winnerBefore);
      for(const key of ['fillMissingAlertMedia','replaySourceDisposition','linkAlertToIncident','handleAlert','completeLegacyAfterNotify','ensureAlertWorkflowEvents'])expect(owner[key]).not.toHaveBeenCalled();
    }finally{if(!/^alert_replay_camera_[a-f0-9]{32}$/.test(connection.name))throw new Error('fixture_database_scope_unavailable');try{await connection.getClient().db(connection.name).dropDatabase();}finally{await connection.close();}}
  },120_000);

  it('rechecks the unique owner camera before an admitted ingest can replay',async()=>{
    const existing={id:'alert-1',tenantId:'tenant-a',cameraId:'floor-camera',type:'intrusion',category:'operational',severity:'high',ts:1,payload:{}};
    const AlertModel:any=function(){};AlertModel.findOne=jest.fn().mockReturnValue({lean:()=>({exec:async()=>structuredClone(existing)})});
    let cameras=[{_id:'camera-row',tenantId:'tenant-a',id:'floor-camera',cameraId:'camera',name:'Camera',permitted:true}];const cameraModel={find:jest.fn().mockReturnValue({limit:()=>({lean:async()=>structuredClone(cameras)})})};
    const service=new AppService(AlertModel,cameraModel as any,{} as any,{} as any,{resolveSeverity:jest.fn().mockReturnValue('high')} as any,{isEnabled:jest.fn().mockReturnValue(false)} as any,{} as any,{} as any),owner=service as any;
    owner.resolveAlertType=jest.fn().mockResolvedValue({key:'intrusion',label:'Intrusion',category:'operational',defaultSeverity:'high'});owner.fillMissingAlertMedia=jest.fn().mockImplementation(async(value:unknown)=>value);owner.replaySourceDisposition=jest.fn().mockResolvedValue({status:'legacy'});owner.linkAlertToIncident=jest.fn().mockResolvedValue(undefined);owner.toAlertEvent=jest.fn().mockResolvedValue({id:'alert-1'});owner.handleAlert=jest.fn().mockResolvedValue(undefined);owner.completeLegacyAfterNotify=jest.fn().mockResolvedValue(undefined);owner.ensureAlertWorkflowEvents=jest.fn().mockResolvedValue(undefined);
    const verifySnapshot = mockOwnerSnapshotVerification(service);
    const input={id:'alert-1',cameraId:'camera',type:'intrusion',ts:1,payload:{},snapshotUpload:replaySnapshotUpload},preflight=await service.preflightAlertIngestCamera('tenant-a',input,'a'.repeat(64)),admission={...preflight,principalType:'client' as const,principalId:'client-a'};
    expect(preflight.canonicalRegistryId).toBe('floor-camera');await expect(service.create(input,'tenant-a',undefined,'external',undefined,admission)).resolves.toMatchObject({id:'alert-1'});expect(owner.fillMissingAlertMedia).toHaveBeenCalledTimes(1);owner.fillMissingAlertMedia.mockClear();AlertModel.findOne.mockClear();
    expect(verifySnapshot).toHaveBeenCalledTimes(1);
    cameras=[{...cameras[0],_id:'replacement-row'}];await expect(service.create(input,'tenant-a',undefined,'external',undefined,admission)).rejects.toThrow('alert_ingest_camera_admission_unavailable');expect(AlertModel.findOne).not.toHaveBeenCalled();expect(owner.fillMissingAlertMedia).not.toHaveBeenCalled();
    expect(verifySnapshot).toHaveBeenCalledTimes(1);
    cameras=[{...cameras[0],permitted:false}];await expect(service.preflightAlertIngestCamera('tenant-a',input,'a'.repeat(64))).rejects.toThrow('alert_ingest_camera_admission_unavailable');
    cameras=[{...cameras[0],permitted:true},{...cameras[0],_id:'second-row',permitted:true}];await expect(service.preflightAlertIngestCamera('tenant-a',input,'a'.repeat(64))).rejects.toThrow('alert_ingest_camera_admission_unavailable');
  });

  it('uses tenant-aware explicit id key when id is provided', () => {
    const service = new AppService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const key = (service as any).buildDedupeKey({
      tenantId: 'tenant-a',
      explicitId: 'alert-123',
      cameraId: 'cam-1',
      ts: 1,
      type: 'intrusion',
      payload: {},
    });

    expect(key).toBe('id:tenant-a:alert-123');
  });

  it('generates deterministic hash key for same payload tuple', () => {
    const service = new AppService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const input = {
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      ts: 123,
      type: 'intrusion',
      payload: { score: 0.9 },
    };
    const key1 = (service as any).buildDedupeKey(input);
    const key2 = (service as any).buildDedupeKey(input);

    expect(key1).toMatch(/^sha256:/);
    expect(key1).toBe(key2);
  });

  it('heals notification and watchlist workflow rows for an already persisted alert', async () => {
    const outbox = {
      ensureEnqueued: jest.fn().mockResolvedValue({ created: true }),
    };
    const service = new AppService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      outbox as any,
    );
    await (service as any).ensureAlertWorkflowEvents({
      id: 'alert-existing-1',
      tenantId: 'tenant-a',
      cameraId: 'camera-resource-1',
      ts: Date.parse('2026-07-20T00:00:00.000Z'),
      type: 'watchlist_match',
      severity: 'high',
      category: 'suspicious',
      watchlistPersonId: 'person-1',
      snapshotObjectKey: 'private-key-not-for-event',
      payload: { similarity: 0.88 },
    });
    expect(outbox.ensureEnqueued).toHaveBeenCalledTimes(2);
    expect(outbox.ensureEnqueued).toHaveBeenLastCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        eventType: 'alerts.watchlist.match.requested.v2',
        aggregateId: 'alert-existing-1',
        payload: {
          alertId: 'alert-existing-1',
          watchlistPersonId: 'person-1',
          cameraResourceId: 'camera-resource-1',
          occurredAt: '2026-07-20T00:00:00.000Z',
          matchScore: 0.88,
          thresholdApplied: null,
          thresholdSource: 'unknown',
          decision: 'indeterminate',
          evidenceState: 'still',
        },
      }),
    );
    expect(JSON.stringify(outbox.ensureEnqueued.mock.calls)).not.toContain(
      'private-key-not-for-event',
    );
  });
  it('signs snapshot media only when the object key is tenant-scoped', async () => {
    const storage = {
      isEnabled: jest.fn().mockReturnValue(true),
      resolveReadableObjectKey: jest
        .fn()
        .mockImplementation(async (_bucket: string, key: string) => key),
      signObject: jest.fn().mockResolvedValue({
        url: 'https://signed.example.com/tenant-a/snapshot.jpg',
        exp: Date.now() + 60_000,
      }),
    };
    const service = new AppService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      storage as any,
      {} as any,
      {} as any,
    );

    const url = await (service as any).resolveSnapshotUrl({
      id: 'alert-1',
      tenantId: 'tenant-a',
      snapshotBucket: 'alerts-bucket',
      snapshotObjectKey: 'tenants/tenant-a/alerts/alert-1.jpg',
      payload: {},
    });

    expect(url).toBe('https://signed.example.com/tenant-a/snapshot.jpg');
    expect(storage.signObject).toHaveBeenCalledWith(
      'alerts-bucket',
      'tenants/tenant-a/alerts/alert-1.jpg',
    );
  });

  it('persists a missing watchlist score as null and indeterminate', async () => {
    const outbox = {
      ensureEnqueued: jest.fn().mockResolvedValue({ created: true }),
    };
    const service = new AppService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      outbox as any,
    );

    await (service as any).ensureAlertWorkflowEvents({
      id: 'alert-without-score',
      tenantId: 'tenant-a',
      cameraId: 'camera-resource-1',
      ts: Date.parse('2026-07-20T00:00:00.000Z'),
      type: 'watchlist_match',
      severity: 'high',
      category: 'suspicious',
      watchlistPersonId: 'person-1',
      payload: {},
    });

    expect(outbox.ensureEnqueued).toHaveBeenLastCalledWith(
      expect.objectContaining({
        eventType: 'alerts.watchlist.match.requested.v2',
        payload: expect.objectContaining({
          alertId: 'alert-without-score',
          matchScore: null,
          thresholdApplied: null,
          thresholdSource: 'unknown',
          decision: 'indeterminate',
        }),
      }),
    );
  });

  it('does not return a snapshot URL when tenant-scoped media is unreadable', async () => {
    const storage = {
      isEnabled: jest.fn().mockReturnValue(true),
      resolveReadableObjectKey: jest.fn().mockResolvedValue(undefined),
      signObject: jest.fn(),
    };
    const service = new AppService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      storage as any,
      {} as any,
      {} as any,
    );

    const url = await (service as any).resolveSnapshotUrl({
      id: 'alert-1',
      tenantId: 'tenant-a',
      snapshotUrl:
        'https://storage.googleapis.com/legacy-alerts/tenants/tenant-a/alerts/alert-1.jpg',
      payload: {},
    });

    expect(url).toBeUndefined();
    expect(storage.resolveReadableObjectKey).toHaveBeenCalledWith(
      'legacy-alerts',
      'tenants/tenant-a/alerts/alert-1.jpg',
    );
    expect(storage.signObject).not.toHaveBeenCalled();
  });

  it('keeps alert list media visible through the private proxy when signed reads are unavailable', async () => {
    const originalAlertsBucket = process.env.GCS_ALERTS_BUCKET;
    process.env.GCS_ALERTS_BUCKET = 'alerts-bucket';
    const AlertModel = {
      countDocuments: jest.fn().mockResolvedValue(1),
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue([
          {
            id: 'alert-1',
            tenantId: 'tenant-a',
            cameraId: 'cam-1',
            cameraName: 'Gate',
            ts: 1780000000000,
            type: 'intrusion',
            category: 'operational',
            severity: 'high',
            payload: {},
            snapshotBucket: 'alerts-bucket',
            snapshotObjectKey: 'tenants/tenant-a/alerts/alert-1/snapshot.jpg',
            alertRecordingBucket: 'alerts-bucket',
            alertRecordingObjectKey: 'tenants/tenant-a/alerts/alert-1/clip.mp4',
          },
        ]),
      }),
    };
    const storage = {
      isEnabled: jest.fn().mockReturnValue(true),
      resolveReadableObjectKey: jest.fn().mockResolvedValue(undefined),
      signObject: jest.fn(),
    };
    const service = new AppService(
      AlertModel as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      storage as any,
      {} as any,
      {} as any,
    );

    const result = await service.list({ page: 1, limit: 50 }, 'tenant-a');

    expect(result.data[0]).toMatchObject({
      id: 'alert-1',
      snapshotUrl: '/web-api/media/alerts/alert-1/preview',
      alertRecordingUrl: '/web-api/media/alerts/alert-1/clip',
    });
    expect(storage.signObject).not.toHaveBeenCalled();
    restoreEnv('GCS_ALERTS_BUCKET', originalAlertsBucket);
  });

  it('omits alert list media from legacy buckets outside the current read allowlist', async () => {
    const originalAlertsBucket = process.env.GCS_ALERTS_BUCKET;
    const originalAllowedBuckets = process.env.ALERT_MEDIA_READ_ALLOWED_BUCKETS;
    process.env.GCS_ALERTS_BUCKET = 'current-alerts-bucket';
    delete process.env.ALERT_MEDIA_READ_ALLOWED_BUCKETS;
    const AlertModel = {
      countDocuments: jest.fn().mockResolvedValue(1),
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue([
          {
            id: 'alert-legacy',
            tenantId: 'tenant-a',
            cameraId: 'cam-1',
            cameraName: 'Gate',
            ts: 1780000000000,
            type: 'intrusion',
            category: 'operational',
            severity: 'high',
            payload: {},
            snapshotBucket: 'legacy-alerts-bucket',
            snapshotObjectKey:
              'tenants/tenant-a/alerts/alert-legacy/snapshot.jpg',
            alertRecordingBucket: 'legacy-alerts-bucket',
            alertRecordingObjectKey:
              'tenants/tenant-a/alerts/alert-legacy/clip.mp4',
          },
        ]),
      }),
    };
    const storage = {
      isEnabled: jest.fn().mockReturnValue(true),
      resolveReadableObjectKey: jest.fn(),
      signObject: jest.fn(),
    };
    const service = new AppService(
      AlertModel as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      storage as any,
      {} as any,
      {} as any,
    );

    const result = await service.list({ page: 1, limit: 50 }, 'tenant-a');

    expect(result.data[0]).toMatchObject({ id: 'alert-legacy' });
    expect(result.data[0].snapshotUrl).toBeUndefined();
    expect(result.data[0].alertRecordingUrl).toBeUndefined();
    expect(storage.resolveReadableObjectKey).not.toHaveBeenCalled();
    expect(storage.signObject).not.toHaveBeenCalled();
    restoreEnv('GCS_ALERTS_BUCKET', originalAlertsBucket);
    restoreEnv('ALERT_MEDIA_READ_ALLOWED_BUCKETS', originalAllowedBuckets);
  });

  it('returns owner-pinned thumbnails only for authorized tenant and camera access', async () => {
    const snapshotStoredObject = {
      owner: 'alerts',
      provider: 'gcs',
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      bucketName: 'owned-alerts',
      objectKey: 'tenants/tenant-a/alerts/event/grant-id/snapshot.png',
      version: '123',
    };
    const row = {
      id: 'event',
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      snapshotStoredObject,
      snapshotSizeBytes: 2048,
      snapshotContentType: 'image/png',
    };
    const findOne = jest.fn(({ tenantId }: { tenantId: string }) => ({
      lean: () => ({ exec: async () => (tenantId === 'tenant-a' ? row : null) }),
    }));
    const getAlertSnapshotThumbnail = jest.fn()
      .mockResolvedValueOnce('/9j/2Q==')
      .mockResolvedValueOnce(undefined);
    const service = new AppService(
      { findOne } as any, {} as any, {} as any, {} as any, {} as any,
      { getAlertSnapshotThumbnail } as any, {} as any, {} as any,
    );
    await expect(service.getMediaMetadata('event', 'tenant-b', 'thumbnail', ['cam-1']))
      .rejects.toThrow('Alert not found');
    await expect(service.getMediaMetadata('event', 'tenant-a', 'thumbnail', ['cam-2']))
      .rejects.toThrow('Alert not found');
    expect(getAlertSnapshotThumbnail).not.toHaveBeenCalled();
    await expect(service.getMediaMetadata('event', 'tenant-a', 'thumbnail', ['cam-1']))
      .resolves.toMatchObject({ storedObject: snapshotStoredObject, thumbnailJpegBase64: '/9j/2Q==' });
    expect(getAlertSnapshotThumbnail).toHaveBeenCalledWith(snapshotStoredObject, 'image/png', 2048);
    const fallback = await service.getMediaMetadata('event', 'tenant-a', 'thumbnail', ['cam-1']);
    expect(fallback).toMatchObject({ storedObject: snapshotStoredObject, contentType: 'image/png' });
    expect(fallback).not.toHaveProperty('thumbnailJpegBase64');
    const snapshot = await service.getMediaMetadata('event', 'tenant-a', 'snapshot', ['cam-1']);
    expect(snapshot).toEqual(fallback);
    expect(getAlertSnapshotThumbnail).toHaveBeenCalledTimes(2);
  });

  it('refuses to sign snapshot media outside the alert tenant scope', async () => {
    const storage = {
      isEnabled: jest.fn().mockReturnValue(true),
      resolveReadableObjectKey: jest.fn(),
      signObject: jest.fn(),
    };
    const service = new AppService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      storage as any,
      {} as any,
      {} as any,
    );

    const url = await (service as any).resolveSnapshotUrl({
      id: 'alert-1',
      tenantId: 'tenant-a',
      snapshotBucket: 'alerts-bucket',
      snapshotObjectKey: 'tenants/tenant-b/alerts/alert-1.jpg',
      snapshotUrl:
        'https://storage.googleapis.com/alerts-bucket/tenants/tenant-b/alerts/alert-1.jpg',
      payload: {},
    });

    expect(url).toBeUndefined();
    expect(storage.resolveReadableObjectKey).not.toHaveBeenCalled();
    expect(storage.signObject).not.toHaveBeenCalled();
  });

  it('resolves registered cameras case-insensitively for ingest lookups', async () => {
    const lean = jest.fn().mockResolvedValue({
      tenantId: 'demo',
      id: 'full_screen_cinemas_ground-Gate-cam-01',
      agentId: 'full_screen_cinemas_ground',
      cameraId: 'Gate-cam-01',
    });
    const cameraModel = {
      findOne: jest.fn().mockReturnValue({ lean }),
    };
    const service = new AppService(
      {} as any,
      cameraModel as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const result = await (service as any).findCameraDoc(
      'demo',
      'gate-cam-01',
      'full_screen_cinemas_ground',
    );

    expect(result).toEqual({
      tenantId: 'demo',
      id: 'full_screen_cinemas_ground-Gate-cam-01',
      agentId: 'full_screen_cinemas_ground',
      cameraId: 'Gate-cam-01',
    });
    const query = cameraModel.findOne.mock.calls[0][0];
    expect(query.tenantId).toBe('demo');
    expect(
      query.$or.some(
        (clause: Record<string, unknown>) =>
          clause.cameraId instanceof RegExp &&
          clause.cameraId.test('Gate-cam-01'),
      ),
    ).toBe(true);
    expect(
      query.$or.some(
        (clause: Record<string, unknown>) =>
          clause.id instanceof RegExp &&
          clause.id.test('full_screen_cinemas_ground-Gate-cam-01'),
      ),
    ).toBe(true);
  });

  it('resolves vendor short camera ids from tenant topology when the alerts camera cache is stale', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';

    const savedDocs: Record<string, unknown>[] = [];
    const AlertModel: any = function AlertModel(
      this: any,
      doc: Record<string, unknown>,
    ) {
      Object.assign(this, doc);
      savedDocs.push(doc);
      this._id = { toString: () => 'alert-vendor-short-camera-1' };
      this.save = jest.fn().mockResolvedValue(undefined);
    };
    AlertModel.db = {
      collection: jest.fn().mockReturnValue({
        updateOne: jest.fn().mockResolvedValue(undefined),
      }),
    };
    AlertModel.findOne = jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      }),
    });

    const cameraModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const topologySend = jest.fn().mockReturnValue(
      of({
        items: [
          {
            tenantId: 'kgf-studio',
            id: 'full-screen-cinemas-ground-cam-03',
            cameraId: 'cam-03',
            agentId: 'full-screen-cinemas-ground',
            siteId: 'full-screen-cinemas',
            zoneId: 'kgf-entry-zone',
            name: 'cam-03',
            permitted: true,
          },
        ],
      }),
    );
    const alertTypes = {
      resolve: jest.fn().mockResolvedValue({
        key: 'crowd_threshold_exceeded',
        label: 'Crowd threshold exceeded',
        category: 'operational',
        defaultSeverity: 'medium',
      }),
      resolveSeverity: jest.fn().mockReturnValue('medium'),
    };
    const service = new AppService(
      AlertModel as any,
      cameraModel as any,
      {
        findOne: jest
          .fn()
          .mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
      } as any,
      {
        findOne: jest
          .fn()
          .mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
      } as any,
      alertTypes as any,
      { isEnabled: jest.fn().mockReturnValue(false) } as any,
      { notify: jest.fn().mockResolvedValue(undefined) } as any,
      { ingestAlertMatch: jest.fn().mockResolvedValue(undefined) } as any,
    );
    (service as any).topologyClient = { send: topologySend };

    await service.create(
      {
        id: 'kgf-cam03-test-0001',
        cameraId: 'cam-03',
        cameraName: 'cam-03',
        agentId: 'full-screen-cinemas-ground',
        floorId: 'full-screen-cinemas-ground',
        zoneId: 'kgf-entry-zone',
        type: 'crowd_threshold_exceeded',
        severity: 'medium',
        ts: Date.parse('2026-06-28T10:00:00.000Z'),
        payload: { source: 'vendor-ai' },
      },
      'kgf-studio',
    );

    expect(topologySend).toHaveBeenCalledWith(
      { cmd: 'cameras.registry' },
      expect.objectContaining({
        tenantId: 'kgf-studio',
        internalToken: 'test-internal-token',
      }),
    );
    expect(savedDocs[0]).toEqual(
      expect.objectContaining({
        tenantId: 'kgf-studio',
        cameraId: 'full-screen-cinemas-ground-cam-03',
        agentId: 'full-screen-cinemas-ground',
        siteId: 'full-screen-cinemas',
        zoneId: 'kgf-entry-zone',
        floorId: 'full-screen-cinemas-ground',
      }),
    );
  });

  it('resolves vendor canonical camera ids from tenant topology when the alerts camera cache is stale', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';

    const savedDocs: Record<string, unknown>[] = [];
    const AlertModel: any = function AlertModel(
      this: any,
      doc: Record<string, unknown>,
    ) {
      Object.assign(this, doc);
      savedDocs.push(doc);
      this._id = { toString: () => 'alert-vendor-canonical-camera-1' };
      this.save = jest.fn().mockResolvedValue(undefined);
    };
    AlertModel.db = {
      collection: jest.fn().mockReturnValue({
        updateOne: jest.fn().mockResolvedValue(undefined),
      }),
    };
    AlertModel.findOne = jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      }),
    });

    const topologySend = jest.fn().mockReturnValue(
      of({
        items: [
          {
            tenantId: 'kgf-studio',
            id: 'full-screen-cinemas-ground-cam-03',
            cameraId: 'cam-03',
            agentId: 'full-screen-cinemas-ground',
            siteId: 'full-screen-cinemas',
            name: 'cam-03',
            permitted: true,
          },
        ],
      }),
    );
    const service = new AppService(
      AlertModel as any,
      {
        findOne: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      } as any,
      {
        findOne: jest
          .fn()
          .mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
      } as any,
      {
        findOne: jest
          .fn()
          .mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
      } as any,
      {
        resolve: jest.fn().mockResolvedValue({
          key: 'crowd_threshold_exceeded',
          label: 'Crowd threshold exceeded',
          category: 'operational',
          defaultSeverity: 'medium',
        }),
        resolveSeverity: jest.fn().mockReturnValue('medium'),
      } as any,
      { isEnabled: jest.fn().mockReturnValue(false) } as any,
      { notify: jest.fn().mockResolvedValue(undefined) } as any,
      { ingestAlertMatch: jest.fn().mockResolvedValue(undefined) } as any,
    );
    (service as any).topologyClient = { send: topologySend };

    await service.create(
      {
        id: 'kgf-canonical-cam03-test-0001',
        cameraId: 'full-screen-cinemas-ground-cam-03',
        type: 'crowd_threshold_exceeded',
        severity: 'medium',
        ts: Date.parse('2026-06-28T10:00:00.000Z'),
      },
      'kgf-studio',
    );

    expect(savedDocs[0]).toEqual(
      expect.objectContaining({
        tenantId: 'kgf-studio',
        cameraId: 'full-screen-cinemas-ground-cam-03',
        agentId: 'full-screen-cinemas-ground',
        siteId: 'full-screen-cinemas',
      }),
    );
  });

  it('resolves tenant-scoped topology registry items that omit per-camera tenant id', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';

    const savedDocs: Record<string, unknown>[] = [];
    const AlertModel: any = function AlertModel(
      this: any,
      doc: Record<string, unknown>,
    ) {
      Object.assign(this, doc);
      savedDocs.push(doc);
      this._id = { toString: () => 'alert-vendor-live-registry-shape-1' };
      this.save = jest.fn().mockResolvedValue(undefined);
    };
    AlertModel.db = {
      collection: jest.fn().mockReturnValue({
        updateOne: jest.fn().mockResolvedValue(undefined),
      }),
    };
    AlertModel.findOne = jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      }),
    });

    const topologySend = jest.fn().mockReturnValue(
      of({
        tenantId: 'kgf-studio',
        items: [
          {
            id: 'full-screen-cinemas-ground-cam-03',
            cameraId: 'cam-03',
            agentId: 'full-screen-cinemas-ground',
            site: 'full-screen-cinemas',
            name: 'cam-03',
            permitted: true,
          },
        ],
      }),
    );
    const service = new AppService(
      AlertModel as any,
      {
        findOne: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      } as any,
      {
        findOne: jest
          .fn()
          .mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
      } as any,
      {
        findOne: jest
          .fn()
          .mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
      } as any,
      {
        resolve: jest.fn().mockResolvedValue({
          key: 'crowd_threshold_exceeded',
          label: 'Crowd threshold exceeded',
          category: 'operational',
          defaultSeverity: 'medium',
        }),
        resolveSeverity: jest.fn().mockReturnValue('medium'),
      } as any,
      { isEnabled: jest.fn().mockReturnValue(false) } as any,
      { notify: jest.fn().mockResolvedValue(undefined) } as any,
      { ingestAlertMatch: jest.fn().mockResolvedValue(undefined) } as any,
    );
    (service as any).topologyClient = { send: topologySend };

    await service.create(
      {
        id: 'kgf-live-registry-shape-cam03-test-0001',
        cameraId: 'cam-03',
        cameraName: 'cam-03',
        agentId: 'full-screen-cinemas-ground',
        floorId: 'full-screen-cinemas-ground',
        type: 'crowd_threshold_exceeded',
        severity: 'medium',
        ts: Date.parse('2026-06-28T10:00:00.000Z'),
        payload: { source: 'vendor-ai' },
      },
      'kgf-studio',
    );

    expect(savedDocs[0]).toEqual(
      expect.objectContaining({
        tenantId: 'kgf-studio',
        cameraId: 'full-screen-cinemas-ground-cam-03',
        agentId: 'full-screen-cinemas-ground',
        siteId: 'full-screen-cinemas',
      }),
    );
  });

  it('does not resolve vendor short camera ids from another tenant topology record', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';

    const savedDocs: Record<string, unknown>[] = [];
    const AlertModel: any = function AlertModel(
      this: any,
      doc: Record<string, unknown>,
    ) {
      Object.assign(this, doc);
      savedDocs.push(doc);
      this._id = { toString: () => 'alert-vendor-cross-tenant-camera-1' };
      this.save = jest.fn().mockResolvedValue(undefined);
    };
    AlertModel.db = {
      collection: jest.fn().mockReturnValue({
        updateOne: jest.fn().mockResolvedValue(undefined),
      }),
    };
    AlertModel.findOne = jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      }),
    });

    const service = new AppService(
      AlertModel as any,
      {
        findOne: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      } as any,
      {} as any,
      {} as any,
      {
        resolve: jest.fn().mockResolvedValue({
          key: 'crowd_threshold_exceeded',
          label: 'Crowd threshold exceeded',
          category: 'operational',
          defaultSeverity: 'medium',
        }),
        resolveSeverity: jest.fn().mockReturnValue('medium'),
      } as any,
      { isEnabled: jest.fn().mockReturnValue(false) } as any,
      { notify: jest.fn().mockResolvedValue(undefined) } as any,
      { ingestAlertMatch: jest.fn().mockResolvedValue(undefined) } as any,
    );
    (service as any).topologyClient = {
      send: jest.fn().mockReturnValue(
        of({
          items: [
            {
              tenantId: 'pukalakkatt-builders',
              id: 'pukalakkatt-ground-cam-03',
              cameraId: 'cam-03',
              agentId: 'pukalakkatt-ground',
              siteId: 'pukalakkatt-site',
              permitted: true,
            },
          ],
        }),
      ),
    };

    await expect(
      service.create(
        {
          id: 'kgf-cross-tenant-cam03-test-0001',
          cameraId: 'cam-03',
          agentId: 'full-screen-cinemas-ground',
          type: 'crowd_threshold_exceeded',
          severity: 'medium',
          ts: Date.parse('2026-06-28T10:00:00.000Z'),
        },
        'kgf-studio',
      ),
    ).rejects.toThrow('Camera "cam-03" is not registered');

    expect(savedDocs).toHaveLength(0);
  });

  it('does not resolve a bare vendor short camera id from the local camera cache without floor context', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';

    const savedDocs: Record<string, unknown>[] = [];
    const AlertModel: any = function AlertModel(
      this: any,
      doc: Record<string, unknown>,
    ) {
      Object.assign(this, doc);
      savedDocs.push(doc);
      this._id = { toString: () => 'alert-vendor-bare-short-camera-1' };
      this.save = jest.fn().mockResolvedValue(undefined);
    };
    AlertModel.db = {
      collection: jest.fn().mockReturnValue({
        updateOne: jest.fn().mockResolvedValue(undefined),
      }),
    };
    AlertModel.findOne = jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      }),
    });

    const cameraModel = {
      findOne: jest.fn().mockImplementation((query: any) => ({
        lean: jest.fn().mockResolvedValue(
          query.$or.some(
            (clause: Record<string, unknown>) =>
              Object.keys(clause).length === 1 &&
              clause.cameraId instanceof RegExp,
          )
            ? {
                tenantId: 'kgf-studio',
                id: 'full-screen-cinemas-ground-cam-03',
                cameraId: 'cam-03',
                agentId: 'full-screen-cinemas-ground',
                siteId: 'full-screen-cinemas',
                name: 'cam-03',
                permitted: true,
              }
            : null,
        ),
      })),
    };
    const service = new AppService(
      AlertModel as any,
      cameraModel as any,
      {} as any,
      {
        findOne: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue({
            tenantId: 'kgf-studio',
            id: 'full-screen-cinemas-ground',
            siteId: 'full-screen-cinemas',
            name: 'Ground',
          }),
        }),
      } as any,
      {
        resolve: jest.fn().mockResolvedValue({
          key: 'crowd_threshold_exceeded',
          label: 'Crowd threshold exceeded',
          category: 'operational',
          defaultSeverity: 'medium',
        }),
        resolveSeverity: jest.fn().mockReturnValue('medium'),
      } as any,
      { isEnabled: jest.fn().mockReturnValue(false) } as any,
      { notify: jest.fn().mockResolvedValue(undefined) } as any,
      { ingestAlertMatch: jest.fn().mockResolvedValue(undefined) } as any,
    );
    (service as any).topologyClient = {
      send: jest
        .fn()
        .mockReturnValue(of({ tenantId: 'kgf-studio', items: [] })),
    };

    await expect(
      service.create(
        {
          id: 'kgf-bare-short-cam03-test-0001',
          cameraId: 'cam-03',
          type: 'crowd_threshold_exceeded',
          severity: 'medium',
          ts: Date.parse('2026-06-28T10:00:00.000Z'),
        },
        'kgf-studio',
      ),
    ).rejects.toThrow('Camera "cam-03" is not registered');

    expect(savedDocs).toHaveLength(0);
  });

  it('routes AI rule threshold alerts through taxonomy notifications', async () => {
    const dailyUpdate = jest.fn().mockResolvedValue(undefined);
    const savedDocs: Record<string, unknown>[] = [];
    const AlertModel: any = function AlertModel(
      this: any,
      doc: Record<string, unknown>,
    ) {
      Object.assign(this, doc);
      savedDocs.push(doc);
      this._id = { toString: () => 'alert-ai-rule-1' };
      this.save = jest.fn().mockResolvedValue(undefined);
    };
    AlertModel.db = {
      collection: jest.fn().mockReturnValue({
        updateOne: dailyUpdate,
      }),
    };
    AlertModel.findOne = jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      }),
    });

    const cameraModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          tenantId: 'tenant-a',
          id: 'cam-queue-1',
          cameraId: 'cam-queue-1',
          agentId: 'floor-a',
          siteId: 'site-a',
          name: 'Queue Camera',
        }),
      }),
    };
    const alertTypes = {
      resolve: jest.fn().mockResolvedValue({
        key: 'ai_rule_queue_threshold',
        label: 'Queue threshold exceeded',
        category: 'operational',
        defaultSeverity: 'medium',
        thresholds: { medium: 10, high: 25 },
        notifications: { email: ['owner@example.com'] },
      }),
      resolveSeverity: jest.fn().mockReturnValue('high'),
    };
    const notifier = {
      notify: jest.fn().mockResolvedValue(undefined),
    };
    const alertsOutbox = {
      ensureEnqueued: jest.fn().mockResolvedValue({
        id: 'outbox-alert-ai-rule-1',
        tenantId: 'tenant-a',
        eventType: 'alerts.alert.created.v1',
        status: 'pending',
      }),
    };
    const service = new AppService(
      AlertModel as any,
      cameraModel as any,
      {} as any,
      {
        findOne: jest
          .fn()
          .mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
      } as any,
      alertTypes as any,
      { isEnabled: jest.fn().mockReturnValue(false) } as any,
      notifier as any,
      { ingestAlertMatch: jest.fn().mockResolvedValue(undefined) } as any,
      alertsOutbox as any,
    );

    await service.create(
      {
        id: 'ai-rule-event-1',
        cameraId: 'cam-queue-1',
        type: 'ai_rule_queue_threshold',
        severity: 'medium',
        ts: Date.parse('2026-05-26T10:00:00.000Z'),
        payload: {
          ruleId: 'rule_queue_1',
          geometryId: 'cal_poly_queue_1',
          criteriaHash:
            'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          queueDepth: 14,
        },
      },
      'tenant-a',
    );

    expect(alertTypes.resolve).toHaveBeenCalledWith(
      'tenant-a',
      'ai_rule_queue_threshold',
      expect.objectContaining({ cameraId: 'cam-queue-1' }),
    );
    expect(savedDocs[0]).toEqual(
      expect.objectContaining({
        notifications: { email: ['owner@example.com'] },
      }),
    );
    expect(notifier.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        type: 'ai_rule_queue_threshold',
        severity: 'high',
        notifications: { email: ['owner@example.com'] },
        payload: expect.objectContaining({
          ruleId: 'rule_queue_1',
          criteriaHash:
            'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        }),
      }),
    );
    expect(alertsOutbox.ensureEnqueued).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      eventType: 'alerts.alert.created.v1',
      aggregateId: 'ai-rule-event-1',
      payload: expect.objectContaining({
        alertId: 'ai-rule-event-1',
        cameraId: 'cam-queue-1',
        type: 'ai_rule_queue_threshold',
        category: 'operational',
        severity: 'high',
        ts: Date.parse('2026-05-26T10:00:00.000Z'),
        hasSnapshot: false,
        hasRecording: false,
      }),
    });
    expect(
      alertsOutbox.ensureEnqueued.mock.calls[0][0].payload,
    ).not.toHaveProperty('watchlistPersonId');
  });

  it('bootstraps missing AI rule alert defaults after camera scope validation', async () => {
    const savedDocs: Record<string, unknown>[] = [];
    const AlertModel: any = function AlertModel(
      this: any,
      doc: Record<string, unknown>,
    ) {
      Object.assign(this, doc);
      savedDocs.push(doc);
      this._id = { toString: () => 'alert-ai-rule-default-1' };
      this.save = jest.fn().mockResolvedValue(undefined);
    };
    AlertModel.db = {
      collection: jest.fn().mockReturnValue({
        updateOne: jest.fn().mockResolvedValue(undefined),
      }),
    };
    AlertModel.findOne = jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      }),
    });

    const cameraModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          tenantId: 'tenant-a',
          id: 'cam-queue-1',
          cameraId: 'cam-queue-1',
          agentId: 'floor-a',
          siteId: 'site-a',
          name: 'Queue Camera',
        }),
      }),
    };
    const alertTypes = {
      loadDefaults: jest.fn().mockResolvedValue({ meta: { inserted: 3 } }),
      resolve: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          key: 'ai_rule_queue_threshold',
          label: 'Queue threshold exceeded',
          category: 'operational',
          defaultSeverity: 'medium',
          thresholds: { medium: 10, high: 25 },
        }),
      resolveSeverity: jest.fn().mockReturnValue('medium'),
    };
    const service = new AppService(
      AlertModel as any,
      cameraModel as any,
      {} as any,
      {
        findOne: jest
          .fn()
          .mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
      } as any,
      alertTypes as any,
      { isEnabled: jest.fn().mockReturnValue(false) } as any,
      { notify: jest.fn().mockResolvedValue(undefined) } as any,
      { ingestAlertMatch: jest.fn().mockResolvedValue(undefined) } as any,
    );

    await service.create(
      {
        id: 'ai-rule-event-bootstrap',
        cameraId: 'cam-queue-1',
        type: 'ai_rule_queue_threshold',
        severity: 'medium',
        ts: Date.parse('2026-05-26T10:00:00.000Z'),
        payload: {
          aiRule: {
            eventId: 'evt-ai-rule-bootstrap',
            ruleId: 'rule_queue_1',
            geometryId: 'cal_poly_queue_1',
          },
        },
      },
      'tenant-a',
    );

    expect(alertTypes.loadDefaults).toHaveBeenCalledWith('tenant-a', 'all');
    expect(alertTypes.resolve).toHaveBeenCalledTimes(2);
    expect(alertTypes.resolve).toHaveBeenLastCalledWith(
      'tenant-a',
      'ai_rule_queue_threshold',
      expect.objectContaining({ cameraId: 'cam-queue-1' }),
    );
    expect(savedDocs[0]).toEqual(
      expect.objectContaining({
        type: 'ai_rule_queue_threshold',
        category: 'operational',
      }),
    );
  });

  it.each([
    ['dto', { watchlistPersonId: ' C04-Person-AbC123 ' }, {}],
    ['dto fallback', { watchlistPersonId: ' C04-Person-AbC123 ' }, { watchlistPersonId: '' }],
    ['payload.watchlistPersonId', {}, { watchlistPersonId: ' C04-Person-AbC123 ' }],
    ['payload.personId', {}, { personId: ' C04-Person-AbC123 ' }],
    ['payload.matchedPersonId', {}, { matchedPersonId: ' C04-Person-AbC123 ' }],
    ['payload.watchlist.personId', {}, { watchlist: { personId: ' C04-Person-AbC123 ' } }],
    ['payload.watchlist.id', {}, { watchlist: { id: ' C04-Person-AbC123 ' } }],
    ['payload.watchlistPerson.id', {}, { watchlistPerson: { id: ' C04-Person-AbC123 ' } }],
    ['payload.matchedPerson.id', {}, { matchedPerson: { id: ' C04-Person-AbC123 ' } }],
  ])('preserves exact Watchlist ID from %s through admission and projections while bootstrapping taxonomy', async (_source, identity, identityPayload) => {
    const personId = 'C04-Person-AbC123';
    const savedDocs: Record<string, unknown>[] = [];
    const AlertModel: any = function AlertModel(
      this: any,
      doc: Record<string, unknown>,
    ) {
      Object.assign(this, doc);
      savedDocs.push(doc);
      this._id = { toString: () => 'alert-watchlist-default-1' };
      this.save = jest.fn().mockResolvedValue(undefined);
    };
    AlertModel.db = {
      collection: jest.fn().mockReturnValue({
        updateOne: jest.fn().mockResolvedValue(undefined),
      }),
    };
    AlertModel.findOne = jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      }),
    });

    const cameraModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          tenantId: 'tenant-a',
          id: 'cam-entry-1',
          cameraId: 'cam-entry-1',
          agentId: 'floor-a',
          siteId: 'site-a',
          name: 'Entry Camera',
        }),
      }),
    };
    const alertTypes = {
      loadDefaults: jest.fn().mockResolvedValue({ meta: { inserted: 4 } }),
      resolve: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          key: 'watchlist_match',
          label: 'Watchlist match',
          category: 'suspicious',
          defaultSeverity: 'high',
          notifications: { email: ['soc@example.com'] },
        }),
      resolveSeverity: jest.fn().mockReturnValue('high'),
    };
    const watchlistEvents = {
      resolveMatchThreshold: jest.fn().mockResolvedValue({
        resolved: true,
        thresholdApplied: 0.45,
        thresholdSource: 'person',
      }),
      ingestAlertMatch: jest.fn().mockResolvedValue(undefined),
      getPerson: jest.fn().mockImplementation(async (tenantId, id) =>
        tenantId === 'tenant-a' && id === personId ? {
        id: personId,
        name: 'Known Person',
        riskLevel: 'high',
        enabled: true,
        createdAt: '2026-05-26T00:00:00.000Z',
        similarityThreshold: 0.45,
        photoCount: 1,
        tags: ['VIP entrance'],
      } : null),
    };
    const outbox = { ensureEnqueued: jest.fn().mockResolvedValue({ created: true }) };
    const notifier = { notify: jest.fn().mockResolvedValue(undefined) };
    const service = new AppService(
      AlertModel as any,
      cameraModel as any,
      {} as any,
      {
        findOne: jest
          .fn()
          .mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
      } as any,
      alertTypes as any,
      { isEnabled: jest.fn().mockReturnValue(false) } as any,
      notifier as any,
      watchlistEvents as any,
      outbox as any,
    );

    const intake = {
      id: 'watchlist-match-bootstrap',
      cameraId: 'cam-entry-1',
      type: 'watchlist_match',
      ts: Date.parse('2026-05-26T10:00:00.000Z'),
      ...identity as object,
      payload: { ...identityPayload as object, score: 0.93 },
    };
    expect(await service.create({ ...intake, payload: { ...intake.payload, score: 0.44 } }, 'tenant-a'))
      .toEqual(expect.objectContaining({ suppressed: true, reason: 'watchlist_match_below_threshold' }));
    expect(savedDocs).toHaveLength(0);
    expect(outbox.ensureEnqueued).not.toHaveBeenCalled();
    expect(notifier.notify).not.toHaveBeenCalled();
    expect(watchlistEvents.ingestAlertMatch).not.toHaveBeenCalled();
    await service.create(
      intake,
      'tenant-a',
    );

    expect(alertTypes.loadDefaults).toHaveBeenCalledWith('tenant-a', 'all');
    expect(alertTypes.resolve).toHaveBeenLastCalledWith(
      'tenant-a',
      'watchlist_match',
      expect.objectContaining({ cameraId: 'cam-entry-1' }),
    );
    expect(savedDocs[0]).toEqual(
      expect.objectContaining({
        type: 'watchlist_match',
        category: 'suspicious',
        severity: 'high',
        watchlistPersonId: personId,
        payload: expect.objectContaining({ watchlistPersonId: personId }),
      }),
    );
    expect(watchlistEvents.getPerson).toHaveBeenCalledTimes(3);
    expect(watchlistEvents.getPerson.mock.calls).toEqual(Array(3).fill(['tenant-a', personId]));
    expect(watchlistEvents.resolveMatchThreshold.mock.calls).toEqual(Array(3).fill(['tenant-a', personId]));
    expect(notifier.notify).toHaveBeenCalledWith(expect.objectContaining({ watchlistPersonId: personId }));
    expect(outbox.ensureEnqueued).toHaveBeenLastCalledWith(expect.objectContaining({
      eventType: 'alerts.watchlist.match.requested.v2',
      payload: expect.objectContaining({ watchlistPersonId: personId, decision: 'matched' }),
    }));
    expect(watchlistEvents.ingestAlertMatch).toHaveBeenCalledWith(
      'tenant-a',
      expect.objectContaining({
        alertId: 'watchlist-match-bootstrap',
        cameraResourceId: 'cam-entry-1',
        watchlistPersonId: personId,
        evidenceState: 'none',
      }),
    );
  });

  it('refuses an unknown Watchlist tag identity before alert persistence or projection', async () => {
    const savedDocs: Record<string, unknown>[] = [];
    const AlertModel: any = function AlertModel(
      this: any,
      doc: Record<string, unknown>,
    ) {
      Object.assign(this, doc);
      savedDocs.push(doc);
      this._id = { toString: () => 'alert-watchlist-tag-only-1' };
      this.save = jest.fn().mockResolvedValue(undefined);
    };
    AlertModel.db = {
      collection: jest.fn().mockReturnValue({
        updateOne: jest.fn().mockResolvedValue(undefined),
      }),
    };
    AlertModel.findOne = jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      }),
    });

    const cameraModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          tenantId: 'tenant-a',
          id: 'cam-entry-1',
          cameraId: 'cam-entry-1',
          agentId: 'floor-a',
          siteId: 'site-a',
          name: 'Entry Camera',
        }),
      }),
    };
    const alertTypes = {
      loadDefaults: jest.fn().mockResolvedValue({ meta: { inserted: 0 } }),
      resolve: jest.fn().mockResolvedValue({
        key: 'watchlist_match',
        label: 'Watchlist match',
        category: 'suspicious',
        defaultSeverity: 'high',
      }),
      resolveSeverity: jest.fn().mockReturnValue('high'),
    };
    const watchlistEvents = {
      ingestAlertMatch: jest.fn().mockResolvedValue(undefined),
      getPerson: jest.fn().mockResolvedValue(null),
    };
    const service = new AppService(
      AlertModel as any,
      cameraModel as any,
      {} as any,
      {
        findOne: jest
          .fn()
          .mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
      } as any,
      alertTypes as any,
      { isEnabled: jest.fn().mockReturnValue(false) } as any,
      { notify: jest.fn().mockResolvedValue(undefined) } as any,
      watchlistEvents as any,
    );

    const reply = await service.create(
      {
        id: 'watchlist-tag-only',
        cameraId: 'cam-entry-1',
        type: 'watchlist_match',
        ts: Date.parse('2026-07-09T06:18:31.518Z'),
        payload: {
          score: 0.6,
          tags: [
            'biometric',
            'watchlist',
            'c8c9edf2-b73f-4cf1-8884-9c1acaa8c307',
          ],
        },
      },
      'tenant-a',
    );

    expect(reply).toEqual(expect.objectContaining({
      suppressed: true, reason: 'watchlist_person_not_found_or_wrong_tenant',
    }));
    expect(watchlistEvents.getPerson).toHaveBeenCalledWith(
      'tenant-a', 'c8c9edf2-b73f-4cf1-8884-9c1acaa8c307',
    );
    expect(watchlistEvents.ingestAlertMatch).not.toHaveBeenCalled();
    expect(savedDocs).toHaveLength(0);
  });

  it('resolves AI rule alert cameras from topology when the alerts camera cache is stale', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';

    const savedDocs: Record<string, unknown>[] = [];
    const AlertModel: any = function AlertModel(
      this: any,
      doc: Record<string, unknown>,
    ) {
      Object.assign(this, doc);
      savedDocs.push(doc);
      this._id = { toString: () => 'alert-ai-rule-topology-1' };
      this.save = jest.fn().mockResolvedValue(undefined);
    };
    AlertModel.db = {
      collection: jest.fn().mockReturnValue({
        updateOne: jest.fn().mockResolvedValue(undefined),
      }),
    };
    AlertModel.findOne = jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      }),
    });

    const cameraModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const topologySend = jest.fn().mockReturnValue(
      of({
        items: [
          {
            tenantId: 'tenant-a',
            id: 'agent-1-cam-01',
            cameraId: 'cam-01',
            agentId: 'agent-1',
            site: 'site-1',
            zoneId: 'zone-queue',
            name: 'Queue Camera',
            permitted: true,
          },
        ],
      }),
    );
    const alertTypes = {
      resolve: jest.fn().mockResolvedValue({
        key: 'ai_rule_queue_threshold',
        label: 'Queue threshold exceeded',
        category: 'operational',
        defaultSeverity: 'medium',
        thresholds: { medium: 10, high: 25 },
      }),
      resolveSeverity: jest.fn().mockReturnValue('medium'),
    };
    const service = new AppService(
      AlertModel as any,
      cameraModel as any,
      {
        findOne: jest
          .fn()
          .mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
      } as any,
      {
        findOne: jest
          .fn()
          .mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
      } as any,
      alertTypes as any,
      { isEnabled: jest.fn().mockReturnValue(false) } as any,
      { notify: jest.fn().mockResolvedValue(undefined) } as any,
      { ingestAlertMatch: jest.fn().mockResolvedValue(undefined) } as any,
    );
    (service as any).topologyClient = { send: topologySend };

    await expect(
      service.create(
        {
          id: 'ai-rule-event-agent-mismatch',
          cameraId: 'agent-1-cam-01',
          cameraName: 'Queue Camera',
          agentId: 'site-1',
          siteId: 'site-1',
          zoneId: 'zone-queue',
          type: 'ai_rule_queue_threshold',
          severity: 'medium',
          ts: Date.parse('2026-05-26T09:59:00.000Z'),
          payload: {
            aiRule: {
              eventId: 'evt-ai-rule-agent-mismatch',
              intent: 'queue_zone',
              ruleId: 'rule_queue_1',
              geometryId: 'cal_poly_queue_1',
              sourceCameraId: 'cam-01',
              criteriaHash:
                'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
              criteriaRevisionId: 'crit-queue-mismatch',
              calibrationVersion: 12,
              topologyCursor: 'cursor-queue-mismatch',
            },
          },
        },
        'tenant-a',
      ),
    ).rejects.toThrow('Alert floor/agentId "site-1" does not match camera');

    await service.create(
      {
        id: 'ai-rule-event-1',
        cameraId: 'agent-1-cam-01',
        cameraName: 'Queue Camera',
        agentId: 'agent-1',
        siteId: 'site-1',
        zoneId: 'zone-queue',
        type: 'ai_rule_queue_threshold',
        severity: 'medium',
        ts: Date.parse('2026-05-26T10:00:00.000Z'),
        payload: {
          aiRule: {
            eventId: 'evt-ai-rule-1',
            intent: 'queue_zone',
            ruleId: 'rule_queue_1',
            geometryId: 'cal_poly_queue_1',
            sourceCameraId: 'cam-01',
            criteriaHash:
              'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            criteriaRevisionId: 'crit-queue-1',
            calibrationVersion: 12,
            topologyCursor: 'cursor-queue-1',
          },
        },
      },
      'tenant-a',
    );

    expect(topologySend).toHaveBeenCalledWith(
      { cmd: 'cameras.registry' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        internalToken: 'test-internal-token',
      }),
    );
    expect(savedDocs[0]).toEqual(
      expect.objectContaining({
        tenantId: 'tenant-a',
        cameraId: 'agent-1-cam-01',
        cameraName: 'Queue Camera',
        agentId: 'agent-1',
        siteId: 'site-1',
        zoneId: 'zone-queue',
        floorId: 'agent-1',
      }),
    );
  });

  it('rejects AI rule topology camera fallback records that do not carry tenant ownership', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';

    const savedDocs: Record<string, unknown>[] = [];
    const AlertModel: any = function AlertModel(
      this: any,
      doc: Record<string, unknown>,
    ) {
      Object.assign(this, doc);
      savedDocs.push(doc);
      this._id = { toString: () => 'alert-ai-rule-topology-tenantless' };
      this.save = jest.fn().mockResolvedValue(undefined);
    };
    AlertModel.db = {
      collection: jest.fn().mockReturnValue({
        updateOne: jest.fn().mockResolvedValue(undefined),
      }),
    };
    AlertModel.findOne = jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      }),
    });

    const cameraModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const topologySend = jest.fn().mockReturnValue(
      of({
        items: [
          {
            id: 'agent-1-cam-01',
            cameraId: 'cam-01',
            agentId: 'agent-1',
            site: 'site-1',
            zoneId: 'zone-queue',
            name: 'Tenantless Queue Camera',
            permitted: true,
          },
        ],
      }),
    );
    const alertTypes = {
      resolve: jest.fn().mockResolvedValue({
        key: 'ai_rule_queue_threshold',
        label: 'Queue threshold exceeded',
        category: 'operational',
        defaultSeverity: 'medium',
        thresholds: { medium: 10, high: 25 },
      }),
      resolveSeverity: jest.fn().mockReturnValue('medium'),
    };
    const service = new AppService(
      AlertModel as any,
      cameraModel as any,
      {
        findOne: jest
          .fn()
          .mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
      } as any,
      {
        findOne: jest
          .fn()
          .mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
      } as any,
      alertTypes as any,
      { isEnabled: jest.fn().mockReturnValue(false) } as any,
      { notify: jest.fn().mockResolvedValue(undefined) } as any,
      { ingestAlertMatch: jest.fn().mockResolvedValue(undefined) } as any,
    );
    (service as any).topologyClient = { send: topologySend };

    await expect(
      service.create(
        {
          id: 'ai-rule-event-tenantless',
          cameraId: 'agent-1-cam-01',
          cameraName: 'Queue Camera',
          agentId: 'agent-1',
          siteId: 'site-1',
          zoneId: 'zone-queue',
          type: 'ai_rule_queue_threshold',
          severity: 'medium',
          ts: Date.parse('2026-05-26T10:00:00.000Z'),
          payload: {
            aiRule: {
              eventId: 'evt-ai-rule-tenantless',
              intent: 'queue_zone',
              ruleId: 'rule_queue_1',
              geometryId: 'cal_poly_queue_1',
              sourceCameraId: 'cam-01',
              criteriaHash:
                'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
              criteriaRevisionId: 'crit-queue-1',
              calibrationVersion: 12,
              topologyCursor: 'cursor-queue-1',
            },
          },
        },
        'tenant-a',
      ),
    ).rejects.toThrow('Camera "agent-1-cam-01" is not registered');

    expect(savedDocs).toHaveLength(0);
  });
});
