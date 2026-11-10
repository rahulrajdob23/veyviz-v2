import { ForensicsPhotoPolicyService } from './forensics-photo-policy.service';

const request = { tenantId: 'tenant-a', actorId: 'user-a', subjectRef: 'subject-a', requestId: 'request-a',
  recordingId: 'recording-a', cameraId: 'camera-a', createdAt: 100, authorizationDeclared: true, content: { contentType: 'image/jpeg' as const,
    byteLength: 42, md5: 'AAAAAAAAAAAAAAAAAAAAAA==' } };
const config = { enabled: true, purpose: 'recording_photo_search', authorizationMode: 'externally_verified', retentionDays: 1, uploadTtlMs: 1_000,
  retentionPolicyRef: 'policy:binding', storageBindingId: 'storage-1', storageBindingRevision: 'r1', bucket: 'private-evidence' };
const decision = { tenantId: 'tenant-a', actorId: 'user-a', subjectRef: 'subject-a', recordingId: 'recording-a',
  cameraId: 'camera-a', purpose: 'recording_photo_search', policyRevision: '2', evidenceRef: 'consent-1',
  revision: 'consent-r1', authorizedAt: 100, validUntil: 5_000, authorized: true };
beforeEach(() => jest.spyOn(Date, 'now').mockReturnValue(200));
afterEach(() => jest.restoreAllMocks());

it('defaults to unavailable without an active purpose policy or verified consent owner', async () => {
  const db = { query: jest.fn().mockResolvedValue({ rows: [] }) };
  const policy = new ForensicsPhotoPolicyService(db as never);
  await expect(policy.resolve(request, 'consent-1', undefined, 200)).rejects.toThrow('Configure');
  db.query.mockResolvedValue({ rows: [{ revision: '2', config_json: config }] });
  await expect(policy.resolve(request, 'consent-1', undefined, 200)).rejects.toThrow('Configure');
  await expect(policy.resolve(request, 'consent-1', { verify: async () => ({ ...decision, tenantId: 'tenant-b' }) }, 200)).rejects.toThrow();
  await expect(policy.resolve(request, 'consent-1', { verify: async () => ({ ...decision, policyRevision: '1' }) }, 200)).rejects.toThrow();
  await expect(policy.resolve(request, 'consent-1', { verify: async () => ({ ...decision, validUntil: 200 }) }, 200)).rejects.toThrow();
});

it('binds the current revision, exact consent decision and configured durations to the private subject', async () => {
  const db = { query: jest.fn().mockResolvedValue({ rows: [{ revision: '2', config_json: config }] }) };
  const policy = new ForensicsPhotoPolicyService(db as never);
  const authority = await policy.resolve(request, 'consent-1', { verify: async () => decision }, 200);
  expect(authority).toMatchObject({ tenantId: 'tenant-a', actorId: 'user-a', recordingId: 'recording-a', cameraId: 'camera-a',
    policyRevision: '2', authorizationRevision: 'consent-r1', retentionUntil: 86_400_100, uploadExpiresAt: 1_100,
    retentionPolicyRef: 'policy:binding', objectKey: 'tenants/tenant-a/forensics/uploads/subjects/subject-a/photo' });
});

it('rechecks the exact external authorization and rejects revocation or changed evidence before commit', async () => {
  const db = { query: jest.fn().mockResolvedValue({ rows: [{ revision: '2', config_json: config }] }) };
  const policy = new ForensicsPhotoPolicyService(db as never);
  const authority = await policy.resolve(request, 'consent-1', { verify: async () => decision }, 200);
  const sha256 = `sha256:${'a'.repeat(64)}`, objectVersion = 'generation-1';
  const subject = { request, authority, verifiedSha256: sha256, receipt: { version: objectVersion } } as never;
  const bound = { ...decision, subjectSha256: sha256, objectVersion };
  await expect(policy.verifyCurrentAuthorization(subject, { verify: async () => bound })).resolves.toBeUndefined();
  await expect(policy.verifyCurrentAuthorization(subject, { verify: async () => ({ ...bound, authorized: false }) })).rejects.toThrow();
  await expect(policy.verifyCurrentAuthorization(subject, { verify: async () => ({ ...bound, revision: 'changed' }) })).rejects.toThrow();
  await expect(policy.verifyCurrentAuthorization(subject, { verify: async () => ({ ...bound, objectVersion: 'other' }) })).rejects.toThrow();
});

it('records an explicit operator declaration only when the current policy permits it', async () => {
  const db = { query: jest.fn().mockResolvedValue({ rows: [{ revision: '2', config_json: { ...config, authorizationMode: 'operator_declared' } }] }) };
  const policy = new ForensicsPhotoPolicyService(db as never);
  const result = await policy.resolve(request, 'operator-record-1', undefined, 200);
  expect(result).toMatchObject({ authorizationMethod: 'operator_declared', authorizationRef: 'operator-record-1',
    authorizationRevision: '2', authorizationAt: 100 });
  await expect(policy.resolve({ ...request, authorizationDeclared: false }, 'operator-record-1', undefined, 200)).rejects.toThrow('declaration');
});
