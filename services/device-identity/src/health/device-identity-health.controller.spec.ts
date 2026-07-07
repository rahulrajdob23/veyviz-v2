import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HEALTH_DEEP_COMMAND,
  HEALTH_LIVE_COMMAND,
  HEALTH_READY_COMMAND,
  HEALTH_SCHEMA_VERSION,
} from '@veyviz/contracts';
import { DeviceIdentityHealthController } from './device-identity-health.controller';
import type { DeviceIdentityDbOwnershipProbe } from '../persistence/device-identity-postgres.service';

const postgres: DeviceIdentityDbOwnershipProbe = {
  probeOwnership: async () => ({
    name: 'device-identity.private-db-runtime',
    status: 'pass',
    criticality: 'required',
    reasonCode: 'private-db-runtime-read-write-owner-proof',
    metadata: {
      dependency: 'device-identity-private-db',
      mode: 'runtime-read-write-owner-proof',
      provider: 'postgresql',
      cluster: 'veyviz_device_identity',
      version: 'app-user-verified',
    },
  }),
};

test('returns tenant-safe liveness without tenant data or secret exposure', () => {
  const response = new DeviceIdentityHealthController(postgres).live();

  assert.deepEqual(
    {
      schemaVersion: response.schemaVersion,
      serviceId: response.serviceId,
      kind: response.kind,
      status: response.status,
      tenantSafety: response.tenantSafety,
      externalContractSafety: response.externalContractSafety,
    },
    {
      schemaVersion: HEALTH_SCHEMA_VERSION,
      serviceId: 'device-identity',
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
    },
  );
});

test('proves PostgreSQL private DB ownership while keeping mTLS deferred', async () => {
  const controller = new DeviceIdentityHealthController(postgres);
  const ready = await controller.ready();
  const deep = await controller.deep();

  assert.equal(ready.status, 'pass');
  assert.equal(deep.status, 'warn');
  assert.equal(
    ready.checks.some(
      (check) =>
        check.name === 'device-identity.service-package' &&
        check.status === 'pass' &&
        check.reasonCode === 'device-identity-workspace-package-created',
    ),
    true,
  );
  assert.equal(
    ready.checks.some(
      (check) =>
        check.name === 'device-identity.private-db-runtime' &&
        check.status === 'pass' &&
        check.reasonCode === 'private-db-runtime-read-write-owner-proof' &&
        check.metadata?.provider === 'postgresql',
    ),
    true,
  );
});

test('declares canonical health command names', () => {
  assert.deepEqual(DeviceIdentityHealthController.healthCommands, [
    HEALTH_LIVE_COMMAND,
    HEALTH_READY_COMMAND,
    HEALTH_DEEP_COMMAND,
  ]);
});
