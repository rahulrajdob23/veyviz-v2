export const DEVICE_IDENTITY_RUNTIME_COMMANDS = [
  'device.enroll',
  'device.csr',
  'device.bootstrap-token.issue',
  'device.bootstrap-cert',
  'device.rotate-cert',
  'device.list',
  'device.certificate.active',
  'device.certificates.list',
  'device.certificate.revoke-active',
  'device.mappings.get',
  'device.mappings.replace',
  'device.mappings.add-agents',
  'device.mappings.add-cameras',
  'device.mappings.remove-agent',
  'device.mappings.remove-camera',
  'device.mappings.resolve',
  'device.mappings.violations',
  'device.ca',
  'device.rtsp.publish-authorize',
  'device.rtsp.publish-paths',
] as const;

export const SERVICE_CLIENT_RUNTIME_COMMANDS = [
  'service-client.registry.list',
  'service-client.registry.get',
  'service-client.bootstrap.issue',
  'service-client.certificate.rotate',
  'service-client.certificate.revoke-active',
  'service-client.permissions.resolve',
] as const;

export const DEVICE_IDENTITY_DB_OWNERSHIP = {
  dbName: 'veyviz_device_identity',
  appUser: 'veyviz_device_identity_app',
  kubernetesSecretName: 'device-identity-private-db',
  managedBy: 'terraform-helm-required',
  secretValuesPrinted: false,
} as const;

export const DEVICE_IDENTITY_COMMAND_CONTRACT_DECISIONS = {
  deviceIdentityServicePackageExists: true,
  deviceIdentityWorkspaceIntegrated: true,
  topologyCompatibilityPreserved: true,
  deviceMtlsBehaviorChanged: false,
  serviceClientContractChanged: false,
  dbExecutionReady: false,
  deploymentReady: false,
  productionReady: false,
} as const;

export type DeviceIdentityRuntimeCommand = (typeof DEVICE_IDENTITY_RUNTIME_COMMANDS)[number];
export type ServiceClientRuntimeCommand = (typeof SERVICE_CLIENT_RUNTIME_COMMANDS)[number];
