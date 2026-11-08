import { Readable } from 'node:stream';
import { Types } from 'mongoose';
import { RecordingsService } from './recordings.service';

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
    };
    const session = {};
    const siteWrites = { withActiveWrite: jest.fn(async (_tenant, _site, write) => write(session)) };

    return {
      service: new RecordingsService(
        recordingModel as never,
        vaultService as never,
        storage as never,
        mediaOwner as never,
        siteWrites as never,
      ),
      recordingModel,
      storage,
      vaultService,
      mediaOwner,
      siteWrites,
      session,
    };
  };

  it('preserves mixed-case identities and stamps only owner insert provenance', async () => {
    const { service, recordingModel } = makeService();
    await service.ingest({ recordingId: ' rec-A ', camera: { id: ' resource-A ' },
      site: { id: ' site-A ' }, floor: { id: ' floor-A ' }, zone: { id: ' zone-A ' },
      time: { start: 1, end: 2 }, media: { bucket: 'bucket', objectKey: 'tenants/tenant-A/recordings/rec-A.mp4' },
      metadata: { identityVersion: 99 } }, ' tenant-A ');
    const [filter, update] = recordingModel.findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual({ tenantId: 'tenant-A', id: 'rec-A', identityVersion: 1, cameraId: 'resource-A', siteId: 'site-A' });
    expect(update).toEqual(expect.objectContaining({ $setOnInsert: { identityVersion: 1 },
      $set: expect.objectContaining({ cameraId: 'resource-A', siteId: 'site-A', floorId: 'floor-A', zoneId: 'zone-A',
        id: 'rec-A', meta: { identityVersion: 99 } }) }));
    expect(update.$set).not.toHaveProperty('identityVersion');
  });

  it('conflicts atomically on an unmarked existing identity and supports a marked retry', async () => {
    const { service, recordingModel } = makeService();
    const legacy = { tenantId: 'tenant-A', id: 'rec-A', cameraId: 'resource-a', meta: { identityVersion: 1 } };
    const before = JSON.stringify(legacy);
    const input = { recordingId: 'rec-A', camera: { id: 'resource-A' }, site: { id: 'site-A' }, floor: { id: 'floor-A' },
      zone: { id: 'zone-A' }, time: { start: 1, end: 2 },
      media: { bucket: 'bucket', objectKey: 'tenants/tenant-A/recordings/rec-A.mp4' } };
    recordingModel.findOneAndUpdate.mockReturnValue({ lean: () => ({ exec: jest.fn().mockRejectedValue({ code: 11000 }) }) });
    await expect(service.ingest(input, 'tenant-A')).rejects.toThrow('unverified historical recording');
    expect(recordingModel.findOneAndUpdate.mock.calls[0][0]).toEqual({ tenantId: 'tenant-A', id: 'rec-A', identityVersion: 1, cameraId: 'resource-A', siteId: 'site-A' });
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
        media: {
          bucket: 'recordings-bucket',
          objectKey: 'tenants/tenant-a/recordings/floor-1-cam-1/rec-1.mp4',
          publicUrl:
            'https://storage.googleapis.com/recordings-bucket/tenants/tenant-a/recordings/floor-1-cam-1/rec-1.mp4',
        },
      },
      ' tenant-a ',
    );

    expect(recordingModel.findOneAndUpdate).toHaveBeenCalledWith(
      { id: 'rec-1', tenantId: 'tenant-a', identityVersion: 1, cameraId: 'floor-1-cam-1', siteId: 'site-a' },
      expect.objectContaining({
        $setOnInsert: { identityVersion: 1 },
        $set: expect.objectContaining({
        tenantId: 'tenant-a',
        vaultKey: 'tenants/tenant-a/recordings/floor-1-cam-1/rec-1.mp4',
        publicUrl:
          'https://storage.googleapis.com/recordings-bucket/tenants/tenant-a/recordings/floor-1-cam-1/rec-1.mp4',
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

  it('rejects deletion when storage resolution returns an object outside tenant scope', async () => {
    const { service, storage, recordingModel } = makeService({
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

    await expect(service.delete('rec-1', 'tenant-a')).rejects.toThrow(/outside tenant scope/i);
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

  it('deletes by tenantId + id', async () => {
    const { service, recordingModel } = makeService({
      id: 'rec-1',
      tenantId: 'tenant-a',
      vaultKey: 'tenants/tenant-a/recordings/rec-1.mp4',
    });

    await service.delete('rec-1', 'tenant-a');

    expect(recordingModel.deleteOne).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      id: 'rec-1',
    });
  });

  it('deletes by tenantId + _id when id is unavailable', async () => {
    const objectId = new Types.ObjectId();
    const { service, recordingModel } = makeService({
      _id: objectId,
      id: undefined,
      tenantId: 'tenant-b',
      vaultKey: 'tenants/tenant-b/recordings/rec-2.mp4',
    });

    await service.delete(objectId.toString(), 'tenant-b');

    expect(recordingModel.deleteOne).toHaveBeenCalledWith({
      tenantId: 'tenant-b',
      _id: objectId,
    });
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

describe('RecordingsService.purgeTenant', () => {
  /** The page size `RecordingsService.purgeTenant` walks with. A shorter page ends the walk. */
  const PAGE_SIZE = 250;
  /** A full page of rows carrying no media, so the walk sees a FULL page and asks for another. */
  const fullPage = () =>
    Array.from({ length: PAGE_SIZE }, (unused, index) => ({ _id: `rec-${index}` }));

  // `pages` drives one `find` per entry so the paged walk can be exercised without a database; a
  // single array is the one-page shorthand every pre-existing test here uses.
  const buildService = (
    rows: Array<{ storageBucket?: string; vaultKey?: string }> | Array<Array<unknown>>,
    options: { multiPage?: boolean } = {},
  ) => {
    const pages = (options.multiPage ? rows : [rows]) as unknown[][];
    let page = 0;
    const recordingModel = {
      find: jest.fn().mockImplementation(() => {
        const current = pages[Math.min(page++, pages.length - 1)];
        return {
          limit: () => ({ lean: () => ({ exec: jest.fn().mockResolvedValue(current) }) }),
        };
      }),
      deleteMany: jest.fn().mockImplementation((filter: { _id?: { $in: unknown[] } }) => ({
        exec: jest.fn().mockResolvedValue({ deletedCount: filter?._id?.$in?.length ?? 0 }),
      })),
    };
    const storage = {
      isEnabled: jest.fn().mockReturnValue(true),
      resolveObjectKey: jest.fn().mockImplementation(async (_b: string, key: string) => key),
      deleteObject: jest.fn().mockResolvedValue(undefined),
    };
    const vaultService = { getSignedUrl: jest.fn() };
    const mediaOwner = { assertIngestAllowed: jest.fn(), assertReadAllowed: jest.fn() };
    return {
      service: new RecordingsService(
        recordingModel as never,
        vaultService as never,
        storage as never,
        mediaOwner as never,
      ),
      recordingModel,
      storage,
    };
  };

  // SCOPING PROOF: another tenant's rows must survive. The filter passed to both the lookup and
  // the delete is pinned to the exact literal { tenantId: 'tenant-a' } — a filter widened to `{}`,
  // to `{ tenantId: { $ne: 'other-tenant' } }`, or to any form that would also match tenant-b's
  // rows fails this assertion. MUTATION PROOF (run by hand, not committed): replacing either
  // `{ tenantId: normalizedTenantId }` in `RecordingsService.purgeTenant` with `{}` turns this RED
  // immediately — `toHaveBeenCalledWith` fails on the widened object — then the source was
  // reverted and `git status` confirmed clean before the real commit.
  it('scopes both the media lookup and the delete to the exact tenant id', async () => {
    const rows = [
      {
        _id: 'rec-1',
        storageBucket: 'recordings-bucket',
        vaultKey: 'tenants/tenant-a/recordings/cam-1/rec-1.mp4',
      },
    ];
    const { service, recordingModel, storage } = buildService(rows);

    const result = await service.purgeTenant('tenant-a');

    expect(recordingModel.find).toHaveBeenCalledWith(
      { tenantId: 'tenant-a' },
      { storageBucket: 1, vaultKey: 1 },
    );
    // The tenant term is still exactly `tenant-a`; the id list can only NARROW it to this page.
    expect(recordingModel.deleteMany).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      _id: { $in: ['rec-1'] },
    });
    expect(storage.deleteObject).toHaveBeenCalledWith(
      'recordings-bucket',
      'tenants/tenant-a/recordings/cam-1/rec-1.mp4',
    );
    expect(result).toEqual({ deleted: 1, complete: true });
  });

  it('is idempotent: a re-drive that finds nothing left reports a legitimate zero', async () => {
    const { service, recordingModel } = buildService([]);

    const result = await service.purgeTenant('tenant-a');

    expect(result).toEqual({ deleted: 0, complete: true });
    // Nothing came back, so there is nothing to delete — an empty page ends the walk without a
    // deleteMany rather than issuing one that could only ever be a no-op.
    expect(recordingModel.deleteMany).not.toHaveBeenCalled();
  });

  it('does not let one bad media object key abort the purge of the rest', async () => {
    const rows = [
      {
        _id: 'rec-1',
        storageBucket: 'recordings-bucket',
        vaultKey: 'tenants/other-tenant/recordings/cam-1/rec-1.mp4',
      },
    ];
    const { service, recordingModel } = buildService(rows);

    const result = await service.purgeTenant('tenant-a');

    // The stored vaultKey is outside tenant-a's scope, so resolving it throws — the row is still a
    // real document for tenant-a and still gets deleted; only its media-object cleanup is skipped.
    expect(recordingModel.deleteMany).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      _id: { $in: ['rec-1'] },
    });
    expect(result).toEqual({ deleted: 1, complete: true });
  });

  // PROGRESS PROOF, AND THE WHOLE REASON THIS OWNER IS PAGED. Every recording row points at a GCS
  // object, so the purge is a scan plus one network round trip per object — not the "bounded set of
  // deleteMany calls" the driver's 30 s budget assumes. The previous shape read every row, deleted
  // every object one at a time and only THEN issued a single deleteMany, so a tenant with a few
  // thousand recordings timed out having deleted NOTHING and repeated the identical scan on each of
  // eight attempts: the deletion could never finish. MUTATION PROOF: collapse the loop back to one
  // find and one delete and the second page is never asked for.
  it('keeps paging while a full page comes back, deleting each page as it goes', async () => {
    const { service, recordingModel } = buildService([fullPage(), [{ _id: 'tail-1' }]] as never, {
      multiPage: true,
    });

    const result = await service.purgeTenant('tenant-a');

    expect(recordingModel.find).toHaveBeenCalledTimes(2);
    expect(recordingModel.deleteMany).toHaveBeenCalledTimes(2);
    expect(recordingModel.deleteMany.mock.calls[1][0]).toEqual({
      tenantId: 'tenant-a',
      _id: { $in: ['tail-1'] },
    });
    expect(result).toEqual({ deleted: PAGE_SIZE + 1, complete: true });
  });

  // THE DEADLINE BRANCH. A run that stops with rows behind it must report `complete: false`; the
  // domain handler turns that into a retryable refusal rather than an `ok` the driver would advance
  // the whole fan-out on. MUTATION PROOF: return `complete: true` unconditionally and this reddens.
  it('stops on its soft deadline and says so, having deleted the page it finished', async () => {
    const { service, recordingModel } = buildService([fullPage()] as never, { multiPage: true });
    // Read once for the deadline, then once after each page. Anchored on the real clock: Nest's
    // logger formats a timestamp from the same `Date.now`, and an unrepresentable date throws
    // there instead of failing the assertion under test.
    const realNow = Date.now();
    jest
      .spyOn(Date, 'now')
      .mockReturnValueOnce(realNow)
      .mockReturnValue(realNow + 60_000);

    const result = await service.purgeTenant('tenant-a');

    expect(result).toEqual({ deleted: PAGE_SIZE, complete: false });
    expect(recordingModel.find).toHaveBeenCalledTimes(1);
    jest.restoreAllMocks();
  });
});
