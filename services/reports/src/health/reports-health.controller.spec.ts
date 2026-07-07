import {
  HEALTH_DEEP_COMMAND,
  HEALTH_LIVE_COMMAND,
  HEALTH_READY_COMMAND,
  HEALTH_SCHEMA_VERSION,
} from '@veyviz/contracts';
import { ReportsHealthController } from './reports-health.controller';

describe('ReportsHealthController', () => {
  const originalEnv = process.env;

  const connected = () =>
    new ReportsHealthController({
      readyState: 1,
    } as never);

  const disconnected = () =>
    new ReportsHealthController({
      readyState: 0,
    } as never);

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('returns tenant-safe liveness without tenant data', () => {
    const response = disconnected().live();

    expect(response).toMatchObject({
      schemaVersion: HEALTH_SCHEMA_VERSION,
      serviceId: 'reports',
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
    const controller = connected();
    const ready = controller.ready();
    const deep = controller.deep();

    expect(ready.kind).toBe('ready');
    expect(deep.kind).toBe('deep');
    expect(ready.status).toBe('pass');
    expect(deep.status).toBe('pass');
    expect(ready.tenantSafety.probeMode).toBe('metadata-only');
    expect(deep.tenantSafety.probeMode).toBe('metadata-only');
    expect(ready.checks.every((check) => check.status === 'pass')).toBe(true);
    expect(deep.checks.every((check) => check.status === 'pass')).toBe(true);
    expect(ready.checks[0]?.metadata).toEqual({
      dependency: 'reports-service',
      mode: 'metadata-only',
    });
  });

  it('fails readiness when Mongoose is disconnected without tenant reads', () => {
    const response = disconnected().ready();

    expect(response.kind).toBe('ready');
    expect(response.status).toBe('fail');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'reports.mongoose',
          status: 'fail',
          criticality: 'required',
          reasonCode: 'mongoose-not-connected',
          metadata: {
            dependency: 'mongoose',
            mode: 'metadata-only',
          },
        }),
      ]),
    );
    expect(JSON.stringify(response)).not.toContain(['tenant', 'Id'].join(''));
  });

  it('fails deep readiness when reports DB opt-in metadata is incomplete', () => {
    process.env[['REPORTS_DATABASE_CONFIG', 'OPT_IN'].join('_')] = 'true';

    const response = connected().deep();

    expect(response.kind).toBe('deep');
    expect(response.status).toBe('fail');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'reports.database-config',
          status: 'fail',
          criticality: 'required',
          reasonCode: 'reports-db-opt-in-config-missing',
          metadata: {
            dependency: 'reports-db-config',
            mode: 'metadata-only',
          },
        }),
      ]),
    );
    expect(JSON.stringify(response)).not.toContain(['mongodb', '://'].join(''));
  });

  it('declares the canonical TCP health commands', () => {
    expect(ReportsHealthController.healthCommands).toEqual([
      HEALTH_LIVE_COMMAND,
      HEALTH_READY_COMMAND,
      HEALTH_DEEP_COMMAND,
    ]);
  });
});
