import {
  HEALTH_DEEP_PATH,
  HEALTH_LIVE_PATH,
  HEALTH_READY_PATH,
  HEALTH_SCHEMA_VERSION,
} from '@veyviz/contracts';
import { GatewayHealthController } from './gateway-health.controller';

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

  it('returns bounded metadata-only readiness and deep health', () => {
    const ready = controller.ready();
    const deep = controller.deep();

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

  it('marks deep reports dependency as pending instead of unproven pass', () => {
    const response = controller.deep();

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

  it('declares the canonical HTTP health paths', () => {
    expect(GatewayHealthController.healthPaths).toEqual([
      HEALTH_LIVE_PATH,
      HEALTH_READY_PATH,
      HEALTH_DEEP_PATH,
    ]);
  });
});
