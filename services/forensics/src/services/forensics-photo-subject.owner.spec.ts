import { ForensicsPhotoSubjectOwner } from './forensics-photo-subject.owner';
import type { PhotoSubject } from './forensics-photo-subject';

it('keeps the same subject for an idempotent human request and rechecks recording and policy', async () => {
  let saved: PhotoSubject | undefined;
  const store = { findByRequest: jest.fn(async () => saved), reserve: jest.fn(async (value: PhotoSubject) => (saved = value)) };
  const facade = { authorizePhotoRecording: jest.fn(async () => ({ recordingId: 'recording-a', cameraId: 'camera-a' })) };
  const policy = { resolve: jest.fn(async (request: PhotoSubject['request']) => ({ tenantId: request.tenantId, actorId: request.actorId,
    recordingId: request.recordingId, cameraId: request.cameraId, purpose: 'recording_photo_search', policyRevision: '1',
    authorizationRef: 'consent-1', authorizationRevision: 'consent-r1', authorizationValidUntil: request.createdAt + 60_000,
    authorizationMethod: 'operator_declared', authorizationAt: request.createdAt,
    retentionPolicyRef: 'policy:binding', retentionDays: 1, retentionUntil: request.createdAt + 86_400_000,
    uploadExpiresAt: request.createdAt + 10_000, bucket: 'private-evidence', storageBindingId: 'binding-a',
    storageBindingRevision: 'r1', objectKey: `tenants/${request.tenantId}/forensics/uploads/subjects/${request.subjectRef}/photo` })) };
  const owner = new ForensicsPhotoSubjectOwner(store as never, policy as never, facade as never, {} as never);
  const context = { tenantId: 'tenant-a', principal: { sub: 'user-a', principalType: 'user' as const } };
  const input = { requestId: 'request-a', recordingId: 'recording-a', authorizationRef: 'consent-1', authorizationDeclared: true,
    content: { contentType: 'image/jpeg', byteLength: 42, md5: 'AAAAAAAAAAAAAAAAAAAAAA==' } };
  const first = await owner.reserve(input, context), retry = await owner.reserve(input, context);
  expect(retry).toEqual(first);
  expect(store.reserve).toHaveBeenCalledTimes(1);
  expect(facade.authorizePhotoRecording).toHaveBeenCalledTimes(2);
  expect(policy.resolve).toHaveBeenCalledTimes(2);
  await expect(owner.reserve({ ...input, content: { ...input.content, byteLength: 43 } }, context)).rejects.toThrow('reservation changed');
});
