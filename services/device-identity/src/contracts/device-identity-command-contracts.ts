import { DEVICE_IDENTITY_COMMANDS, SERVICE_CLIENT_IDENTITY_COMMANDS } from '@veyviz/contracts';

export const DEVICE_IDENTITY_RUNTIME_COMMANDS = Object.values(DEVICE_IDENTITY_COMMANDS);

export const SERVICE_CLIENT_RUNTIME_COMMANDS = Object.values(SERVICE_CLIENT_IDENTITY_COMMANDS);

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
  commandAuthorityImplemented: true,
  dbMigrationDefined: true,
  dbExecutionReady: false,
  deploymentReady: false,
  productionReady: false,
} as const;

export type DeviceIdentityRuntimeCommand = (typeof DEVICE_IDENTITY_RUNTIME_COMMANDS)[number];
export type ServiceClientRuntimeCommand = (typeof SERVICE_CLIENT_RUNTIME_COMMANDS)[number];
