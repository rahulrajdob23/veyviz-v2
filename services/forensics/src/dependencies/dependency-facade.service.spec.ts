/* eslint-disable @typescript-eslint/no-explicit-any -- Test doubles deliberately accept malformed persisted and transport payloads. */
import { of, throwError } from 'rxjs';
import { RpcException } from '@nestjs/microservices';
import * as bridge from './ai-wake-bridge-publisher';
import { issueForensicsDependencyJwt } from './dependency-auth';
import { ForensicsDependencyFacadeService } from './dependency-facade.service';

describe('ForensicsDependencyFacadeService', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.FORENSICS_DEPENDENCY_JWT_SECRET = 'focused-test-secret';
    process.env.INTERNAL_SERVICE_TOKEN = 'platform-token-for-test';
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env = { ...originalEnv };
  });

  const identity = {
    kind: 'service_client',
    tenantId: 'tenant-a',
    serviceClientId: 'client-a',
    installationRef: 'install-a',
    sessionEpoch: 1,
  };
  const notice = {
    schemaVersion: 'veyviz.ai-wake.v1',
    kind: 'ai.jobs.available',
    noticeId: 'v41_publisher_notice',
    tenantId: 'tenant-a',
    connectorAgentId: 'agent-a',
    serviceClientId: 'client-a',
    associationVersion: 1,
    createdAt: '2026-09-11T00:00:00Z',
    expiresAt: '2026-09-11T00:01:00Z',
  };
  const aiSetup = () => {
    const service = Object.create(
      ForensicsDependencyFacadeService.prototype,
    ) as ForensicsDependencyFacadeService;
    const send = jest.fn<any, any>().mockReturnValue(of({ data: { authorized: true } }));
    (service as any).deviceIdentity = { send };
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'v41_publisher_identity';
    return { service, send };
  };
  const aiRequest = async (command: string, payload: Record<string, unknown>) => ({
    tenantId: 'tenant-a',
    command,
    payload,
    internalToken: await issueForensicsDependencyJwt(command, 'tenant-a'),
  });
  it('resolves the worker through current identity using the dedicated credential', async () => {
    const { service, send } = aiSetup();
    const command = 'device_identity.ai-worker.resolve';
    await service.execute(await aiRequest(command, { tenantId: 'tenant-a', identity }));
    expect(send).toHaveBeenCalledWith(
      { cmd: command },
      { tenantId: 'tenant-a', identity, internalToken: 'v41_publisher_identity' },
    );
    await expect(
      service.execute(
        await aiRequest(command, {
          tenantId: 'tenant-b',
          identity: { ...identity, tenantId: 'tenant-b' },
        }),
      ),
    ).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('resolves only an exact camera/site-or-zone assignment through current identity', async () => {
    const { service, send } = aiSetup();
    send.mockReturnValueOnce(
      of({
        data: {
          tenantId: 'tenant-a',
          serviceClientId: 'client-a',
          connectorAgentId: 'agent-a',
          associationVersion: 2,
        },
      }),
    );
    const command = 'device_identity.ai-request.resolve';
    const input = {
      tenantId: 'tenant-a',
      cameraRef: 'camera-a',
      scopeKind: 'zone',
      scopeRef: 'zone-a',
      capability: 'forensics.face_search.v1',
      kind: 'read_investigation',
    };
    await service.execute(await aiRequest(command, input));
    expect(send).toHaveBeenCalledWith(
      { cmd: command },
      { ...input, internalToken: 'v41_publisher_identity' },
    );
    await expect(
      service.execute(await aiRequest(command, { ...input, scopeKind: 'camera' })),
    ).rejects.toThrow(/Invalid AI dependency request/);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('forwards only tenant-bound delivery lease identities over the Device Identity credential', async () => {
    const { service, send } = aiSetup();
    const acquire = 'integration.subscriptions.forensics-delivery.acquire';
    const release = 'integration.subscriptions.forensics-delivery.release';
    const input = { tenantId: 'tenant-a', clientId: 'client-a',
      body: { routeVersion: 4, associationVersion: 3, endpointVersion: '2026-11-29T01:00:00.000Z' } };
    const finish = { tenantId: 'tenant-a', clientId: 'client-a', body: { leaseId: 'lease-1' } };
    await service.execute(await aiRequest(acquire, input));
    await service.execute(await aiRequest(release, finish));
    expect(send.mock.calls).toEqual([
      [{ cmd: acquire }, { ...input, internalToken: 'v41_publisher_identity' }],
      [{ cmd: release }, { ...finish, internalToken: 'v41_publisher_identity' }],
    ]);
    for (const bad of [
      { ...input, tenantId: 'tenant-b' }, { ...input, body: { ...input.body, routeVersion: 0 } },
      { ...input, internalToken: 'untrusted' },
    ]) {
      await expect(service.execute(await aiRequest(acquire, bad))).rejects.toThrow();
    }
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('rechecks current association before wake publication and refuses revoked grants', async () => {
    const { service, send } = aiSetup();
    const publish = jest
      .spyOn(bridge, 'publishAiWakeToBridge')
      .mockResolvedValue({ data: { accepted: true, noticeId: notice.noticeId } });
    const payload = {
      tenantId: 'tenant-a',
      topic: 'tenants/tenant-a/agents/agent-a/ai-notices/client-a',
      notice,
    };
    await service.execute(await aiRequest('mqtt.ai-notices.publish', payload));
    expect(send).toHaveBeenCalledWith(
      { cmd: 'device_identity.ai-notice.authorize' },
      { tenantId: 'tenant-a', notice, internalToken: 'v41_publisher_identity' },
    );
    expect(publish).toHaveBeenCalledTimes(1);
    send.mockReturnValueOnce(of({ data: { authorized: false } }));
    await expect(
      service.execute(await aiRequest('mqtt.ai-notices.publish', payload)),
    ).rejects.toThrow();
    expect(publish).toHaveBeenCalledTimes(1);
  });
  it('preserves safe remote refusal and converts unavailable identity without leaking details', async () => {
    const { service, send } = aiSetup();
    for (const [error, statusCode] of [
      [{ statusCode: 403, message: 'private certificate' }, 403],
      [new Error('private host'), 503],
    ] as const) {
      send.mockReturnValueOnce(throwError(() => error));
      try {
        await service.execute(
          await aiRequest('device_identity.ai-worker.resolve', { tenantId: 'tenant-a', identity }),
        );
        throw new Error('expected refusal');
      } catch (error) {
        const reply = (error as RpcException).getError();
        expect(reply).toMatchObject({ statusCode });
        expect(JSON.stringify(reply)).not.toContain('private');
      }
    }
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

  it('routes camera authorization to IAM with its dedicated credential', async () => {
    const service = Object.create(
      ForensicsDependencyFacadeService.prototype,
    ) as ForensicsDependencyFacadeService;
    const topologySend = jest.fn(() => of({ data: [] }));
    const iamSend = jest.fn(() => of({ data: ['camera-a'] }));
    (service as any).topology = { send: topologySend };
    (service as any).iam = { send: iamSend };
    process.env.IAM_INTERNAL_SERVICE_TOKEN = 'iam-token-for-test';
    const command = 'iam.allowed_cameras.resolve';
    const request = await aiRequest(command, {
      tenantId: 'attacker-tenant',
      internalToken: 'attacker-token',
      body: {
        principalType: 'user',
        principalIds: ['user-a'],
        permissionId: 'forensics.searches.execute',
      },
    });

    await expect(service.execute(request)).resolves.toEqual({ data: ['camera-a'] });
    expect(iamSend).toHaveBeenCalledWith(
      { cmd: command },
      expect.objectContaining({ tenantId: 'tenant-a', internalToken: 'iam-token-for-test' }),
    );
    expect(topologySend).not.toHaveBeenCalled();
    delete process.env.IAM_INTERNAL_SERVICE_TOKEN;
    delete process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE;
    await expect(service.execute(request)).rejects.toThrow('IAM_INTERNAL_SERVICE_TOKEN is required');
    expect(iamSend).toHaveBeenCalledTimes(1);
  });

  it('preserves each unrelated owner destination and its credential', async () => {
    const service = Object.create(
      ForensicsDependencyFacadeService.prototype,
    ) as ForensicsDependencyFacadeService;
    const destinations = ['iam', 'topology', 'watchlist', 'recordings', 'policyAudit', 'deviceIdentity'];
    for (const destination of destinations) {
      (service as any)[destination] = { send: jest.fn(() => of({ owner: destination })) };
    }
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'device-token-for-test';
    for (const [command, destination] of [
      ['iam.audit.record', 'policyAudit'],
      ['watchlist.get', 'watchlist'],
      ['recordings.get', 'recordings'],
      ['recordings.signed_url', 'recordings'],
      ['cameras.registry', 'topology'],
      ['sites.list', 'topology'],
      ['integration.subscription.active', 'deviceIdentity'],
    ]) {
      await expect(service.execute(await aiRequest(command, {}))).resolves.toEqual({ owner: destination });
      expect((service as any)[destination].send).toHaveBeenLastCalledWith(
        { cmd: command },
        expect.objectContaining({
          internalToken: destination === 'deviceIdentity' ? 'device-token-for-test' : 'platform-token-for-test',
        }),
      );
    }
    expect((service as any).iam.send).not.toHaveBeenCalled();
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
