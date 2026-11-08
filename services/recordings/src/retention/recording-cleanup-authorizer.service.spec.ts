import { of, throwError } from 'rxjs';
import { RecordingCleanupAuthorizer } from './recording-cleanup-authorizer.service';

describe('RecordingCleanupAuthorizer current permission at destructive boundary', () => {
  const saved = process.env.IAM_INTERNAL_SERVICE_TOKEN;
  beforeEach(() => { process.env.IAM_INTERNAL_SERVICE_TOKEN = 'test-iam-token'; });
  afterAll(() => { saved === undefined ? delete process.env.IAM_INTERNAL_SERVICE_TOKEN : process.env.IAM_INTERNAL_SERVICE_TOKEN = saved; });
  function fixture() {
    const proof = { verify: jest.fn(async () => undefined) };
    const client = { send: jest.fn(() => of({ data: ['resource-A'] })) };
    const service = new RecordingCleanupAuthorizer(proof as never);
    (service as unknown as { iam: unknown }).iam = client;
    const actor = { principalId: 'human-A', assertion: 'signed-request', authorizedUntil: Date.now() + 29_000 };
    return { service, proof, client, actor };
  }
  it('requires signed human proof before resolving fresh current explicit camera permission', async () => {
    const f = fixture();
    await f.service.assertAllowed('tenant-A', 'resource-A', f.actor, 'recording.files.delete', 'recording-A');
    expect(f.proof.verify).toHaveBeenCalledWith(f.actor, 'tenant-A', 'recording-A', 'recording.delete');
    expect(f.client.send).toHaveBeenCalledWith({ cmd: 'iam.allowed_cameras.resolve' }, expect.objectContaining({ tenantId: 'tenant-A', body: expect.objectContaining({ permissionId: 'recording.files.delete' }) }));
  });
  it('default denies unavailable IAM, revoked permission and wrong camera', async () => {
    const f = fixture();
    f.client.send.mockReturnValueOnce(of({ data: [] }));
    await expect(f.service.assertAllowed('tenant-A', 'resource-A', f.actor)).rejects.toMatchObject({ code: 'ACTION_NOT_AUTHORIZED' });
    f.client.send.mockReturnValueOnce(throwError(() => new Error('unavailable')));
    await expect(f.service.assertAllowed('tenant-A', 'resource-A', f.actor)).rejects.toMatchObject({ code: 'ACTION_AUTHORIZATION_UNAVAILABLE' });
  });
  it('never replays a queued human intent after its original proof deadline', async () => {
    const f = fixture();
    await expect(f.service.assertAllowed('tenant-A', 'resource-A', { ...f.actor, authorizedUntil: Date.now() - 1 })).rejects.toMatchObject({ code: 'ACTION_AUTHORIZATION_EXPIRED' });
    expect(f.proof.verify).not.toHaveBeenCalled();
    expect(f.client.send).not.toHaveBeenCalled();
  });
});
