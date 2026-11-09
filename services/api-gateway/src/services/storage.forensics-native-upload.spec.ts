import { Readable } from 'node:stream';
import type { ForensicsEvidenceUploadGrant } from '@veyviz/contracts';
import { RecordingStorageError, type NativeUploadCompletion, type NativeUploadSession, type StoredRecordingObject } from '@veyviz/data-authority/dist/storage/object-storage';
import { nativeUploadTargetHash } from '@veyviz/data-authority/dist/storage/native-upload-session';
import { ForensicsNativeUploadVerificationError, StorageService } from './storage.service';

const bindingHash = 'sha256:' + 'a'.repeat(64);
function harness() {
  const objectKey = 'tenants/tenant-a/forensics/uploads/search-a/task-a/result-a/frame-grant-a.jpg';
  const reference: StoredRecordingObject = { provider: 'gcs', bucketName: 'private-evidence', tenantId: 'tenant-a', cameraId: 'cam-a', owner: 'forensics', objectKey };
  const session: NativeUploadSession = { version: 1, protocol: 'gcs-resumable-v1', bindingHash, sessionHash: 'sha256:' + 'b'.repeat(64), targetHash: nativeUploadTargetHash('gcs', { bucketName: 'private-evidence', objectKey }), nonce: '11111111-1111-4111-8111-111111111111' };
  const completion: NativeUploadCompletion & { contentType: 'image/jpeg' } = { sizeBytes: 42, contentType: 'image/jpeg', md5Base64: 'AAAAAAAAAAAAAAAAAAAAAA==', version: '17', timeCreated: '2026-11-08T00:00:00Z', nativeWriteSettled: true, bindingHash, sessionHash: session.sessionHash, protocol: session.protocol };
  const grant: ForensicsEvidenceUploadGrant = { tenantId: 'tenant-a', cameraId: 'cam-a', bucket: 'private-evidence', objectKey, locator: 'https://storage.googleapis.com/private-evidence/' + objectKey,
    request: { searchId: 'search-a', taskId: 'task-a', resultId: 'result-a', requestId: 'grant-a', kind: 'frame', contentType: 'image/jpeg', byteLength: 42, md5: completion.md5Base64 },
    serviceClientId: 'client-a', retentionPolicyRef: 'policy:receipt', retentionDays: 30, expiresAt: Date.now() + 60000,
    nativeInit: { state: 'reserved', startedAt: Date.now(), attemptId: '22222222-2222-4222-8222-222222222222', bindingHash }, nativeSession: session };
  const adapter = {
    capabilities: { manualDelete: true },
    createNativeUploadSession: jest.fn().mockResolvedValue({ url: 'https://storage.googleapis.com/synthetic-upload-capability', method: 'PUT', headers: {}, exp: grant.expiresAt, session }),
    completeNativeUploadSession: jest.fn().mockResolvedValue(completion),
    reconcileNativeUploadSession: jest.fn().mockResolvedValue(completion),
    abortNativeUploadSession: jest.fn().mockResolvedValue({ nativeWriteSettled: true, protocol: session.protocol, bindingHash, sessionHash: session.sessionHash, outcome: 'completed', completion }),
    metadata: jest.fn().mockResolvedValue({ sizeBytes: 42, contentType: 'image/jpeg', version: '17', immutableVersion: true }),
    retention: jest.fn().mockResolvedValue({ state: 'clear' }), delete: jest.fn().mockResolvedValue(undefined),
  };
  const openRead = jest.fn().mockImplementation(async () => ({ stream: Readable.from([Buffer.from('ffd8ffe0000000000000000000000000', 'hex')]) }));
  const objects = { resolve: jest.fn((ref: StoredRecordingObject) => ({ adapter, object: { bucketName: 'private-evidence', objectKey: ref.objectKey, version: ref.version } })), openRead };
  const policy = jest.fn().mockResolvedValue(undefined);
  const service = Object.assign(Object.create(StorageService.prototype), { objects, assertForensicsEvidenceRetention: policy }) as StorageService;
  return { service, grant, reference, session, completion, adapter, objects, policy };
}

it('initializes native Forensics only after its owner reservation and existing policy check', async () => {
  const h = harness();
  await expect(h.service.createForensicsNativeUploadSession(h.grant, h.reference, bindingHash)).resolves.toMatchObject({ session: h.session });
  expect(h.policy.mock.invocationCallOrder[0]).toBeLessThan(h.adapter.createNativeUploadSession.mock.invocationCallOrder[0]);
  h.grant.nativeInit!.state = 'issued';
  await expect(h.service.createForensicsNativeUploadSession(h.grant, h.reference, bindingHash)).rejects.toMatchObject({ code: 'STORAGE_NATIVE_UPLOAD_PENDING' });
  expect(h.adapter.createNativeUploadSession).toHaveBeenCalledTimes(1);
});

it('requires exact native facts, retention policy and a version-pinned MIME sample before approval', async () => {
  const h = harness(); h.grant.nativeInit!.state = 'completing';
  await expect(h.service.completeForensicsNativeUploadSession(h.grant, h.reference, h.session, bindingHash)).resolves.toEqual(h.completion);
  expect(h.objects.openRead).toHaveBeenCalledWith({ ...h.reference, version: '17' }, expect.objectContaining({ rangeHeader: 'bytes=0-15', expectedContentType: 'image/jpeg', expectedSizeBytes: 42 }));
});

it('preserves a non-public exact native completion receipt when format approval fails', async () => {
  const h = harness(); h.grant.nativeInit!.state = 'completing';
  h.objects.openRead.mockResolvedValueOnce({ stream: Readable.from([Buffer.from('<html>bad</html>')]) });
  const error = await h.service.completeForensicsNativeUploadSession(h.grant, h.reference, h.session, bindingHash).catch(value => value);
  expect(error).toBeInstanceOf(ForensicsNativeUploadVerificationError);
  expect(error.nativeCompletion).toEqual(h.completion);
  expect(JSON.stringify(error)).not.toMatch(/sessionHash|nativeCompletion|md5Base64|storage.googleapis/);
  expect(h.adapter.delete).not.toHaveBeenCalled();
});

it('preserves native settlement if policy approval fails after the native upload committed', async () => {
  const h = harness(); h.grant.nativeInit!.state = 'completing'; h.policy.mockRejectedValue(new Error('policy unavailable'));
  const error = await h.service.completeForensicsNativeUploadSession(h.grant, h.reference, h.session, bindingHash).catch(value => value);
  expect(error.nativeCompletion).toEqual(h.completion);
  expect(h.objects.openRead).not.toHaveBeenCalled();
  expect(h.adapter.delete).not.toHaveBeenCalled();
});

it('read-only recovery never starts another completion or abort operation', async () => {
  const h = harness(); h.grant.nativeInit!.state = 'completing';
  await expect(h.service.reconcileForensicsNativeUploadSession(h.grant, h.reference, h.session, bindingHash)).resolves.toEqual(h.completion);
  expect(h.adapter.reconcileNativeUploadSession).toHaveBeenCalledTimes(1);
  expect(h.adapter.completeNativeUploadSession).not.toHaveBeenCalled(); expect(h.adapter.abortNativeUploadSession).not.toHaveBeenCalled();
});

it.each(['held', 'unknown'])('keeps Forensics bytes and recovery metadata when native retention is %s', async state => {
  const h = harness(); h.grant.nativeInit!.state = 'completed'; h.grant.nativeCompletion = h.completion;
  h.adapter.retention.mockResolvedValue({ state });
  await expect(h.service.removeForensicsEvidence(h.grant, { ...h.reference, version: '17' })).rejects.toMatchObject({ code: state === 'held' ? 'STORAGE_OBJECT_HELD' : 'STORAGE_RETENTION_UNKNOWN' });
  expect(h.adapter.delete).not.toHaveBeenCalled();
});

it('deletes only its exact terminal native version and requires actual absence afterward', async () => {
  const h = harness(); h.grant.nativeInit!.state = 'completed'; h.grant.nativeCompletion = h.completion;
  h.adapter.metadata.mockResolvedValueOnce({ sizeBytes: 42, contentType: 'image/jpeg', version: '17', immutableVersion: true })
    .mockResolvedValueOnce({ sizeBytes: 42, contentType: 'image/jpeg', version: '17', immutableVersion: true })
    .mockRejectedValueOnce(new RecordingStorageError('STORAGE_OBJECT_MISSING')).mockRejectedValueOnce(new RecordingStorageError('STORAGE_OBJECT_MISSING'));
  await expect(h.service.removeForensicsEvidence(h.grant, { ...h.reference, version: '17' })).resolves.toBe('removed');
  expect(h.adapter.delete).toHaveBeenCalledWith({ bucketName: 'private-evidence', objectKey: h.reference.objectKey, version: '17' }, '17');
  expect(h.grant.nativeCompletion).toEqual(h.completion);
  expect(h.adapter.metadata).toHaveBeenNthCalledWith(2, { bucketName: 'private-evidence', objectKey: h.reference.objectKey });
  expect(h.adapter.metadata).toHaveBeenNthCalledWith(4, { bucketName: 'private-evidence', objectKey: h.reference.objectKey });
});

it('refreshes owner authorization after provider checks immediately before native deletion', async () => {
  const h = harness(); h.grant.nativeInit!.state = 'completed'; h.grant.nativeCompletion = h.completion;
  h.adapter.metadata.mockResolvedValueOnce({ sizeBytes: 42, contentType: 'image/jpeg', version: '17', immutableVersion: true })
    .mockResolvedValueOnce({ sizeBytes: 42, contentType: 'image/jpeg', version: '17', immutableVersion: true })
    .mockRejectedValueOnce(new RecordingStorageError('STORAGE_OBJECT_MISSING')).mockRejectedValueOnce(new RecordingStorageError('STORAGE_OBJECT_MISSING'));
  const authorize = jest.fn().mockResolvedValue(undefined);
  await expect(h.service.removeForensicsEvidence(h.grant, { ...h.reference, version: '17' }, authorize)).resolves.toBe('removed');
  expect(h.adapter.retention.mock.invocationCallOrder[0]).toBeLessThan(authorize.mock.invocationCallOrder[0]);
  expect(authorize.mock.invocationCallOrder[0]).toBeLessThan(h.adapter.delete.mock.invocationCallOrder[0]);
});

it('preserves native bytes and receipt if fresh authorization is revoked during provider checks', async () => {
  const h = harness(); h.grant.nativeInit!.state = 'completed'; h.grant.nativeCompletion = h.completion;
  const authorize = jest.fn().mockRejectedValue(new Error('tenant lifecycle changed'));
  await expect(h.service.removeForensicsEvidence(h.grant, { ...h.reference, version: '17' }, authorize)).rejects.toMatchObject({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
  expect(authorize).toHaveBeenCalledTimes(1); expect(h.adapter.delete).not.toHaveBeenCalled();
  expect(h.grant.nativeCompletion).toEqual(h.completion);
});

it('holds an out-of-band current replacement before deleting any historical native version', async () => {
  const h = harness(); h.grant.nativeInit!.state = 'completed'; h.grant.nativeCompletion = h.completion;
  h.adapter.metadata.mockResolvedValueOnce({ sizeBytes: 42, contentType: 'image/jpeg', version: '17', immutableVersion: true })
    .mockResolvedValueOnce({ sizeBytes: 42, contentType: 'image/jpeg', version: '18', immutableVersion: true });
  const authorize = jest.fn().mockResolvedValue(undefined);
  await expect(h.service.removeForensicsEvidence(h.grant, { ...h.reference, version: '17' }, authorize)).rejects.toMatchObject({ code: 'STORAGE_OBJECT_CHANGED' });
  expect(h.adapter.delete).not.toHaveBeenCalled(); expect(authorize).not.toHaveBeenCalled();
  expect(h.adapter.retention).not.toHaveBeenCalled(); expect(h.grant.nativeCompletion).toEqual(h.completion);
});

it('does not mistake a missing pinned version for a missing key when a replacement exists', async () => {
  const h = harness(); h.grant.nativeInit!.state = 'completed'; h.grant.nativeCompletion = h.completion;
  h.adapter.metadata.mockRejectedValueOnce(new RecordingStorageError('STORAGE_OBJECT_MISSING'))
    .mockResolvedValueOnce({ sizeBytes: 42, contentType: 'image/jpeg', version: '18', immutableVersion: true });
  await expect(h.service.removeForensicsEvidence(h.grant, { ...h.reference, version: '17' })).rejects.toMatchObject({ code: 'STORAGE_OBJECT_CHANGED' });
  expect(h.adapter.delete).not.toHaveBeenCalled(); expect(h.grant.nativeCompletion).toEqual(h.completion);
});

it('holds a replacement detected after exact-version deletion and never deletes it on restart', async () => {
  const h = harness(); h.grant.nativeInit!.state = 'completed'; h.grant.nativeCompletion = h.completion;
  const owned = { sizeBytes: 42, contentType: 'image/jpeg', version: '17', immutableVersion: true };
  const replacement = { ...owned, version: '18' };
  h.adapter.metadata.mockResolvedValueOnce(owned).mockResolvedValueOnce(owned)
    .mockRejectedValueOnce(new RecordingStorageError('STORAGE_OBJECT_MISSING')).mockResolvedValueOnce(replacement);
  await expect(h.service.removeForensicsEvidence(h.grant, { ...h.reference, version: '17' })).rejects.toMatchObject({ code: 'STORAGE_OBJECT_CHANGED' });
  h.adapter.metadata.mockImplementation(async (object: { version?: string }) => {
    if (object.version === '17') throw new RecordingStorageError('STORAGE_OBJECT_MISSING');
    return replacement;
  });
  await expect(h.service.removeForensicsEvidence(h.grant, { ...h.reference, version: '17' })).rejects.toMatchObject({ code: 'STORAGE_OBJECT_CHANGED' });
  expect(h.adapter.delete).toHaveBeenCalledTimes(1);
  expect(h.adapter.delete).toHaveBeenCalledWith({ bucketName: 'private-evidence', objectKey: h.reference.objectKey, version: '17' }, '17');
  expect(h.grant.nativeCompletion).toEqual(h.completion);
});

it('acknowledges an idempotent restart only when both exact native version and unversioned head are absent', async () => {
  const h = harness(); h.grant.nativeInit!.state = 'completed'; h.grant.nativeCompletion = h.completion;
  h.adapter.metadata.mockRejectedValue(new RecordingStorageError('STORAGE_OBJECT_MISSING'));
  await expect(h.service.removeForensicsEvidence(h.grant, { ...h.reference, version: '17' })).resolves.toBe('missing');
  await expect(h.service.removeForensicsEvidence(h.grant, { ...h.reference, version: '17' })).resolves.toBe('missing');
  expect(h.adapter.metadata).toHaveBeenCalledTimes(4); expect(h.adapter.delete).not.toHaveBeenCalled();
  expect(h.adapter.metadata).toHaveBeenNthCalledWith(2, { bucketName: 'private-evidence', objectKey: h.reference.objectKey });
});

it.each(['before', 'after', 'missing-version'])('keeps cleanup pending when the %s current-head probe is denied or unknown', async stage => {
  const h = harness(); h.grant.nativeInit!.state = 'completed'; h.grant.nativeCompletion = h.completion;
  const owned = { sizeBytes: 42, contentType: 'image/jpeg', version: '17', immutableVersion: true };
  if (stage === 'after') h.adapter.metadata.mockResolvedValueOnce(owned).mockResolvedValueOnce(owned)
    .mockRejectedValueOnce(new RecordingStorageError('STORAGE_OBJECT_MISSING'));
  else if (stage === 'missing-version') h.adapter.metadata.mockRejectedValueOnce(new RecordingStorageError('STORAGE_OBJECT_MISSING'));
  else h.adapter.metadata.mockResolvedValueOnce(owned);
  h.adapter.metadata.mockRejectedValueOnce(Object.assign(new Error('provider probe denied'), { code: 403 }));
  await expect(h.service.removeForensicsEvidence(h.grant, { ...h.reference, version: '17' })).rejects.toMatchObject({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
  expect(h.adapter.delete).toHaveBeenCalledTimes(stage === 'after' ? 1 : 0);
  expect(h.grant.nativeCompletion).toEqual(h.completion);
});

it('never authorizes physical disposal from a legacy reusable PUT, expiry, mismatched actor camera or target', async () => {
  const h = harness();
  await expect(h.service.removeForensicsEvidence(h.grant, { ...h.reference, version: '17' })).rejects.toMatchObject({ code: 'STORAGE_CAPABILITY_UNSUPPORTED' });
  await expect(h.service.createForensicsNativeUploadSession(h.grant, { ...h.reference, cameraId: 'foreign-camera' }, bindingHash)).rejects.toMatchObject({ code: 'STORAGE_BINDING_INVALID' });
  await expect(h.service.createForensicsNativeUploadSession(h.grant, { ...h.reference, objectKey: h.reference.objectKey + '.foreign' }, bindingHash)).rejects.toMatchObject({ code: 'STORAGE_BINDING_INVALID' });
  expect(h.adapter.delete).not.toHaveBeenCalled(); expect(h.adapter.createNativeUploadSession).not.toHaveBeenCalled();
});
