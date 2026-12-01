import { Readable } from 'node:stream';
import { LprSnapshotUploadService } from './lpr-snapshot-upload.service';
import * as tenantFence from '../domains/lpr-tenant-fence';

describe('LprSnapshotUploadService', () => {
  beforeEach(() => {
    jest.spyOn(tenantFence, 'withLprTenantWrite').mockImplementation(async (_db, _tenant, write) => write(undefined as never));
  });
  afterEach(() => jest.restoreAllMocks());
  const tenantId = 'tenant-a', principalId = 'client-a', cameraId = 'camera-a';
  const object = { bucketName: 'private-bucket', objectKey: 'tenants/tenant-a/lpr/snapshots/camera-a/12345678-1234-1234-1234-123456789abc.jpg' };
  const receipt = { version: '123', sizeBytes: 3, contentType: 'image/jpeg', md5Base64: 'AAAAAAAAAAAAAAAAAAAAAA==', timeCreated: new Date().toISOString() };
  function setup() {
    const row: any = { id: 'grant', tenantId, principalId, cameraId, recognitionId: 'recognition', object,
      state: 'reserved', createdAt: Date.now() - 1000, expiresAt: Date.now() + 60000,
      input: { expectedSizeBytes: 3, expectedContentType: 'image/jpeg', md5Base64: receipt.md5Base64 } };
    const grants = { db: {}, findOne: jest.fn((query: any) => ({ lean: async () =>
      query.tenantId === row.tenantId && (!query.principalId || query.principalId === row.principalId) &&
      (!query.cameraId || query.cameraId === row.cameraId) && (!query.recognitionId || query.recognitionId === row.recognitionId) &&
      (!query['object.objectKey'] || query['object.objectKey'] === row.object.objectKey) ? row : null })),
      updateOne: jest.fn(async (_query, update) => { Object.assign(row, update.$set); return { modifiedCount: 1 }; }) };
    const service = new LprSnapshotUploadService(grants as never, {} as never, { updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }) } as never);
    const storage = { inspectUploadedObject: jest.fn().mockResolvedValue(receipt),
      read: jest.fn().mockResolvedValue(Readable.from([Buffer.from([0xff, 0xd8, 0xff])])) };
    (service as any).storage = storage;
    return { service, row, storage };
  }
  it('settles the verified generation and reuses its durable receipt on replay', async () => {
    const { service, storage } = setup();
    const call = () => service.verify(tenantId, principalId, cameraId, 'recognition', object.bucketName, object.objectKey);
    expect(await call()).toMatchObject({ owner: 'lpr', version: '123', sizeBytes: 3 });
    expect(await call()).toMatchObject({ version: '123' });
    expect(storage.inspectUploadedObject).toHaveBeenCalledTimes(1);
  });
  it('rejects a foreign principal, camera, or recognition and changed bytes', async () => {
    const { service, storage } = setup();
    await expect(service.verify(tenantId, 'other', cameraId, 'recognition', object.bucketName, object.objectKey)).rejects.toThrow();
    await expect(service.verify(tenantId, principalId, 'other', 'recognition', object.bucketName, object.objectKey)).rejects.toThrow();
    await expect(service.verify(tenantId, principalId, cameraId, 'other', object.bucketName, object.objectKey)).rejects.toThrow();
    storage.inspectUploadedObject.mockResolvedValue({ ...receipt, md5Base64: 'BBBBBBBBBBBBBBBBBBBBBB==' });
    await expect(service.verify(tenantId, principalId, cameraId, 'recognition', object.bucketName, object.objectKey)).rejects.toThrow();
  });
  it('rejects expired unsettled uploads and invalid image bytes', async () => {
    const { service, row, storage } = setup();
    row.expiresAt = Date.now() - 1;
    await expect(service.verify(tenantId, principalId, cameraId, 'recognition', object.bucketName, object.objectKey)).rejects.toThrow();
    row.expiresAt = Date.now() + 60000;
    storage.read.mockResolvedValue(Readable.from([Buffer.from('bad')]));
    await expect(service.verify(tenantId, principalId, cameraId, 'recognition', object.bucketName, object.objectKey)).rejects.toThrow();
  });
});
