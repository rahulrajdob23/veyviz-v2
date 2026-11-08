import { ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { ForensicsEvidenceUploadRequestSchema, type ForensicsEvidenceUploadRequest, type ForensicsEvidenceUploadGrant, type ForensicsEvidenceObjectMetadata } from '@veyviz/contracts';
import { reserveEvidenceUpload, lookupEvidenceUpload, completeEvidenceUpload, assertUploadedCallbackEvidence,
  initializeEvidenceNativeUpload, issueEvidenceNativeUpload, beginEvidenceNativeCompletion,
  settleEvidenceNativeCompletion, evidenceNativeMetadata } from './forensics-evidence-upload';
import type { ForensicsSearchRecord } from './forensics.types';

const request: ForensicsEvidenceUploadRequest = { searchId: 'search-1', taskId: 'task-1', resultId: 'result-1',
  requestId: 'upload-1', kind: 'frame', contentType: 'image/jpeg', byteLength: 42, md5: 'AAAAAAAAAAAAAAAAAAAAAA==' };
const record = () => ({ id: 'search-1', tenantId: 'tenant-a', source: { type: 'recording', recordingId: 'rec-1', cameraId: 'cam-1' }, tasks: [{ taskId: 'task-1', status: 'running',
  internalStatus: 'running', assignedCallbackClientId: 'client-a' }] }) as ForensicsSearchRecord;
const metadata = { byteLength: 42, contentType: 'image/jpeg', md5: request.md5, generation: '1', timeCreated: '2026-10-15T00:05:00.000Z' };

function settleNative(grant: ForensicsEvidenceUploadGrant, facts: ForensicsEvidenceObjectMetadata) {
  const attemptId = '11111111-1111-4111-8111-111111111111';
  const operationId = '22222222-2222-4222-8222-222222222222';
  initializeEvidenceNativeUpload(grant, attemptId, 1500);
  issueEvidenceNativeUpload(grant, attemptId, { version: 1,
    protocol: grant.storedObject?.provider === 's3' ? 's3-multipart-single-v1' : 'gcs-resumable-v1',
    bindingHash: grant.nativeInit!.bindingHash, sessionHash: 'sha256:' + 'b'.repeat(64),
    targetHash: 'sha256:' + 'c'.repeat(64), nonce: '33333333-3333-4333-8333-333333333333',
    ...(grant.storedObject?.provider === 's3' ? { uploadId: 'private-synthetic-upload-id' } : {}),
  });
  beginEvidenceNativeCompletion(grant, operationId);
  settleEvidenceNativeCompletion(grant, operationId, { nativeWriteSettled: true,
    protocol: grant.nativeSession!.protocol, bindingHash: grant.nativeInit!.bindingHash,
    sessionHash: grant.nativeSession!.sessionHash, sizeBytes: facts.byteLength,
    contentType: facts.contentType, md5Base64: facts.md5,
    version: facts.objectVersion ?? facts.generation!, timeCreated: facts.timeCreated });
}

describe('Forensics private evidence reservation', () => {
  const originalEnv = { ...process.env };
  beforeEach(() => {
    process.env.FORENSICS_EVIDENCE_POLICY_BINDINGS_JSON = JSON.stringify({ 'tenant-a': {
      bucket: 'private-evidence', policyId: 'existing-tenant-policy', retentionDays: 30, bindingRef: 'synthetic-policy-receipt',
    } });
  });
  afterEach(() => { process.env = { ...originalEnv }; });

  it('reserves one tenant/task/result object, reuses exact requests, and refuses conflict', () => {
    const search = record();
    const grant = reserveEvidenceUpload(search, request, 'client-a', 1000);
    expect(grant.objectKey).toBe('tenants/tenant-a/forensics/uploads/search-1/task-1/result-1/frame-upload-1.jpg');
    expect(grant.expiresAt).toBe(301000);
    expect(reserveEvidenceUpload(search, { ...request }, 'client-a', 2000)).toBe(grant);
    expect(search.tasks[0].evidenceUploads).toHaveLength(1);
    expect(() => reserveEvidenceUpload(search, { ...request, byteLength: 43 }, 'client-a', 2000)).toThrow(ConflictException);
    expect(() => reserveEvidenceUpload(search, { ...request, requestId: 'upload-2' }, 'client-a', 2000)).toThrow(ConflictException);
  });

  it('fails closed without configured existing retention and refuses another assigned client', () => {
    delete process.env.FORENSICS_EVIDENCE_POLICY_BINDINGS_JSON;
    expect(() => reserveEvidenceUpload(record(), request, 'client-a')).toThrow(ServiceUnavailableException);
    expect(() => reserveEvidenceUpload(record(), request, 'client-b')).toThrow(ForbiddenException);
  });

  it('requires the owner search camera before reserving any new native upload target', () => {
    const search = record(); delete (search as Partial<ForensicsSearchRecord>).source;
    expect(() => reserveEvidenceUpload(search, request, 'client-a', 1000)).toThrow(ServiceUnavailableException);
    expect(search.tasks[0].evidenceUploads).toBeUndefined();
  });

  it('refuses expired reservations, cancelled and terminal tasks', () => {
    const search = record();
    reserveEvidenceUpload(search, request, 'client-a', 1000);
    expect(() => lookupEvidenceUpload(search, request, 'client-a', 301000)).toThrow(ConflictException);
    for (const status of ['cancelled', 'completed', 'failed', 'timed_out'] as const) {
      search.tasks[0].internalStatus = status;
      expect(() => lookupEvidenceUpload(search, request, 'client-a', 2000)).toThrow(ConflictException);
    }
  });

  it('verifies exact bytes/type/checksum/generation before result binding', () => {
    const search = record();
    const grant = reserveEvidenceUpload(search, request, 'client-a', 1000);
    const callback = { results: [{ id: 'result-1', frameUrl: grant.locator }] };
    expect(() => assertUploadedCallbackEvidence(search.tasks[0], callback)).toThrow(ForbiddenException);
    expect(() => completeEvidenceUpload(grant, metadata, 2000)).toThrow(ConflictException);
    settleNative(grant, metadata);
    for (const patch of [{ byteLength: 43 }, { contentType: 'image/png' }, { md5: 'wrong' }])
      expect(() => completeEvidenceUpload(grant, { ...metadata, ...patch }, 2000)).toThrow(ConflictException);
    completeEvidenceUpload(grant, metadata, 2000);
    expect(() => assertUploadedCallbackEvidence(search.tasks[0], callback)).not.toThrow();
    expect(() => assertUploadedCallbackEvidence(search.tasks[0], { results: [{ id: 'other', frameUrl: grant.locator }] })).toThrow(ForbiddenException);
    expect(() => assertUploadedCallbackEvidence(search.tasks[0], { results: [{ id: 'result-1', snippetUrl: grant.locator }] })).toThrow(ForbiddenException);
    expect(() => completeEvidenceUpload(grant, { ...metadata, generation: '2' })).toThrow(ConflictException);
    completeEvidenceUpload(grant, metadata, 3000);
    expect(grant.completedAt).toBe(2000);
  });

  it('validates bounded MIME/size/checksum and rejects caller storage fields', () => {
    for (const patch of [{ contentType: 'text/html' }, { byteLength: 0 }, { byteLength: 26 * 1024 * 1024 },
      { kind: 'snippet' }, { md5: 'not-md5' }, { taskId: '../task' }, { bucket: 'attacker-bucket' }])
      expect(ForensicsEvidenceUploadRequestSchema.safeParse({ ...request, ...patch }).success).toBe(false);
  });

  it('replays only a verified immutable receipt after the task completes, without permitting a terminal upload', () => {
    const search = record();
    const completed = reserveEvidenceUpload(search, request, 'client-a', 1000);
    const pending = reserveEvidenceUpload(search, { ...request, resultId: 'result-2', requestId: 'upload-2' }, 'client-a', 1000);
    settleNative(completed, metadata);
    completeEvidenceUpload(completed, metadata, 2000);
    search.tasks[0].status = 'done';
    search.tasks[0].internalStatus = 'completed';
    expect(lookupEvidenceUpload(search, request, 'client-a', 400000)).toBe(completed);
    expect(reserveEvidenceUpload(search, { ...request }, 'client-a', 400000)).toBe(completed);
    expect(() => reserveEvidenceUpload(search, { ...request, byteLength: 43 }, 'client-a', 400000)).toThrow(ConflictException);
    expect(() => lookupEvidenceUpload(search, pending.request, 'client-a', 2000)).toThrow(ConflictException);
    expect(() => reserveEvidenceUpload(search, { ...request, resultId: 'result-3', requestId: 'upload-3' }, 'client-a', 2000)).toThrow(ConflictException);
    expect(() => lookupEvidenceUpload(search, request, 'client-b', 2000)).toThrow(ForbiddenException);
    expect(completed.completedAt).toBe(2000);
  });

  it('records the finalized object retention clock and holds without using reservation or completion time', () => {
    const search = record();
    const grant = reserveEvidenceUpload(search, request, 'client-a', 1000);
    expect(grant.uploadedAt).toBeUndefined();
    settleNative(grant, metadata);
    completeEvidenceUpload(grant, { ...metadata, temporaryHold: true, eventBasedHold: true }, 2000);
    expect(grant.uploadedAt).toBe(metadata.timeCreated);
    expect(grant.retentionDays).toBe(30);
    expect(grant.temporaryHold).toBe(true);
    expect(grant.eventBasedHold).toBe(true);
    expect(() => completeEvidenceUpload(grant, { ...metadata, timeCreated: '2026-10-16T00:05:00.000Z' }, 3000)).toThrow(ConflictException);
    expect(grant.uploadedAt).toBe(metadata.timeCreated);
  });

  it('preserves existing unassigned search compatibility while requiring a committed client for new uploads', () => {
    const search = record();
    delete search.tasks[0].assignedCallbackClientId;
    search.tasks[0].callbackAssignmentVersion = 1;
    expect(() => reserveEvidenceUpload(search, request, 'client-a', 1000)).toThrow(ServiceUnavailableException);
    delete search.tasks[0].callbackAssignmentVersion;
    expect(reserveEvidenceUpload(search, request, 'client-a', 1000).serviceClientId).toBe('client-a');
    expect(search.tasks[0].assignedCallbackClientId).toBe('client-a');
  });

  it('pins a provider reservation and opaque version without returning a provider read URL', () => {
    process.env.FORENSICS_EVIDENCE_POLICY_BINDINGS_JSON = JSON.stringify({ 'tenant-a': { bucket: 'private-evidence', policyId: 'policy', retentionDays: 30, bindingRef: 'receipt', storageBinding: { provider: 's3', id: 'aws-evidence', revision: 'r1' } } });
    const search = { ...record(), source: { type: 'recording', recordingId: 'rec-1', cameraId: 'cam-1' } } as ForensicsSearchRecord;
    const grant = reserveEvidenceUpload(search, request, 'client-a', 1000);
    expect(grant.storedObject).toMatchObject({ provider: 's3', bindingId: 'aws-evidence', bindingRevision: 'r1', tenantId: 'tenant-a', cameraId: 'cam-1', owner: 'forensics' });
    expect(grant.locator).toMatch(/^veyviz-evidence:\/\/object\/aws-evidence\/tenants\/tenant-a\/forensics\/uploads\//);
    expect(() => assertUploadedCallbackEvidence(search.tasks[0], { results: [{ id: 'result-1', frameUrl: grant.locator }] })).toThrow(ForbiddenException);
    settleNative(grant, { ...metadata, generation: undefined, objectVersion: 'opaque-native-version' });
    completeEvidenceUpload(grant, { ...metadata, generation: undefined, objectVersion: 'opaque-native-version' }, 2000);
    expect(grant.storedObject?.version).toBe('opaque-native-version');
    expect(() => assertUploadedCallbackEvidence(search.tasks[0], { results: [{ id: 'result-1', frameUrl: grant.locator }] })).not.toThrow();
    expect(() => completeEvidenceUpload(grant, { ...metadata, generation: undefined, objectVersion: 'different-version' }, 3000)).toThrow(ConflictException);
  });

  it('holds a lost initialization indefinitely instead of issuing a second native session', () => {
    const grant = reserveEvidenceUpload(record(), request, 'client-a', 1000);
    initializeEvidenceNativeUpload(grant, '11111111-1111-4111-8111-111111111111', 1500);
    const original = { ...grant.nativeInit };
    expect(() => initializeEvidenceNativeUpload(grant, '22222222-2222-4222-8222-222222222222', 2000)).toThrow(ConflictException);
    expect(() => initializeEvidenceNativeUpload(grant, '22222222-2222-4222-8222-222222222222', 900000)).toThrow(ConflictException);
    const recovered = record(); recovered.tasks[0].evidenceUploads = [grant];
    expect(lookupEvidenceUpload(recovered, request, 'client-a', 900000)).toBe(grant);
    expect(grant.nativeInit).toEqual(original);
    expect(grant.nativeSession).toBeUndefined();
  });

  it('preserves settled native recovery facts without approving display or callback evidence', () => {
    const search = record(), grant = reserveEvidenceUpload(search, request, 'client-a', 1000);
    settleNative(grant, metadata);
    expect(grant.nativeInit?.state).toBe('completed');
    expect(grant.nativeCompletion?.version).toBe('1');
    expect(evidenceNativeMetadata(grant)).toEqual(metadata);
    expect(grant.completedAt).toBeUndefined();
    expect(() => assertUploadedCallbackEvidence(search.tasks[0], { results: [{ id: 'result-1', frameUrl: grant.locator }] })).toThrow(ForbiddenException);
    expect(() => beginEvidenceNativeCompletion(grant, '44444444-4444-4444-8444-444444444444')).toThrow(ConflictException);
  });

  it('rejects stale operations, altered sessions and replacement versions without destroying the receipt', () => {
    const grant = reserveEvidenceUpload(record(), request, 'client-a', 1000);
    settleNative(grant, metadata);
    const receipt = { ...grant.nativeCompletion! };
    for (const [operationId, patch] of [
      ['44444444-4444-4444-8444-444444444444', {}],
      ['22222222-2222-4222-8222-222222222222', { sessionHash: 'sha256:' + 'd'.repeat(64) }],
      ['22222222-2222-4222-8222-222222222222', { version: '2' }],
    ] as const) expect(() => settleEvidenceNativeCompletion(grant, operationId, { ...receipt, ...patch })).toThrow(ConflictException);
    expect(grant.nativeCompletion).toEqual(receipt);
  });
});
