import { of, throwError } from 'rxjs';
import { RecordingCleanupAuthorizer } from './recording-cleanup-authorizer.service';

describe('RecordingCleanupAuthorizer current permission at destructive boundary', () => {
  const environment = process.env;
  beforeEach(() => {
    process.env = { ...environment, IAM_INTERNAL_SERVICE_TOKEN: 'test-iam-token', INTERNAL_SERVICE_TOKEN: 'test-owner-token', TENANCY_SERVICE_HOST: 'tenancy.internal', TENANCY_SERVICE_PORT: '7015' };
    delete process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE;
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  });
  afterEach(() => { process.env = environment; });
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
  it('requires a current active persisted purge operation, owner phase and deadline attestation', async () => {
    const f = fixture();
    const tenancy = { send: jest.fn(() => of({ allowed: true, authorizedUntil: Date.now() + 25_000 })) };
    (f.service as unknown as { tenancy: unknown }).tenancy = tenancy;
    await f.service.assertPurgeAllowed('tenant-realm-A', 'operation-A');
    expect(tenancy.send).toHaveBeenCalledWith({ cmd: 'tenancy.tenant.purge_authorize_owner' }, { tenantId: 'platform', targetTenantId: 'tenant-realm-A', purgeId: 'operation-A', owner: 'recordings', internalToken: 'test-owner-token' });
    tenancy.send.mockReturnValueOnce(of({ allowed: true, authorizedUntil: Date.now() - 1 }));
    await expect(f.service.assertPurgeAllowed('tenant-realm-A', 'operation-A')).rejects.toMatchObject({ code: 'ACTION_NOT_AUTHORIZED' });
  });
  it('allows writes only against fresh ACTIVE lifecycle and cannot use purge authority as write authority', async () => {
    const f = fixture();
    const tenancy = { send: jest.fn(() => of({ allowed: true, state: 'ACTIVE', authorizedUntil: Date.now() + 25_000 })) };
    (f.service as unknown as { tenancy: unknown }).tenancy = tenancy;
    await f.service.assertTenantWriteAllowed('tenant-A');
    expect(tenancy.send).toHaveBeenCalledWith({ cmd: 'tenancy.tenant.recording_write_authorize' }, expect.objectContaining({ tenantId: 'platform', targetTenantId: 'tenant-A' }));
    tenancy.send.mockReturnValueOnce(of({ allowed: true, state: 'PURGING', authorizedUntil: Date.now() + 25_000 }));
    await expect(f.service.assertTenantWriteAllowed('tenant-A')).rejects.toMatchObject({ code: 'ACTION_NOT_AUTHORIZED' });
  });
});
