import { Readable } from 'node:stream';
import { Types } from 'mongoose';
import { RecordingsService } from './recordings.service';
const uploadGrantId = '00000000-0000-4000-8000-000000000001';

describe('RecordingsService tenant safety', () => {
  const makeService = (record: Record<string, unknown> | null = null) => {
    record = record ? { identityVersion: 1, ...record } : null;
    const exec = jest.fn().mockResolvedValue(record);
    const rows = record ? [record] : [];
    const recordingModel = {
      countDocuments: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(rows.length) }),
      find: jest.fn().mockReturnValue({
        lean: () => ({ exec: jest.fn().mockResolvedValue(rows) }),
      }),
      findOne: jest.fn().mockReturnValue({
        lean: () => ({ exec }),
      }),
      findOneAndUpdate: jest.fn().mockReturnValue({
        lean: () => ({ exec: jest.fn().mockResolvedValue(record ?? { id: 'rec-1' }) }),
      }),
      deleteOne: jest.fn().mockResolvedValue({ deletedCount: 1 }),
      updateOne: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      }),
    };
    const storage = {
      buildPublicUrl: jest.fn(
        (bucket: string, key: string) => `https://storage.googleapis.com/${bucket}/${key}`,
      ),
      resolveObjectKey: jest.fn().mockImplementation(async (_b: string, key: string) => key),
      isEnabled: jest.fn().mockReturnValue(false),
      deleteObject: jest.fn(),
      signObject: jest.fn(),
      hasObject: jest.fn().mockResolvedValue(false),
      inspectObjectAvailability: jest.fn().mockResolvedValue('available'),
      createReadStream: jest.fn().mockResolvedValue(Readable.from(Buffer.from('video'))),
      saveBuffer: jest.fn().mockResolvedValue(undefined),
    };
    const vaultService = {
      getSignedUrl: jest.fn(),
    };
    const mediaOwner = {
      assertIngestAllowed: jest.fn(),
      assertReadAllowed: jest.fn(),
      verifyIngest: jest.fn(async (dto, tenantId): Promise<Record<string, unknown>> => ({ reference: { tenantId, cameraId: dto.camera.id, bucketName: 'owner-bucket',
        objectKey: `tenants/${tenantId}/recordings/${dto.camera.id}/${dto.recordingId}/${uploadGrantId}/clip.mp4`, version: '7' },
        grant: { id: uploadGrantId }, sizeBytes: 10, md5Base64: '1B2M2Y8AsgTpgAmY7PhCfg==', captureFingerprint: 'capture' })),
      consumeUpload: jest.fn(async () => undefined),
    };
    const session = {};
    const siteWrites = { withActiveWrite: jest.fn(async (_tenant, _site, write) => write(session)) };

    const thumbnails = { admit: jest.fn(async () => undefined) };
    const cleanup = { remove: jest.fn().mockResolvedValue({ deleted: true, status: 'completed', operationId: 'operation-A' }), completedManual: jest.fn() };
    return {
      cleanup, thumbnails,
      service: new RecordingsService(
        recordingModel as never,
        vaultService as never,
        storage as never,
        mediaOwner as never,
        siteWrites as never,
        cleanup as never, undefined, thumbnails as never,
      ),
      recordingModel,
      storage,
      vaultService,
      mediaOwner,
      siteWrites,
      session,
    };
  };

  it('admits background thumbnail work inside the verified ingest transaction, never as a browse effect', async () => {
    const f = makeService();
    await f.service.ingest({ recordingId: 'rec-A', camera: { id: 'resource-A' }, site: { id: 'site-A' }, floor: { id: 'floor-A' }, zone: { id: 'zone-A' },
      time: { start: 1, end: 2 }, media: { uploadGrantId } }, 'tenant-A');
    expect(f.thumbnails.admit).toHaveBeenCalledWith(expect.objectContaining({ id: 'rec-1' }), f.session);
    expect(f.mediaOwner.consumeUpload).toHaveBeenCalledWith(expect.anything(), f.session);
  });

  it('persists classification only from the verified upload receipt, on initial insert', async () => {
    const f = makeService();
    const dto = { recordingId: 'rec-A', camera: { id: 'resource-A' }, site: { id: 'site-A' }, floor: { id: 'floor-A' }, zone: { id: 'zone-A' },
      time: { start: 1, end: 2 }, media: { uploadGrantId }, metadata: { captureKind: 'continuous' } };
    await f.service.ingest(dto, 'tenant-A');
    expect(f.recordingModel.findOneAndUpdate.mock.calls[0][1].$setOnInsert).not.toHaveProperty('captureKind');
    const receipt = await f.mediaOwner.verifyIngest(dto, 'tenant-A');
    f.mediaOwner.verifyIngest.mockResolvedValueOnce({ ...receipt, captureKind: 'continuous' });
    await f.service.ingest({ ...dto, captureKind: 'continuous' }, 'tenant-A');
    const update = f.recordingModel.findOneAndUpdate.mock.calls[1][1];
    expect(update.$setOnInsert.captureKind).toBe('continuous');
    expect(update).not.toHaveProperty('$set');
  });

  it('preserves mixed-case identities and stamps only owner insert provenance', async () => {
    const { service, recordingModel } = makeService();
    await service.ingest({ recordingId: ' rec-A ', camera: { id: ' resource-A ' },
      site: { id: ' site-A ' }, floor: { id: ' floor-A ' }, zone: { id: ' zone-A ' },
      time: { start: 1, end: 2 }, media: { uploadGrantId },
      metadata: { identityVersion: 99 } }, ' tenant-A ');
    const [filter, update] = recordingModel.findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual(expect.objectContaining({ tenantId: 'tenant-A', id: 'rec-A', identityVersion: 1, cameraId: 'resource-A', siteId: 'site-A', storageObjectVersion: '7', cleanupOperationId: { $exists: false } }));
    expect(update.$setOnInsert).toEqual(expect.objectContaining({ identityVersion: 1, cameraId: 'resource-A', siteId: 'site-A', floorId: 'floor-A', zoneId: 'zone-A', id: 'rec-A', meta: { identityVersion: 99 }, storageObjectVersion: '7' }));
    expect(update).not.toHaveProperty('$set');
  });

  it('conflicts atomically on an unmarked existing identity and supports a marked retry', async () => {
    const { service, recordingModel } = makeService();
    const legacy = { tenantId: 'tenant-A', id: 'rec-A', cameraId: 'resource-a', meta: { identityVersion: 1 } };
    const before = JSON.stringify(legacy);
    const input = { recordingId: 'rec-A', camera: { id: 'resource-A' }, site: { id: 'site-A' }, floor: { id: 'floor-A' },
      zone: { id: 'zone-A' }, time: { start: 1, end: 2 },
      media: { uploadGrantId } };
    recordingModel.findOneAndUpdate.mockReturnValue({ lean: () => ({ exec: jest.fn().mockRejectedValue({ code: 11000 }) }) });
    await expect(service.ingest(input, 'tenant-A')).rejects.toThrow('unverified historical recording');
    expect(recordingModel.findOneAndUpdate.mock.calls[0][0]).toEqual(expect.objectContaining({ tenantId: 'tenant-A', id: 'rec-A', identityVersion: 1, cameraId: 'resource-A', siteId: 'site-A', storageObjectVersion: '7', cleanupOperationId: { $exists: false } }));
    expect(JSON.stringify(legacy)).toBe(before);
    expect(recordingModel.updateOne).not.toHaveBeenCalled();
    recordingModel.findOneAndUpdate.mockReturnValue({ lean: () => ({ exec: jest.fn().mockResolvedValue({ ...legacy, cameraId: 'resource-A', siteId: 'site-A', identityVersion: 1 }) }) });
    await expect(service.ingest(input, 'tenant-A')).resolves.toEqual({ id: 'rec-A' });
  });

  it('reads and lists marked mixed-case identities without collapsing the scope', async () => {
    const { service, recordingModel, storage } = makeService({ tenantId: 'tenant-A', id: 'rec-A', cameraId: 'resource-A',
      vaultKey: 'tenants/tenant-A/recordings/rec-A.mp4', storageBucket: 'bucket' });
    await expect(service.getMediaMetadata('rec-A', ' tenant-A ', [' resource-A '])).resolves.toEqual(expect.objectContaining({
      id: 'rec-A', tenantId: 'tenant-A', cameraId: 'resource-A' }));
    expect(storage.resolveObjectKey).toHaveBeenCalledTimes(1);
    await service.list({ cameraId: ' resource-A ', siteId: ' site-A ', cameraIds: [' resource-A ', 'resource-a'] }, ' tenant-A ');
    expect(recordingModel.find.mock.calls[0][0]).toEqual({ tenantId: 'tenant-A', siteId: 'site-A', identityVersion: 1,
      cameraId: { $in: ['resource-A'] } });
  });

  it('denies lowercase camera grants before any storage or signing access', async () => {
    const { service, storage, vaultService } = makeService({ id: 'rec-A', cameraId: 'resource-A' });
    for (const read of [() => service.get('rec-A', 'tenant-A', ['resource-a']),
      () => service.getMediaMetadata('rec-A', 'tenant-A', ['resource-a']),
      () => service.getSignedUrl('rec-A', 60, 'tenant-A', ['resource-a']),
      () => service.getThumbnailMetadata('rec-A', 'tenant-A', ['resource-a']),
      () => service.delete('rec-A', 'tenant-A', ['resource-a'])]) {
      await expect(read()).rejects.toThrow(/^Recording not found$/);
    }
    expect(storage.resolveObjectKey).not.toHaveBeenCalled();
    expect(storage.deleteObject).not.toHaveBeenCalled();
    expect(vaultService.getSignedUrl).not.toHaveBeenCalled();
  });

  it('hides unmarked identities across every shared read without modifying rows or media', async () => {
    const legacy = { id: 'rec-A', cameraId: 'resource-a', identityVersion: undefined };
    const { service, storage, recordingModel } = makeService(legacy);
    for (const read of [() => service.get('rec-A', 'tenant-A'), () => service.getById('rec-A', 'tenant-A'),
      () => service.getMediaMetadata('rec-A', 'tenant-A'), () => service.getSignedUrl('rec-A', 60, 'tenant-A'),
      () => service.getThumbnailMetadata('rec-A', 'tenant-A'), () => service.delete('rec-A', 'tenant-A')]) {
      await expect(read()).rejects.toThrow('not found');
    }
    expect(recordingModel.updateOne).not.toHaveBeenCalled();
    expect(recordingModel.deleteOne).not.toHaveBeenCalled();
    expect(storage.resolveObjectKey).not.toHaveBeenCalled();
    expect(legacy).toEqual({ id: 'rec-A', cameraId: 'resource-a', identityVersion: undefined });
  });

  it.each([[[]], [['resource-A']]])('intersects an explicit foreign camera with scope %j', async (cameraIds) => {
    const { service, recordingModel } = makeService();
    await service.list({ cameraId: 'resource-B', cameraIds }, 'tenant-A');
    expect(recordingModel.find.mock.calls[0][0]).toEqual(expect.objectContaining({ identityVersion: 1, cameraId: { $in: [] } }));
    expect(recordingModel.countDocuments).toHaveBeenCalledWith(expect.objectContaining({ identityVersion: 1, cameraId: { $in: [] } }));
  });

  it('scopes exact metadata reads to the tenant and refuses an unauthorized camera', async () => {
    const { service, recordingModel } = makeService({ id: 'rec-1', cameraId: 'site-camera-1' });
    await expect(service.get('rec-1', 'tenant-a', ['site-camera-2'])).rejects.toThrow('not found');
    expect(recordingModel.findOne).toHaveBeenCalledWith({ tenantId: 'tenant-a', id: 'rec-1', identityVersion: 1 });
    const missing = makeService();
    await expect(missing.service.get('rec-1', 'tenant-b', ['site-camera-1'])).rejects.toThrow(
      'not found',
    );
    expect(missing.recordingModel.findOne).toHaveBeenCalledWith({
      tenantId: 'tenant-b',
      id: 'rec-1',
      identityVersion: 1,
    });
  });

  it('stores recording media only when the object key is tenant-scoped', async () => {
    const { service, recordingModel, session, siteWrites } = makeService({ id: 'rec-1' });

    await service.ingest(
      {
        recordingId: 'rec-1',
        camera: { id: 'floor-1-cam-1' },
        site: { id: 'site-a' },
        floor: { id: 'floor-1' },
        zone: { id: 'zone-1' },
        time: { start: 1, end: 2 },
        media: { uploadGrantId },
      },
      ' tenant-a ',
    );

    expect(recordingModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'rec-1', tenantId: 'tenant-a', identityVersion: 1, cameraId: 'floor-1-cam-1', siteId: 'site-a', storageObjectVersion: '7', cleanupOperationId: { $exists: false } }),
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({ identityVersion: 1,
        tenantId: 'tenant-a',
        vaultKey: `tenants/tenant-a/recordings/floor-1-cam-1/rec-1/${uploadGrantId}/clip.mp4`,
        storageBucket: 'owner-bucket', storageObjectVersion: '7', sizeBytes: 10,
        }),
      }),
      { upsert: true, new: true, setDefaultsOnInsert: true, session },
    );
    expect(siteWrites.withActiveWrite).toHaveBeenCalledWith('tenant-a', 'site-a', expect.any(Function));
  });

  it('rejects short camera ids instead of constructing a canonical identity', async () => {
    const { service, recordingModel } = makeService({ id: 'recording-1' });

    await expect(
      service.ingest(
        {
          recordingId: 'recording-1',
          camera: { id: 'cam-02', name: 'Entrance Camera' },
          floor: { id: 'full-screen-cinemas-ground', name: 'Ground' },
          zone: { id: 'full-screen-cinemas-ground-entrance', name: 'Entrance' },
          time: { start: 1780000000000, end: 1780000060000 },
          media: {
            bucket: 'recordings-bucket',
            objectKey:
              'tenants/kgf-studio/recordings/full-screen-cinemas-ground-cam-02/recording-1/clip.mp4',
          },
        },
        'kgf-studio',
      ),
    ).rejects.toThrow('registered camera resourceId is required');

    expect(recordingModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects recording ingest when the object key belongs outside the tenant scope', async () => {
    const { service, recordingModel } = makeService();

    await expect(
      service.ingest(
        {
          recordingId: 'rec-1',
          camera: { id: 'floor-1-cam-1' },
          site: { id: 'site-a' },
          floor: { id: 'floor-1' },
          zone: { id: 'zone-1' },
          time: { start: 1, end: 2 },
          media: {
            bucket: 'recordings-bucket',
            objectKey: 'tenants/tenant-b/recordings/floor-1-cam-1/rec-1.mp4',
          },
        },
        'tenant-a',
      ),
    ).rejects.toThrow(/outside tenant scope/i);
    expect(recordingModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects recording ingest when publicUrl points at another object', async () => {
    const { service, recordingModel } = makeService();

    await expect(
      service.ingest(
        {
          recordingId: 'rec-1',
          camera: { id: 'floor-1-cam-1' },
          site: { id: 'site-a' },
          floor: { id: 'floor-1' },
          zone: { id: 'zone-1' },
          time: { start: 1, end: 2 },
          media: {
            bucket: 'recordings-bucket',
            objectKey: 'tenants/tenant-a/recordings/floor-1-cam-1/rec-1.mp4',
            publicUrl:
              'https://storage.googleapis.com/recordings-bucket/tenants/tenant-b/recordings/floor-1-cam-1/rec-1.mp4',
          },
        },
        'tenant-a',
      ),
    ).rejects.toThrow(/publicUrl must reference the same tenant-scoped object/i);
    expect(recordingModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('does not return a persisted publicUrl when the stored media key is outside tenant scope', async () => {
    const { service, storage, vaultService } = makeService({
      id: 'rec-1',
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      storageBucket: 'recordings-bucket',
      vaultKey: 'tenants/tenant-b/recordings/floor-1-cam-1/rec-1.mp4',
      publicUrl:
        'https://storage.googleapis.com/recordings-bucket/tenants/tenant-b/recordings/floor-1-cam-1/rec-1.mp4',
    });

    await expect(service.getSignedUrl('rec-1', 300, 'tenant-a')).rejects.toThrow(
      /outside tenant scope/i,
    );
    expect(storage.signObject).not.toHaveBeenCalled();
    expect(vaultService.getSignedUrl).not.toHaveBeenCalled();
  });

  it('rejects signing when storage resolution returns an object outside tenant scope', async () => {
    const { service, storage } = makeService({
      id: 'rec-1',
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      storageBucket: 'recordings-bucket',
      vaultKey: 'tenants/tenant-a/recordings/floor-1-cam-1/rec-1.mp4',
    });
    storage.isEnabled.mockReturnValue(true);
    storage.resolveObjectKey.mockResolvedValue(
      'tenants/tenant-b/recordings/floor-1-cam-1/rec-1.mp4',
    );

    await expect(service.getSignedUrl('rec-1', 300, 'tenant-a')).rejects.toThrow(
      /outside tenant scope/i,
    );
    expect(storage.signObject).not.toHaveBeenCalled();
  });

  it('returns tenant-scoped recording media metadata for proxy streaming', async () => {
    const { service, storage } = makeService({
      id: 'rec-1',
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      storageBucket: 'recordings-bucket',
      vaultKey: 'tenants/tenant-a/recordings/floor-1-cam-1/rec-1.mp4',
    });

    await expect(service.getMediaMetadata('rec-1', 'tenant-a', ['cam-1'])).resolves.toEqual({
      id: 'rec-1',
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      bucket: 'recordings-bucket',
      objectKey: 'tenants/tenant-a/recordings/floor-1-cam-1/rec-1.mp4',
      contentType: 'video/mp4',
      fileName: 'rec-1.mp4',
    });
    expect(storage.resolveObjectKey).toHaveBeenCalledWith(
      'recordings-bucket',
      'tenants/tenant-a/recordings/floor-1-cam-1/rec-1.mp4',
    );
    expect(storage.inspectObjectAvailability).not.toHaveBeenCalled();
  });

  it.each(['available', 'missing', 'unknown'] as const)('optionally reports owner object availability: %s', async (availability) => {
    const { service, storage } = makeService({ id: 'rec-1', tenantId: 'tenant-a', cameraId: 'cam-1',
      storageBucket: 'recordings-bucket', vaultKey: 'tenants/tenant-a/recordings/rec-1.mp4' });
    storage.inspectObjectAvailability.mockResolvedValue(availability);
    await expect(service.getMediaMetadata('rec-1', 'tenant-a', ['cam-1'], true)).resolves.toMatchObject({
      id: 'rec-1', tenantId: 'tenant-a', cameraId: 'cam-1', availability,
    });
    expect(storage.inspectObjectAvailability).toHaveBeenCalledWith('recordings-bucket', 'tenants/tenant-a/recordings/rec-1.mp4');
  });

  it('returns unknown when an authorized availability probe fails or exceeds 500ms', async () => {
    jest.useFakeTimers();
    try {
      const { service, storage } = makeService({ id: 'rec-1', tenantId: 'tenant-a', cameraId: 'cam-1',
        storageBucket: 'recordings-bucket', vaultKey: 'tenants/tenant-a/recordings/rec-1.mp4' });
      storage.inspectObjectAvailability.mockRejectedValueOnce(new Error('storage unavailable'));
      await expect(service.getMediaMetadata('rec-1', 'tenant-a', ['cam-1'], true)).resolves.toHaveProperty('availability', 'unknown');
      expect(jest.getTimerCount()).toBe(0);
      storage.inspectObjectAvailability.mockImplementationOnce(() => new Promise(() => {}));
      const pending = service.getMediaMetadata('rec-1', 'tenant-a', ['cam-1'], true);
      await jest.advanceTimersByTimeAsync(499);
      expect(jest.getTimerCount()).toBe(1);
      await jest.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toHaveProperty('availability', 'unknown');
      expect(jest.getTimerCount()).toBe(0);
    } finally { jest.useRealTimers(); }
  });

  it('never probes storage before tenant, camera and media ownership authorization', async () => {
    const row = { id: 'rec-1', tenantId: 'tenant-a', cameraId: 'cam-1', storageBucket: 'recordings-bucket',
      vaultKey: 'tenants/tenant-a/recordings/rec-1.mp4' };
    const denied = makeService(row);
    await expect(denied.service.getMediaMetadata('rec-1', 'tenant-a', [], true)).rejects.toThrow('not found');
    expect(denied.storage.resolveObjectKey).not.toHaveBeenCalled();
    expect(denied.storage.inspectObjectAvailability).not.toHaveBeenCalled();
    const absent = makeService(null);
    await expect(absent.service.getMediaMetadata('rec-1', 'tenant-b', ['cam-1'], true)).rejects.toThrow('not found');
    expect(absent.recordingModel.findOne).toHaveBeenCalledWith({ id: 'rec-1', tenantId: 'tenant-b', identityVersion: 1 });
    expect(absent.storage.inspectObjectAvailability).not.toHaveBeenCalled();
    const blocked = makeService(row);
    blocked.mediaOwner.assertReadAllowed.mockImplementation(() => { throw new Error('owner denied'); });
    await expect(blocked.service.getMediaMetadata('rec-1', 'tenant-a', ['cam-1'], true)).rejects.toThrow('owner denied');
    expect(blocked.storage.resolveObjectKey).not.toHaveBeenCalled();
    expect(blocked.storage.inspectObjectAvailability).not.toHaveBeenCalled();
    const foreign = makeService({ ...row, vaultKey: 'tenants/tenant-b/clip.mp4' });
    await expect(foreign.service.getMediaMetadata('rec-1', 'tenant-a', ['cam-1'], true)).rejects.toThrow('outside tenant scope');
    expect(foreign.storage.resolveObjectKey).not.toHaveBeenCalled();
    expect(foreign.storage.inspectObjectAvailability).not.toHaveBeenCalled();
  });

  it('returns cached tenant-scoped thumbnail metadata when the thumbnail object already exists', async () => {
    const { service, storage, recordingModel } = makeService({
      id: 'rec-1',
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      storageBucket: 'recordings-bucket',
      vaultKey: 'tenants/tenant-a/recordings/cam-1/rec-1/clip.mp4',
      thumbnailBucket: 'recordings-bucket',
      thumbnailKey: 'tenants/tenant-a/recordings/cam-1/rec-1/thumbnail.jpg',
    });
    storage.hasObject.mockResolvedValue(true);

    await expect(service.getThumbnailMetadata('rec-1', 'tenant-a', ['cam-1'])).resolves.toEqual({
      id: 'rec-1',
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      bucket: 'recordings-bucket',
      objectKey: 'tenants/tenant-a/recordings/cam-1/rec-1/thumbnail.jpg',
      contentType: 'image/jpeg',
      fileName: 'thumbnail.jpg',
    });
    expect(storage.createReadStream).not.toHaveBeenCalled();
    expect(storage.saveBuffer).not.toHaveBeenCalled();
    expect(recordingModel.updateOne).not.toHaveBeenCalled();
  });

  it('returns unavailable for a missing still without reading video or mutating state', async () => {
    const { service, storage, recordingModel } = makeService({
      id: 'rec-1', tenantId: 'tenant-a', cameraId: 'cam-1',
      storageBucket: 'recordings-bucket',
      vaultKey: 'tenants/tenant-a/recordings/cam-1/rec-1/clip.mp4',
    });
    const extract = jest.spyOn(service as never, 'extractJpegThumbnail' as never);
    await expect(service.getThumbnailMetadata('rec-1', 'tenant-a', ['cam-1']))
      .rejects.toThrow(/thumbnail unavailable/i);
    expect(storage.hasObject).toHaveBeenCalledWith('recordings-bucket',
      'tenants/tenant-a/recordings/cam-1/rec-1/thumbnail.jpg');
    expect(storage.createReadStream).not.toHaveBeenCalled();
    expect(extract).not.toHaveBeenCalled();
    expect(storage.saveBuffer).not.toHaveBeenCalled();
    expect(recordingModel.updateOne).not.toHaveBeenCalled();
  });

  it('reads an owner-approved legacy bucket still without a generation write gate', async () => {
    const previousBucket = process.env.GCS_RECORDINGS_BUCKET;
    process.env.GCS_RECORDINGS_BUCKET = 'recordings-bucket';
    const { service, storage, recordingModel, mediaOwner } = makeService({
      id: 'rec-1', tenantId: 'tenant-a', cameraId: 'cam-1',
      storageBucket: 'legacy-recordings-bucket',
      vaultKey: 'tenants/tenant-a/recordings/cam-1/rec-1/clip.mp4',
      thumbnailBucket: 'legacy-recordings-bucket',
      thumbnailKey: 'tenants/tenant-a/recordings/cam-1/rec-1/thumbnail.jpg',
    });
    storage.hasObject.mockResolvedValue(true);
    try {
      await expect(service.getThumbnailMetadata('rec-1', 'tenant-a', ['cam-1']))
        .resolves.toEqual(expect.objectContaining({ bucket: 'legacy-recordings-bucket',
          objectKey: 'tenants/tenant-a/recordings/cam-1/rec-1/thumbnail.jpg' }));
      expect(mediaOwner.assertReadAllowed).toHaveBeenCalledWith('legacy-recordings-bucket');
      expect(storage.createReadStream).not.toHaveBeenCalled();
      expect(storage.saveBuffer).not.toHaveBeenCalled();
      expect(recordingModel.updateOne).not.toHaveBeenCalled();
    } finally {
      if (previousBucket === undefined) delete process.env.GCS_RECORDINGS_BUCKET;
      else process.env.GCS_RECORDINGS_BUCKET = previousBucket;
    }
  });

  it('rejects a foreign thumbnail bucket without reading or writing it', async () => {
    const { service, storage, recordingModel } = makeService({
      id: 'rec-1', tenantId: 'tenant-a', cameraId: 'cam-1',
      storageBucket: 'recordings-bucket',
      vaultKey: 'tenants/tenant-a/recordings/cam-1/rec-1/clip.mp4',
      thumbnailBucket: 'foreign-bucket',
      thumbnailKey: 'tenants/tenant-a/recordings/cam-1/rec-1/thumbnail.jpg',
    });
    await expect(service.getThumbnailMetadata('rec-1', 'tenant-a', ['cam-1']))
      .rejects.toThrow(/thumbnail unavailable/i);
    expect(storage.hasObject).not.toHaveBeenCalledWith('foreign-bucket',
      'tenants/tenant-a/recordings/cam-1/rec-1/thumbnail.jpg');
    expect(storage.createReadStream).not.toHaveBeenCalled();
    expect(storage.saveBuffer).not.toHaveBeenCalled();
    expect(recordingModel.updateOne).not.toHaveBeenCalled();
  });

  it('uses a legacy derived still without updating recording metadata', async () => {
    const { service, storage, recordingModel } = makeService({
      id: 'rec-1', tenantId: 'tenant-a', cameraId: 'cam-1',
      storageBucket: 'recordings-bucket',
      vaultKey: 'tenants/tenant-a/recordings/cam-1/rec-1/clip.mp4',
    });
    storage.hasObject.mockResolvedValue(true);
    await expect(service.getThumbnailMetadata('rec-1', 'tenant-a', ['cam-1']))
      .resolves.toEqual(expect.objectContaining({ bucket: 'recordings-bucket',
        objectKey: 'tenants/tenant-a/recordings/cam-1/rec-1/thumbnail.jpg' }));
    expect(storage.createReadStream).not.toHaveBeenCalled();
    expect(storage.saveBuffer).not.toHaveBeenCalled();
    expect(recordingModel.updateOne).not.toHaveBeenCalled();
  });

  it('never looks up a cached still belonging to another tenant', async () => {
    const { service, storage, recordingModel } = makeService({
      id: 'rec-1', tenantId: 'tenant-a', cameraId: 'cam-1',
      storageBucket: 'recordings-bucket',
      vaultKey: 'tenants/tenant-a/recordings/cam-1/rec-1/clip.mp4',
      thumbnailBucket: 'recordings-bucket',
      thumbnailKey: 'tenants/tenant-b/recordings/cam-1/rec-1/thumbnail.jpg',
    });
    await expect(service.getThumbnailMetadata('rec-1', 'tenant-a', ['cam-1']))
      .rejects.toThrow(/thumbnail unavailable/i);
    expect(storage.hasObject).not.toHaveBeenCalledWith('recordings-bucket',
      'tenants/tenant-b/recordings/cam-1/rec-1/thumbnail.jpg');
    expect(storage.createReadStream).not.toHaveBeenCalled();
    expect(storage.saveBuffer).not.toHaveBeenCalled();
    expect(recordingModel.updateOne).not.toHaveBeenCalled();
  });

  it('enforces the current owner read policy before looking up a cached still', async () => {
    const { service, storage, mediaOwner, recordingModel } = makeService({
      id: 'rec-1', tenantId: 'tenant-a', cameraId: 'cam-1',
      storageBucket: 'legacy-recordings-bucket',
      vaultKey: 'tenants/tenant-a/recordings/cam-1/rec-1/clip.mp4',
      thumbnailBucket: 'legacy-recordings-bucket',
      thumbnailKey: 'tenants/tenant-a/recordings/cam-1/rec-1/thumbnail.jpg',
    });
    mediaOwner.assertReadAllowed.mockImplementation(() => { throw new Error('owner denied'); });
    await expect(service.getThumbnailMetadata('rec-1', 'tenant-a', ['cam-1'])).rejects.toThrow('owner denied');
    expect(storage.hasObject).not.toHaveBeenCalled();
    expect(storage.createReadStream).not.toHaveBeenCalled();
    expect(recordingModel.updateOne).not.toHaveBeenCalled();
  });
  it('rejects recording media metadata when the object key belongs to another tenant', async () => {
    const { service, storage } = makeService({
      id: 'rec-1',
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      storageBucket: 'recordings-bucket',
      vaultKey: 'tenants/tenant-a/recordings/floor-1-cam-1/rec-1.mp4',
    });
    storage.resolveObjectKey.mockResolvedValue(
      'tenants/tenant-b/recordings/floor-1-cam-1/rec-1.mp4',
    );

    await expect(service.getMediaMetadata('rec-1', 'tenant-a', ['cam-1'])).rejects.toThrow(
      /outside tenant scope/i,
    );
  });

  it('routes deletion through persisted cleanup authority without resolving a replacement storage alias', async () => {
    const { service, cleanup, storage, recordingModel } = makeService({ id: 'rec-1', tenantId: 'tenant-a', cameraId: 'resource-A',
      storageBucket: 'old-bucket', vaultKey: 'tenants/tenant-a/recordings/resource-A/rec-1.mp4' });
    const actor = { principalId: 'human-A', assertion: 'proof', authorizedUntil: Date.now() + 29_000 };
    await expect(service.delete('rec-1', 'tenant-a', ['resource-A'], actor)).resolves.toMatchObject({ status: 'completed' });
    expect(cleanup.remove).toHaveBeenCalledWith(expect.objectContaining({ storageBucket: 'old-bucket' }), { mode: 'manual', actor });
    expect(storage.resolveObjectKey).not.toHaveBeenCalled();
    expect(storage.deleteObject).not.toHaveBeenCalled();
    expect(recordingModel.deleteOne).not.toHaveBeenCalled();
  });

  it('redacts historical list/get media metadata when the stored key is outside tenant scope', async () => {
    const { service } = makeService({
      id: 'rec-1',
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      cameraName: 'Camera 1',
      floorId: 'floor-1',
      floorName: 'Floor 1',
      zoneId: 'zone-1',
      zoneName: 'Zone 1',
      tStart: 1,
      tEnd: 2,
      vaultKey: 'tenants/tenant-b/recordings/floor-1-cam-1/rec-1.mp4',
    });

    const item = await service.getById('rec-1', 'tenant-a');

    expect(item.tenantId).toBe('tenant-a');
    expect(item.vaultKey).toBe('');
    expect(item.hasMedia).toBe(false);
  });

  it('preserves tenant, canonical recording, camera scope and actor when delegating deletion', async () => {
    const { service, cleanup, recordingModel } = makeService({ id: 'rec-1', tenantId: 'tenant-a', cameraId: 'resource-A', vaultKey: 'tenants/tenant-a/recordings/rec-1.mp4' });
    const actor = { principalId: 'human-A', assertion: 'proof', authorizedUntil: Date.now() + 29_000 };
    await service.delete('rec-1', 'tenant-a', ['resource-A'], actor);
    expect(cleanup.remove).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', id: 'rec-1', cameraId: 'resource-A' }), { mode: 'manual', actor });
    expect(recordingModel.deleteOne).not.toHaveBeenCalled();
  });

  it('uses canonical camera, site, overlap, page, and order filters without ID construction', async () => {
    const { service, recordingModel } = makeService({
      id: 'rec-1',
      tenantId: 'tenant-a',
      cameraId: 'site-a-floor-1-cam-1',
      siteId: 'site-a',
      tStart: 120,
      tEnd: 180,
      vaultKey: 'tenants/tenant-a/recordings/site-a-floor-1-cam-1/rec-1.mp4',
    });

    await service.list(
      {
        page: 2,
        limit: 10,
        siteId: 'site-a',
        cameraResourceId: 'site-a-floor-1-cam-1',
        from: 100,
        to: 200,
        order: 'startedAt_asc',
      },
      'tenant-a',
    );

    const filter = {
      tenantId: 'tenant-a',
      identityVersion: 1,
      siteId: 'site-a',
      cameraId: 'site-a-floor-1-cam-1',
      tEnd: { $gte: 100 },
      tStart: { $lte: 200 },
    };
    expect(recordingModel.countDocuments).toHaveBeenCalledWith(filter);
    expect(recordingModel.find).toHaveBeenCalledWith(filter, undefined, {
      skip: 10,
      limit: 10,
      sort: { tStart: 1, id: 1, _id: 1 },
    });
  });

  it('filters the complete authorized set before paging and uses stable identity ties', async () => {
    const { service, recordingModel } = makeService();
    const row = { tenantId: 'tenant-a', siteId: 'site-a', cameraId: 'resource-a', floorId: 'floor-a', zoneId: 'zone-a', identityVersion: 1, tStart: 100, tEnd: 200, vaultKey: '' };
    const rows = [
      { ...row, id: 'rec-c', _id: '3' }, { ...row, id: 'rec-a', _id: '1' }, { ...row, id: 'rec-b', _id: '2' },
      { ...row, id: 'boundary', _id: '4', tStart: -100, tEnd: 0 },
      { ...row, id: 'after', tStart: 201, tEnd: 300 },
      { ...row, id: 'other-tenant', tenantId: 'tenant-b' }, { ...row, id: 'other-site', siteId: 'site-b' },
      { ...row, id: 'other-camera', cameraId: 'resource-b' }, { ...row, id: 'other-floor', floorId: 'floor-b' },
      { ...row, id: 'other-zone', zoneId: 'zone-b' }, { ...row, id: 'unverified', identityVersion: 0 },
    ];
    const filter = { tenantId: 'tenant-a', identityVersion: 1, siteId: 'site-a', floorId: 'floor-a', zoneId: 'zone-a',
      cameraId: { $in: ['resource-a'] }, tEnd: { $gte: 0 }, tStart: { $lte: 200 } };
    const matches = (candidate: Record<string, unknown>, criteria: Record<string, unknown>) => Object.entries(criteria).every(([key, value]) => {
      if (value && typeof value === 'object') {
        const condition = value as { $in?: unknown[]; $gte?: number; $lte?: number };
        if (condition.$in) return condition.$in.includes(candidate[key]);
        if (condition.$gte !== undefined) return Number(candidate[key]) >= condition.$gte;
        if (condition.$lte !== undefined) return Number(candidate[key]) <= condition.$lte;
      }
      return candidate[key] === value;
    });
    recordingModel.countDocuments.mockImplementation(criteria => ({ exec: jest.fn().mockResolvedValue(rows.filter(candidate => matches(candidate, criteria)).length) }));
    recordingModel.find.mockImplementation((criteria, _projection, options) => ({ lean: () => ({ exec: jest.fn().mockResolvedValue(
      rows.filter(candidate => matches(candidate, criteria)).sort((a, b) => {
        for (const [key, direction] of Object.entries(options.sort)) {
          const left = (a as Record<string, unknown>)[key] as string | number;
          const right = (b as Record<string, unknown>)[key] as string | number;
          if (left !== right) return (left < right ? -1 : 1) * Number(direction);
        }
        return 0;
      }).slice(options.skip, options.skip + options.limit),
    ) }) }));
    const query = { limit: 2, siteId: 'site-a', floorId: 'floor-a', zoneId: 'zone-a', cameraIds: ['resource-a'], from: 0, to: 200 };
    const first = await service.list({ ...query, page: 1 }, 'tenant-a');
    const second = await service.list({ ...query, page: 2 }, 'tenant-a');
    const exhausted = await service.list({ ...query, page: 3 }, 'tenant-a');
    expect(first.data.map(item => item.id)).toEqual(['rec-a', 'rec-b']);
    expect(second.data.map(item => item.id)).toEqual(['rec-c', 'boundary']);
    expect(exhausted.data).toEqual([]);
    expect(first.meta).toMatchObject({ page: 1, limit: 2, total: 4, totalPages: 2, hasNext: true, hasNextPage: true });
    expect(second.meta).toMatchObject({ page: 2, limit: 2, total: 4, hasNext: false, hasNextPage: false });
    expect(exhausted.meta).toMatchObject({ page: 3, total: 4, hasNextPage: false });
    expect(recordingModel.countDocuments).toHaveBeenCalledWith(filter);
    expect(recordingModel.find).toHaveBeenNthCalledWith(2, filter, undefined, { skip: 2, limit: 2, sort: { tStart: -1, id: 1, _id: 1 } });
  });

  it('keeps inclusive UTC overlap across midnight and the internal effective limit truthful', async () => {
    const { service, recordingModel } = makeService();
    const from = Date.parse('2026-11-07T23:59:00Z');
    const to = Date.parse('2026-11-08T00:01:00Z');
    const result = await service.list({ page: 1, limit: 200, from, to, floorId: ' floor-a ', zoneId: ' zone-a ' }, 'tenant-a');
    expect(recordingModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', identityVersion: 1, floorId: 'floor-a', zoneId: 'zone-a',
      tEnd: { $gte: from }, tStart: { $lte: to } }, undefined, { skip: 0, limit: 100, sort: { tStart: -1, id: 1, _id: 1 } });
    expect(result.meta).toMatchObject({ page: 1, limit: 100, total: 0, hasNext: false, hasNextPage: false });
  });

  it('returns a stable unavailable error when the recordings database query fails', async () => {
    const { service, recordingModel } = makeService();
    recordingModel.countDocuments.mockReturnValue({
      exec: jest.fn().mockRejectedValue(new Error('mongo connection closed')),
    });

    await expect(
      service.list({ page: 1, limit: 20, order: 'startedAt_desc' }, 'tenant-a'),
    ).rejects.toThrow('recordings store is unavailable');
  });
});

describe('RecordingsService.purgeTenant truthful bounded progress', () => {
  function fixture(pages: unknown[][]) {
    let page = 0;
    const recordingModel = { find: jest.fn(() => ({ limit: () => ({ lean: () => ({ exec: async () => pages[page++] ?? [] }) }) })) };
    const cleanup = { remove: jest.fn().mockResolvedValue({ deleted: true, status: 'completed' }),
      finishTenantPurge: jest.fn().mockResolvedValue({ complete: true, deletedIntents: 1, deletedPolicies: 1 }) };
    const service = new RecordingsService(recordingModel as never, {} as never, {} as never, undefined, undefined, cleanup as never);
    return { service, recordingModel, cleanup };
  }
  it('scopes every page to the exact tenant and completes only after durable byte disposition and auxiliary cleanup', async () => {
    const row = { id: 'rec-A', tenantId: 'tenant-A' };
    const f = fixture([[row], []]);
    expect(await f.service.purgeTenant('tenant-A', 'operation-A')).toEqual({ deleted: 1, complete: true, deletedIntents: 1, deletedPolicies: 1 });
    expect(f.recordingModel.find).toHaveBeenNthCalledWith(1, { tenantId: 'tenant-A' });
    expect(f.cleanup.remove).toHaveBeenCalledWith(row, { mode: 'tenant_purge', purgeId: 'operation-A', deadline: expect.any(Number) });
    expect(f.cleanup.finishTenantPurge).toHaveBeenCalledWith('tenant-A', 'operation-A', expect.any(Number));
  });
  it('reports incomplete on byte failure and preserves successful progress without deleting the failed metadata', async () => {
    const f = fixture([[{ id: 'rec-A' }, { id: 'rec-B' }]]);
    f.cleanup.remove.mockResolvedValueOnce({ deleted: true, status: 'completed' }).mockResolvedValueOnce({ deleted: false, status: 'pending' });
    expect(await f.service.purgeTenant('tenant-A', 'operation-A')).toEqual({ deleted: 1, complete: false });
    expect(f.cleanup.finishTenantPurge).not.toHaveBeenCalled();
  });
  it('keeps a zero-row re-drive subject to current purge authorization and unresolved-intent checks', async () => {
    const f = fixture([[]]);
    f.cleanup.finishTenantPurge.mockRejectedValueOnce(new Error('not authorized'));
    await expect(f.service.purgeTenant('tenant-A', 'operation-A')).rejects.toThrow('not authorized');
  });
});
