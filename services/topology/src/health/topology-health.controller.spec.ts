import {
  HEALTH_DEEP_COMMAND,
  HEALTH_LIVE_COMMAND,
  HEALTH_READY_COMMAND,
  HEALTH_SCHEMA_VERSION,
} from '@veyviz/contracts';
import { TopologyHealthController } from './topology-health.controller';

describe('TopologyHealthController', () => {
  const connected = () => new TopologyHealthController({ readyState: 1 } as never);
  const disconnected = () => new TopologyHealthController({ readyState: 0 } as never);

  it('returns tenant-safe liveness without tenant data', () => {
    const response = disconnected().live();

    expect(response).toMatchObject({
      schemaVersion: HEALTH_SCHEMA_VERSION,
      serviceId: 'topology',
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

  it('passes ready when Mongoose metadata reports connected', () => {
    const response = connected().ready();

    expect(response.kind).toBe('ready');
    expect(response.status).toBe('pass');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'topology.mongoose',
          status: 'pass',
          reasonCode: 'mongoose-connected',
        }),
      ]),
    );
  });

  it('fails ready when Mongoose is disconnected', () => {
    const response = disconnected().ready();

    expect(response.kind).toBe('ready');
    expect(response.status).toBe('fail');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'topology.mongoose',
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
  });

  it('marks deep dependency verification pending instead of unproven pass', () => {
    const response = connected().deep();

    expect(response.kind).toBe('deep');
    expect(response.status).toBe('warn');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'topology.runtime-config.deep',
          status: 'warn',
          criticality: 'optional',
          reasonCode: 'topology-deep-dependency-check-not-implemented',
        }),
      ]),
    );
  });

  it('declares canonical TCP health commands', () => {
    expect(TopologyHealthController.healthCommands).toEqual([
      HEALTH_LIVE_COMMAND,
      HEALTH_READY_COMMAND,
      HEALTH_DEEP_COMMAND,
    ]);
  });
});
