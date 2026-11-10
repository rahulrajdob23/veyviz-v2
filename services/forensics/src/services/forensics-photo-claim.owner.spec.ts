import { ForensicsAiInboxOwner } from './forensics-ai-inbox.owner';

describe('photo claim recording grant lifetime', () => {
  const hosts = process.env.FORENSICS_ALLOWED_SOURCE_HOSTS;
  beforeEach(() => { process.env.FORENSICS_ALLOWED_SOURCE_HOSTS = 'media.example.test'; });
  afterEach(() => { if (hosts === undefined) delete process.env.FORENSICS_ALLOWED_SOURCE_HOSTS; else process.env.FORENSICS_ALLOWED_SOURCE_HOSTS = hosts; });
  it('rejects a recording URL that lasts beyond the worker lease', async () => {
    const now = Date.now(), leaseUntil = new Date(now + 30000).toISOString();
    const source = { recordingId: 'recording-a', cameraId: 'camera-a' };
    const subject = { request: { subjectRef: 'subject-a', content: { contentType: 'image/png', byteLength: 10 } },
      receipt: { version: 'generation-a' }, verifiedSha256: `sha256:${'a'.repeat(64)}`, authority: { policyRevision: '1' } };
    const photoOwner = { authorize: jest.fn(async () => ({ search: { tenantId: 'tenant-a' }, source, subject })) };
    const deps = { send: jest.fn(async () => ({ signedUrl: 'https://media.example.test/recording', signedUrlExp: now + 60000 })) };
    const owner = new ForensicsAiInboxOwner({} as never, deps as never, undefined, photoOwner as never);
    const request = { capability: 'forensics.photo_subject_search.v1', deadlineAt: new Date(now + 120000).toISOString(),
      binding: { scopeRef: 'site-a', scopeKind: 'site' }, requestedInterval: { from: new Date(now - 60000).toISOString(), to: new Date(now - 1000).toISOString() } };
    await expect(owner.getClaimInput(request as never, leaseUntil)).rejects.toThrow('Lease-bounded');
  });
  it('does not deliver a recording URL when actor or policy authorization is revoked during signing', async () => {
    const now = Date.now(), leaseUntil = new Date(now + 30000).toISOString();
    const source = { recordingId: 'recording-a', cameraId: 'camera-a' };
    const subject = { bindingHash: `sha256:${'b'.repeat(64)}`, request: { subjectRef: 'subject-a',
      content: { contentType: 'image/png', byteLength: 10 } }, receipt: { version: 'generation-a' },
      verifiedSha256: `sha256:${'a'.repeat(64)}`, authority: { policyRevision: '1' } };
    const photoOwner = { authorize: jest.fn().mockResolvedValueOnce({ search: { tenantId: 'tenant-a' }, source, subject })
      .mockRejectedValueOnce(new Error('actor authorization revoked')) };
    const deps = { send: jest.fn(async () => ({ signedUrl: 'https://media.example.test/recording', signedUrlExp: now + 10000 })) };
    const owner = new ForensicsAiInboxOwner({} as never, deps as never, undefined, photoOwner as never);
    const request = { capability: 'forensics.photo_subject_search.v1', deadlineAt: new Date(now + 120000).toISOString(),
      binding: { scopeRef: 'site-a', scopeKind: 'site' }, requestedInterval: { from: new Date(now - 60000).toISOString(), to: new Date(now - 1000).toISOString() } };
    await expect(owner.getClaimInput(request as never, leaseUntil)).rejects.toThrow('authorization revoked');
    expect(photoOwner.authorize).toHaveBeenCalledTimes(2);
  });
});
