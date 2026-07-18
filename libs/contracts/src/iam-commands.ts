export const IAM_OWNER_SERVICE = 'iam-service' as const;

export const IAM_DEMO_ACCESS_BOOTSTRAP_COMMAND = 'iam.demo-access.bootstrap' as const;
export const IAM_DEVICE_RUNTIME_RECONCILE_COMMAND = 'iam.device-runtime.reconcile' as const;
export const IAM_DEVICE_RUNTIME_DELETE_COMMAND = 'iam.device-runtime.delete' as const;

export const IAM_OWNER_COMMANDS = [
  'iam.allowed_cameras.resolve',
  'iam.bindings.delete',
  'iam.bindings.list',
  'iam.bindings.upsert',
  IAM_DEMO_ACCESS_BOOTSTRAP_COMMAND,
  IAM_DEVICE_RUNTIME_DELETE_COMMAND,
  IAM_DEVICE_RUNTIME_RECONCILE_COMMAND,
  'iam.permissions.delete',
  'iam.permissions.list',
  'iam.permissions.resolve',
  'iam.permissions.resolve_allowed_in_any_scope',
  'iam.permissions.resolve_any_scope',
  'iam.permissions.upsert',
  'iam.revocations.check',
  'iam.revocations.create',
  'iam.revocations.list',
  'iam.roles.delete',
  'iam.roles.list',
  'iam.roles.migrate-legacy-permissions',
  'iam.roles.seed-built-in',
  'iam.roles.upsert',
] as const;

export type IamOwnerCommand = (typeof IAM_OWNER_COMMANDS)[number];

export type IamPrincipalType = 'user' | 'client' | 'device';

export type IamDeviceRuntimeReconcileInput = {
  tenantId: string;
  deviceId: string;
  enabled: boolean;
  requestId?: string;
};

export type IamDemoAccessBootstrapInput = {
  tenantId: string;
  actorId: string;
  permissions: Array<Record<string, unknown>>;
  roles: Array<Record<string, unknown>>;
  bindings: Array<Record<string, unknown>>;
};

export type IamPermissionContext = {
  siteId?: string;
  zoneId?: string;
  cameraId?: string;
  sourceIp?: string;
};

export type IamCommandEnvelope = {
  internalToken?: string;
  tenantId?: string;
  actorId?: string;
  id?: string;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
  writeSource?: string;
  query?: Record<string, unknown>;
  body?: Record<string, unknown>;
};

export const TOPOLOGY_IAM_REFERENCE_COMMAND = 'topology.iam-camera-references.list' as const;
