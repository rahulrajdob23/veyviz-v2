import { ConflictException } from '@nestjs/common';
import { RecordingUploadRequestSchema, type RecordingNativeUploadSession, type RecordingNativeUploadCompletion } from '@veyviz/contracts/dist/recording-upload-grant';
import { RecordingUploadGrantService, recordingNativeGrantBindingHash } from './recording-upload-grant.service';
import type { RecordingUploadGrantEntity } from './recording-upload-grant.model';
import type { RecordingIngestInput } from '../dto/media.dto';
import { RecordingStorageError, type StoredRecordingObject } from '../storage/object-storage';

const id = '00000000-0000-4000-8000-000000000001', md5 = 'AAAAAAAAAAAAAAAAAAAAAA==';
const hash = (letter: string) => `sha256:${letter.repeat(64)}`;
// Jest's host structuredClone creates foreign-realm Dates/objects; real Mongo lean rows use
// this service's realm. Preserve that boundary so native Date and exact receipt checks run.
function cloneFixture<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (Array.isArray(value)) return value.map(item => cloneFixture(item)) as T;
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneFixture(item)])) as T;
  return value;
}
function fixture() {
  const now = Date.now();
  const row: RecordingUploadGrantEntity = { id, tenantId: 'tenant', cameraId: 'camera', siteId: 'site', recordingId: 'recording', purpose: 'recording-capture',
    object: { tenantId: 'tenant', cameraId: 'camera', provider: 's3', bindingId: 'binding', bindingRevision: 'r1', objectKey: `tenants/tenant/recordings/camera/recording/${id}/clip.mp4` },
    createOnly: true, mode: 'verified', sizeBytes: 42, md5Base64: md5, contentType: 'video/mp4', createdAt: new Date(now - 10000), expiresAt: new Date(now + 60000), status: 'reserved' };
  const descriptor = (bindingHash: string): RecordingNativeUploadSession => ({ version: 1, protocol: 's3-multipart-single-v1', bindingHash,
    sessionHash: hash('a'), targetHash: hash('b'), nonce: id, uploadId: 'private-native-upload-id' });
  row.nativeSession = { state: 'issued', protocol: 's3-multipart-single-v1', bindingHash: recordingNativeGrantBindingHash(row), descriptor: descriptor(recordingNativeGrantBindingHash(row)) };
  const state = { row, results: [] as number[], deleted: false };
  const session = { transaction: 'owner-fence' };
  const query = <T>(read: () => T) => {
    const chain: Record<string, jest.Mock> = { session: jest.fn(() => chain), lean: jest.fn(() => chain), sort: jest.fn(() => chain), limit: jest.fn(() => chain), exec: jest.fn(async () => read()) };
    return chain;
  };
  const model = {
    create: jest.fn(async (rows: RecordingUploadGrantEntity[]) => { state.row = cloneFixture(rows[0]); return []; }),
    countDocuments: jest.fn(() => query(() => 0)), findOne: jest.fn(() => query(() => cloneFixture(state.row))),
    find: jest.fn(() => query(() => [cloneFixture(state.row)])), exists: jest.fn(async () => state.deleted ? null : { id: state.row.id }),
    updateOne: jest.fn((_filter: unknown, update: { $set: Record<string, unknown> }, _options?: unknown) => query(() => {
      const modifiedCount = state.results.shift() ?? 1;
      if (modifiedCount) {
        const direct = cloneFixture(update.$set);
        if ('nativeSession.state' in direct) { state.row.nativeSession!.state = direct['nativeSession.state'] as NonNullable<RecordingUploadGrantEntity['nativeSession']>['state']; delete direct['nativeSession.state']; }
        Object.assign(state.row, direct);
      }
      return { modifiedCount, matchedCount: modifiedCount };
    })),
    deleteOne: jest.fn(() => query(() => { state.deleted = true; return { deletedCount: 1 }; })),
  };
  const completion = (): RecordingNativeUploadCompletion => ({ nativeWriteSettled: true, protocol: state.row.nativeSession!.protocol,
    bindingHash: state.row.nativeSession!.bindingHash, sessionHash: state.row.nativeSession!.descriptor!.sessionHash,
    sizeBytes: 42, contentType: 'video/mp4', md5Base64: md5, version: '17', timeCreated: new Date(now - 5000).toISOString() });
  const storage = {
    resolveUploadObjectReference: jest.fn((input: { tenantId: string; cameraId: string; objectKey: string }): StoredRecordingObject => ({ ...input, provider: 's3', bindingId: 'binding', bindingRevision: 'r1' })),
    createNativeUploadSession: jest.fn(async (_reference: StoredRecordingObject, input: { expiresAt: number; bindingHash: string }) => ({ url: 'https://upload.invalid/one-shot', method: 'PUT', exp: input.expiresAt,
      headers: { 'Content-Type': 'video/mp4', 'Content-MD5': md5 }, session: descriptor(input.bindingHash) })),
    completeNativeUploadSession: jest.fn(async () => completion()),
    reconcileNativeUploadSession: jest.fn(async () => completion()),
    abortNativeUploadSession: jest.fn(async () => ({ nativeWriteSettled: true, protocol: state.row.nativeSession!.protocol, bindingHash: state.row.nativeSession!.bindingHash,
      sessionHash: state.row.nativeSession!.descriptor!.sessionHash, outcome: 'aborted' as const })),
    inspectStoredObjectAvailability: jest.fn(async () => 'available'), inspectStoredObjectRetention: jest.fn(async () => ({ state: 'clear' })),
    inspectStoredObjectUpload: jest.fn(async () => { throw new Error('modern upload must use native completion'); }),
    deleteStoredObject: jest.fn(async () => undefined), readStoredObjectMetadata: jest.fn(async () => { throw new RecordingStorageError('STORAGE_OBJECT_MISSING'); }),
  };
  const writes = { reserveUpload: jest.fn(async () => undefined), hasOutstandingUploadCapability: jest.fn(async () => false),
    withActiveWrite: jest.fn(async (_tenant: string, _site: string, write: (session: never) => Promise<unknown>) => write(session as never)) };
  const authorizer = { assertPurgeAllowed: jest.fn(async () => undefined) };
  const service = new RecordingUploadGrantService(model as never, storage as never, writes as never, authorizer as never);
  const cold = () => new RecordingUploadGrantService(model as never, storage as never, writes as never, authorizer as never);
  const dto = (): RecordingIngestInput => ({ recordingId: 'recording', camera: { id: 'camera' }, site: { id: 'site' }, floor: { id: 'floor' }, zone: { id: 'zone' },
    time: { start: now - 60000, end: now - 1000 }, media: { uploadGrantId: state.row.id, durationSeconds: 59 } });
  const request = RecordingUploadRequestSchema.parse({ recordingId: 'recording', camera: { id: 'camera' }, sizeBytes: 42, md5Base64: md5, ttlSeconds: 60 });
  const expire = () => {
    state.row.expiresAt = new Date(now - 6000);
    state.row.nativeSession = { state: 'issued', protocol: 's3-multipart-single-v1', bindingHash: recordingNativeGrantBindingHash(state.row), descriptor: descriptor(recordingNativeGrantBindingHash(state.row)) };
  };
  return { service, cold, state, model, storage, writes, authorizer, session, dto, request, completion, expire, now, descriptor };
}

it.each(['ambiguous SDK initialization', 'descriptor persistence CAS loss'])('does not expose or reinitialize a native URL after %s', async failure => {
  const f = fixture();
  if (failure.startsWith('ambiguous')) f.storage.createNativeUploadSession.mockRejectedValueOnce(new Error('native initialization outcome unknown'));
  else f.state.results.push(0);
  await expect(f.service.issue('tenant', 'camera', 'site', f.request)).rejects.toThrow();
  expect(f.state.row.nativeSession?.state).toBe('initializing'); expect(f.state.row.nativeSession?.descriptor).toBeUndefined();
  expect(f.storage.createNativeUploadSession).toHaveBeenCalledTimes(1);
  expect(f.model.create.mock.invocationCallOrder[0]).toBeLessThan(f.storage.createNativeUploadSession.mock.invocationCallOrder[0]);
  await expect(f.cold().verify('tenant', f.dto())).rejects.toBeInstanceOf(ConflictException);
  expect(f.storage.createNativeUploadSession).toHaveBeenCalledTimes(1); expect(f.storage.completeNativeUploadSession).not.toHaveBeenCalled();
  expect(f.model.deleteOne).not.toHaveBeenCalled();
});

it('rejects an SDK descriptor from another binding before persisting issued state or returning its URL', async () => {
  const f = fixture();
  f.storage.createNativeUploadSession.mockImplementationOnce(async (_reference, input) => ({ url: 'https://upload.invalid/foreign', method: 'PUT', headers: { 'Content-Type': 'video/mp4', 'Content-MD5': md5 }, exp: input.expiresAt, session: f.descriptor(hash('c')) }));
  await expect(f.service.issue('tenant', 'camera', 'site', f.request)).rejects.toBeInstanceOf(ConflictException);
  expect(f.state.row.nativeSession?.state).toBe('initializing'); expect(f.model.updateOne).not.toHaveBeenCalled();
});

it('claims finalization durably before the single mutating completion, then persists its receipt before capture', async () => {
  const f = fixture(), upload = await f.service.verify('tenant', f.dto());
  expect(f.storage.completeNativeUploadSession).toHaveBeenCalledWith(f.state.row.object, f.state.row.nativeSession!.descriptor,
    { expectedContentType: 'video/mp4', expectedSizeBytes: 42, md5Base64: md5, expiresAt: f.state.row.expiresAt.getTime(), bindingHash: f.state.row.nativeSession!.bindingHash });
  expect(f.model.updateOne.mock.invocationCallOrder[0]).toBeLessThan(f.storage.completeNativeUploadSession.mock.invocationCallOrder[0]);
  expect(f.model.updateOne).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant', id, status: 'reserved', 'nativeSession.state': 'issued' }),
    { $set: { 'nativeSession.state': 'finalizing' } }, { session: f.session });
  expect(f.model.updateOne).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant', id, status: 'reserved', 'nativeSession.state': { $in: ['finalizing', 'completion_unknown'] },
    'nativeSession.descriptor.sessionHash': hash('a') }), { $set: expect.objectContaining({ 'nativeSession.state': 'settled', nativeCompletion: f.completion(), objectVersion: '17', nativeWriteSettledAt: expect.any(Date) }) }, { session: f.session });
  expect(f.state.row.nativeSession!.state).toBe('settled');
  await f.service.consume(upload, f.session as never);
  expect(f.state.row.status).toBe('consumed'); expect(f.storage.inspectStoredObjectUpload).not.toHaveBeenCalled();
});

it.each([{ nativeWriteSettled: false }, { protocol: 'gcs-resumable-v1' }, { bindingHash: hash('c') }, { sessionHash: hash('d') },
  { sizeBytes: 43 }, { md5Base64: 'AQEBAQEBAQEBAQEBAQEBAQ==' }, { contentType: 'text/plain' }, { timeCreated: 'invalid' }])('does not attach bytes from an unbound or nonterminal native receipt %j', async patch => {
  const f = fixture(), receipt = f.completion(); f.storage.completeNativeUploadSession.mockResolvedValue({ ...receipt, ...patch } as never);
  await expect(f.service.verify('tenant', f.dto())).rejects.toThrow();
  expect(['finalizing', 'completion_unknown']).toContain(f.state.row.nativeSession!.state); expect(f.state.row.nativeCompletion).toBeUndefined();
  expect(f.storage.abortNativeUploadSession).not.toHaveBeenCalled();
});

it('keeps a completed provider session recoverable when settlement persistence loses CAS, without creating another native session', async () => {
  const f = fixture(); f.state.results.push(1, 0);
  await expect(f.service.verify('tenant', f.dto())).rejects.toBeInstanceOf(ConflictException);
  expect(f.state.row.nativeSession!.state).toBe('finalizing');
  const recovered = await f.cold().verify('tenant', f.dto());
  expect(recovered.reference.version).toBe('17'); expect(f.state.row.nativeSession!.state).toBe('settled');
  expect(f.storage.createNativeUploadSession).not.toHaveBeenCalled(); expect(f.storage.completeNativeUploadSession).toHaveBeenCalledTimes(1);
  expect(f.storage.reconcileNativeUploadSession).toHaveBeenCalledTimes(1);
});

it('cold retries retain one native session and reject a changed terminal receipt even for the same object version', async () => {
  const f = fixture(), dto = f.dto(); await f.service.verify('tenant', dto);
  await expect(f.cold().verify('tenant', dto)).resolves.toMatchObject({ reference: { version: '17' } });
  expect(f.storage.createNativeUploadSession).not.toHaveBeenCalled();
  f.storage.reconcileNativeUploadSession.mockResolvedValue({ ...f.completion(), timeCreated: new Date(f.now - 4000).toISOString() });
  await expect(f.cold().verify('tenant', dto)).rejects.toBeInstanceOf(ConflictException);
});

it('cannot bypass the durable native receipt with a verified caller snapshot that omits native state', async () => {
  const f = fixture(), upload = await f.service.verify('tenant', f.dto());
  f.state.row.nativeSession!.state = 'issued'; f.state.row.nativeCompletion = undefined;
  f.model.updateOne.mockClear();
  const stale = { ...upload, grant: { ...upload.grant, nativeSession: undefined, nativeCompletion: undefined } };
  await expect(f.service.consume(stale, f.session as never)).rejects.toBeInstanceOf(ConflictException);
  expect(f.model.updateOne).not.toHaveBeenCalled();
});

it('leaves initialization uncertainty and abort-pending sessions bound to cleanup instead of deleting their recovery record', async () => {
  const f = fixture(); f.expire(); f.state.row.nativeSession!.state = 'initializing'; f.state.row.nativeSession!.descriptor = undefined;
  await expect(f.service.purgeTenant('tenant', 'purge')).rejects.toBeInstanceOf(ConflictException);
  expect(f.storage.completeNativeUploadSession).not.toHaveBeenCalled(); expect(f.storage.abortNativeUploadSession).not.toHaveBeenCalled(); expect(f.model.deleteOne).not.toHaveBeenCalled();
  const pending = fixture(); pending.expire();
  pending.storage.abortNativeUploadSession.mockRejectedValue(new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED'));
  await expect(pending.service.purgeTenant('tenant', 'purge')).rejects.toBeInstanceOf(ConflictException);
  expect(pending.state.row.status).toBe('cleanup_pending'); expect(pending.state.row.nativeSession!.descriptor?.sessionHash).toBe(hash('a'));
  expect(pending.state.row.nativeSession!.state).toBe('abort_unknown'); expect(pending.storage.completeNativeUploadSession).not.toHaveBeenCalled();
  pending.storage.reconcileNativeUploadSession.mockRejectedValue(new RecordingStorageError('STORAGE_OBJECT_MISSING'));
  await expect(pending.cold().purgeTenant('tenant', 'purge')).rejects.toBeInstanceOf(ConflictException);
  expect(pending.storage.abortNativeUploadSession).toHaveBeenCalledTimes(1); expect(pending.storage.reconcileNativeUploadSession).toHaveBeenCalledTimes(1);
  expect(pending.model.deleteOne).not.toHaveBeenCalled(); expect(pending.storage.deleteStoredObject).not.toHaveBeenCalled();
});

it('allows only a bound terminal abort plus confirmed object absence to retire an unused modern grant', async () => {
  const f = fixture(); f.expire(); f.storage.completeNativeUploadSession.mockRejectedValue(new RecordingStorageError('STORAGE_OBJECT_MISSING'));
  f.storage.inspectStoredObjectAvailability.mockResolvedValue('missing');
  await expect(f.service.purgeTenant('tenant', 'purge')).resolves.toBe(1);
  expect(f.storage.completeNativeUploadSession).not.toHaveBeenCalled();
  expect(f.model.updateOne.mock.invocationCallOrder[1]).toBeLessThan(f.storage.abortNativeUploadSession.mock.invocationCallOrder[0]);
  expect(f.model.updateOne).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant', id, status: 'cleanup_pending', 'nativeSession.descriptor.sessionHash': hash('a') }),
    { $set: expect.objectContaining({ 'nativeSession.state': 'aborted', nativeAbort: expect.objectContaining({ outcome: 'aborted', nativeWriteSettled: true }) }) });
  expect(f.storage.deleteStoredObject).not.toHaveBeenCalled();
});

it.each(['available', 'unknown'])('retains an aborted native session when object disposition is %s instead of confirmed missing', async availability => {
  const f = fixture(); f.expire(); f.storage.completeNativeUploadSession.mockRejectedValue(new RecordingStorageError('STORAGE_OBJECT_MISSING'));
  f.storage.inspectStoredObjectAvailability.mockResolvedValue(availability);
  await expect(f.service.purgeTenant('tenant', 'purge')).rejects.toBeInstanceOf(ConflictException);
  expect(f.state.row.nativeSession!.state).toBe('aborted'); expect(f.state.row.nativeAbort?.outcome).toBe('aborted');
  expect(f.model.deleteOne).not.toHaveBeenCalled(); expect(f.storage.deleteStoredObject).not.toHaveBeenCalled();
});

it('rejects late ingest while permitting terminal native cleanup of the same late object version', async () => {
  const f = fixture(); f.expire(); f.state.row.nativeSession!.state = 'completion_unknown';
  await expect(f.service.verify('tenant', f.dto())).rejects.toBeInstanceOf(ConflictException);
  expect(f.storage.completeNativeUploadSession).not.toHaveBeenCalled();
  await expect(f.service.purgeTenant('tenant', 'purge')).resolves.toBe(1);
  expect(f.storage.reconcileNativeUploadSession).toHaveBeenCalledTimes(1);
  expect(f.storage.completeNativeUploadSession).not.toHaveBeenCalled(); expect(f.storage.abortNativeUploadSession).not.toHaveBeenCalled();
  expect(f.storage.deleteStoredObject).toHaveBeenCalledWith(expect.objectContaining({ bindingId: 'binding', bindingRevision: 'r1', version: '17' }));
  const receiptWrite = f.model.updateOne.mock.calls.findIndex(([, update]) => Boolean(update.$set.nativeCompletion));
  expect(receiptWrite).toBeGreaterThanOrEqual(0);
  expect(f.model.updateOne.mock.invocationCallOrder[receiptWrite]).toBeLessThan(f.storage.deleteStoredObject.mock.invocationCallOrder[0]);
});

it('reconciles a completion timeout read-only across cold retry and expired purge without repeating Complete or Abort', async () => {
  const f = fixture(); f.storage.completeNativeUploadSession.mockRejectedValueOnce(new Error('provider response lost'));
  await expect(f.service.verify('tenant', f.dto())).rejects.toThrow('provider response lost');
  expect(f.state.row.nativeSession!.state).toBe('completion_unknown');
  f.storage.reconcileNativeUploadSession.mockRejectedValue(new RecordingStorageError('STORAGE_OBJECT_MISSING'));
  await expect(f.cold().verify('tenant', f.dto())).rejects.toMatchObject({ code: 'STORAGE_OBJECT_MISSING' });
  const clock = jest.spyOn(Date, 'now').mockReturnValue(f.state.row.expiresAt.getTime() + 1);
  try { await expect(f.cold().purgeTenant('tenant', 'purge')).rejects.toBeInstanceOf(ConflictException); }
  finally { clock.mockRestore(); }
  expect(f.storage.completeNativeUploadSession).toHaveBeenCalledTimes(1); expect(f.storage.abortNativeUploadSession).not.toHaveBeenCalled();
  expect(f.storage.reconcileNativeUploadSession).toHaveBeenCalledTimes(2); expect(f.state.row.nativeSession!.state).toBe('completion_unknown');
  expect(f.model.deleteOne).not.toHaveBeenCalled();
});

it('allows a competing verifier only read-only reconciliation while the claimed completion is in flight', async () => {
  const f = fixture(); let release!: (value: RecordingNativeUploadCompletion) => void, entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const pending = new Promise<RecordingNativeUploadCompletion>(resolve => { release = resolve; });
  f.storage.completeNativeUploadSession.mockImplementationOnce(async () => { entered(); return pending; });
  f.storage.reconcileNativeUploadSession.mockRejectedValueOnce(new RecordingStorageError('STORAGE_OBJECT_MISSING'));
  const first = f.service.verify('tenant', f.dto()); await started;
  expect(f.state.row.nativeSession!.state).toBe('finalizing');
  await expect(f.cold().verify('tenant', f.dto())).rejects.toMatchObject({ code: 'STORAGE_OBJECT_MISSING' });
  expect(f.storage.completeNativeUploadSession).toHaveBeenCalledTimes(1); expect(f.storage.abortNativeUploadSession).not.toHaveBeenCalled();
  release(f.completion()); await expect(first).resolves.toMatchObject({ reference: { version: '17' } });
  expect(f.storage.reconcileNativeUploadSession).toHaveBeenCalledTimes(1);
});

it.each(['finalizing', 'completion_unknown', 'aborting', 'abort_unknown'] as const)('never reclaims expired %s for another provider mutation', async phase => {
  const f = fixture(); f.expire(); f.state.row.nativeSession!.state = phase;
  f.storage.reconcileNativeUploadSession.mockRejectedValue(new RecordingStorageError('STORAGE_OBJECT_MISSING'));
  await expect(f.cold().purgeTenant('tenant', 'purge')).rejects.toBeInstanceOf(ConflictException);
  expect(f.storage.reconcileNativeUploadSession).toHaveBeenCalledTimes(1);
  expect(f.storage.completeNativeUploadSession).not.toHaveBeenCalled(); expect(f.storage.abortNativeUploadSession).not.toHaveBeenCalled();
  expect(f.state.row.nativeSession!.state).toBe(phase); expect(f.model.deleteOne).not.toHaveBeenCalled();
});

it('classifies explicit native-active reconciliation as pending without hiding provider outages', async () => {
  const f = fixture(); f.state.row.nativeSession!.state = 'completion_unknown';
  f.storage.reconcileNativeUploadSession.mockRejectedValue(new RecordingStorageError('STORAGE_NATIVE_UPLOAD_PENDING'));
  await expect(f.cold().verify('tenant', f.dto())).rejects.toMatchObject({ status: 409, code: 'RECORDING_UPLOAD_DISPOSITION_UNKNOWN' });
  f.storage.reconcileNativeUploadSession.mockRejectedValue(new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE'));
  await expect(f.cold().verify('tenant', f.dto())).rejects.toMatchObject({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
  expect(f.state.row.nativeSession!.state).toBe('completion_unknown');
  expect(f.storage.completeNativeUploadSession).not.toHaveBeenCalled(); expect(f.storage.abortNativeUploadSession).not.toHaveBeenCalled();
});
