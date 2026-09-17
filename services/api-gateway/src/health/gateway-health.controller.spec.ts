import {
  HEALTH_DEEP_PATH,
  HEALTH_LIVE_PATH,
  HEALTH_READY_PATH,
  HEALTH_SCHEMA_VERSION,
} from '@veyviz/contracts';
import { of, throwError } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import {
  GatewayHealthController,
  REPORTS_DEEP_RPC_ATTEMPTS,
} from './gateway-health.controller';

jest.mock('../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

const createInternalTcpClientMock = createInternalTcpClient as jest.Mock;

describe('GatewayHealthController', () => {
  const originalEnv = process.env;
  const controller = new GatewayHealthController();

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      API_GATEWAY_ROUTE_GROUPS: 'core,reports',
      CORS_ALLOWED_ORIGINS: 'https://hub.veyviz.com',
      INTERNAL_SERVICE_TOKEN: 'test-internal-token',
      IAM_INTERNAL_SERVICE_TOKEN: 'test-iam-internal-token',
      REPORTS_SERVICE_HOST: 'reports-service',
      REPORTS_SERVICE_PORT: '7001',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('returns tenant-safe liveness without tenant data', () => {
    const response = controller.live();

    expect(response).toMatchObject({
      schemaVersion: HEALTH_SCHEMA_VERSION,
      serviceId: 'api-gateway',
      kind: 'live',
      status: 'pass',
      tenantSafety: {
        probeMode: 'none',
        tenantDataExposed: false,
        tenantAuthorizationBypassed: false,
        crossTenantVisibilityClaimed: false,
      },
      externalContractSafety: {
        externalContractsChanged: false,
        serviceClientSecretsExposed: false,
        redisCredentialsExposed: false,
        mtlsMaterialExposed: false,
        internalTokensExposed: false,
      },
    });
    expect(JSON.stringify(response)).not.toContain(['tenant', 'Id'].join(''));
  });

  it('returns bounded metadata-only readiness and deep health', async () => {
    // Reports answers `warn`, so the deep aggregate is warn: degraded, not dead.
    createInternalTcpClientMock.mockReturnValue({
      send: jest.fn().mockReturnValue(of({ status: 'warn', checks: [] })),
      close: jest.fn(),
    });

    const ready = controller.ready();
    const deep = await controller.deep();

    expect(ready.kind).toBe('ready');
    expect(deep.kind).toBe('deep');
    expect(ready.status).toBe('pass');
    expect(deep.status).toBe('warn');
    expect(ready.tenantSafety.probeMode).toBe('metadata-only');
    expect(deep.tenantSafety.probeMode).toBe('metadata-only');
    expect(ready.checks[0]?.metadata).toEqual({
      dependency: 'api-gateway',
      mode: 'metadata-only',
    });
  });

  it('fails readiness when required runtime env is missing', () => {
    delete process.env.CORS_ALLOWED_ORIGINS;

    const response = controller.ready();

    expect(response.status).toBe('fail');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'api-gateway.config.cors',
          status: 'fail',
          criticality: 'required',
          reasonCode: 'cors-allowed-origins-missing',
          metadata: {
            dependency: 'api-gateway-config',
            mode: 'metadata-only',
          },
        }),
      ]),
    );
  });

  it('fails readiness when reports route group lacks downstream host or port', () => {
    delete process.env.REPORTS_SERVICE_HOST;
    delete process.env.REPORTS_HOST;

    const response = controller.ready();

    expect(response.status).toBe('fail');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'api-gateway.downstream.reports',
          status: 'fail',
          criticality: 'required',
          reasonCode: 'reports-downstream-config-missing',
          metadata: {
            dependency: 'reports-service',
            mode: 'metadata-only',
          },
        }),
      ]),
    );
    expect(JSON.stringify(response)).not.toContain('test-internal-token');
  });

  it('fails readiness when the IAM owner credential is not configured', () => {
    delete process.env.IAM_INTERNAL_SERVICE_TOKEN;
    delete process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE;

    const response = controller.ready();

    expect(response.status).toBe('fail');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'api-gateway.config.iam-internal-service-token',
          status: 'fail',
          reasonCode: 'iam-internal-service-token-missing',
        }),
      ]),
    );
  });

  describe('reports deep check', () => {
    const withReportsAnswer = (answer: unknown) => {
      createInternalTcpClientMock.mockReturnValue({
        send: jest.fn().mockReturnValue(of(answer)),
        close: jest.fn(),
      });
    };

    const reportsCheck = async () =>
      (await controller.deep()).checks.find(
        (check) => check.name === 'api-gateway.downstream.reports.deep',
      );

    it('passes when reports answers pass', async () => {
      withReportsAnswer({ status: 'pass', checks: [] });

      expect(await reportsCheck()).toMatchObject({
        status: 'pass',
        criticality: 'required',
        reasonCode: 'reports-deep-pass',
      });
      expect((await controller.deep()).status).toBe('pass');
    });

    // The whole point of T4-10: a deploy must not report green over a dead component.
    it('fails, and fails the aggregate, when reports answers fail', async () => {
      withReportsAnswer({
        status: 'fail',
        checks: [{ name: 'reports.mongo', status: 'fail' }],
      });

      expect(await reportsCheck()).toMatchObject({
        status: 'fail',
        criticality: 'required',
        reasonCode: 'reports-deep-fail',
      });
      expect((await controller.deep()).status).toBe('fail');
    });

    // The other half: degraded must not be promoted into a hard failure.
    it('warns without failing the aggregate when reports answers warn', async () => {
      withReportsAnswer({ status: 'warn', checks: [] });

      expect(await reportsCheck()).toMatchObject({
        status: 'warn',
        criticality: 'optional',
        reasonCode: 'reports-deep-degraded',
      });
      expect((await controller.deep()).status).toBe('warn');
    });

    // Was `warn`/`optional`, which meant `{}` - a renamed command, or an owner answering with
    // nothing - aggregated to `warn`, summarised to 200, and the post-deploy smoke read PASS.
    // Reports is a REQUIRED route group here; an answer we cannot read is not a verdict.
    it('fails, and fails the aggregate, when reports answers nothing readable', async () => {
      withReportsAnswer({});

      expect(await reportsCheck()).toMatchObject({
        status: 'fail',
        criticality: 'required',
        reasonCode: 'reports-deep-unreadable',
      });
      expect((await controller.deep()).status).toBe('fail');
    });

    // THE defect this check exists to catch: a reports pod that is down, crash-looping, or not
    // yet accepting connections in the minutes after a rollout. It used to answer
    // warn/optional -> aggregate warn -> HTTP 200 -> smoke PASS, i.e. green over a dead
    // component, which is exactly the hole the Helm liveness assertion closed one layer down.
    it('fails, and fails the aggregate, when reports stays unreachable', async () => {
      const send = jest
        .fn()
        .mockReturnValue(throwError(() => new Error('ECONNREFUSED')));
      createInternalTcpClientMock.mockReturnValue({ send, close: jest.fn() });

      const response = await controller.deep();

      expect(
        response.checks.find(
          (check) => check.name === 'api-gateway.downstream.reports.deep',
        ),
      ).toMatchObject({
        status: 'fail',
        criticality: 'required',
        reasonCode: 'reports-deep-unreachable',
      });
      expect(response.status).toBe('fail');
      // Bounded retry, not one shot: a single dropped connection must not red a rollout.
      expect(send).toHaveBeenCalledTimes(REPORTS_DEEP_RPC_ATTEMPTS);
    });

    // The other side of that retry: one blip, then a real answer, is not a dead service.
    it('recovers without failing when a single attempt blips and the retry answers', async () => {
      const send = jest
        .fn()
        .mockReturnValueOnce(throwError(() => new Error('ECONNRESET')))
        .mockReturnValue(of({ status: 'pass', checks: [] }));
      createInternalTcpClientMock.mockReturnValue({ send, close: jest.fn() });

      expect(await reportsCheck()).toMatchObject({
        status: 'pass',
        criticality: 'required',
        reasonCode: 'reports-deep-pass',
      });
      expect(send).toHaveBeenCalledTimes(2);
    });

    it('reports only failing required checks in the public deep summary', async () => {
      withReportsAnswer({ status: 'fail', checks: [] });

      const summary = await controller.publicDeepSummary();

      expect(summary.status).toBe('fail');
      expect(summary.failing).toEqual([
        {
          name: 'api-gateway.downstream.reports.deep',
          reasonCode: 'reports-deep-fail',
        },
      ]);
      expect(JSON.stringify(summary)).not.toContain('test-internal-token');
    });
  });

  describe('watchlist projection deep check', () => {
    const withBacklog = (backlog: unknown) => {
      process.env.API_GATEWAY_ROUTE_GROUPS = 'core,reports,watchlist';
      createInternalTcpClientMock.mockReturnValue({
        send: jest.fn().mockReturnValue(of(backlog)),
        close: jest.fn(),
      });
    };

    const watchlistCheck = async () =>
      (await controller.deep()).checks.find(
        (check) => check.name === 'api-gateway.downstream.watchlist-projection',
      );

    it('is absent when the watchlist route group is not served', async () => {
      createInternalTcpClientMock.mockReturnValue({
        send: jest.fn().mockReturnValue(of({ status: 'pass', checks: [] })),
        close: jest.fn(),
      });

      expect(await watchlistCheck()).toBeUndefined();
    });

    it('passes while the projection backlog is current', async () => {
      withBacklog({ pendingCount: 0, oldestPendingSeconds: null });

      expect(await watchlistCheck()).toMatchObject({
        status: 'pass',
        criticality: 'optional',
        reasonCode: 'watchlist-projection-current',
      });
    });

    it('warns when a policy revision has been unapplied past the stale threshold', async () => {
      withBacklog({ pendingCount: 2, oldestPendingSeconds: 61 });

      expect(await watchlistCheck()).toMatchObject({
        status: 'warn',
        criticality: 'optional',
        reasonCode: 'watchlist-projection-stalled',
        metadata: {
          pendingCount: 2,
          oldestPendingSeconds: 61,
          staleAfterSeconds: 60,
        },
      });
    });

    it('warns without failing readiness when watchlist cannot be reached', async () => {
      process.env.API_GATEWAY_ROUTE_GROUPS = 'core,reports,watchlist';
      // Only watchlist is unreachable here. Reports answers normally, because an unreachable
      // REQUIRED downstream now fails the aggregate on purpose and would mask the thing this
      // case is actually about: watchlist is OPTIONAL and must never drag the aggregate down.
      createInternalTcpClientMock.mockImplementation(
        (options: { hostEnvKeys: string[] }) => ({
          send: options.hostEnvKeys.includes('WATCHLIST_SERVICE_HOST')
            ? jest
                .fn()
                .mockReturnValue(throwError(() => new Error('ECONNREFUSED')))
            : jest.fn().mockReturnValue(of({ status: 'pass', checks: [] })),
          close: jest.fn(),
        }),
      );

      const response = await controller.deep();

      expect(response.status).toBe('warn');
      expect(
        response.checks.find(
          (check) =>
            check.name === 'api-gateway.downstream.watchlist-projection',
        ),
      ).toMatchObject({
        status: 'warn',
        criticality: 'optional',
        reasonCode: 'watchlist-projection-unreachable',
      });
      expect(controller.ready().status).toBe('pass');
      expect(JSON.stringify(response)).not.toContain('test-internal-token');
    });
  });

  it('declares the canonical HTTP health paths', () => {
    expect(GatewayHealthController.healthPaths).toEqual([
      HEALTH_LIVE_PATH,
      HEALTH_READY_PATH,
      HEALTH_DEEP_PATH,
    ]);
  });
});
