import { BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { RecordingUploadRequestSchema } from '@veyviz/contracts/dist/recording-upload-grant';
import { RecordingUploadGrantService, RecordingSourceDeletePendingError } from './recording-upload-grant.service';
import type { RecordingUploadGrantEntity } from './recording-upload-grant.model';
import type { RecordingIngestInput } from '../dto/media.dto';
import { RecordingStorageError, type StoredRecordingObject } from '../storage/object-storage';

const now = 1800000000000, id = '00000000-0000-4000-8000-000000000001', md5 = 'AAAAAAAAAAAAAAAAAAAAAA==';
const request = () => RecordingUploadRequestSchema.parse({ recordingId: 'recording', camera: { id: 'camera' }, sizeBytes: 42, md5Base64: md5, ttlSeconds: 60 });
const ingest = (): RecordingIngestInput => ({ recordingId: 'recording', camera: { id: 'camera' }, site: { id: 'site' }, floor: { id: 'floor' }, zone: { id: 'zone' },
  time: { start: now - 60000, end: now - 1000 }, media: { uploadGrantId: id, sizeBytes: 42, durationSeconds: 59 } });
const object = (): StoredRecordingObject => ({ tenantId: 'tenant', cameraId: 'camera', provider: 's3', bindingId: 'binding', bindingRevision: 'r1', objectKey: 'tenants/tenant/recordings/camera/recording/opaque/clip.mp4' });
const nativeDescriptor = (bindingHash: string) => ({ version: 1 as const, protocol: 's3-multipart-single-v1' as const, bindingHash,
  sessionHash: `sha256:${'a'.repeat(64)}`, targetHash: `sha256:${'b'.repeat(64)}`, nonce: id, uploadId: 'private-native-upload-id' });
function fixture() {
  const row: RecordingUploadGrantEntity = { id, tenantId: 'tenant', cameraId: 'camera', siteId: 'site', recordingId: 'recording', purpose: 'recording-capture',
    object: object(), createOnly: true, sizeBytes: 42, contentType: 'video/mp4', md5Base64: md5, mode: 'verified',
    createdAt: new Date(now - 10000), expiresAt: new Date(now + 60000), status: 'reserved' };
  const session = { fixture: 'same-transaction' };
  const query = <T>(value: () => T) => {
    const chain: { session: jest.Mock; lean: jest.Mock; sort: jest.Mock; limit: jest.Mock; exec: jest.Mock } = {
      session: jest.fn(() => chain), lean: jest.fn(() => chain), sort: jest.fn(() => chain), limit: jest.fn(() => chain), exec: jest.fn(async () => value()) };
    return chain;
  };
  const grants = { create: jest.fn(async () => []), findOne: jest.fn(() => query(() => structuredClone(row))),
    countDocuments: jest.fn(() => query(() => 0)), updateOne: jest.fn(() => query(() => ({ modifiedCount: 1, matchedCount: 1 }))),
    find: jest.fn(() => query(() => [structuredClone(row)])), deleteOne: jest.fn(() => query(() => ({ deletedCount: 1 }))), exists: jest.fn(async () => null) };
  const storage = {
    resolveUploadObjectReference: jest.fn((input: { tenantId: string; cameraId: string; objectKey: string }) => ({ ...object(), ...input })),
    createStoredObjectUpload: jest.fn(async (_reference: StoredRecordingObject, input: { expiresAt: number }) => ({ url: 'https://upload.invalid/opaque', method: 'PUT', headers: { 'Content-Type': 'video/mp4', 'Content-MD5': md5 }, exp: input.expiresAt })),
    createNativeUploadSession: jest.fn(async (_reference: StoredRecordingObject, input: { expiresAt: number; bindingHash: string }) => ({ url: 'https://upload.invalid/one-shot', method: 'PUT', headers: { 'Content-Type': 'video/mp4', 'Content-MD5': md5 }, exp: input.expiresAt, session: nativeDescriptor(input.bindingHash) })),
    createLegacyStoredObjectUpload: jest.fn(async (_reference: StoredRecordingObject, input: { expiresAt: number }) => ({ url: 'https://upload.invalid/legacy', method: 'PUT', headers: { 'Content-Type': 'video/mp4' }, exp: input.expiresAt })),
    inspectStoredObjectUpload: jest.fn(async (_reference: StoredRecordingObject) => ({ sizeBytes: 42, contentType: 'video/mp4', md5Base64: md5, version: '17', timeCreated: new Date(now - 5000).toISOString() })),
    inspectStoredObjectRetention: jest.fn(async () => ({ state: 'clear' })), deleteStoredObject: jest.fn(async () => undefined),
    readStoredObjectMetadata: jest.fn(async () => { throw new RecordingStorageError('STORAGE_OBJECT_MISSING'); }),
  };
  const writes = { hasOutstandingUploadCapability: jest.fn(async () => false), reserveUpload: jest.fn(async () => undefined), withActiveWrite: jest.fn(async (_tenant: string, _site: string, write: (session: never) => Promise<unknown>) => write(session as never)) };
  const authorizer = { assertPurgeAllowed: jest.fn(async () => undefined) };
  const service = new RecordingUploadGrantService(grants as never, storage as never, writes as never, authorizer as never);
  return { service, row, grants, storage, writes, authorizer, session, query };
}

const originalBinding = process.env.RECORDING_MEDIA_UPLOAD_BINDING_ID, originalRevision = process.env.RECORDING_MEDIA_UPLOAD_BINDING_REVISION;
beforeEach(() => { jest.spyOn(Date, 'now').mockReturnValue(now); delete process.env.RECORDING_MEDIA_UPLOAD_BINDING_ID; delete process.env.RECORDING_MEDIA_UPLOAD_BINDING_REVISION; });
afterEach(() => { jest.restoreAllMocks(); if (originalBinding === undefined) delete process.env.RECORDING_MEDIA_UPLOAD_BINDING_ID; else process.env.RECORDING_MEDIA_UPLOAD_BINDING_ID = originalBinding;
  if (originalRevision === undefined) delete process.env.RECORDING_MEDIA_UPLOAD_BINDING_REVISION; else process.env.RECORDING_MEDIA_UPLOAD_BINDING_REVISION = originalRevision; });

it('reserves initialization before the native provider call and persists its descriptor before exposing the URL', async () => {
  const f = fixture(); process.env.RECORDING_MEDIA_UPLOAD_BINDING_ID = 'binding'; process.env.RECORDING_MEDIA_UPLOAD_BINDING_REVISION = 'r1';
  const reply = await f.service.issue('tenant', 'camera', 'site', request());
  expect(f.storage.resolveUploadObjectReference).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant', cameraId: 'camera', bindingId: 'binding', bindingRevision: 'r1' }));
  const [rows, options] = f.grants.create.mock.calls[0] as unknown as [RecordingUploadGrantEntity[], { session: unknown }];
  expect(rows[0]).toMatchObject({ tenantId: 'tenant', cameraId: 'camera', siteId: 'site', purpose: 'recording-capture', status: 'reserved', createOnly: true, mode: 'verified', sizeBytes: 42, md5Base64: md5, nativeSession: { state: 'initializing', protocol: 's3-multipart-single-v1' } });
  expect(options.session).toBe(f.session);
  expect(rows[0].object.objectKey).toBe(`tenants/tenant/recordings/camera/recording/${reply.uploadGrantId}/clip.mp4`);
  expect(f.storage.createNativeUploadSession).toHaveBeenCalledWith(rows[0].object, { expectedContentType: 'video/mp4', expectedSizeBytes: 42, md5Base64: md5, expiresAt: now + 60000, bindingHash: rows[0].nativeSession!.bindingHash });
  expect(f.grants.create.mock.invocationCallOrder[0]).toBeLessThan(f.storage.createNativeUploadSession.mock.invocationCallOrder[0]);
  expect(f.storage.createNativeUploadSession.mock.invocationCallOrder[0]).toBeLessThan(f.grants.updateOne.mock.invocationCallOrder[0]);
  expect(f.grants.updateOne).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant', id: reply.uploadGrantId, 'nativeSession.state': 'initializing' }),
    { $set: { nativeSession: expect.objectContaining({ state: 'issued', descriptor: nativeDescriptor(rows[0].nativeSession!.bindingHash) }) } }, { session: f.session });
  expect(reply.recordingMedia).toEqual({ uploadGrantId: reply.uploadGrantId });
  expect(reply).not.toHaveProperty('session'); expect(reply).not.toHaveProperty('nativeSession'); expect(f.storage.createStoredObjectUpload).not.toHaveBeenCalled();
});

it('denies partial owner binding configuration and exhausted tenant admission before issuing a capability', async () => {
  const f = fixture(); process.env.RECORDING_MEDIA_UPLOAD_BINDING_ID = 'binding';
  await expect(f.service.issue('tenant', 'camera', 'site', request())).rejects.toMatchObject({ code: 'STORAGE_BINDING_INVALID' });
  delete process.env.RECORDING_MEDIA_UPLOAD_BINDING_ID;
  f.grants.countDocuments.mockImplementation(() => f.query(() => 32));
  await expect(f.service.issue('tenant', 'camera', 'site', request())).rejects.toBeInstanceOf(ServiceUnavailableException);
  expect(f.grants.create).not.toHaveBeenCalled(); expect(f.storage.createNativeUploadSession).not.toHaveBeenCalled();
});

it('retains the reservation if signing fails or attempts to extend the reserved expiry', async () => {
  const f = fixture(); f.storage.createNativeUploadSession.mockRejectedValueOnce(new Error('provider unavailable'));
  await expect(f.service.issue('tenant', 'camera', 'site', request())).rejects.toThrow('provider unavailable');
  expect(f.grants.create).toHaveBeenCalled(); expect(f.grants.deleteOne).not.toHaveBeenCalled();
  f.storage.createNativeUploadSession.mockImplementationOnce(async (_reference, input) => ({ url: 'https://upload.invalid', method: 'PUT', headers: { 'Content-Type': 'video/mp4', 'Content-MD5': md5 }, exp: now + 61000, session: nativeDescriptor(input.bindingHash) }));
  await expect(f.service.issue('tenant', 'camera', 'site', request())).rejects.toBeInstanceOf(ConflictException);
});

it('keeps legacy GCS requests grant-backed and rejects unverified upload on other providers', async () => {
  const f = fixture(), legacy = RecordingUploadRequestSchema.parse({ recordingId: 'recording', camera: { id: 'camera' } });
  await expect(f.service.issue('tenant', 'camera', 'site', legacy)).rejects.toMatchObject({ code: 'STORAGE_CAPABILITY_UNSUPPORTED' });
  f.storage.resolveUploadObjectReference.mockImplementation(input => ({ tenantId: input.tenantId, cameraId: input.cameraId, objectKey: input.objectKey, bucketName: 'legacy-bucket' }));
  const reply = await f.service.issue('tenant', 'camera', 'site', legacy);
  expect(f.storage.createLegacyStoredObjectUpload).toHaveBeenCalledWith(expect.objectContaining({ bucketName: 'legacy-bucket' }), { expectedContentType: 'video/mp4', expiresAt: now + 300000 });
  expect(reply.recordingMedia).toMatchObject({ uploadGrantId: reply.uploadGrantId, bucket: 'legacy-bucket', objectKey: reply.objectKey });
});

it.each(['tenant', 'camera', 'site', 'recording'] as const)('rejects a grant replay into another %s before inspecting any object', async scope => {
  const f = fixture(), dto = ingest(); let tenant = 'tenant';
  if (scope === 'tenant') tenant = 'other'; else if (scope === 'camera') dto.camera.id = 'other'; else if (scope === 'site') dto.site = { id: 'other' }; else dto.recordingId = 'other';
  await expect(f.service.verify(tenant, dto)).rejects.toBeInstanceOf(NotFoundException);
  expect(f.storage.inspectStoredObjectUpload).not.toHaveBeenCalled();
});

it.each([{ sizeBytes: 43 }, { sizeBytes: 0 }, { sizeBytes: 536870913 }, { contentType: 'text/plain' }, { md5Base64: 'AQEBAQEBAQEBAQEBAQEBAQ==' },
  { version: '' }, { timeCreated: 'invalid' }, { timeCreated: new Date(now + 60001).toISOString() }, { timeCreated: new Date(now - 15001).toISOString() }])('rejects native byte metadata mismatch %j', async patch => {
  const f = fixture(), actual = await f.storage.inspectStoredObjectUpload(f.row.object);
  f.storage.inspectStoredObjectUpload.mockResolvedValue({ ...actual, ...patch });
  await expect(f.service.verify('tenant', ingest())).rejects.toBeInstanceOf(ConflictException);
  expect(f.grants.updateOne).not.toHaveBeenCalled();
});

it('correlates old bucket/key ingest only to the same persisted grant and learns its immutable native facts', async () => {
  const f = fixture(); f.row.mode = 'legacy-gcs'; f.row.sizeBytes = undefined; f.row.md5Base64 = undefined;
  f.row.object = { tenantId: 'tenant', cameraId: 'camera', bucketName: 'legacy-bucket', objectKey: 'tenants/tenant/recordings/camera/clip.mp4' };
  const dto = { ...ingest(), media: { bucket: 'legacy-bucket', objectKey: f.row.object.objectKey, durationSeconds: 59 } };
  const verified = await f.service.verify('tenant', dto);
  expect(f.grants.findOne).toHaveBeenCalledWith({ tenantId: 'tenant', cameraId: 'camera', siteId: 'site', recordingId: 'recording', 'object.bucketName': 'legacy-bucket', 'object.objectKey': f.row.object.objectKey });
  expect(verified).toMatchObject({ sizeBytes: 42, md5Base64: md5, reference: { bucketName: 'legacy-bucket', version: '17' } });
  await expect(f.service.verify('tenant', { ...dto, media: { ...dto.media, objectKey: 'another-object' } })).rejects.toBeInstanceOf(NotFoundException);
});

it('consumes only in the caller transaction and permits only the identical capture/version retry', async () => {
  const f = fixture(), upload = await f.service.verify('tenant', ingest());
  await f.service.consume(upload, f.session as never);
  expect(f.grants.updateOne).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant', id, status: 'reserved' }),
    { $set: expect.objectContaining({ status: 'consumed', objectVersion: '17', captureFingerprint: upload.captureFingerprint, sizeBytes: 42, md5Base64: md5 }) }, { session: f.session });
  f.row.status = 'consumed'; f.row.captureFingerprint = upload.captureFingerprint; f.row.objectVersion = '17'; f.row.expiresAt = new Date(now - 1000);
  f.grants.updateOne.mockClear();
  await expect(f.service.consume(upload, f.session as never)).resolves.toBeUndefined(); expect(f.grants.updateOne).not.toHaveBeenCalled();
  await expect(f.service.consume({ ...upload, captureFingerprint: 'another-capture' }, f.session as never)).rejects.toBeInstanceOf(ConflictException);
  await expect(f.service.consume({ ...upload, reference: { ...upload.reference, version: '18' } }, f.session as never)).rejects.toBeInstanceOf(ConflictException);
});

it('rejects changed consumed capture metadata and pins provider reads to the consumed object version', async () => {
  const f = fixture(), dto = ingest(), upload = await f.service.verify('tenant', dto);
  f.row.status = 'consumed'; f.row.captureFingerprint = upload.captureFingerprint; f.row.objectVersion = '17';
  await expect(f.service.verify('tenant', dto)).resolves.toMatchObject({ reference: { version: '17' } });
  expect(f.storage.inspectStoredObjectUpload).toHaveBeenLastCalledWith(expect.objectContaining({ bindingId: 'binding', bindingRevision: 'r1', version: '17' }));
  await expect(f.service.verify('tenant', { ...dto, time: { ...dto.time, end: dto.time.end + 1 } })).rejects.toBeInstanceOf(ConflictException);
  const actual = await f.storage.inspectStoredObjectUpload(f.row.object);
  f.storage.inspectStoredObjectUpload.mockResolvedValue({ ...actual, version: '18' });
  await expect(f.service.verify('tenant', dto)).rejects.toBeInstanceOf(ConflictException);
});

it('binds explicit continuous capture to a verified grant without changing old capture fingerprints', async () => {
  const f = fixture(), input = ingest();
  const oldFingerprint = createHash('sha256').update(JSON.stringify([
    input.recordingId, input.camera.id, input.site?.id, input.floor.id, input.zone.id, input.time.start, input.time.end, 59, id,
  ])).digest('hex');
  const old = await f.service.verify('tenant', { ...input, metadata: { captureKind: 'continuous' } });
  expect(old.captureFingerprint).toBe(oldFingerprint);
  expect(old).not.toHaveProperty('captureKind');
  const classified = { ...input, captureKind: 'continuous' as const };
  const verified = await f.service.verify('tenant', classified);
  expect(verified.captureKind).toBe('continuous');
  expect(verified.captureFingerprint).not.toBe(oldFingerprint);
  f.row.status = 'consumed'; f.row.captureFingerprint = oldFingerprint; f.row.objectVersion = '17';
  await expect(f.service.verify('tenant', classified)).rejects.toBeInstanceOf(ConflictException);
  f.row.mode = 'legacy-gcs';
  f.storage.inspectStoredObjectUpload.mockClear();
  await expect(f.service.verify('tenant', classified)).rejects.toBeInstanceOf(BadRequestException);
  expect(f.storage.inspectStoredObjectUpload).not.toHaveBeenCalled();
});

it('never turns expired, cleanup-owned or CAS-lost grants into a new capture', async () => {
  const f = fixture(); f.row.expiresAt = new Date(now);
  await expect(f.service.verify('tenant', ingest())).rejects.toBeInstanceOf(ConflictException);
  expect(f.storage.inspectStoredObjectUpload).not.toHaveBeenCalled();
  f.row.expiresAt = new Date(now + 60000); const upload = await f.service.verify('tenant', ingest());
  f.grants.updateOne.mockImplementation(() => f.query(() => ({ modifiedCount: 0, matchedCount: 0 })));
  await expect(f.service.consume(upload, f.session as never)).rejects.toBeInstanceOf(ConflictException);
  f.row.status = 'cleanup_pending';
  await expect(f.service.consume(upload, f.session as never)).rejects.toBeInstanceOf(ConflictException);
});

it('retains the exact provider binding when expiry leaves native upload disposition unknown', async () => {
  const f = fixture(); f.row.expiresAt = new Date(now - 1);
  f.storage.inspectStoredObjectUpload.mockRejectedValue(new RecordingStorageError('STORAGE_OBJECT_MISSING'));
  await expect(f.service.purgeTenant('tenant', 'purge')).rejects.toBeInstanceOf(ConflictException);
  expect(f.grants.updateOne).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant', id }), expect.objectContaining({ $set: { status: 'cleanup_pending' } }));
  expect(f.grants.deleteOne).not.toHaveBeenCalled(); expect(f.storage.deleteStoredObject).not.toHaveBeenCalled();
  expect(f.storage.inspectStoredObjectUpload).toHaveBeenCalledWith(f.row.object);
});

it('does no provider reads/deletes when the physical-cleanup claim loses its CAS', async () => {
  const f = fixture(); f.row.expiresAt = new Date(now - 1);
  f.grants.updateOne.mockImplementation(() => f.query(() => ({ modifiedCount: 0, matchedCount: 0 })));
  await expect(f.service.purgeTenant('tenant', 'purge')).rejects.toBeInstanceOf(ConflictException);
  expect(f.storage.inspectStoredObjectUpload).not.toHaveBeenCalled(); expect(f.storage.deleteStoredObject).not.toHaveBeenCalled(); expect(f.grants.deleteOne).not.toHaveBeenCalled();
});

it.each(['held', 'unknown'])('keeps orphan binding/version when retention is %s', async state => {
  const f = fixture(); f.row.expiresAt = new Date(now - 1); f.storage.inspectStoredObjectRetention.mockResolvedValue({ state });
  await expect(f.service.purgeTenant('tenant', 'purge')).rejects.toBeInstanceOf(ConflictException);
  expect(f.grants.updateOne).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant', id }), expect.objectContaining({ $set: expect.objectContaining({ objectVersion: '17', sizeBytes: 42, md5Base64: md5 }) }));
  expect(f.storage.deleteStoredObject).not.toHaveBeenCalled(); expect(f.grants.deleteOne).not.toHaveBeenCalled();
});

it('keeps a deleted-and-confirmed-missing orphan grant until native PUT settlement is proven', async () => {
  const f = fixture(); f.row.expiresAt = new Date(now - 1);
  await expect(f.service.purgeTenant('tenant', 'purge')).rejects.toBeInstanceOf(ConflictException);
  expect(f.storage.deleteStoredObject).toHaveBeenCalledWith({ ...f.row.object, version: '17' });
  expect(f.storage.readStoredObjectMetadata).toHaveBeenCalledWith({ ...f.row.object, version: '17' });
  expect(f.grants.deleteOne).not.toHaveBeenCalled();
});

it('keeps an unexpired signed capability and never touches another tenant during purge', async () => {
  const f = fixture();
  await expect(f.service.purgeTenant('tenant', 'purge')).rejects.toBeInstanceOf(ConflictException);
  expect(f.grants.find).toHaveBeenCalledWith({ tenantId: 'tenant' });
  expect(f.storage.inspectStoredObjectUpload).not.toHaveBeenCalled(); expect(f.grants.deleteOne).not.toHaveBeenCalled();
  f.authorizer.assertPurgeAllowed.mockRejectedValueOnce(new Error('purge not authorized'));
  await expect(f.service.purgeTenant('tenant', 'other')).rejects.toThrow('purge not authorized');
});

it('holds consumed source deletion while native URL remains live and preserves binding without provider mutation', async () => {
  const f = fixture(); f.row.status = 'consumed'; f.row.objectVersion = '17';
  await expect(f.service.assertSourceDeleteAllowed({ tenantId: 'tenant', cameraId: 'camera', recordingId: 'recording', siteId: 'site', reference: { ...object(), version: '17' } }, now))
    .rejects.toMatchObject({ code: 'RECORDING_UPLOAD_CAPABILITY_PENDING' });
  expect(f.storage.deleteStoredObject).not.toHaveBeenCalled(); expect(f.grants.deleteOne).not.toHaveBeenCalled();
});

it.each(['consumed', 'cleanup_pending', 'reserved'] as const)('does not invent native writer settlement from expired grant %s', async status => {
  const f = fixture(); f.row.status = status; f.row.objectVersion = '17'; f.row.expiresAt = new Date(now - 1);
  await expect(f.service.assertSourceDeleteAllowed({ tenantId: 'tenant', cameraId: 'camera', recordingId: 'recording', siteId: 'site', reference: { ...object(), version: '17' } }, now))
    .rejects.toMatchObject({ code: 'RECORDING_UPLOAD_DISPOSITION_UNKNOWN' });
  expect(f.storage.readStoredObjectMetadata).not.toHaveBeenCalled(); expect(f.storage.deleteStoredObject).not.toHaveBeenCalled();
});

it.each([{ cameraId: 'other-camera' }, { recordingId: 'other-recording' }, { siteId: 'other-site' },
  { reference: { ...object(), version: '18' } }, { reference: { ...object(), version: '17', bindingRevision: 'r2' } }])('rejects source deletion binding substitution %p', async change => {
  const f = fixture(); f.row.status = 'consumed'; f.row.objectVersion = '17'; f.row.expiresAt = new Date(now - 1);
  await expect(f.service.assertSourceDeleteAllowed({ tenantId: 'tenant', cameraId: 'camera', recordingId: 'recording', siteId: 'site', reference: { ...object(), version: '17' }, ...change }, now))
    .rejects.toBeInstanceOf(RecordingSourceDeletePendingError);
  expect(f.storage.deleteStoredObject).not.toHaveBeenCalled();
});

it('checks outstanding legacy site capabilities even if no durable grant can match', async () => {
  const f = fixture(); f.writes.hasOutstandingUploadCapability.mockResolvedValue(true);
  f.grants.findOne.mockImplementation(() => f.query(() => null));
  await expect(f.service.assertSourceDeleteAllowed({ tenantId: 'tenant', cameraId: 'camera', recordingId: 'recording', siteId: 'site', reference: { ...object(), version: '17' } }, now))
    .rejects.toMatchObject({ code: 'RECORDING_UPLOAD_CAPABILITY_PENDING' });
  expect(f.grants.findOne).toHaveBeenCalledWith({ tenantId: 'tenant', 'object.objectKey': object().objectKey });
});
