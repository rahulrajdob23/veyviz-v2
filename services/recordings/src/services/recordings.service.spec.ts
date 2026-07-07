import { Types } from 'mongoose';
import { RecordingsService } from './recordings.service';

describe('RecordingsService tenant safety', () => {
  const makeService = (record: Record<string, unknown> | null = null) => {
    const exec = jest.fn().mockResolvedValue(record);
    const recordingModel = {
      findOne: jest.fn().mockReturnValue({
        lean: () => ({ exec }),
      }),
      findOneAndUpdate: jest.fn().mockReturnValue({
        lean: () => ({ exec: jest.fn().mockResolvedValue(record ?? { id: 'rec-1' }) }),
      }),
      deleteOne: jest.fn().mockResolvedValue({ deletedCount: 1 }),
    };
    const storage = {
      buildPublicUrl: jest.fn(
        (bucket: string, key: string) => `https://storage.googleapis.com/${bucket}/${key}`,
      ),
      resolveObjectKey: jest.fn().mockImplementation(async (_b: string, key: string) => key),
      isEnabled: jest.fn().mockReturnValue(false),
      deleteObject: jest.fn(),
      signObject: jest.fn(),
    };
    const vaultService = {
      getSignedUrl: jest.fn(),
    };

    return {
      service: new RecordingsService(
        recordingModel as never,
        vaultService as never,
        storage as never,
      ),
      recordingModel,
      storage,
      vaultService,
    };
  };

  it('stores recording media only when the object key is tenant-scoped', async () => {
    const { service, recordingModel } = makeService({ id: 'rec-1' });

    await service.ingest(
      {
        recordingId: 'rec-1',
        camera: { id: 'cam-1' },
        floor: { id: 'floor-1' },
        zone: { id: 'zone-1' },
        time: { start: 1, end: 2 },
        media: {
          bucket: 'recordings-bucket',
          objectKey: 'tenants/tenant-a/recordings/cam-1/rec-1.mp4',
          publicUrl:
            'https://storage.googleapis.com/recordings-bucket/tenants/tenant-a/recordings/cam-1/rec-1.mp4',
        },
      },
      ' tenant-a ',
    );

    expect(recordingModel.findOneAndUpdate).toHaveBeenCalledWith(
      { id: 'rec-1', tenantId: 'tenant-a' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        vaultKey: 'tenants/tenant-a/recordings/cam-1/rec-1.mp4',
        publicUrl:
          'https://storage.googleapis.com/recordings-bucket/tenants/tenant-a/recordings/cam-1/rec-1.mp4',
      }),
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  });

  it('rejects recording ingest when the object key belongs outside the tenant scope', async () => {
    const { service, recordingModel } = makeService();

    await expect(
      service.ingest(
        {
          recordingId: 'rec-1',
          camera: { id: 'cam-1' },
          floor: { id: 'floor-1' },
          zone: { id: 'zone-1' },
          time: { start: 1, end: 2 },
          media: {
            bucket: 'recordings-bucket',
            objectKey: 'tenants/tenant-b/recordings/cam-1/rec-1.mp4',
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
          camera: { id: 'cam-1' },
          floor: { id: 'floor-1' },
          zone: { id: 'zone-1' },
          time: { start: 1, end: 2 },
          media: {
            bucket: 'recordings-bucket',
            objectKey: 'tenants/tenant-a/recordings/cam-1/rec-1.mp4',
            publicUrl:
              'https://storage.googleapis.com/recordings-bucket/tenants/tenant-b/recordings/cam-1/rec-1.mp4',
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
      vaultKey: 'tenants/tenant-b/recordings/cam-1/rec-1.mp4',
      publicUrl:
        'https://storage.googleapis.com/recordings-bucket/tenants/tenant-b/recordings/cam-1/rec-1.mp4',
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
      vaultKey: 'tenants/tenant-a/recordings/cam-1/rec-1.mp4',
    });
    storage.isEnabled.mockReturnValue(true);
    storage.resolveObjectKey.mockResolvedValue('tenants/tenant-b/recordings/cam-1/rec-1.mp4');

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
      vaultKey: 'tenants/tenant-a/recordings/cam-1/rec-1.mp4',
    });

    await expect(service.getMediaMetadata('rec-1', 'tenant-a', ['cam-1'])).resolves.toEqual({
      id: 'rec-1',
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      bucket: 'recordings-bucket',
      objectKey: 'tenants/tenant-a/recordings/cam-1/rec-1.mp4',
      contentType: 'video/mp4',
      fileName: 'rec-1.mp4',
    });
    expect(storage.resolveObjectKey).toHaveBeenCalledWith(
      'recordings-bucket',
      'tenants/tenant-a/recordings/cam-1/rec-1.mp4',
    );
  });

  it('rejects recording media metadata when the object key belongs to another tenant', async () => {
    const { service, storage } = makeService({
      id: 'rec-1',
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      storageBucket: 'recordings-bucket',
      vaultKey: 'tenants/tenant-a/recordings/cam-1/rec-1.mp4',
    });
    storage.resolveObjectKey.mockResolvedValue('tenants/tenant-b/recordings/cam-1/rec-1.mp4');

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
      vaultKey: 'tenants/tenant-a/recordings/cam-1/rec-1.mp4',
    });
    storage.isEnabled.mockReturnValue(true);
    storage.resolveObjectKey.mockResolvedValue('tenants/tenant-b/recordings/cam-1/rec-1.mp4');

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
      vaultKey: 'tenants/tenant-b/recordings/cam-1/rec-1.mp4',
    });

    const item = await service.getById('rec-1', 'tenant-a');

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
});
