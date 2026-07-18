import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEVICE_IDENTITY_COMMAND_CONTRACT_DECISIONS,
  DEVICE_IDENTITY_DB_OWNERSHIP,
  DEVICE_IDENTITY_RUNTIME_COMMANDS,
  SERVICE_CLIENT_RUNTIME_COMMANDS,
} from './device-identity-command-contracts';

test('declares current device identity command surface without changing mTLS behavior', () => {
  assert.equal(DEVICE_IDENTITY_RUNTIME_COMMANDS.includes('device.enroll'), true);
  assert.equal(DEVICE_IDENTITY_RUNTIME_COMMANDS.includes('device.rtsp.publish-authorize'), true);
  assert.equal(
    SERVICE_CLIENT_RUNTIME_COMMANDS.includes('service-client.bootstrap-token.issue'),
    true,
  );
  assert.equal(SERVICE_CLIENT_RUNTIME_COMMANDS.includes('service-client.registry.create'), true);
  assert.deepEqual(DEVICE_IDENTITY_COMMAND_CONTRACT_DECISIONS, {
    deviceIdentityServicePackageExists: true,
    deviceIdentityWorkspaceIntegrated: true,
    topologyCompatibilityPreserved: true,
    deviceMtlsBehaviorChanged: false,
    serviceClientContractChanged: false,
    commandAuthorityImplemented: true,
    dbMigrationDefined: true,
    dbExecutionReady: false,
    deploymentReady: false,
    productionReady: false,
  });
});

test('records Terraform and Helm owned private DB target without secret values', () => {
  assert.deepEqual(DEVICE_IDENTITY_DB_OWNERSHIP, {
    dbName: 'veyviz_device_identity',
    appUser: 'veyviz_device_identity_app',
    kubernetesSecretName: 'device-identity-private-db',
    managedBy: 'terraform-helm-required',
    secretValuesPrinted: false,
  });
});
