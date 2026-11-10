import { beginPhotoSubjectCompletion, beginPhotoSubjectRevocation, completePhotoSubject, initializePhotoSubject, issuePhotoSubject, settlePhotoSubjectAbort, settlePhotoSubjectNative,
  requirePhotoSubject, reservePhotoSubject, revokePhotoSubject, settlePhotoSubjectRevocation } from './forensics-photo-subject';

const request = { subjectRef: 'subject-a', requestId: 'request-a', tenantId: 'tenant-a', actorId: 'user-a',
  recordingId: 'recording-a', cameraId: 'camera-a', createdAt: 100, authorizationDeclared: true, content: { contentType: 'image/jpeg' as const,
    byteLength: 42, md5: 'AAAAAAAAAAAAAAAAAAAAAA==' } };
const authority = { tenantId: 'tenant-a', actorId: 'user-a', recordingId: 'recording-a', cameraId: 'camera-a',
  purpose: 'recording_photo_search' as const, policyRevision: 'policy-1', authorizationRef: 'consent-1', authorizationRevision: 'consent-r1', authorizationValidUntil: 5_000,
  authorizationMethod: 'operator_declared' as const, authorizationAt: 100,
  retentionPolicyRef: 'retention-1', retentionDays: 1, retentionUntil: 86_400_100, uploadExpiresAt: 1_000,
  storageBindingId: 'storage-1', storageBindingRevision: 'revision-1', bucket: 'private-evidence',
  objectKey: 'tenants/tenant-a/forensics/uploads/subjects/subject-a/photo' };
const sessionHash = 'sha256:' + 'b'.repeat(64);
const session = (bindingHash: string) => ({ version: 1 as const, protocol: 'gcs-resumable-v1' as const,
  bindingHash, sessionHash, targetHash: 'sha256:' + 'c'.repeat(64), nonce: '00000000-0000-4000-8000-000000000001' });
const receipt = (bindingHash: string) => ({ nativeWriteSettled: true as const, protocol: 'gcs-resumable-v1' as const,
  bindingHash, sessionHash, sizeBytes: 42, contentType: 'image/jpeg' as const, md5Base64: request.content.md5,
  version: '123', timeCreated: '2026-11-10T00:00:00.000Z' });

it('requires configured tenant, actor, camera, purpose, consent, storage and retention authority', () => {
  expect(() => reservePhotoSubject(request, undefined, 100)).toThrow('not configured');
  for (const policy of [{ ...authority, tenantId: 'tenant-b' }, { ...authority, actorId: 'user-b' },
    { ...authority, cameraId: 'camera-b' }, { ...authority, recordingId: 'recording-b' },
    { ...authority, objectKey: 'tenants/tenant-b/forensics/uploads/subjects/subject-a/photo' },
    { ...authority, objectKey: authority.objectKey + '/../other' }]) {
    expect(() => reservePhotoSubject(request, policy, 100)).toThrow();
  }
  expect(() => reservePhotoSubject(request, { ...authority, authorizationRef: '' }, 100)).toThrow();
  expect(() => reservePhotoSubject(request, { ...authority, uploadExpiresAt: 86_400_200 }, 100)).toThrow();
  expect(() => reservePhotoSubject(request, authority, 1_000)).toThrow();
});

it('binds idempotency and each native transition to the fresh owner policy and immutable receipt', () => {
  const subject = reservePhotoSubject(request, authority, 100);
  expect(reservePhotoSubject(request, authority, 100, subject)).toBe(subject);
  expect(() => reservePhotoSubject({ ...request, content: { ...request.content, byteLength: 43 } }, authority, 100, subject)).toThrow();
  initializePhotoSubject(subject, '00000000-0000-4000-8000-000000000002', authority, 100);
  issuePhotoSubject(subject, '00000000-0000-4000-8000-000000000002', session(subject.bindingHash), authority, 100);
  beginPhotoSubjectCompletion(subject, '00000000-0000-4000-8000-000000000003', authority, 100);
  const verified = { version: '123', sha256: 'sha256:' + 'd'.repeat(64) };
  expect(() => settlePhotoSubjectNative(subject, '00000000-0000-4000-8000-000000000003', { ...receipt(subject.bindingHash), sizeBytes: 43 })).toThrow();
  settlePhotoSubjectNative(subject, '00000000-0000-4000-8000-000000000003', receipt(subject.bindingHash));
  expect(() => completePhotoSubject(subject, '00000000-0000-4000-8000-000000000003', { ...verified, version: '124' }, authority, 100)).toThrow();
  completePhotoSubject(subject, '00000000-0000-4000-8000-000000000003', verified, authority, 100);
  expect(requirePhotoSubject(subject, authority, 1_500)).toMatchObject({ subjectRef: 'subject-a', version: '123', sha256: verified.sha256 });
  expect(() => requirePhotoSubject(subject, { ...authority, policyRevision: 'policy-2' }, 1_500)).toThrow();
  expect(() => requirePhotoSubject(subject, authority, 5_000)).toThrow();
});

it('fails closed after revocation until native write and exact object version are reconciled', () => {
  const subject = reservePhotoSubject(request, authority, 100);
  initializePhotoSubject(subject, '00000000-0000-4000-8000-000000000002', authority, 100);
  issuePhotoSubject(subject, '00000000-0000-4000-8000-000000000002', session(subject.bindingHash), authority, 100);
  beginPhotoSubjectCompletion(subject, '00000000-0000-4000-8000-000000000003', authority, 100);
  settlePhotoSubjectNative(subject, '00000000-0000-4000-8000-000000000003', receipt(subject.bindingHash));
  completePhotoSubject(subject, '00000000-0000-4000-8000-000000000003', { version: '123', sha256: 'sha256:' + 'd'.repeat(64) }, authority, 100);
  revokePhotoSubject(subject);
  expect(() => requirePhotoSubject(subject, authority, 100)).toThrow();
  const proof = { bindingHash: subject.bindingHash, nativeWriteSettled: true, objectAbsent: true,
    attemptId: '00000000-0000-4000-8000-000000000002', operationId: '00000000-0000-4000-8000-000000000003', sessionHash, version: '123' };
  expect(() => settlePhotoSubjectRevocation(subject, { ...proof, version: '124' })).toThrow();
  expect(() => settlePhotoSubjectRevocation(subject, { ...proof, nativeWriteSettled: false })).toThrow();
  settlePhotoSubjectRevocation(subject, proof);
  expect(subject.state).toBe('revoked');
  expect(() => reservePhotoSubject(request, authority, 100, subject)).toThrow();
});

it('retains a newly issued session for cleanup when policy changes during provider work', () => {
  const subject = reservePhotoSubject(request, authority, 100);
  initializePhotoSubject(subject, '00000000-0000-4000-8000-000000000002', authority, 100);
  issuePhotoSubject(subject, '00000000-0000-4000-8000-000000000002', session(subject.bindingHash), { ...authority, policyRevision: 'policy-2' }, 100);
  expect(subject.state).toBe('reconciling');
  expect(subject.session?.sessionHash).toBe(sessionHash);
});

it('holds an unknown native initialization for reconciliation instead of claiming deletion', () => {
  const subject = reservePhotoSubject(request, authority, 100);
  initializePhotoSubject(subject, '00000000-0000-4000-8000-000000000002', authority, 100);
  revokePhotoSubject(subject);
  expect(subject.state).toBe('reconciling');
  expect(() => settlePhotoSubjectRevocation(subject, { bindingHash: subject.bindingHash,
    nativeWriteSettled: true, objectAbsent: true, attemptId: 'different' })).toThrow();
  expect(() => settlePhotoSubjectRevocation(subject, { bindingHash: subject.bindingHash,
    nativeWriteSettled: true, objectAbsent: true, attemptId: '00000000-0000-4000-8000-000000000002' })).toThrow();
  expect(subject.state).toBe('reconciling');
});

it('requires a bound native abort receipt before acknowledging an absent upload', () => {
  const subject = reservePhotoSubject(request, authority, 100);
  const attempt = '00000000-0000-4000-8000-000000000002', operation = '00000000-0000-4000-8000-000000000003';
  initializePhotoSubject(subject, attempt, authority, 100);
  issuePhotoSubject(subject, attempt, session(subject.bindingHash), authority, 100);
  revokePhotoSubject(subject);
  beginPhotoSubjectRevocation(subject, operation);
  const proof = { bindingHash: subject.bindingHash, nativeWriteSettled: true, objectAbsent: true,
    attemptId: attempt, operationId: operation, sessionHash };
  expect(() => settlePhotoSubjectRevocation(subject, proof)).toThrow();
  settlePhotoSubjectAbort(subject, operation, { nativeWriteSettled: true, outcome: 'aborted',
    protocol: 'gcs-resumable-v1', bindingHash: subject.bindingHash, sessionHash });
  settlePhotoSubjectRevocation(subject, proof);
  settlePhotoSubjectRevocation(subject, proof);
  expect(subject.state).toBe('revoked');
});
