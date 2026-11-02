import { of, throwError } from 'rxjs';

const mockSend = jest.fn();

jest.mock('../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(() => ({
    send: mockSend,
  })),
}));

describe('RevocationsResolverService', () => {
  const originalInternalServiceToken = process.env.IAM_INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    jest.resetModules();
    mockSend.mockReset();
    process.env.IAM_INTERNAL_SERVICE_TOKEN = 'internal-token';
  });

  afterEach(() => {
    process.env.IAM_INTERNAL_SERVICE_TOKEN = originalInternalServiceToken;
  });

  it('returns false without calling IAM when sid and jti are absent', async () => {
    const { RevocationsResolverService } = await import(
      './revocations-resolver.service'
    );
    const service = new RevocationsResolverService();

    await expect(service.isRevoked('tenant-a')).resolves.toBe(false);

    expect(mockSend).not.toHaveBeenCalled();
  });

  it('retries one transient IAM TCP reset before failing the user request', async () => {
    const { RevocationsResolverService } = await import(
      './revocations-resolver.service'
    );
    mockSend
      .mockReturnValueOnce(
        throwError(() =>
          Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }),
        ),
      )
      .mockReturnValueOnce(of({ revoked: false }));

    const service = new RevocationsResolverService();

    await expect(service.isRevoked('tenant-a', 'sid-1', 'jti-1')).resolves.toBe(
      false,
    );

    expect(mockSend).toHaveBeenCalledTimes(2);
  });

  it('does not retry non-transient IAM errors', async () => {
    const { RevocationsResolverService } = await import(
      './revocations-resolver.service'
    );
    mockSend.mockReturnValueOnce(throwError(() => new Error('forbidden')));

    const service = new RevocationsResolverService();

    await expect(
      service.isRevoked('tenant-a', 'sid-1', 'jti-1'),
    ).rejects.toThrow('forbidden');
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])('preserves the actual boolean owner decision %s', async revoked => {
    const { RevocationsResolverService } = await import('./revocations-resolver.service');
    mockSend.mockReturnValueOnce(of({ revoked }));
    await expect(new RevocationsResolverService().isRevoked('tenant-a', 'sid-1', 'jti-1')).resolves.toBe(revoked);
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it.each([
    undefined, null, {}, [], [false], 'false', 'true', '', 0, 1, false, true,
    { revoked: undefined }, { revoked: null }, { revoked: 'false' }, { revoked: 'true' },
    { revoked: 0 }, { revoked: 1 }, { revoked: [] }, { revoked: {} },
  ].map(response => [response]))('refuses malformed owner response case %# without coercion, retry or raw payload disclosure', async response => {
    const { RevocationsResolverService } = await import('./revocations-resolver.service');
    mockSend.mockReturnValueOnce(of(response));
    await expect(new RevocationsResolverService().isRevoked('tenant-a', 'sid-1', 'jti-1')).rejects.toMatchObject({
      status: 503, message: 'IAM revocation check is unavailable',
    });
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it('refuses a malformed reply after the one existing transient transport retry', async () => {
    const { RevocationsResolverService } = await import('./revocations-resolver.service');
    mockSend.mockReturnValueOnce(throwError(() => Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })))
      .mockReturnValueOnce(of({}));
    await expect(new RevocationsResolverService().isRevoked('tenant-a', 'sid-1')).rejects.toMatchObject({ status: 503 });
    expect(mockSend).toHaveBeenCalledTimes(2);
  });

  it('denies the actual Dashboard authorizer before permission or topology reads on a malformed revocation reply', async () => {
    const previousEnabled = process.env.DASHBOARD_STATS_STREAM_ENABLED;
    const previousTrial = process.env.DASHBOARD_STATS_TRIAL_SCOPE;
    process.env.DASHBOARD_STATS_STREAM_ENABLED = '1';
    delete process.env.DASHBOARD_STATS_TRIAL_SCOPE;
    try {
      const { RevocationsResolverService } = await import('./revocations-resolver.service');
      const { DashboardStatsAuthorizer } = await import('../ws/dashboard-stats-authorizer');
      const permissions = { hasAnyScopedPermission: jest.fn(), resolveAllowedCameraIds: jest.fn() };
      const authorizer = new DashboardStatsAuthorizer(permissions as never, new RevocationsResolverService());
      mockSend.mockReturnValueOnce(of({}));
      await expect(authorizer.authorize({ tenantId: 'tenant-a', sub: 'viewer', principalIds: [], sid: 'session',
        expiresAt: Date.now() + 60_000 }, 'site-a', ['areas'])).rejects.toMatchObject({ status: 503 });
      expect(permissions.hasAnyScopedPermission).not.toHaveBeenCalled();
      expect(permissions.resolveAllowedCameraIds).not.toHaveBeenCalled();
      expect(mockSend).toHaveBeenCalledTimes(1);
      expect(mockSend.mock.calls[0][0]).toEqual({ cmd: 'iam.revocations.check' });
    } finally {
      if (previousEnabled === undefined) delete process.env.DASHBOARD_STATS_STREAM_ENABLED;
      else process.env.DASHBOARD_STATS_STREAM_ENABLED = previousEnabled;
      if (previousTrial === undefined) delete process.env.DASHBOARD_STATS_TRIAL_SCOPE;
      else process.env.DASHBOARD_STATS_TRIAL_SCOPE = previousTrial;
    }
  });
});
