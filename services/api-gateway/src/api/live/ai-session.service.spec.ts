import { LiveService } from './live.service';
import type { RequestUser } from '../../auth/types';

const user = { sub: 'ai', tenantId: 'tenant', principalType: 'client', authnMethod: 'service-client-mtls', principalIds: ['ai'] } as RequestUser;
const session = { tenantId: 'tenant', clientId: 'ai', agentId: 'agent', cameraId: 'cam', resourceId: 'canonical', sessionId: 'id', revision: 1, issuedAt: 100, leaseExpiresAt: 400, appliedRevision: 1, appliedLeaseExpiresAt: 400, state: 'active' };

beforeEach(() => { jest.spyOn(Date, 'now').mockReturnValue(100_000); });
afterEach(() => { jest.restoreAllMocks(); });

function setup() {
  const rtsp = { issueAiSessionLease: jest.fn().mockResolvedValue('lease'), issueReadTicket: jest.fn().mockResolvedValue({ token: 'admission' }) };
  const owner = { aiSession: jest.fn().mockResolvedValue(session) };
  const service = new LiveService(rtsp as never, undefined, owner as never);
  jest.spyOn(service, 'authorizeStreamAccess').mockResolvedValue({
    tenantId: 'tenant', subject: 'ai', principalType: 'client', principalIds: ['ai'],
    camera: { id: 'canonical', agentId: 'agent', cameraId: 'cam', streamRuntime: { directFeed: { running: true, bindHost: '100.64.0.1', rtspPort: 8554 } } },
  } as never);
  jest.spyOn(service, 'listAuthoritativeStreamPolicies').mockResolvedValue([
    { id: 'canonical', streamPolicy: { aiHdEnabled: true, aiHdDelivery: 'direct', aiHdAllowedClients: ['ai'] } },
  ]);
  const apply = jest.spyOn(service as never, 'applyAiSessionControl' as never).mockResolvedValue({ sessionId: 'id', revision: 1, appliedExpiry: 400 } as never);
  return { service, owner, rtsp, apply };
}

it('prepares then confirms connector authorization before issuing admission', async () => {
  const { service, owner, rtsp, apply } = setup();
  const result = await service.manageAiSession('create', 'tenant', user, undefined, { agentId: 'agent', cameraId: 'cam', idempotencyKey: 'id' });
  expect(owner.aiSession.mock.calls.map(call => call[0])).toEqual(['prepare', 'applied']);
  expect(apply).toHaveBeenCalled();
  expect(rtsp.issueReadTicket).toHaveBeenCalledWith(expect.objectContaining({ aiSession: { sessionId: 'id', revision: 1, leaseExpiresAt: 400 }, directFeed: expect.objectContaining({ delivery: 'direct' }) }));
  expect(result).toMatchObject({ renewAfterSec: 60, admission: { token: 'admission' } });
});

it.each(['canonical', 'cam'])('uses the device alias after authorizing %s', async (cameraId) => {
  const { service, owner, rtsp, apply } = setup();
  await service.manageAiSession('create', 'tenant', user, undefined, { agentId: 'agent', cameraId, idempotencyKey: 'id' });
  expect(service.authorizeStreamAccess).toHaveBeenCalledWith('tenant', user, undefined, { agentId: 'agent', cameraId });
  expect(owner.aiSession).toHaveBeenNthCalledWith(1, 'prepare', expect.objectContaining({ cameraId: 'cam', resourceId: 'canonical' }));
  expect(rtsp.issueAiSessionLease).toHaveBeenCalledWith(expect.objectContaining({ cameraId: 'cam', resourceId: 'canonical', path: 'tenants/tenant/agents/agent/cam/hd_ai' }));
  expect(apply).toHaveBeenCalledWith(expect.objectContaining({ cameraId: 'cam' }), 'lease');
  expect(rtsp.issueReadTicket).toHaveBeenCalledWith(expect.objectContaining({ cameraId: 'cam', path: 'tenants/tenant/agents/agent/cam/hd_ai' }));
});

it('requires a fresh session rather than rebinding a legacy renewal', async () => {
  const { service, owner, rtsp, apply } = setup();
  owner.aiSession.mockResolvedValue({ ...session, cameraId: 'canonical' });
  await expect(service.manageAiSession('renew', 'tenant', user, undefined, { sessionId: 'id' })).rejects.toThrow('fresh idempotency key');
  expect(owner.aiSession.mock.calls.map(call => call[0])).toEqual(['get']);
  expect(rtsp.issueAiSessionLease).not.toHaveBeenCalled();
  expect(apply).not.toHaveBeenCalled();
});

it('closes a legacy session using its stored wire binding', async () => {
  const { service, owner, rtsp, apply } = setup();
  owner.aiSession.mockResolvedValue({ ...session, cameraId: 'canonical', state: 'closed' });
  await service.manageAiSession('close', 'tenant', user, undefined, { sessionId: 'id' });
  expect(service.authorizeStreamAccess).not.toHaveBeenCalled();
  expect(rtsp.issueAiSessionLease).toHaveBeenCalledWith(expect.objectContaining({ sessionAction: 'close', cameraId: 'canonical', path: 'tenants/tenant/agents/agent/canonical/hd_ai' }));
  expect(apply).toHaveBeenCalledWith(expect.objectContaining({ cameraId: 'canonical' }), 'lease');
  expect(owner.aiSession.mock.calls.map(call => call[0])).toEqual(['get', 'close']);
  expect(rtsp.issueReadTicket).not.toHaveBeenCalled();
});

it('explains cloud delivery only after confirming the client permission', async () => {
  const { service, owner } = setup();
  jest.mocked(service.listAuthoritativeStreamPolicies).mockResolvedValue([{ id: 'canonical', streamPolicy: { aiHdEnabled: true, aiHdDelivery: 'cloud', aiHdAllowedClients: ['ai'] } }]);
  await expect(service.manageAiSession('create', 'tenant', user, undefined, { agentId: 'agent', cameraId: 'canonical' })).rejects.toThrow('/api/live/rtsp-access');
  jest.mocked(service.listAuthoritativeStreamPolicies).mockResolvedValue([{ id: 'canonical', streamPolicy: { aiHdEnabled: true, aiHdDelivery: 'cloud', aiHdAllowedClients: [] } }]);
  await expect(service.manageAiSession('create', 'tenant', user, undefined, { agentId: 'agent', cameraId: 'canonical' })).rejects.toThrow('permission denied');
  expect(owner.aiSession).not.toHaveBeenCalled();
});

it('renewal does not issue another RTSP admission', async () => {
  const { service, rtsp, owner } = setup();
  await service.manageAiSession('renew', 'tenant', user, undefined, { sessionId: 'id' });
  expect(owner.aiSession.mock.calls.map(call => call[0])).toEqual(['get', 'prepare-renew', 'applied']);
  expect(rtsp.issueReadTicket).not.toHaveBeenCalled();
});

it('renews an applied create retry after thirty seconds before issuing fresh admission', async () => {
  jest.mocked(Date.now).mockReturnValue(131_000);
  const { service, owner, rtsp, apply } = setup();
  const renewed = { ...session, revision: 2, issuedAt: 131, leaseExpiresAt: 431, state: 'pending' };
  owner.aiSession.mockResolvedValueOnce(session).mockResolvedValueOnce(renewed)
    .mockResolvedValueOnce({ ...renewed, state: 'active', appliedRevision: 2, appliedLeaseExpiresAt: 431 });
  apply.mockResolvedValue({ sessionId: 'id', revision: 2, appliedExpiry: 431 } as never);
  const result = await service.manageAiSession('create', 'tenant', user, undefined, { agentId: 'agent', cameraId: 'cam', idempotencyKey: 'id' });
  expect(owner.aiSession.mock.calls.map(call => call[0])).toEqual(['prepare', 'prepare-renew', 'applied']);
  expect(owner.aiSession).toHaveBeenNthCalledWith(2, 'prepare-renew', expect.objectContaining({ tenantId: 'tenant', clientId: 'ai', sessionId: 'id', agentId: 'agent', cameraId: 'cam', resourceId: 'canonical' }));
  expect(rtsp.issueAiSessionLease).toHaveBeenCalledWith(expect.objectContaining({ sessionAction: 'renew', issuedAt: 131, revision: 2 }));
  expect(rtsp.issueReadTicket).toHaveBeenCalledWith(expect.objectContaining({ aiSession: { sessionId: 'id', revision: 2, leaseExpiresAt: 431 } }));
  expect(result).toMatchObject({ revision: 2 });
});

it.each(['expired', 'closed'])('does not revive an %s create retry rejected by its owner', async (state) => {
  const { service, owner, rtsp, apply } = setup();
  owner.aiSession.mockRejectedValue(new Error(`ai_session_${state}`));
  await expect(service.manageAiSession('create', 'tenant', user, undefined, { agentId: 'agent', cameraId: 'cam', idempotencyKey: 'id' })).rejects.toThrow(`ai_session_${state}`);
  expect(rtsp.issueAiSessionLease).not.toHaveBeenCalled();
  expect(rtsp.issueReadTicket).not.toHaveBeenCalled();
  expect(apply).not.toHaveBeenCalled();
});

it('does not report renewal or admission when the connector does not acknowledge', async () => {
  const { service, rtsp, apply, owner } = setup();
  apply.mockRejectedValue(new Error('unavailable') as never);
  await expect(service.manageAiSession('renew', 'tenant', user, undefined, { sessionId: 'id' })).rejects.toThrow('unavailable');
  expect(owner.aiSession.mock.calls.map(call => call[0])).not.toContain('applied');
  expect(rtsp.issueReadTicket).not.toHaveBeenCalled();
});

it('rejects bearer-only callers and removed camera clients before mutation', async () => {
  const { service, owner } = setup();
  await expect(service.manageAiSession('create', 'tenant', { ...user, authnMethod: undefined }, undefined, { agentId: 'agent', cameraId: 'cam' })).rejects.toThrow('certificate');
  jest.mocked(service.listAuthoritativeStreamPolicies).mockResolvedValue([{ id: 'canonical', streamPolicy: { aiHdEnabled: true, aiHdDelivery: 'direct', aiHdAllowedClients: [] } }]);
  await expect(service.manageAiSession('create', 'tenant', user, undefined, { agentId: 'agent', cameraId: 'cam' })).rejects.toThrow('permission');
  expect(owner.aiSession).not.toHaveBeenCalled();
});
