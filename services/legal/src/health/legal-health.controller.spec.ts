import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HEALTH_DEEP_COMMAND,
  HEALTH_LIVE_COMMAND,
  HEALTH_READY_COMMAND,
  HEALTH_SCHEMA_VERSION,
} from '@veyviz/contracts';
import { LegalHealthController } from './legal-health.controller';

test('returns tenant-safe liveness without tenant data', () => {
  const response = new LegalHealthController().live();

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
      serviceId: 'legal',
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
  assert.equal(JSON.stringify(response).includes(['tenant', 'Id'].join('')), false);
});

test('marks readiness and deep checks as source-switched but live-rollout pending warnings', () => {
  const ready = new LegalHealthController().ready();
  const deep = new LegalHealthController().deep();

  assert.equal(ready.status, 'warn');
  assert.equal(deep.status, 'warn');
  assert.deepEqual(
    ready.checks.find((check) => check.name === 'legal.runtime-package'),
    {
      name: 'legal.runtime-package',
      status: 'warn',
      criticality: 'optional',
      reasonCode: 'legal-runtime-source-switched-live-rollout-pending',
      metadata: {
        dependency: 'phase-12g-direct-legal-traffic-switch',
        mode: 'metadata-only',
        provider: 'source-targets-legal-service-live-rollout-pending',
        version: 'productionReady=false',
      },
    },
  );
  assert.equal(
    deep.checks.some(
      (check) =>
        check.name === 'legal.topology-compatibility' &&
        check.status === 'pass' &&
        check.reasonCode === 'topology-legal-command-names-preserved',
    ),
    true,
  );
  assert.equal(
    deep.checks.some(
      (check) =>
        check.name === 'legal.policy-audit-dependency' &&
        check.status === 'pass' &&
        check.reasonCode === 'policy-audit-dependency-preserved',
    ),
    true,
  );
});

test('declares canonical health command names with legal RPC handlers registered separately', () => {
  assert.deepEqual(LegalHealthController.healthCommands, [
    HEALTH_LIVE_COMMAND,
    HEALTH_READY_COMMAND,
    HEALTH_DEEP_COMMAND,
  ]);
});
