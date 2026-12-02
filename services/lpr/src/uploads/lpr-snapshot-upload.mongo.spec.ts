// Cloud Build isolated Mongo fixture only; never use an owner database.
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { createConnection, Schema, type Connection, type Model } from 'mongoose';
import { createLprTenantFenceSchema, LPR_TENANT_FENCE_MODEL, markLprTenantPurged, withLprTenantWrite } from '../domains/lpr-tenant-fence';
import { LPR_SNAPSHOT_UPLOAD_MODEL, LprSnapshotUploadSchema, LPR_SNAPSHOT_ADMISSION_MODEL, LprSnapshotAdmissionSchema } from './lpr-snapshot-upload.model';
import { LprSnapshotUploadService } from './lpr-snapshot-upload.service';

const uri = process.env.LPR_INTEGRATION_MONGO_URI;
(uri ? describe : describe.skip)('LPR snapshot durable reservation', () => {
  const dbName = `lpr_snapshot_${randomUUID().replaceAll('-', '')}`;
  let connection: Connection, grants: Model<Record<string, any>>, admissions: Model<Record<string, any>>, service: LprSnapshotUploadService;
  let storage: Record<string, jest.Mock>;
  const oldBucket = process.env.LPR_SNAPSHOT_BUCKET;
  const request = { contractVersion: 'lpr.snapshot-upload.v1', requestId: randomUUID(), timestamp: 1000,
    camera: { id: 'camera-a' }, agent: { id: 'agent-a' }, plate: { text: 'TEST1' },
    contentType: 'image/jpeg', sizeBytes: 3, md5Base64: 'AAAAAAAAAAAAAAAAAAAAAA==' };
  beforeAll(async () => {
    connection = await createConnection(uri!, { dbName }).asPromise();
    const hello = await connection.db!.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('LPR snapshot checks require an isolated transactional Mongo fixture');
    grants = connection.model<Record<string, any>>(LPR_SNAPSHOT_UPLOAD_MODEL, LprSnapshotUploadSchema);
    admissions = connection.model<Record<string, any>>(LPR_SNAPSHOT_ADMISSION_MODEL, LprSnapshotAdmissionSchema);
    const fence = connection.model(LPR_TENANT_FENCE_MODEL, createLprTenantFenceSchema());
    await fence.createCollection();
    await fence.createIndexes();
    const effects = ['LprOutboxEvent', 'LprWorkflowOutbox', 'LprVisitSession'].map(name =>
      connection.model(name, new Schema({ tenantId: String }, { strict: false })));
    await Promise.all([grants.init(), admissions.init(), ...effects.map(model => model.createCollection())]);
    process.env.LPR_SNAPSHOT_BUCKET = 'private-test-bucket';
    service = new LprSnapshotUploadService(grants, { recognitionIdentity: (payload: any) => `recognition-${payload.body.timestamp}` } as never, admissions);
    storage = { createUpload: jest.fn(async (_object, input) => ({ url: 'https://storage.example.test/upload', method: 'PUT', headers: {}, exp: input.expiresAt })),
      inspectUploadedObject: jest.fn(async () => ({ version: '123', sizeBytes: 3, contentType: 'image/jpeg',
        md5Base64: request.md5Base64, timeCreated: new Date().toISOString() })),
      read: jest.fn(async () => Readable.from([Buffer.from([0xff, 0xd8, 0xff])])), delete: jest.fn(async () => undefined) };
    (service as any).storage = storage;
  });
  afterAll(async () => {
    if (oldBucket === undefined) delete process.env.LPR_SNAPSHOT_BUCKET; else process.env.LPR_SNAPSHOT_BUCKET = oldBucket;
    if (connection) { await connection.dropDatabase(); await connection.close(); }
  });
  beforeEach(async () => {
    await Promise.all([grants.deleteMany({}), admissions.deleteMany({})]);
    jest.clearAllMocks();
  });

  async function verifyPendingSnapshot(tenantId: string, timestamp: number) {
    const input = { ...request, requestId: randomUUID(), timestamp };
    const { data } = await service.issue(tenantId, 'client-a', input);
    const payload = { tenantId, uploader: { principalId: 'client-a' }, body: { ...input, snapshot: data.snapshot } };
    const verification = await service.verifyRecognition(payload);
    const row = await grants.findOne({ id: data.uploadGrantId }).lean();
    return { payload, row: row!, verification: verification! };
  }

  it('re-signs the same reservation and fixed expiry, settles once, and rejects conflicting reuse', async () => {
    const first = await service.issue('tenant-a', 'client-a', request);
    const again = await service.issue('tenant-a', 'client-a', request);
    expect(again.data).toMatchObject({ uploadGrantId: first.data.uploadGrantId, expiresAt: first.data.expiresAt, snapshot: first.data.snapshot });
    expect(await grants.countDocuments({})).toBe(1);
    await expect(service.issue('tenant-a', 'client-a', { ...request, sizeBytes: 4 })).rejects.toThrow();
    const { bucket, objectKey } = first.data.snapshot;
    const result = await service.verify('tenant-a', 'client-a', 'camera-a', 'recognition-1000', bucket, objectKey);
    expect(result.version).toBe('123');
    expect(await service.verify('tenant-a', 'client-a', 'camera-a', 'recognition-1000', bucket, objectKey)).toEqual(result);
    expect(storage.inspectUploadedObject).toHaveBeenCalledTimes(1);
    await expect(service.verify('tenant-a', 'client-b', 'camera-a', 'recognition-1000', bucket, objectKey)).rejects.toThrow();
    await expect(service.issue('tenant-a', 'client-a', request)).rejects.toThrow();
  });
  it('caps concurrent reservations and revisits expired tombstones for late objects without deleting settled evidence', async () => {
    const operations = Array.from({ length: 9 }, (_, index) => service.issue('tenant-b', 'client-b',
      { ...request, requestId: randomUUID(), timestamp: 2000 + index }));
    const outcomes = await Promise.allSettled(operations);
    expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(8);
    expect((await admissions.findOne({ tenantId: 'tenant-b', principalId: 'client-b' }).lean())!.grantIds).toHaveLength(8);
    const row = await grants.findOne({ tenantId: 'tenant-b', state: 'reserved' }).lean();
    const { payload, row: settled } = await verifyPendingSnapshot('tenant-legacy', 2100);
    const now = Date.now();
    await grants.updateOne({ _id: settled._id }, {
      $set: { receipt: settled.pendingReceipt, expiresAt: Date.parse(settled.pendingReceipt.timeCreated), nextCleanupAt: now - 1 },
      $unset: { pendingReceipt: '', associationExpiresAt: '' },
    });
    await grants.updateOne({ _id: row!._id }, { $set: { expiresAt: now - 1, nextCleanupAt: now - 1 } });
    storage.inspectUploadedObject.mockRejectedValueOnce(Object.assign(new Error('missing'), { code: 'STORAGE_OBJECT_MISSING' }));
    await service.reconcileExpired(now);
    expect(await grants.findById(row!._id).lean()).toMatchObject({ state: 'expired' });
    expect((await admissions.findOne({ tenantId: 'tenant-b', principalId: 'client-b' }).lean())!.grantIds).toHaveLength(7);
    await grants.updateOne({ _id: row!._id }, { $set: { nextCleanupAt: now - 1 } });
    await service.reconcileExpired(now);
    expect(storage.delete).toHaveBeenCalledWith(row!.object, '123');
    expect(storage.delete).not.toHaveBeenCalledWith(settled.object, expect.anything());
    expect(await grants.findById(settled._id).lean()).toMatchObject({ state: 'settled', receipt: { version: '123' } });
    await expect(service.verifyRecognition(payload)).resolves.toMatchObject({ snapshot: { version: '123' } });
  });

  it('allows fixed-window retries and protects a committed snapshot after the deadline', async () => {
    const tenantId = 'tenant-snapshot-attached';
    const { payload, row, verification } = await verifyPendingSnapshot(tenantId, 2200);
    expect(row).toMatchObject({ state: 'settled', pendingReceipt: { version: '123' } });
    expect(row.receipt).toBeUndefined();
    expect(row.nextCleanupAt).toBe(row.associationExpiresAt);
    await service.reconcileExpired(row.associationExpiresAt - 1);
    expect(storage.delete).not.toHaveBeenCalledWith(row.object, expect.anything());
    await expect(service.verifyRecognition(payload)).resolves.toMatchObject({ snapshot: verification.snapshot });
    expect((await grants.findById(row._id).lean())!.associationExpiresAt).toBe(row.associationExpiresAt);

    await withLprTenantWrite(connection, tenantId, verification.claimSnapshot);
    await service.reconcileExpired(row.associationExpiresAt);
    const attached = await grants.findById(row._id).lean();
    expect(attached).toMatchObject({ state: 'settled', receipt: { version: '123' } });
    expect(attached!.pendingReceipt).toBeUndefined();
    expect(storage.delete).not.toHaveBeenCalledWith(row.object, expect.anything());
    await grants.updateOne({ _id: row._id }, { $set: { expiresAt: Date.parse(attached!.receipt.timeCreated) } });
    await expect(service.verifyRecognition(payload)).resolves.toMatchObject({ snapshot: verification.snapshot });
  });

  it('expires an aborted attachment and retries an uncertain delete using only the verified generation', async () => {
    const tenantId = 'tenant-snapshot-orphan';
    const { payload, row, verification } = await verifyPendingSnapshot(tenantId, 2300);
    await expect(withLprTenantWrite(connection, tenantId, async session => {
      await verification.claimSnapshot(session);
      throw new Error('recognition failed');
    })).rejects.toThrow('recognition failed');
    expect(await grants.findById(row._id).lean()).toMatchObject({ state: 'settled', pendingReceipt: { version: '123' } });

    const deadline = Date.now() - 1;
    await grants.updateOne({ _id: row._id }, { $set: { associationExpiresAt: deadline, nextCleanupAt: deadline } });
    await expect(service.verifyRecognition(payload)).rejects.toThrow('association expired');
    await expect(withLprTenantWrite(connection, tenantId, verification.claimSnapshot)).rejects.toThrow('association unavailable');

    let stateBeforeDelete: string | undefined;
    storage.delete.mockImplementationOnce(async () => {
      stateBeforeDelete = (await grants.findById(row._id).lean())?.state;
      throw new Error('delete response lost');
    });
    await service.reconcileExpired(deadline);
    expect(stateBeforeDelete).toBe('orphaned');
    const claimed = await grants.findById(row._id).lean();
    expect(claimed).toMatchObject({ state: 'orphaned', pendingReceipt: { version: '123' } });
    await service.reconcileExpired(claimed!.nextCleanupAt);
    expect(await grants.findById(row._id).lean()).toMatchObject({ state: 'reconciled' });
    expect(storage.delete.mock.calls.filter(([object]) => object.objectKey === row.object.objectKey)).toEqual([
      [row.object, '123'], [row.object, '123'],
    ]);
    expect(storage.inspectUploadedObject.mock.calls.filter(([object]) => object.objectKey === row.object.objectKey)).toHaveLength(1);
    await expect(service.verifyRecognition(payload)).rejects.toThrow('grant unavailable');
  });
  it('does not settle after the expirer wins the same reservation', async () => {
    const issued = await service.issue('tenant-c', 'client-c', { ...request, requestId: randomUUID(), timestamp: 3000 });
    let release!: () => void, started!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const entered = new Promise<void>(resolve => { started = resolve; });
    storage.inspectUploadedObject.mockImplementationOnce(async () => { started(); await gate; return { version: '123', sizeBytes: 3,
      contentType: 'image/jpeg', md5Base64: request.md5Base64, timeCreated: new Date().toISOString() }; });
    const pending = service.verify('tenant-c', 'client-c', 'camera-a', 'recognition-3000', issued.data.snapshot.bucket, issued.data.snapshot.objectKey);
    await entered;
    const now = Date.now();
    await grants.updateOne({ id: issued.data.uploadGrantId }, { $set: { expiresAt: now - 1, nextCleanupAt: now - 1 } });
    await service.reconcileExpired(now);
    release();
    await expect(pending).rejects.toThrow();
    expect(await grants.findOne({ id: issued.data.uploadGrantId }).lean()).toMatchObject({ state: 'expired' });
  });
  it('bounds signing retries while preserving the original expiry', async () => {
    const input = { ...request, requestId: randomUUID(), timestamp: 4000 };
    const first = await service.issue('tenant-d', 'client-d', input);
    for (let index = 0; index < 4; index++) {
      expect((await service.issue('tenant-d', 'client-d', input)).data.expiresAt).toBe(first.data.expiresAt);
    }
    await expect(service.issue('tenant-d', 'client-d', input)).rejects.toThrow('attempts exhausted');
  });

  it('orders snapshot reservation and tenant purge on the same write fence', async () => {
    const tenantId = 'tenant-purge-race';
    const input = { ...request, requestId: randomUUID(), timestamp: 5000 };
    const [issued, purged] = await Promise.allSettled([
      service.issue(tenantId, 'client-a', input),
      markLprTenantPurged(connection, tenantId),
    ]);
    if (issued.status === 'fulfilled') {
      expect(purged).toMatchObject({ status: 'rejected', reason: expect.objectContaining({ message: 'LPR_PRIVATE_MEDIA_RECONCILIATION_REQUIRED' }) });
      expect(await grants.countDocuments({ tenantId })).toBe(1);
    } else {
      expect(purged.status).toBe('fulfilled');
      expect(issued.reason).toMatchObject({ message: 'LPR_TENANT_PURGED' });
      expect(await grants.countDocuments({ tenantId })).toBe(0);
    }

    await markLprTenantPurged(connection, 'tenant-purged-first');
    const signingCalls = storage.createUpload.mock.calls.length;
    await expect(service.issue('tenant-purged-first', 'client-a', input)).rejects.toThrow('LPR_TENANT_PURGED');
    expect(storage.createUpload).toHaveBeenCalledTimes(signingCalls);
    expect(await admissions.countDocuments({ tenantId: 'tenant-purged-first' })).toBe(0);
  });
});
