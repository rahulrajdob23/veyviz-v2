import { createHash } from 'node:crypto';
import { PassThrough } from 'node:stream';
import type { S3Client } from '@aws-sdk/client-s3';
import { S3RecordingObjectStorage } from '../storage/s3-object-storage';
import {
  PrivateObjectNotFoundError,
  PrivateObjectRangeError,
  StorageService,
} from './storage.service';

describe('StorageService private object copy', () => {
  it('signs only the reserved absolute upload expiry and never renews an expired reservation', async () => {
    const getSignedUrl = jest.fn().mockResolvedValue(['https://upload.example/clip']);
    const service = makeStorageService({ getSignedUrl }, {});
    const expiresAt = Date.now() + 60_000;
    await expect(service.createSignedUploadUrl('bucket', 'tenants/tenant-a/clip.mp4', { contentType: 'video/mp4', expiresAt }))
      .resolves.toEqual({ url: 'https://upload.example/clip', exp: expiresAt });
    expect(getSignedUrl).toHaveBeenCalledWith({ action: 'write', expires: expiresAt, contentType: 'video/mp4', version: 'v4' });
    await expect(service.createSignedUploadUrl('bucket', 'tenants/tenant-a/clip.mp4', { contentType: 'video/mp4', expiresAt: Date.now() - 1 }))
      .rejects.toThrow('reservation has expired');
    expect(getSignedUrl).toHaveBeenCalledTimes(1);
  });
  it('requires owner object metadata for availability and separates absent from unknown', async () => {
    const getMetadata = jest.fn().mockResolvedValue([{ size: '20' }]);
    const service = makeStorageService({ getMetadata }, {});
    await expect(service.inspectObjectAvailability('bucket', 'tenants/tenant-a/clip.mp4')).resolves.toBe('available');
    getMetadata.mockRejectedValueOnce(Object.assign(new Error('missing'), { code: 404 }));
    await expect(service.inspectObjectAvailability('bucket', 'tenants/tenant-a/clip.mp4')).resolves.toBe('missing');
    getMetadata.mockRejectedValueOnce(Object.assign(new Error('permission denied'), { code: 403 }));
    await expect(service.inspectObjectAvailability('bucket', 'tenants/tenant-a/clip.mp4')).resolves.toBe('unknown');
    getMetadata.mockResolvedValueOnce([{ size: '0' }]);
    await expect(service.inspectObjectAvailability('bucket', 'tenants/tenant-a/clip.mp4')).resolves.toBe('missing');
  });
  beforeEach(() => {
    process.env.GCS_PROJECT_ID = 'test-project';
  });

  afterEach(() => {
    delete process.env.GCS_PROJECT_ID;
  });

  it('copies with a destination generation precondition and private cache metadata', async () => {
    const sourceMetadata = {
      generation: 'source-generation-1',
      size: '4096',
      crc32c: 'crc-value',
      contentType: 'video/mp4',
    };
    const destination = {
      getMetadata: jest
        .fn()
        .mockRejectedValue(Object.assign(new Error('not found'), { code: 404 })),
    };
    const copied = { getMetadata: jest.fn() };
    const source = {
      getMetadata: jest.fn().mockResolvedValue([sourceMetadata, {}]),
      copy: jest.fn().mockImplementation(async (_destination, options) => {
        copied.getMetadata.mockResolvedValue([
          {
            size: '4096',
            crc32c: 'crc-value',
            contentType: 'video/mp4',
            metadata: options.metadata,
          },
          {},
        ]);
        return [copied, {}];
      }),
    };
    const service = makeStorageService(source, destination);

    await expect(
      service.copyPrivateObject({
        sourceBucket: 'approved-recordings',
        sourceObjectKey: 'tenants/tenant-a/recordings/rec-1/clip.mp4',
        destinationBucket: 'approved-recordings',
        destinationObjectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4',
        contentType: 'video/mp4',
      }),
    ).resolves.toEqual({ sizeBytes: 4096 });

    expect(source.copy).toHaveBeenCalledWith(
      destination,
      expect.objectContaining({
        cacheControl: 'private, no-store, max-age=0',
        contentType: 'video/mp4',
        preconditionOpts: { ifGenerationMatch: 0 },
        metadata: {
          veyvizExportSourceBinding: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
        },
      }),
    );
    expect(JSON.stringify(source.copy.mock.calls)).not.toMatch(/signedUrl|publicUrl|https?:\/\//i);
  });

  it('reuses a matching existing destination as a retry-safe completed copy', async () => {
    const sourceBucket = 'approved-recordings';
    const sourceObjectKey = 'tenants/tenant-a/recordings/rec-1/clip.mp4';
    const generation = 'source-generation-1';
    const sourceBinding = `sha256:${createHash('sha256')
      .update([sourceBucket, sourceObjectKey, generation].join('\u0000'))
      .digest('hex')}`;
    const source = {
      getMetadata: jest
        .fn()
        .mockResolvedValue([
          { generation, size: '4096', crc32c: 'crc-value', contentType: 'video/mp4' },
          {},
        ]),
      copy: jest.fn(),
    };
    const destination = {
      getMetadata: jest.fn().mockResolvedValue([
        {
          size: '4096',
          crc32c: 'crc-value',
          contentType: 'video/mp4',
          metadata: { veyvizExportSourceBinding: sourceBinding },
        },
        {},
      ]),
    };
    const service = makeStorageService(source, destination);

    await expect(
      service.copyPrivateObject({
        sourceBucket,
        sourceObjectKey,
        destinationBucket: 'approved-recordings',
        destinationObjectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4',
        contentType: 'video/mp4',
      }),
    ).resolves.toEqual({ sizeBytes: 4096 });
    expect(source.copy).not.toHaveBeenCalled();
  });

  it('opens a private bounded byte range with safe proxy metadata only', async () => {
    const stream = new PassThrough();
    const destination = {
      getMetadata: jest
        .fn()
        .mockResolvedValue([{ size: '4096', contentType: 'video/mp4', etag: 'opaque-etag' }, {}]),
      createReadStream: jest.fn().mockReturnValue(stream),
    };
    const service = makeStorageService({}, destination);

    const result = await service.openPrivateObjectRead({
      bucketName: 'approved-recordings',
      objectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4',
      expectedContentType: 'video/mp4',
      expectedSizeBytes: 4096,
      rangeHeader: 'bytes=100-199',
    });

    expect(destination.createReadStream).toHaveBeenCalledWith({ start: 100, end: 199 });
    expect(result).toEqual({
      stream,
      statusCode: 206,
      contentLength: 100,
      contentType: 'video/mp4',
      acceptRanges: 'bytes',
      contentRange: 'bytes 100-199/4096',
      etag: 'opaque-etag',
    });
    expect(JSON.stringify({ ...result, stream: undefined })).not.toMatch(
      /gs:\/\/|bucket|objectKey|signedUrl|https?:\/\//i,
    );
  });

  it.each([
    ['bytes=4000-', 4000, 4095, 96],
    ['bytes=-100', 3996, 4095, 100],
    ['bytes=0-9999', 0, 4095, 4096],
  ])('supports one normalized range %s', async (rangeHeader, start, end, contentLength) => {
    const destination = {
      getMetadata: jest.fn().mockResolvedValue([{ size: '4096', contentType: 'video/mp4' }, {}]),
      createReadStream: jest.fn().mockReturnValue(new PassThrough()),
    };
    const service = makeStorageService({}, destination);

    const result = await service.openPrivateObjectRead({
      bucketName: 'approved-recordings',
      objectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4',
      expectedContentType: 'video/mp4',
      expectedSizeBytes: 4096,
      rangeHeader,
    });

    expect(destination.createReadStream).toHaveBeenCalledWith({ start, end });
    expect(result).toEqual(
      expect.objectContaining({
        statusCode: 206,
        contentLength,
        contentRange: `bytes ${start}-${end}/4096`,
      }),
    );
  });

  it.each(['bytes=0-1,4-5', 'items=0-1', 'bytes=4096-', 'bytes=9-1', 'bytes=-0', ''])(
    'rejects invalid or multiple ranges without opening storage: %s',
    async (rangeHeader) => {
      const destination = {
        getMetadata: jest.fn().mockResolvedValue([{ size: '4096', contentType: 'video/mp4' }, {}]),
        createReadStream: jest.fn(),
      };
      const service = makeStorageService({}, destination);

      await expect(
        service.openPrivateObjectRead({
          bucketName: 'approved-recordings',
          objectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4',
          expectedContentType: 'video/mp4',
          expectedSizeBytes: 4096,
          rangeHeader,
        }),
      ).rejects.toEqual(
        expect.objectContaining<Partial<PrivateObjectRangeError>>({
          code: 'PRIVATE_OBJECT_RANGE_INVALID',
          contentRange: 'bytes */4096',
        }),
      );
      expect(destination.createReadStream).not.toHaveBeenCalled();
    },
  );

  it('fails closed when the private object is missing or metadata does not match completion state', async () => {
    const missing = {
      getMetadata: jest
        .fn()
        .mockRejectedValue(Object.assign(new Error('not found'), { code: 404 })),
      createReadStream: jest.fn(),
    };
    const missingService = makeStorageService({}, missing);
    await expect(
      missingService.openPrivateObjectRead({
        bucketName: 'approved-recordings',
        objectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4',
        expectedContentType: 'video/mp4',
        expectedSizeBytes: 4096,
      }),
    ).rejects.toBeInstanceOf(PrivateObjectNotFoundError);

    const mismatched = {
      getMetadata: jest.fn().mockResolvedValue([{ size: '4095', contentType: 'video/mp4' }, {}]),
      createReadStream: jest.fn(),
    };
    const mismatchService = makeStorageService({}, mismatched);
    await expect(
      mismatchService.openPrivateObjectRead({
        bucketName: 'approved-recordings',
        objectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4',
        expectedContentType: 'video/mp4',
        expectedSizeBytes: 4096,
      }),
    ).rejects.toBeInstanceOf(PrivateObjectNotFoundError);
    expect(missing.createReadStream).not.toHaveBeenCalled();
    expect(mismatched.createReadStream).not.toHaveBeenCalled();
  });
});

function makeStorageService(source: Record<string, unknown>, destination: Record<string, unknown>) {
  const storage = {
    bucket: jest.fn((bucketName: string) => ({
      file: jest.fn((objectKey: string) =>
        objectKey.includes('/exports/') ? destination : source,
      ),
      name: bucketName,
    })),
  };
  const service = new StorageService();
  Object.defineProperty(service, 'storage', { value: storage });
  return service;
}

describe('StorageService persisted provider bindings', () => {
  afterEach(() => { delete process.env.RECORDINGS_STORAGE_BINDINGS_JSON; });

  it('keeps a provider-less legacy object on its recorded GCS bucket even when a filesystem binding exists', async () => {
    process.env.RECORDINGS_STORAGE_BINDINGS_JSON = JSON.stringify([{ id: 'new-source', revision: 'r1', provider: 'ssd', tenantId: 'tenant-a', rootPath: '/approved-volume', volumeId: 'approved' }]);
    const stream = new PassThrough();
    const source = { getMetadata: jest.fn().mockResolvedValue([{ generation: '17', size: '10', contentType: 'video/mp4' }]), createReadStream: jest.fn().mockReturnValue(stream) };
    const service = makeStorageService(source, {});
    const reference = { tenantId: 'tenant-a', cameraId: 'camera-a', bucketName: 'old-recordings', objectKey: 'tenants/tenant-a/recordings/camera-a/rec-1/clip.mp4', version: '17' };
    const result = await service.openStoredObjectRead(reference, { expectedSizeBytes: 10, expectedContentType: 'video/mp4', rangeHeader: 'bytes=2-4' });
    expect(result).toMatchObject({ stream, statusCode: 206, contentLength: 3, contentRange: 'bytes 2-4/10', version: '17', immutableVersion: true });
    expect(source.createReadStream).toHaveBeenCalledWith({ start: 2, end: 4 });
  });

  it('makes filesystem deletion unsupported independently of a human permission grant', async () => {
    process.env.RECORDINGS_STORAGE_BINDINGS_JSON = JSON.stringify([{ id: 'nas-source', revision: 'r1', provider: 'nas', tenantId: 'tenant-a', cameraIds: ['camera-a'], rootPath: '/approved-volume', volumeId: 'approved' }]);
    const service = new StorageService();
    const reference = { provider: 'nas' as const, bindingId: 'nas-source', bindingRevision: 'r1', tenantId: 'tenant-a', cameraId: 'camera-a', objectKey: 'tenants/tenant-a/recordings/camera-a/rec-1/clip.mp4', version: 'stat-sha256:identity' };
    expect(service.storedObjectCapabilities(reference)).toMatchObject({ read: true, manualDelete: false, immutableVersions: false });
    await expect(service.deleteStoredObject(reference)).rejects.toMatchObject({ code: 'STORAGE_CAPABILITY_UNSUPPORTED' });
  });

  it('preserves provider-denied as unknown and only actual provider 404 as missing', async () => {
    const source = { getMetadata: jest.fn().mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 403 })).mockRejectedValueOnce(Object.assign(new Error('missing'), { code: 404 })) };
    const service = makeStorageService(source, {});
    const reference = { tenantId: 'tenant-a', cameraId: 'camera-a', bucketName: 'old-recordings', objectKey: 'tenants/tenant-a/clip.mp4' };
    await expect(service.inspectStoredObjectAvailability(reference)).resolves.toBe('unknown');
    await expect(service.inspectStoredObjectAvailability(reference)).resolves.toBe('missing');
  });

  it('requires and applies the stored GCS generation to deletion without swallowing failures', async () => {
    const failure = Object.assign(new Error('provider denied'), { code: 403 });
    const source = { delete: jest.fn().mockRejectedValue(failure) };
    const service = makeStorageService(source, {});
    const reference = { tenantId: 'tenant-a', cameraId: 'camera-a', bucketName: 'old-recordings', objectKey: 'tenants/tenant-a/clip.mp4', version: '17' };
    await expect(service.deleteStoredObject(reference)).rejects.toBe(failure);
    expect(source.delete).toHaveBeenCalledWith({ ignoreNotFound: true, ifGenerationMatch: '17' });
    await expect(service.deleteStoredObject({ ...reference, version: undefined })).rejects.toMatchObject({ code: 'STORAGE_BINDING_INVALID' });
    await expect(service.deleteObject('old-recordings', reference.objectKey)).rejects.toBe(failure);
  });

  it('does not advertise or open a new S3 object whose source cannot provide an immutable version', async () => {
    const binding = { id: 'aws', revision: 'r1', tenantId: 'tenant-a', provider: 's3' as const, bucketName: 'recordings', region: 'ap-south-1' };
    process.env.RECORDINGS_STORAGE_BINDINGS_JSON = JSON.stringify([binding]);
    const service = new StorageService(), send = jest.fn().mockResolvedValue({ ContentLength: 10, ContentType: 'video/mp4', VersionId: 'null' });
    const adapter = new S3RecordingObjectStorage(binding, () => ({ send } as unknown as S3Client));
    Object.defineProperty(service, 's3Objects', { value: new Map([['aws\0r1', adapter]]) });
    const reference = { tenantId: 'tenant-a', cameraId: 'camera-a', provider: 's3' as const, bindingId: 'aws', bindingRevision: 'r1', objectKey: 'tenants/tenant-a/recordings/camera-a/rec-1/clip.mp4' };
    await expect(service.inspectStoredObjectAvailability(reference)).resolves.toBe('unknown');
    await expect(service.openStoredObjectRead(reference, { expectedSizeBytes: 10, expectedContentType: 'video/mp4' })).rejects.toMatchObject({ code: 'STORAGE_BINDING_INVALID' });
    expect(send.mock.calls.every(([command]) => command.constructor.name === 'HeadObjectCommand')).toBe(true);
  });
});
