import { of } from 'rxjs';
import { jwtVerify } from 'jose';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { ForensicsDependencyClient } from './forensics-dependency.client';

jest.mock('../common/internal-tcp-client', () => ({ createInternalTcpClient: jest.fn() }));
describe('Forensics owner dependency bridge', () => {
  const env = { ...process.env };
  beforeEach(() => { process.env.FORENSICS_DEPENDENCY_JWT_SECRET = 'dependency-test-key'; });
  afterEach(() => { process.env = { ...env }; jest.resetAllMocks(); });
  it('signs the exact current owner proof command and platform tenant through the existing facade', async () => {
    const send = jest.fn().mockReturnValue(of({ allowed: true, authorizedUntil: Date.now() + 10_000 }));
    (createInternalTcpClient as jest.Mock).mockReturnValue({ send });
    const service = new ForensicsDependencyClient();
    const payload = { tenantId: 'platform', targetTenantId: 'tenant-a', purgeId: 'purge-a', owner: 'forensics' };
    await service.send('tenancy.tenant.purge_authorize_owner', payload);
    const [pattern, envelope] = send.mock.calls[0];
    expect(pattern).toEqual({ cmd: 'forensics.dependencies.execute' }); expect(envelope.payload).toEqual(payload);
    const { payload: claims } = await jwtVerify(envelope.internalToken, new TextEncoder().encode('dependency-test-key'), { algorithms: ['HS256'], issuer: 'veyviz-forensics-service', audience: 'veyviz-forensics-dependency-facade', subject: 'forensics-owner' });
    expect(claims).toMatchObject({ tenantId: 'platform', purpose: 'forensics.dependency.tenancy.tenant.purge_authorize_owner' });
  });
  it('rejects malformed native disposal before sending rather than authorizing a loose payload', async () => {
    const send = jest.fn(); (createInternalTcpClient as jest.Mock).mockReturnValue({ send });
    await expect(new ForensicsDependencyClient().send('forensics.evidence.native-dispose', { tenantId: 'tenant-a', purgeId: 'purge-a', grant: {}, action: 'delete', uri: 'https://private-provider/' })).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
  it('reaches native disposal through the signed existing facade and rejects a locator-bearing response', async () => {
    const hash = `sha256:${'a'.repeat(64)}`;
    const objectKey = 'tenants/tenant-a/forensics/uploads/search-a/task-a/result-a/frame-request-a.jpg';
    const payload = { tenantId: 'tenant-a', purgeId: 'purge-a', action: 'delete', grant: {
      tenantId: 'tenant-a', serviceClientId: 'client-a', cameraId: 'camera-a', bucket: 'evidence-private', objectKey,
      locator: `veyviz-evidence://object/evidence/${objectKey}`, retentionPolicyRef: 'policy-a', retentionDays: 30, expiresAt: 1,
      request: { searchId: 'search-a', taskId: 'task-a', resultId: 'result-a', requestId: 'request-a', kind: 'frame', contentType: 'image/jpeg', byteLength: 42, md5: 'AAAAAAAAAAAAAAAAAAAAAA==' },
      nativeInit: { attemptId: '11111111-1111-4111-8111-111111111111', bindingHash: hash, state: 'completed', startedAt: 1 },
    } };
    const send = jest.fn().mockReturnValue(of({ action: 'missing' }));
    (createInternalTcpClient as jest.Mock).mockReturnValue({ send });
    const service = new ForensicsDependencyClient();
    await expect(service.send('forensics.evidence.native-dispose', payload)).resolves.toEqual({ action: 'missing' });
    expect(send.mock.calls[0][1]).toMatchObject({ tenantId: 'tenant-a', command: 'forensics.evidence.native-dispose', payload });
    send.mockReturnValue(of({ action: 'missing', uri: 'https://private-provider/secret' }));
    await expect(service.send('forensics.evidence.native-dispose', payload)).rejects.toThrow();
  });
});
