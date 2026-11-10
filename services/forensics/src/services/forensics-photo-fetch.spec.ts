import { AiInboxService } from './ai-inbox.service';

describe('photo fetch lease fencing', () => {
  const identity = { kind: 'service_client', tenantId: 'tenant-a', serviceClientId: 'worker-a', installationRef: 'install-a', sessionEpoch: 1 };
  const lease = { installationRef: 'install-a', sessionEpoch: 1, leaseToken: 'lease-a', leaseEpoch: 1 };
  const request = { capability: 'forensics.photo_subject_search.v1', kind: 'read_investigation', binding: {
    tenantId: 'tenant-a', connectorAgentId: 'agent-a', serviceClientId: 'worker-a', associationVersion: 1,
    cameraRef: 'camera-a', scopeRef: 'site-a', scopeKind: 'site', subjectRef: 'subject-a' } };
  const grant = { association: { tenantId: 'tenant-a', connectorAgentId: 'agent-a', serviceClientId: 'worker-a',
    associationVersion: 1, enabled: true }, installationRef: 'install-a', sessionEpoch: 1,
    capabilities: { 'forensics.photo_subject_search.v1': 1 }, cameraRefs: ['camera-a'], scopeRefs: ['site-a'], kinds: ['read_investigation'] };
  const photo = { tenantId: 'tenant-a', cameraId: 'camera-a', subjectRef: 'subject-a', storageBindingId: 'binding-a',
    storageBindingRevision: 'revision-a', bucket: 'private-bucket', objectKey: 'tenants/tenant-a/forensics/uploads/subjects/subject-a/photo',
    version: 'generation-a', sha256: `sha256:${'a'.repeat(64)}`, contentType: 'image/png', byteLength: 100 };
  function setup() {
    const store = { verifyActiveLease: jest.fn(async () => ({ request, leaseUntil: '2026-11-10T00:01:00.000Z' })) };
    const authority = { resolveWorker: jest.fn(async () => grant), getPhotoFetchGrant: jest.fn(async () => photo) };
    const service = new AiInboxService(store as never, authority as never, {} as never,
      { enabled: true, leaseMs: 30000, noticeTtlMs: 60000, maxNoticeAttempts: 3 }, () => new Date('2026-11-10T00:00:00.000Z'));
    return { service, store, authority };
  }
  it('rechecks owner and lease before returning the internal pinned grant', async () => {
    const h = setup();
    await expect(h.service.authorizePhotoFetch(identity, 'task-a', lease)).resolves.toMatchObject({ subjectRef: 'subject-a', version: 'generation-a' });
    expect(h.store.verifyActiveLease).toHaveBeenCalledTimes(3);
    expect(h.authority.getPhotoFetchGrant).toHaveBeenCalledTimes(2);
  });
  it('does not return an object grant if the subject changes during authorization', async () => {
    const h = setup();
    h.authority.getPhotoFetchGrant.mockResolvedValueOnce(photo).mockResolvedValueOnce({ ...photo, version: 'generation-b' });
    await expect(h.service.authorizePhotoFetch(identity, 'task-a', lease)).rejects.toThrow('changed');
  });
  it('does not fetch after the worker lease is revoked', async () => {
    const h = setup(); h.store.verifyActiveLease.mockRejectedValueOnce(new Error('lease fenced'));
    await expect(h.service.authorizePhotoFetch(identity, 'task-a', lease)).rejects.toThrow('lease fenced');
    expect(h.authority.getPhotoFetchGrant).not.toHaveBeenCalled();
  });
});
