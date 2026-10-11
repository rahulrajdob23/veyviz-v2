import { of, throwError } from 'rxjs';
import { AiJobsService } from './ai-jobs.service';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { issueInternalServiceJwt } from '../../common/internal-service-jwt';
import type { RequestUser } from '../../auth/types';
jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));
jest.mock('../../common/internal-service-jwt', () => ({
  issueInternalServiceJwt: jest.fn().mockResolvedValue('signed-fixture'),
}));
jest.mock('../../common/owner-internal-token', () => ({
  requireOwnerInternalToken: jest.fn().mockReturnValue('owner-fixture'),
}));
const grant = {
  association: {
    tenantId: 'tenant-a',
    connectorAgentId: 'agent-a',
    serviceClientId: 'worker-a',
    associationVersion: 1,
    enabled: true,
  },
  installationRef: 'install-a',
  sessionEpoch: 2,
  capabilities: { describe: 1 },
  cameraRefs: ['camera-a'],
  scopeRefs: ['scope-a'],
  kinds: ['observation_analysis'],
};
const principal: RequestUser = {
  sub: 'worker-a',
  tenantId: 'tenant-a',
  principalType: 'client',
  authnMethod: 'service-client-mtls',
  roles: ['client'],
  permissions: ['ai.jobs.execute'],
  raw: {},
};
const lease = {
  installationRef: 'install-a',
  sessionEpoch: 2,
  leaseToken: 'lease-a',
  leaseEpoch: 1,
};
describe('AI machine job boundary', () => {
  const previousEnabled = process.env.FORENSICS_AI_INBOX_ENABLED;
  const previousMode = process.env.AI_SERVICE_DEPLOYMENT_MODE;
  let service: AiJobsService;
  let identity: { send: jest.Mock; close: jest.Mock };
  let inbox: { send: jest.Mock; close: jest.Mock };
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.AI_SERVICE_DEPLOYMENT_MODE = 'cloud';
    process.env.FORENSICS_AI_INBOX_ENABLED = '1';
    identity = {
      send: jest
        .fn()
        .mockReturnValue(of({ data: { aiWorkerAssignment: { grant } } })),
      close: jest.fn(),
    };
    inbox = {
      send: jest.fn().mockReturnValue(of({ data: { jobs: [] } })),
      close: jest.fn(),
    };
    (createInternalTcpClient as jest.Mock)
      .mockReturnValueOnce(identity)
      .mockReturnValueOnce(inbox);
    service = new AiJobsService();
  });
  afterAll(() => {
    if (previousEnabled === undefined)
      delete process.env.FORENSICS_AI_INBOX_ENABLED;
    else process.env.FORENSICS_AI_INBOX_ENABLED = previousEnabled;
    if (previousMode === undefined) delete process.env.AI_SERVICE_DEPLOYMENT_MODE;
    else process.env.AI_SERVICE_DEPLOYMENT_MODE = previousMode;
  });
  it.each([
    { principalType: 'user' },
    { principalType: 'device' },
    { authnMethod: 'bearer' },
    { tenantId: 'tenant-b' },
    { permissions: [] },
  ])('denies substituted identity %j before any owner call', async (change) => {
    await expect(
      service.execute(
        'renew',
        lease,
        'tenant-a',
        { ...principal, ...change } as RequestUser,
        'job-a',
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(identity.send).not.toHaveBeenCalled();
    expect(inbox.send).not.toHaveBeenCalled();
  });
  it('keeps cloud inbox unavailable without its opt-in flag', async () => {
    process.env.AI_SERVICE_DEPLOYMENT_MODE = 'cloud';
    delete process.env.FORENSICS_AI_INBOX_ENABLED;
    await expect(
      service.execute('renew', lease, 'tenant-a', principal, 'job-a'),
    ).rejects.toMatchObject({ status: 503 });
    expect(identity.send).not.toHaveBeenCalled();
  });
  it.each([
    [undefined, 'claim'],
    ['on_premise', 'renew'],
  ] as const)(
    'allows the existing inbox owner path in on-premise mode %s without the legacy flag',
    async (mode, action) => {
      if (mode === undefined) delete process.env.AI_SERVICE_DEPLOYMENT_MODE;
      else process.env.AI_SERVICE_DEPLOYMENT_MODE = mode;
      process.env.FORENSICS_AI_INBOX_ENABLED = '0';
      await service.execute(action, lease, 'tenant-a', principal, 'job-a');
      expect(identity.send).toHaveBeenCalledTimes(1);
      expect(inbox.send).toHaveBeenCalledTimes(1);
    },
  );
  it('fails closed on invalid deployment mode before owner IO', async () => {
    process.env.AI_SERVICE_DEPLOYMENT_MODE = 'localish';
    process.env.FORENSICS_AI_INBOX_ENABLED = '1';
    await expect(
      service.execute('claim', lease, 'tenant-a', principal),
    ).rejects.toMatchObject({ status: 503 });
    expect(identity.send).not.toHaveBeenCalled();
    expect(inbox.send).not.toHaveBeenCalled();
  });
  it.each([
    undefined,
    { ...grant, association: { ...grant.association, enabled: false } },
    { ...grant, association: { ...grant.association, tenantId: 'tenant-b' } },
    {
      ...grant,
      association: { ...grant.association, serviceClientId: 'worker-b' },
    },
  ])('denies absent or foreign saved assignment', async (current) => {
    identity.send.mockReturnValue(
      of({ data: { aiWorkerAssignment: { grant: current } } }),
    );
    await expect(
      service.execute('renew', lease, 'tenant-a', principal, 'job-a'),
    ).rejects.toMatchObject({ status: 403 });
    expect(inbox.send).not.toHaveBeenCalled();
  });
  it.each([
    { ...lease, installationRef: 'old-install' },
    { ...lease, sessionEpoch: 1 },
  ])('denies obsolete body identity', async (body) => {
    await expect(
      service.execute('renew', body, 'tenant-a', principal, 'job-a'),
    ).rejects.toMatchObject({ status: 400 });
    expect(inbox.send).not.toHaveBeenCalled();
  });
  it('signs only current owner identity and binds job, tenant and action', async () => {
    await service.execute('renew', lease, 'tenant-a', principal, 'job-a');
    expect(issueInternalServiceJwt).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: 'forensics.ai-jobs.renew',
        claims: {
          tenantId: 'tenant-a',
          requestedBy: { sub: 'worker-a', principalType: 'client' },
          aiWorker: {
            kind: 'service_client',
            tenantId: 'tenant-a',
            serviceClientId: 'worker-a',
            installationRef: 'install-a',
            sessionEpoch: 2,
          },
        },
      }),
    );
    expect(inbox.send).toHaveBeenCalledWith(
      { cmd: 'forensics.ai-jobs.renew' },
      {
        tenantId: 'tenant-a',
        jobId: 'job-a',
        body: lease,
        internalToken: 'signed-fixture',
      },
    );
  });
  it('uses result lease identity and unwraps the owner envelope once for the worker', async () => {
    inbox.send.mockReturnValue(
      of({ data: { accepted: true, duplicate: true } }),
    );
    await expect(
      service.execute(
        'result',
        { boundary: { lease } },
        'tenant-a',
        principal,
        'job-a',
      ),
    ).resolves.toEqual({ accepted: true, duplicate: true });
  });
  it('propagates safe conflict status without leaking owner errors or retrying', async () => {
    inbox.send.mockReturnValue(
      throwError(() => ({ statusCode: 409, message: 'private details' })),
    );
    await expect(
      service.execute('accept', lease, 'tenant-a', principal, 'job-a'),
    ).rejects.toMatchObject({
      status: 409,
      message: 'AI work request was rejected',
    });
    expect(inbox.send).toHaveBeenCalledTimes(1);
  });
  it('reports unavailable when the owner transport fails', async () => {
    inbox.send.mockReturnValue(
      throwError(() => Error('private server address')),
    );
    await expect(
      service.execute('claim', lease, 'tenant-a', principal),
    ).rejects.toMatchObject({ status: 503 });
    expect(inbox.send).toHaveBeenCalledTimes(1);
  });
  it('reports unavailable when current assignment lookup fails without leaking details', async () => {
    identity.send.mockReturnValue(
      throwError(() => Error('private owner address')),
    );
    await expect(
      service.execute('claim', lease, 'tenant-a', principal),
    ).rejects.toMatchObject({ status: 503, message: 'AI work is unavailable' });
    expect(inbox.send).not.toHaveBeenCalled();
  });
  it('reports unavailable when internal signing is not configured', async () => {
    (issueInternalServiceJwt as jest.Mock).mockRejectedValueOnce(
      Error('private signing details'),
    );
    await expect(
      service.execute('claim', lease, 'tenant-a', principal),
    ).rejects.toMatchObject({ status: 503, message: 'AI work is unavailable' });
    expect(inbox.send).not.toHaveBeenCalled();
  });
});
