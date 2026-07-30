import {
  HEALTH_DEEP_PATH,
  HEALTH_LIVE_PATH,
  HEALTH_READY_PATH,
  HEALTH_SCHEMA_VERSION,
} from '@veyviz/contracts';
import { of, throwError } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { GatewayHealthController } from './gateway-health.controller';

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
      CORS_ALLOWED_ORIGINS: 'https://app.veyviz.com',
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

  it('marks deep reports dependency as pending instead of unproven pass', async () => {
    const response = await controller.deep();

    expect(response.status).toBe('warn');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'api-gateway.downstream.reports.deep',
          status: 'warn',
          criticality: 'optional',
          reasonCode: 'reports-deep-check-not-implemented',
          metadata: {
            dependency: 'reports-service',
            mode: 'metadata-only',
          },
        }),
      ]),
    );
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
      createInternalTcpClientMock.mockReturnValue({
        send: jest
          .fn()
          .mockReturnValue(throwError(() => new Error('ECONNREFUSED'))),
        close: jest.fn(),
      });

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
