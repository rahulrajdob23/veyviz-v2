import { of, throwError } from 'rxjs';
import { RpcException } from '@nestjs/microservices';
import { ForensicsNativeDisposeRequestSchema } from '@veyviz/contracts';
import { issueForensicsDependencyJwt } from './dependency-auth';
import { ForensicsDependencyFacadeService } from './dependency-facade.service';

const bindingHash = `sha256:${'a'.repeat(64)}`, sessionHash = `sha256:${'b'.repeat(64)}`;
const nativeAbort = { nativeWriteSettled: true, protocol: 's3-multipart-single-v1', bindingHash, sessionHash, outcome: 'aborted' };
function request() {
  return ForensicsNativeDisposeRequestSchema.parse({ tenantId: 'tenant-a', purgeId: 'purge-a', action: 'abort', grant: {
    tenantId: 'tenant-a', serviceClientId: 'revoked-client', cameraId: 'camera-a', bucket: 'evidence-private',
    objectKey: 'tenants/tenant-a/forensics/uploads/search-a/task-a/result-a/frame-request-a.jpg',
    locator: 'veyviz-evidence://object/evidence/tenants/tenant-a/forensics/uploads/search-a/task-a/result-a/frame-request-a.jpg',
    retentionPolicyRef: 'policy-a', retentionDays: 30, expiresAt: 1,
    request: { searchId: 'search-a', taskId: 'task-a', resultId: 'result-a', requestId: 'request-a', kind: 'frame', contentType: 'image/jpeg', byteLength: 42, md5: 'AAAAAAAAAAAAAAAAAAAAAA==' },
    nativeInit: { attemptId: '11111111-1111-4111-8111-111111111111', operationId: '22222222-2222-4222-8222-222222222222', bindingHash, state: 'aborting', startedAt: 1 },
    nativeSession: { version: 1, protocol: nativeAbort.protocol, bindingHash, sessionHash, targetHash: `sha256:${'c'.repeat(64)}`, nonce: '11111111-1111-4111-8111-111111111111', uploadId: 'upload-a' },
    storedObject: { provider: 's3', bindingId: 'evidence', bindingRevision: '1', tenantId: 'tenant-a', cameraId: 'camera-a', owner: 'forensics', objectKey: 'tenants/tenant-a/forensics/uploads/search-a/task-a/result-a/frame-request-a.jpg' },
  } });
}
describe('authenticated Forensics disposal bridge', () => {
  const env = { ...process.env };
  beforeEach(() => {
    process.env.FORENSICS_DEPENDENCY_JWT_SECRET = 'dependency-test-key'; process.env.INTERNAL_SERVICE_TOKEN = 'core-test-token';
    process.env.TENANCY_SERVICE_HOST = 'tenancy-service'; process.env.TENANCY_SERVICE_PORT = '7015';
    process.env.FORENSICS_DISPOSAL_GATEWAY_BASE = 'http://api-gateway-core:3001';
  });
  afterEach(() => { process.env = { ...env }; jest.restoreAllMocks(); });
  function setup() {
    const service = Object.create(ForensicsDependencyFacadeService.prototype) as ForensicsDependencyFacadeService;
    const send = jest.fn().mockImplementation(() => of({ allowed: true, authorizedUntil: Date.now() + 10_000 }));
    Object.defineProperty(service, 'tenancy', { value: { send } });
    const transport = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ action: 'aborted', nativeAbort })));
    return { service, send, transport };
  }
  async function envelope(payload: Record<string, unknown> = request(), command = 'forensics.evidence.native-dispose', tenantId = 'tenant-a') {
    return { tenantId, command, payload, internalToken: await issueForensicsDependencyJwt(command, tenantId) };
  }
  it('verifies tenant/purpose authority, rereads current operator proof and reaches only fixed core HTTP with the existing core credential', async () => {
    const h = setup(); const payload = request();
    await expect(h.service.execute(await envelope(payload))).resolves.toEqual({ action: 'aborted', nativeAbort });
    expect(h.send).toHaveBeenCalledWith({ cmd: 'tenancy.tenant.purge_authorize_owner' }, { tenantId: 'platform', targetTenantId: 'tenant-a', purgeId: 'purge-a', owner: 'forensics', internalToken: 'core-test-token' });
    expect(h.send.mock.invocationCallOrder[0]).toBeLessThan(h.transport.mock.invocationCallOrder[0]);
    expect(h.transport).toHaveBeenCalledWith('http://api-gateway-core:3001/api/internal/forensics/evidence-disposal', expect.objectContaining({ method: 'POST', redirect: 'error', cache: 'no-store', body: JSON.stringify(payload), headers: { 'content-type': 'application/json', 'x-internal-token': 'core-test-token' } }));
  });
  it('denies forged purpose and nested tenant before operator or provider work', async () => {
    const h = setup(); const forged = await envelope(); forged.internalToken = await issueForensicsDependencyJwt('watchlist.get', 'tenant-a');
    await expect(h.service.execute(forged)).rejects.toThrow('invalid forensics dependency token');
    await expect(h.service.execute(await envelope(request(), 'forensics.evidence.native-dispose', 'tenant-b'))).rejects.toThrow();
    expect(h.send).not.toHaveBeenCalled(); expect(h.transport).not.toHaveBeenCalled();
  });
  it('supports the SQL owner fresh-proof read only for platform-scoped forensics, never another owner', async () => {
    const h = setup(); const command = 'tenancy.tenant.purge_authorize_owner';
    const payload = { tenantId: 'platform', targetTenantId: 'tenant-a', purgeId: 'purge-a', owner: 'forensics' };
    await expect(h.service.execute(await envelope(payload, command, 'platform'))).resolves.toMatchObject({ allowed: true });
    await expect(h.service.execute(await envelope({ ...payload, owner: 'recordings' }, command, 'platform'))).rejects.toThrow();
    expect(h.send).toHaveBeenCalledTimes(1); expect(h.transport).not.toHaveBeenCalled();
  });
  it.each([{ allowed: false }, { allowed: true }, { allowed: true, authorizedUntil: 1 }, { allowed: true, authorizedUntil: Number.MAX_SAFE_INTEGER }])('stops before HTTP on revoked, missing or stale operator proof %j', async proof => {
    const h = setup(); h.send.mockReturnValue(of(proof));
    await expect(h.service.execute(await envelope())).rejects.toThrow();
    expect(h.transport).not.toHaveBeenCalled();
  });
  it('rechecks authority on every action and cannot carry a previous proof across revocation', async () => {
    const h = setup(); await h.service.execute(await envelope()); h.send.mockReturnValue(of({ allowed: false }));
    await expect(h.service.execute(await envelope())).rejects.toThrow();
    expect(h.send).toHaveBeenCalledTimes(2); expect(h.transport).toHaveBeenCalledTimes(1);
  });
  it('keeps core redirects, provider locators and unbounded receipts out of the result', async () => {
    const h = setup();
    for (const response of [new Response(JSON.stringify({ action: 'missing', uri: 'https://private-provider/secret' })), new Response('x'.repeat(32_769)), new Response('private provider body', { status: 409 })]) {
      h.transport.mockResolvedValueOnce(response);
      try { await h.service.execute(await envelope()); throw new Error('expected refusal'); }
      catch (error) { const result = (error as RpcException).getError(); expect(JSON.stringify(result)).not.toContain('private'); expect(result).toMatchObject({ statusCode: expect.any(Number) }); }
    }
  });
  it('refuses caller-controlled targets and unavailable owner instead of using fallback authority', async () => {
    const h = setup(); process.env.FORENSICS_DISPOSAL_GATEWAY_BASE = 'https://untrusted.invalid';
    await expect(h.service.execute(await envelope())).rejects.toThrow(); expect(h.send).not.toHaveBeenCalled();
    process.env.FORENSICS_DISPOSAL_GATEWAY_BASE = 'http://api-gateway-core:3001'; h.send.mockReturnValue(throwError(() => new Error('private owner address')));
    await expect(h.service.execute(await envelope())).rejects.toThrow(); expect(h.transport).not.toHaveBeenCalled();
  });
});
