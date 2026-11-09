import { Types } from 'mongoose';
import { resolve } from 'node:path';
import { CatalogReadRequestSchema, CatalogRequestSchema } from '@veyviz/contracts/dist/recording-catalog';
import { RecordingCatalogService } from './recording-catalog.service';
import { StorageService } from '../services/storage.service';

describe('Catalog action authority and pure source capabilities', () => {
  const environment = process.env;
  const authority = { principalId: 'explicit-human', recordingCameraIds: ['camera-a'], alertCameraIds: [], exportCameraIds: ['camera-a'], deleteCameraIds: ['camera-a'] };
  beforeEach(() => {
    process.env = { ...environment, GCS_PROJECT_ID: 'unit-configured-project', GCS_RECORDINGS_BUCKET: 'export-output-bucket' };
    delete process.env.GCS_CREDENTIALS_JSON; delete process.env.GCS_CREDENTIALS_FILE; delete process.env.RECORDINGS_STORAGE_BINDINGS_JSON;
  });
  afterEach(() => { process.env = environment; });
  function fixture(provider: 'gcs' | 's3' | 'b2' | 'nas' | 'ssd', changes: Record<string, unknown> = {}, granted = authority) {
    const binding = { id: 'source-binding', revision: 'v1', tenantId: 'tenant-a', cameraIds: ['camera-a'], owner: 'recordings', provider,
      ...(provider === 'nas' || provider === 'ssd' ? { rootPath: resolve('unit-private-volume'), volumeId: 'unit-volume' } : { bucketName: 'original-source-bucket' }),
      ...(provider === 's3' ? { region: 'ap-south-1' } : {}),
      ...(provider === 'b2' ? { region: 'us-west-004', endpoint: 'https://s3.us-west-004.backblazeb2.com', accessKeyIdEnv: 'UNIT_B2_ACCESS_KEY_ID', secretAccessKeyEnv: 'UNIT_B2_SECRET_ACCESS_KEY' } : {}),
    };
    process.env.RECORDINGS_STORAGE_BINDINGS_JSON = JSON.stringify([binding]);
    const storage = new StorageService();
    const pure = jest.spyOn(storage, 'storedObjectCapabilities');
    const forbidden = [jest.spyOn(storage, 'readStoredObjectMetadata'), jest.spyOn(storage, 'openStoredObjectRead'), jest.spyOn(storage, 'inspectStoredObjectAvailability'),
      jest.spyOn(storage, 'inspectStoredObjectRetention'), jest.spyOn(storage, 'deleteStoredObject'), jest.spyOn(storage, 'createReadStream')];
    const row = { tenantId: 'tenant-a', identityVersion: 1, _id: new Types.ObjectId('000000000000000000000001'), id: 'source-a', cameraId: 'camera-a', tStart: 100, tEnd: 200,
      vaultKey: 'tenants/tenant-a/recordings/camera-a/source-a.mp4', storageProvider: provider, storageBindingId: 'source-binding', storageBindingRevision: 'v1', storageObjectVersion: provider === 'gcs' ? '7' : 'source-version', ...changes };
    const query = { select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue(row) };
    const model = { findOne: jest.fn().mockReturnValue(query), find: jest.fn().mockReturnValue({ ...query, exec: jest.fn().mockResolvedValue([row]) }), countDocuments: jest.fn(() => ({ exec: async () => 1 })) };
    const service = new RecordingCatalogService(model as never, {} as never, storage);
    const read = () => service.read(CatalogReadRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority: granted, owner: 'recordings', sourceId: 'source-a' }));
    return { service, storage, pure, forbidden, model, query, row, read };
  }
  it.each(['nas', 'ssd', 'b2'] as const)('does not offer impossible delete/export for %s even with actual explicit grants', async provider => {
    const f = fixture(provider);
    const { item } = await f.read();
    expect(item.actions).toEqual({ delete: false, export: false });
    expect(item.availability).toBe('unknown'); expect(item.objectIdentity).toBe('unknown');
    for (const call of f.forbidden) expect(call).not.toHaveBeenCalled();
    expect((f.storage as unknown as { storageClient?: unknown }).storageClient).toBeNull();
    expect(JSON.stringify(item)).not.toMatch(/original-source-bucket|source-binding|unit-private-volume|backblaze|source-version/);
  });
  it.each(['gcs', 's3'] as const)('retains configured %s support only alongside canonical explicit camera grants', async provider => {
    const f = fixture(provider, { retainUntil: new Date(Date.now() + 86400_000) });
    expect((await f.read()).item.actions).toEqual({ delete: true, export: true });
    for (const call of f.forbidden) expect(call).not.toHaveBeenCalled();
    const ungranted = fixture(provider, {}, { ...authority, principalId: 'admin-role-only', deleteCameraIds: [], exportCameraIds: [] });
    expect((await ungranted.read()).item.actions).toEqual({ delete: false, export: false });
    expect(ungranted.pure).not.toHaveBeenCalled();
  });
  it('supports the known original legacy GCS binding while disabling unknown provider revisions and owner holds', async () => {
    const legacy = fixture('gcs', { storageProvider: undefined, storageBindingId: undefined, storageBindingRevision: undefined, storageBucket: 'original-source-bucket', storageObjectVersion: undefined });
    expect((await legacy.read()).item.actions.delete).toBe(true);
    const unknown = fixture('s3', { storageBindingRevision: 'unregistered-revision' });
    expect((await unknown.read()).item.actions).toEqual({ delete: false, export: false });
    const held = fixture('gcs', { retentionHold: true });
    expect((await held.read()).item.actions).toEqual({ delete: false, export: true });
  });
  it('checks current owner scope before pure provider configuration and does not accept a read or admin substitute', async () => {
    for (const change of [{ tenantId: 'foreign' }, { cameraId: 'foreign-camera' }, { identityVersion: undefined }]) {
      const f = fixture('s3', change);
      await expect(f.read()).rejects.toThrow('out-of-scope'); expect(f.pure).not.toHaveBeenCalled();
    }
  });
  it('does not borrow a current GCS bucket for missing original provenance or treat a disabled client as configured', async () => {
    const missing = fixture('gcs', { storageProvider: undefined, storageBindingId: undefined, storageBindingRevision: undefined, storageBucket: undefined });
    expect((await missing.read()).item.actions).toEqual({ delete: false, export: false });
    const disabled = fixture('gcs'); jest.spyOn(disabled.storage, 'isEnabled').mockReturnValue(false);
    expect((await disabled.read()).item.actions).toEqual({ delete: false, export: false });
  });
  it('keeps source export independent of an unusable thumbnail cleanup target', async () => {
    const f = fixture('s3', { thumbnailKey: 'tenants/foreign/thumbnail.jpg', thumbnailBucket: 'original-source-bucket' });
    expect((await f.read()).item.actions).toEqual({ delete: false, export: true });
  });
  it('keeps configured S3 independent of legacy GCS availability and rejects impossible persisted native versions', async () => {
    const s3 = fixture('s3'); jest.spyOn(s3.storage, 'isEnabled').mockReturnValue(false);
    expect((await s3.read()).item.actions).toEqual({ delete: true, export: true });
    const noVersion = fixture('s3', { storageObjectVersion: undefined });
    expect((await noVersion.read()).item.actions.export).toBe(false);
    for (const [provider, version] of [['gcs', 'not-a-generation'], ['s3', 'null']] as const) {
      const invalid = fixture(provider, { storageObjectVersion: version });
      expect((await invalid.read()).item.actions).toEqual({ delete: false, export: false });
      for (const call of invalid.forbidden) expect(call).not.toHaveBeenCalled();
    }
  });
  it('applies capability gates to a bounded list projection without any provider probe', async () => {
    const f = fixture('nas');
    const response = await f.service.list(CatalogRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority, query: { limit: 10 } }));
    expect(response.data[0].actions).toEqual({ delete: false, export: false });
    expect(f.model.find).toHaveBeenCalledWith({ $and: [{ tenantId: 'tenant-a', identityVersion: 1, cameraId: { $in: ['camera-a'] } }, {}] });
    expect(f.query.limit).toHaveBeenCalledWith(11); expect(f.query.select).toHaveBeenCalledWith(expect.objectContaining({ storageBindingRevision: 1, retentionHold: 1 }));
    for (const call of f.forbidden) expect(call).not.toHaveBeenCalled();
  });
});
