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
    reasonCode: 'private-db-runtime-identity-read-proof',
    metadata: {
      dependency: 'device-identity-private-db',
      mode: 'runtime-read-only-identity-proof',
      provider: 'postgresql',
      cluster: 'veyviz_device_identity',
      version: 'app-user-verified',
    },
  }),
  probeAuthoritySchema: async () => ({
    name: 'device-identity.authority-schema',
    status: 'pass',
    criticality: 'required',
    reasonCode: 'device-identity-authority-schema-ready',
    metadata: {
      dependency: 'device-identity-private-db',
      mode: 'runtime-read-only-schema-proof',
      provider: 'postgresql',
      cluster: 'veyviz_device_identity',
      version: 'migration-001',
    },
  }),
  probeRuntimeProjectionOutbox: async () => ({
    name: 'device-identity.runtime-projection-outbox',
    status: 'pass',
    criticality: 'required',
    reasonCode: 'device-identity-runtime-projection-current',
    metadata: {
      dependency: 'device-identity-private-db',
      provider: 'postgresql',
      mode: 'runtime-read-only-outbox-proof',
      pendingCount: '0',
      maxAttempts: '0',
      oldestPendingSeconds: '0',
      staleAfterSeconds: '60',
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

test('proves PostgreSQL identity with a read-only health check', async () => {
  const controller = new DeviceIdentityHealthController(postgres);
  const ready = await controller.ready();
  const deep = await controller.deep();

  assert.equal(ready.status, 'pass');
  assert.equal(deep.status, 'pass');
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
        check.reasonCode === 'private-db-runtime-identity-read-proof' &&
        check.metadata?.provider === 'postgresql',
    ),
    true,
  );
  assert.equal(
    ready.checks.some(
      (check) =>
        check.reasonCode === 'device-identity-runtime-projection-current' &&
        check.metadata?.pendingCount === '0',
    ),
    true,
  );
});

test('fails readiness when durable runtime projection visibility is unavailable', async () => {
  const controller = new DeviceIdentityHealthController({
    probeOwnership: postgres.probeOwnership,
    probeAuthoritySchema: postgres.probeAuthoritySchema,
  });

  const ready = await controller.ready();

  assert.equal(ready.status, 'fail');
  assert.equal(
    ready.checks.some(
      (check) => check.reasonCode === 'device-identity-runtime-projection-probe-missing',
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
