import { AppService } from './app.service';

function fixture() {
  const row = { id: 'alert-a', tenantId: 'tenant-a', cameraId: 'camera-a', snapshotStoredObject: {
    owner: 'alerts', provider: 's3', bindingId: 'retained-binding', bindingRevision: 'r4', tenantId: 'tenant-a', cameraId: 'camera-a',
    objectKey: 'tenants/tenant-a/alerts/alert-a/grant-a/snapshot.jpg', version: 'immutable-version',
  }, snapshotContentType: 'image/jpeg', snapshotSizeBytes: 123 };
  const service = Object.assign(Object.create(AppService.prototype), { findAlert: jest.fn(async () => row), storage: {
    readStoredObjectMetadata: jest.fn(), inspectStoredObjectUpload: jest.fn(), resolveUploadObjectReference: jest.fn(),
  }, enrichAlertPresentation: async (rows: unknown[]) => rows.map(value => ({ ...(value as object), presentation: {} })) }) as AppService;
  return { service, row };
}

describe('Alerts persisted provider media metadata', () => {
  it('returns the retained owner/version reference and actual facts to the protected proxy', async () => {
    const { service, row } = fixture();
    const metadata = await service.getMediaMetadata('alert-a', 'tenant-a', 'snapshot', ['camera-a']);
    expect(metadata).toMatchObject({ storedObject: row.snapshotStoredObject, contentType: 'image/jpeg', sizeBytes: 123 });
    expect(metadata).not.toHaveProperty('bucket');
    expect(Reflect.get(service, 'storage').resolveUploadObjectReference).not.toHaveBeenCalled();
  });

  it('denies a camera outside the current caller scope before returning a locator', async () => {
    const { service } = fixture();
    await expect(service.getMediaMetadata('alert-a', 'tenant-a', 'snapshot', ['camera-b'])).rejects.toThrow('Alert not found');
  });

  it('does not reinterpret a foreign tenant reference using current storage defaults', async () => {
    const { service, row } = fixture();
    row.snapshotStoredObject.tenantId = 'tenant-b';
    await expect(service.getMediaMetadata('alert-a', 'tenant-a', 'snapshot', ['camera-a'])).rejects.toThrow('binding unavailable');
  });

  it('lists protected media paths without contacting the native provider', () => {
    const { service, row } = fixture();
    const path = Reflect.get(service, 'resolveListMediaPath').call(service, row, 'snapshot');
    expect(path).toContain('alert-a');
    expect(path).toContain('preview');
    expect(Reflect.get(service, 'storage').readStoredObjectMetadata).not.toHaveBeenCalled();
    expect(Reflect.get(service, 'storage').inspectStoredObjectUpload).not.toHaveBeenCalled();
  });

  it('does not advertise NAS as a Gateway filesystem reader', async () => {
    const { service, row } = fixture();
    row.snapshotStoredObject.provider = 'nas';
    await expect(service.getMediaMetadata('alert-a', 'tenant-a', 'snapshot', ['camera-a'])).rejects.toThrow('unsupported');
  });

  it('serializes actual public detail with private paths and no retained provider/grant/session coordinates', async () => {
    const { service, row } = fixture();
    Object.assign(row, { payload: { summary: 'Intrusion', snapshotStoredObject: row.snapshotStoredObject, snapshotUploadGrantId: 'grant-private',
      snapshotBucket: 'bucket-private', snapshotObjectKey: row.snapshotStoredObject.objectKey, nativeSession: { uploadId: 'upload-private' },
      sourceUrl: 'https://private-source.invalid', uploadUrl: 'https://bearer.invalid', snapshotUrl: 'https://private-source.invalid/image.jpg' } });
    const detail = await service.getAlertDetail('alert-a', 'tenant-a', ['camera-a']);
    expect(detail.snapshotUrl).toBe('/web-api/media/alerts/alert-a/preview');
    const serialized = JSON.stringify(detail);
    for (const forbidden of ['retained-binding', 'immutable-version', 'grant-private', 'bucket-private', 'upload-private', 'private-source.invalid', 'bearer.invalid', row.snapshotStoredObject.objectKey])
      expect(serialized).not.toContain(forbidden);
    expect(detail.payload).toEqual({ summary: 'Intrusion', snapshotUrl: '/web-api/media/alerts/alert-a/preview' });
    expect(Reflect.get(service, 'storage').readStoredObjectMetadata).not.toHaveBeenCalled();
  });

  it('serializes the actual public event list without provider probes or source coordinates', async () => {
    const { service, row } = fixture();
    Object.assign(row, { payload: { summary: 'Intrusion', snapshotStoredObject: row.snapshotStoredObject, snapshotUploadGrantId: 'grant-private' } });
    const chain = { sort: jest.fn().mockReturnThis(), skip: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn(async () => [row]) };
    Reflect.set(service, 'alertModel', { countDocuments: async () => 1, find: () => chain });
    const result = await service.list({ view: 'events', page: 1, limit: 20 } as never, 'tenant-a');
    expect(result.data[0]).toMatchObject({ snapshotUrl: '/web-api/media/alerts/alert-a/preview', payload: { summary: 'Intrusion' } });
    const serialized = JSON.stringify(result);
    for (const forbidden of ['retained-binding', 'immutable-version', 'grant-private', row.snapshotStoredObject.objectKey]) expect(serialized).not.toContain(forbidden);
    expect(Reflect.get(service, 'storage').readStoredObjectMetadata).not.toHaveBeenCalled();
  });
});
