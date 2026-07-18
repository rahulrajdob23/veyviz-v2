import { of } from 'rxjs';
import { issueForensicsDependencyJwt } from './dependency-auth';
import { ForensicsDependencyFacadeService } from './dependency-facade.service';

describe('ForensicsDependencyFacadeService', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.FORENSICS_DEPENDENCY_JWT_SECRET = 'focused-test-secret';
    process.env.INTERNAL_SERVICE_TOKEN = 'platform-token-for-test';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('proxies only allowlisted commands and rewrites authority fields', async () => {
    const service = Object.create(
      ForensicsDependencyFacadeService.prototype,
    ) as ForensicsDependencyFacadeService;
    const send = jest.fn(() => of({ data: { id: 'person-1' } }));
    const clients = service as unknown as {
      watchlist: { send: typeof send };
      topology: { send: typeof send };
      recordings: { send: typeof send };
      policyAudit: { send: typeof send };
      deviceIdentity: { send: typeof send };
    };
    clients.watchlist = { send };
    clients.topology = { send };
    clients.recordings = { send };
    clients.policyAudit = { send };
    clients.deviceIdentity = { send };
    const token = await issueForensicsDependencyJwt('watchlist.get', 'tenant-a');

    await expect(
      service.execute({
        tenantId: 'tenant-a',
        command: 'watchlist.get',
        internalToken: token,
        payload: {
          tenantId: 'attacker-tenant',
          id: 'person-1',
          internalToken: 'attacker-token',
        },
      }),
    ).resolves.toEqual({ data: { id: 'person-1' } });
    expect(send).toHaveBeenCalledWith(
      { cmd: 'watchlist.get' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        id: 'person-1',
        internalToken: 'platform-token-for-test',
      }),
    );
  });

  it('routes audit writes directly to Policy Audit', async () => {
    const service = Object.create(
      ForensicsDependencyFacadeService.prototype,
    ) as ForensicsDependencyFacadeService;
    const topologySend = jest.fn(() => of({}));
    const policyAuditSend = jest.fn(() => of({ accepted: true }));
    const clients = service as unknown as {
      topology: { send: typeof topologySend };
      policyAudit: { send: typeof policyAuditSend };
    };
    clients.topology = { send: topologySend };
    clients.policyAudit = { send: policyAuditSend };
    const token = await issueForensicsDependencyJwt('iam.audit.record', 'tenant-a');

    await service.execute({
      tenantId: 'tenant-a',
      command: 'iam.audit.record',
      internalToken: token,
      payload: { action: 'forensics.job.read' },
    });

    expect(policyAuditSend).toHaveBeenCalled();
    expect(topologySend).not.toHaveBeenCalled();
  });

  it('rejects commands outside the fixed owner dependency allowlist', async () => {
    const service = Object.create(
      ForensicsDependencyFacadeService.prototype,
    ) as ForensicsDependencyFacadeService;
    await expect(
      service.execute({
        tenantId: 'tenant-a',
        command: 'watchlist.delete',
        internalToken: 'irrelevant',
        payload: {},
      }),
    ).rejects.toThrow('dependency command denied');
  });

  it('publishes only tenant-bound realtime events on the fixed channel', async () => {
    const service = Object.create(
      ForensicsDependencyFacadeService.prototype,
    ) as ForensicsDependencyFacadeService;
    const publish = jest.fn().mockResolvedValue(1);
    (service as unknown as { redis: { status: string; publish: typeof publish } }).redis = {
      status: 'ready',
      publish,
    };
    const token = await issueForensicsDependencyJwt('forensics.realtime.publish', 'tenant-a');

    await expect(
      service.execute({
        tenantId: 'tenant-a',
        command: 'forensics.realtime.publish',
        internalToken: token,
        payload: { tenantId: 'tenant-a', kind: 'forensics.search' },
      }),
    ).resolves.toEqual({ data: { accepted: true, receivers: 1 } });
    expect(publish).toHaveBeenCalledWith(
      'forensics:realtime',
      JSON.stringify({ tenantId: 'tenant-a', kind: 'forensics.search' }),
    );

    await expect(
      service.execute({
        tenantId: 'tenant-a',
        command: 'forensics.realtime.publish',
        internalToken: token,
        payload: { tenantId: 'tenant-b', kind: 'forensics.search' },
      }),
    ).rejects.toThrow('realtime event tenant mismatch');
  });
});
